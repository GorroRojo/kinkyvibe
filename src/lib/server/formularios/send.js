/**
 * Manda los links personales de los formularios para quienes tenían entrada (docs/formularios.md):
 * lo llama el cron de cada 15 minutos (POST /api/cron/recordatorios), aparte de la tanda de
 * siempre y nunca con `MAILS_PAUSED`. Solo con el interruptor `formularios` prendido.
 *
 * - **La encuesta de cada evento** (reusa el prototipo #566): eventos con entradas, no cancelados,
 *   cuyo fin (`eventEnd`) más los días de «Cómo salen por defecto» (`defaults.js`; 1 si no se
 *   cambió) ya pasó. Sale siempre, aunque sea tarde (gorrite, 5/11: sin corte). Solo los eventos
 *   cuya encuesta tocaba después de la primera vuelta del cron con el interruptor prendido
 *   ({@link surveysSince}): así, al prenderlo, no les llega la encuesta de todos los eventos viejos.
 *   Si el evento todavía no tiene encuesta y la encuesta sale sola, se copia de la plantilla
 *   (abierta); si no sale sola, solo salen las que un evento prendió. Si el evento la apagó (o la
 *   borró), no sale.
 * - **Un formulario que reemplaza la encuesta** («Usar como la encuesta del evento»,
 *   surveyReplacement.js): sale él, a la misma hora y con las mismas reglas, y la encuesta de
 *   siempre no (aunque el evento la tuviera prendida).
 * - **Un formulario «quienes tenían entrada»** que une admin mandó («Mandar el link»): desde
 *   `send_at`. El botón manda la primera tanda en el mismo pedido ({@link sendFormNow}) y el cron
 *   sigue con lo que quede; «Mandar ahora» de «Links por entrada» manda el de una orden
 *   ({@link sendFormToOrder}). Los tres comparten las órdenes, las reservas y el mail.
 * - A cada orden aprobada (las mismas que reciben recordatorios) creada antes de que tocara, una
 *   vez: la reserva es `form_sends` (sendState.js), con sus reintentos. Un solo mail por orden, a
 *   quien compró; con 2 o más entradas lleva un link por entrada (invite.js).
 * - Respeta «No fui yo» y los rebotes (`email_suppressions`): sale con `optOut`.
 */
import { eventEnd } from '$lib/utils/dates.js';
import { formulariosEnabled } from '$lib/server/flags.js';
import { contactEmail, deliverEmail } from '$lib/server/tickets/index.js';
import { autoSubmitted } from '$lib/server/tickets/email.js';
import { listTicketedEvents } from '$lib/server/tickets/events.js';
import { getSalesSettings } from '$lib/server/tickets/settings.js';
import { mailBatchSize } from '$lib/server/tickets/batchSize.js';
import { REMINDER_ORDER_SQL } from '$lib/server/tickets/reminders.js';
import { getOrderTickets } from '$lib/server/tickets/orders.js';
import {
	STALE_CLAIM_MS,
	expireStaleClaims,
	pendingSendSql,
	sendBatch
} from '$lib/server/tickets/sendState.js';
import { FORM_DEFAULTS, getFormDefaults, surveyDueAfter } from './defaults.js';
import { buildFormEmail, mailTexts } from './email.js';
import { inviteSigner, inviteUrl } from './invite.js';
import { ensureEventSurvey, getEventSurvey, rowToForm } from './store.js';
import { listSurveyReplacements } from './surveyReplacement.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./store.js').Form} Form */

/** Clave de `ticket_settings`: desde cuándo salen las encuestas (la primera vuelta del cron). */
export const SURVEYS_SINCE_KEY = 'forms_surveys_since';

/**
 * Desde cuándo salen las encuestas, sin anotar nada (para el panel): `null` si el cron todavía no
 * corrió con el interruptor prendido.
 *
 * @param {D1Database} db
 */
export async function surveysSinceValue(db) {
	try {
		const r = await db
			.prepare('SELECT value FROM ticket_settings WHERE key = ?1')
			.bind(SURVEYS_SINCE_KEY)
			.first();
		const since = Number(r?.value);
		return r && Number.isFinite(since) ? since : null;
	} catch {
		return null;
	}
}

/**
 * Desde cuándo salen las encuestas (ms): la primera vuelta del cron con el interruptor prendido lo
 * anota (si no estaba). Una encuesta que tocaba antes no sale nunca; una que tocaba después sale
 * siempre, aunque el cron llegue tarde.
 *
 * @param {D1Database} db
 * @param {number} now
 */
export async function surveysSince(db, now) {
	await db
		.prepare(
			`INSERT INTO ticket_settings (key, value, updated_at, updated_by)
			VALUES (?1, ?2, ?3, 'sistema') ON CONFLICT (key) DO NOTHING`
		)
		.bind(SURVEYS_SINCE_KEY, String(now), now)
		.run();
	const r = await db
		.prepare('SELECT value FROM ticket_settings WHERE key = ?1')
		.bind(SURVEYS_SINCE_KEY)
		.first();
	const since = Number(r?.value);
	return Number.isFinite(since) ? since : now;
}

/**
 * Cuándo toca la encuesta de un evento (ms), o `null` si no tiene fecha.
 *
 * @param {{ start?: unknown, end?: unknown }} config
 * @param {Pick<import('./defaults.js').FormDefaults, 'surveyDelayDays' | 'surveyTime'>} [timing]
 *   cuántos días después del fin y a qué hora (lo de «Cómo salen por defecto»)
 */
export function surveyDueAt(config, timing = FORM_DEFAULTS) {
	if (typeof config.start !== 'string' && !(config.start instanceof Date)) return null;
	const end = eventEnd(
		/** @type {string | Date} */ (config.start),
		/** @type {string | Date | undefined} */ (
			typeof config.end === 'string' || config.end instanceof Date ? config.end : undefined
		)
	).getTime();
	return Number.isFinite(end) ? surveyDueAfter(end, timing) : null;
}

/**
 * Lo que toca mandar ahora: cada formulario con su evento y desde cuándo.
 *
 * @param {D1Database} db
 * @param {number} now
 * @param {import('./defaults.js').FormDefaults} defaults
 * @returns {Promise<{ form: Form, due: number, eventTitle: string }[]>}
 */
async function dueForms(db, now, defaults) {
	/** @type {{ form: Form, due: number, eventTitle: string }[]} */
	const out = [];
	const since = await surveysSince(db, now);
	const events = await listTicketedEvents();
	const titles = new Map(events.map((e) => [e.slug, e.config.title || e.slug]));
	const replacements = await listSurveyReplacements(db);
	for (const { slug, config } of events) {
		if (config.status === 'cancelado') continue;
		const due = surveyDueAt(config, defaults);
		if (due === null || due > now || due < since) continue;
		// Un formulario propio reemplaza la encuesta: sale él (si está abierto) y la de siempre no.
		const replacement = replacements.get(slug);
		if (replacement) {
			if (replacement.open)
				out.push({ form: replacement, due, eventTitle: titles.get(slug) ?? slug });
			continue;
		}
		// Si la encuesta no sale sola, solo salen las que un evento prendió (ya existen).
		const form = defaults.surveyAuto
			? await ensureEventSurvey(db, slug, { by: 'sistema', now, defaults })
			: await getEventSurvey(db, slug);
		if (form?.open) out.push({ form, due, eventTitle: titles.get(slug) ?? slug });
	}
	const { results } = await db
		.prepare(
			`SELECT * FROM forms WHERE kind = 'form' AND access = 'ticket' AND open = 1
				AND deleted_at IS NULL AND send_at IS NOT NULL AND send_at <= ?1`
		)
		.bind(now)
		.all();
	for (const r of results) {
		const form = rowToForm(r);
		if (!form.eventSlug || !titles.has(form.eventSlug)) continue;
		// Si además es la encuesta del evento, una sola vez, con el corte más tarde.
		const twice = out.find((d) => d.form.id === form.id);
		if (twice) {
			twice.due = Math.max(twice.due, /** @type {number} */ (form.sendAt));
			continue;
		}
		out.push({
			form,
			due: /** @type {number} */ (form.sendAt),
			eventTitle: titles.get(form.eventSlug) ?? form.eventSlug
		});
	}
	return out;
}

/** @typedef {{ form: Form, due: number, eventTitle: string }} DueForm */
/** @typedef {{ order: import('$lib/server/tickets/orders.js').Order, form: Form, eventTitle: string }} FormItem */

/**
 * Las órdenes de un formulario a las que todavía les falta su link: aprobadas (las mismas que
 * reciben recordatorios), con mail, creadas antes de `due` y sin envío hecho ni en curso
 * (`form_sends`). Con `orderId`, solo esa orden.
 *
 * @param {D1Database} db
 * @param {DueForm} d
 * @param {number} now
 * @param {string | null} [orderId]
 * @returns {Promise<FormItem[]>}
 */
async function pendingFormItems(db, d, now, orderId = null) {
	const { results } = await db
		.prepare(
			`SELECT o.* FROM orders o WHERE o.event_slug = ?1 AND ${REMINDER_ORDER_SQL}
			AND o.created_at < ?2 AND o.buyer_email != ''
			AND ${pendingSendSql('form_sends', { key: 3, stale: 4 })}
			AND (?5 IS NULL OR o.id = ?5)
			ORDER BY o.created_at`
		)
		.bind(d.form.eventSlug, d.due, d.form.id, now - STALE_CLAIM_MS, orderId)
		.all();
	return /** @type {import('$lib/server/tickets/orders.js').Order[]} */ (results).map((order) => ({
		order,
		form: d.form,
		eventTitle: d.eventTitle
	}));
}

/**
 * A cuántas compras les llegaría ahora el link de un formulario pedido desde `due` (las mismas
 * órdenes que manda {@link sendFormNow}: aprobadas, con mail, creadas antes de `due` y sin envío
 * hecho ni en curso). Solo lee: la vista previa del conector (src/lib/server/mcp/mandarFormulario.js).
 *
 * @param {D1Database} db
 * @param {Form} form
 * @param {{ due: number, now: number }} at
 */
export async function pendingFormCount(db, form, { due, now }) {
	if (!form.eventSlug) return 0;
	return (await pendingFormItems(db, { form, due, eventTitle: '' }, now)).length;
}

/**
 * Manda una tanda de links personales (`sendBatch`, con las reservas de `form_sends`: nada sale
 * dos veces aunque el cron y el panel corran a la vez). Lo comparten el cron, el botón «Mandar el
 * link a quienes tienen entrada» y «Mandar ahora» de una orden.
 *
 * @param {{ db: D1Database, origin: string, fetch: typeof fetch, now: number, limit: number,
 *   items: FormItem[], defaults: import('./defaults.js').FormDefaults }} input
 */
async function sendFormItems({ db, origin, fetch: fetchFn, now, limit, items, defaults }) {
	// La clave de los links se lee una vez por vuelta (no una por link).
	/** @type {Promise<Awaited<ReturnType<typeof inviteSigner>>> | null} */
	let signer = null;
	return sendBatch(db, 'form_sends', {
		items,
		limit,
		now,
		label: 'el link del formulario',
		claim: ({ order, form }) => ({ orderId: order.id, key: form.id }),
		send: async ({ order, form, eventTitle }) => {
			signer ??= inviteSigner(db);
			const sign = await signer;
			const holders = await getOrderTickets(db, order.id);
			// Una entrada que se pasó a otra persona lleva su versión en el link (invite.js).
			const url = inviteUrl(
				origin,
				form,
				await sign(form.id, order.id, 1, Number(holders[0]?.link_version ?? 0))
			);
			const tickets =
				holders.length > 1
					? await Promise.all(
							holders.map(async (h, i) => ({
								holder: h.holder_name ?? '',
								url:
									i === 0
										? url
										: inviteUrl(
												origin,
												form,
												await sign(form.id, order.id, i + 1, Number(h.link_version ?? 0))
											)
							}))
						)
					: [];
			const message = buildFormEmail({
				...mailTexts(form, defaults),
				survey: form.kind === 'survey',
				formTitle: form.title,
				eventTitle,
				questions: form.questions.length,
				anonymous: form.privacy === 'anonymous',
				url,
				origin,
				contactEmail: contactEmail(),
				tickets
			});
			const result = await deliverEmail({
				db,
				fetch: fetchFn,
				to: order.buyer_email,
				message: autoSubmitted(message),
				idempotencyKey: `form-${form.id}-${order.id}`,
				optOut: true,
				// Solo se imprime en `vite dev` sin RESEND_API_KEY (deliver), para probar el link.
				log: `link del formulario: ${tickets.length ? tickets.map((t) => t.url).join(' ') : url}`
			});
			return result !== 'failed';
		}
	});
}

/**
 * Una tanda de links personales. Devuelve `null` si los formularios están apagados.
 *
 * @param {{
 *   db: D1Database,
 *   platform: App.Platform | undefined,
 *   origin: string,
 *   fetch: typeof fetch,
 *   now?: number,
 *   limit?: number
 * }} input
 */
export async function runFormsCron({ db, platform, origin, fetch, now = Date.now(), limit }) {
	if (!(await formulariosEnabled(platform))) return null;
	const defaults = await getFormDefaults(db);
	const due = await dueForms(db, now, defaults);
	if (!due.length) return { sent: 0, failed: 0, remaining: 0 };
	await expireStaleClaims(db, 'form_sends', now);
	/** @type {FormItem[]} */
	const items = [];
	for (const d of due) items.push(...(await pendingFormItems(db, d, now)));
	const settings = await getSalesSettings(db);
	return sendFormItems({
		db,
		origin,
		fetch,
		now,
		limit: limit ?? mailBatchSize(settings.mail_batch_size),
		items,
		defaults
	});
}

/**
 * «Mandar el link a quienes tienen entrada» (gorrite, 28/11: lo que sale por un botón sale ya):
 * la primera tanda («de a cuántos») de UN formulario ya pedido (`send_at`), en el mismo pedido del
 * botón; lo que quede lo sigue el cron. Las mismas órdenes, reservas y mail que el cron. Nada más
 * (ni recordatorios ni lista de espera). `null` si los formularios están apagados o el formulario
 * no está pedido; quien llama mira `MAILS_PAUSED` antes.
 *
 * @param {{ db: D1Database, platform: App.Platform | undefined, origin: string,
 *   fetch: typeof fetch, form: Form, eventTitle: string, now?: number, limit?: number }} input
 */
export async function sendFormNow({
	db,
	platform,
	origin,
	fetch,
	form,
	eventTitle,
	now = Date.now(),
	limit
}) {
	if (!(await formulariosEnabled(platform))) return null;
	if (form.kind !== 'form' || form.access !== 'ticket' || !form.open || !form.eventSlug)
		return null;
	if (form.sendAt == null || form.sendAt > now) return null;
	const defaults = await getFormDefaults(db);
	await expireStaleClaims(db, 'form_sends', now);
	const items = await pendingFormItems(db, { form, due: form.sendAt, eventTitle }, now);
	return sendFormItems({
		db,
		origin,
		fetch,
		now,
		limit: limit ?? mailBatchSize((await getSalesSettings(db)).mail_batch_size),
		items,
		defaults
	});
}

/**
 * «Mandar ahora» en «Links por entrada»: el mail con el link de UNA orden, ya, con la misma
 * reserva que el cron (si el cron ya lo mandó o lo está mandando, no sale de nuevo; si sale acá,
 * el cron no lo vuelve a mandar). Sirve también para una compra posterior al pedido.
 *
 * - `sent`: salió (o no salió por «No fui yo», que cuenta como enviado, igual que en el cron);
 * - `already`: ya lo tenía (o falló todos sus intentos: se reintenta desde «Para revisar»);
 * - `invalid`: la orden no es una compra confirmada de este evento con mail;
 * - `failed`: no salió (se reintenta solo en el cron, si el envío está pedido);
 * - `stopped`: Resend dijo «ahora no»: vuelve a la cola sin gastar el intento.
 * `null` si los formularios están apagados.
 *
 * @param {{ db: D1Database, platform: App.Platform | undefined, origin: string,
 *   fetch: typeof fetch, form: Form, eventTitle: string, orderId: string, now?: number }} input
 * @returns {Promise<'sent' | 'already' | 'invalid' | 'failed' | 'stopped' | null>}
 */
export async function sendFormToOrder({
	db,
	platform,
	origin,
	fetch,
	form,
	eventTitle,
	orderId,
	now = Date.now()
}) {
	if (!(await formulariosEnabled(platform))) return null;
	if (!form.eventSlug || form.access !== 'ticket' || form.kind === 'template') return 'invalid';
	await expireStaleClaims(db, 'form_sends', now);
	// Sin el corte de `send_at`: le admin elige esta orden (también una que compró después).
	const items = await pendingFormItems(db, { form, due: now + 1, eventTitle }, now, orderId);
	if (!items.length) return (await linkOrder(db, form, orderId)) ? 'already' : 'invalid';
	const defaults = await getFormDefaults(db);
	const r = await sendFormItems({ db, origin, fetch, now, limit: 1, items, defaults });
	if (r.stopped) return 'stopped';
	return r.sent ? 'sent' : r.failed ? 'failed' : 'already';
}

/**
 * ¿La orden es una de las que reciben el link de este formulario (compra confirmada del evento,
 * con mail)? Las mismas condiciones que el cron, sin mirar si ya se mandó.
 *
 * @param {D1Database} db
 * @param {Form} form
 * @param {string} orderId
 */
export async function linkOrder(db, form, orderId) {
	const r = await db
		.prepare(
			`SELECT 1 FROM orders o WHERE o.id = ?1 AND o.event_slug = ?2 AND ${REMINDER_ORDER_SQL}
			AND o.buyer_email != ''`
		)
		.bind(orderId, form.eventSlug)
		.first();
	return r != null;
}

/**
 * «Copiar link» de una orden que todavía no recibió el mail: anota su envío como pendiente
 * (`retry`, sin intentos gastados) para que el link sirva ya (el link personal sirve si su orden
 * tiene fila en `form_sends`, store.js). El mail sigue pendiente: lo manda el cron (si el
 * formulario está pedido) o «Mandar ahora». `false` si la orden no es de las que lo reciben.
 *
 * @param {D1Database} db
 * @param {Form} form
 * @param {string} orderId
 * @param {number} [now]
 */
export async function registerCopiedLink(db, form, orderId, now = Date.now()) {
	if (!form.eventSlug || form.access !== 'ticket' || form.kind === 'template') return false;
	if (!(await linkOrder(db, form, orderId))) return false;
	await db
		.prepare(
			`INSERT INTO form_sends (order_id, form_id, sent_at, status, attempts)
			VALUES (?1, ?2, ?3, 'retry', 0) ON CONFLICT (order_id, form_id) DO NOTHING`
		)
		.bind(orderId, form.id, now)
		.run();
	return true;
}

/** @param {number} n */
const people = (n) => (n === 1 ? '1 persona' : `${n} personas`);

/**
 * Qué pasó con la primera tanda de «Mandar el link a quienes tienen entrada».
 *
 * @param {import('$lib/server/tickets/sendState.js').BatchResult} r
 */
export function formSendMessage(r) {
	if (!r.sent && !r.failed && !r.remaining && !r.stopped) {
		return 'No había a quién mandarle (todes ya lo tenían o todavía no hay compras).';
	}
	const parts = [];
	if (r.sent || r.failed) parts.push(`Link enviado a ${people(r.sent)}.`);
	if (r.failed) parts.push(`No se pudo mandar a ${people(r.failed)}: se reintenta solo.`);
	if (r.stopped) {
		parts.push('Resend pidió esperar: lo que falta sale solo en las próximas vueltas del cron.');
	} else if (r.remaining) {
		parts.push(
			`Faltan ${people(r.remaining)}: siguen solas en las próximas vueltas del cron (cada 15 minutos).`
		);
	}
	return parts.join(' ');
}
