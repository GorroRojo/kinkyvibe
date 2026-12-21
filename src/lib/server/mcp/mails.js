/**
 * `mails` (lectura) del conector de Claude (docs/conector-claude.md): qué se le mandó por mail a
 * la gente de un evento y cuándo. gorrite, 28/11: una sesión no encontraba el aviso que había
 * mandado a les compradores para usarlo de base de la presentación del evento.
 *
 * - **Avisos** (Mails › Mandar un aviso, `event_mail_sends`): cuándo, quién, el asunto y el texto
 *   tal como se escribieron, a quiénes y cuántos salieron o fallaron.
 * - **Lo demás** (recordatorios, links de formularios, link de la transmisión, cambio de fecha y
 *   lista de espera): por tanda, cuántos salieron, fallaron o faltan, y cuándo; con el texto de la
 *   plantilla de hoy (con las variables sin llenar: pudo cambiar después del envío).
 * - De cada formulario «quienes tenían entrada», además, si está programado (para cuándo) o ya se
 *   pidió (cuándo y a cuántas compras les falta), también antes de la primera tanda (el conector
 *   lo puede mandar: ./mandarFormulario.js).
 * - Nunca los mails de las personas, ni nada por persona: solo cantidades.
 */
import { eventHref } from '$lib/admin/nav.js';
import { listBuyerMails } from '$lib/server/tickets/buyerMail.js';
import { describeReminder } from '$lib/server/tickets/reminders.js';
import { resolveTemplate } from '$lib/server/tickets/templates.js';
import { mergeTemplates, templateDef } from '$lib/utils/emailTemplates.js';
import { mailTexts } from '$lib/server/formularios/email.js';
import { getFormDefaults } from '$lib/server/formularios/defaults.js';
import { pendingFormCount } from '$lib/server/formularios/send.js';
import { getForm } from '$lib/server/formularios/store.js';
import { argDeadline } from '$lib/utils/dates.js';
import { ToolInputError, resolveEvent } from './tools.js';
import { hasBuyerEmailSql, unsentEmailSql } from '$lib/server/tickets/mailAddress.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */
/** @typedef {import('$lib/utils/emailTemplates.js').TemplateId} TemplateId */

/** @param {unknown} t */
const iso = (t) => (typeof t === 'number' && t > 0 ? new Date(t).toISOString() : null);

/** Las cuentas de una tanda (las columnas que devuelve {@link COUNTS}). @param {any} r */
function counts(r) {
	return {
		enviados: Number(r.sent ?? 0),
		fallaron: Number(r.failed ?? 0),
		pendientes: Number(r.pending ?? 0),
		primer_envio: iso(r.first),
		ultimo_envio: iso(r.last)
	};
}

/** Columnas de cuentas para las tablas `*_sends` (status y sent_at). @param {string} t */
const COUNTS = (t) => `SUM(${t}.status = 'sent') AS sent, SUM(${t}.status = 'failed') AS failed,
	SUM(${t}.status NOT IN ('sent', 'failed')) AS pending,
	MIN(${t}.sent_at) AS first, MAX(${t}.sent_at) AS last`;

/**
 * «48 horas antes», «el mismo día a las 9:00»… desde el id de un recordatorio (`h48`,
 * `d0-0900`, con `@parte` si el evento tiene partes). El id tal cual si no se entiende.
 * @param {string} id
 */
export function reminderLabel(id) {
	const [base, part] = id.split('@');
	let m = /^h(\d+)$/.exec(base);
	/** @type {string | null} */
	let label = null;
	if (m) label = describeReminder({ kind: 'hours_before', hours: Number(m[1]), enabled: true });
	m = /^d(\d+)-(\d\d)(\d\d)$/.exec(base);
	if (m) {
		label = describeReminder({
			kind: 'day_at',
			days: Number(m[1]),
			time: `${m[2]}:${m[3]}`,
			enabled: true
		});
	}
	return label ? (part ? `${label} (parte ${part})` : label) : id;
}

/**
 * El asunto, el título y el texto con los que sale hoy un mail de plantilla para el evento: lo
 * del evento → la general → el texto del código.
 * @param {ToolContext} ctx
 * @param {string} slug
 * @param {TemplateId} id
 */
async function templateNow(ctx, slug, id) {
	const saved = await resolveTemplate(ctx.db, slug, id).catch(() => null);
	const t = mergeTemplates(saved, templateDef(id)?.defaults ?? null) ?? {};
	return { asunto: t.subject ?? '', titulo: t.heading ?? '', texto: t.body ?? '' };
}

/**
 * @param {ToolContext} ctx
 * @param {string} sql
 * @param {unknown[]} binds
 */
async function rows(ctx, sql, binds) {
	const { results } = await ctx.db
		.prepare(sql)
		.bind(...binds)
		.all();
	return /** @type {any[]} */ (results);
}

/** @param {ToolContext} ctx @param {string} slug */
async function reminders(ctx, slug) {
	const list = await rows(
		ctx,
		`SELECT r.reminder_id AS id, ${COUNTS('r')} FROM reminder_sends r
		JOIN orders o ON o.id = r.order_id WHERE o.event_slug = ?1
		GROUP BY r.reminder_id ORDER BY first`,
		[slug]
	);
	if (!list.length) return null;
	return {
		plantilla: await templateNow(ctx, slug, 'reminder'),
		tandas: list.map((r) => ({ cuando: reminderLabel(String(r.id)), ...counts(r) }))
	};
}

/**
 * El mail con las entradas de las compras aprobadas (gorrite, 8/12): cuántas, cuántos salieron,
 * cuántas no tienen a quién mandárselo (una venta en la puerta sin mail; no es un mail que falló),
 * en cuántas no se pidió mandarlo,
 * cuántos no salieron todavía y lo que avisó Resend (rebotó, spam). A quién, en `ventas`.
 * @param {ToolContext} ctx @param {string} slug
 */
async function ticketMails(ctx, slug) {
	const [r] = await rows(
		ctx,
		`SELECT COUNT(*) AS approved,
			SUM(email_sent_at IS NOT NULL AND email_problem IS NULL) AS sent,
			SUM(email_sent_at IS NULL AND NOT (${hasBuyerEmailSql()})) AS no_address,
			SUM(email_sent_at IS NULL AND email_skipped_at IS NOT NULL
				AND ${hasBuyerEmailSql()}) AS skipped,
			SUM(${unsentEmailSql()}) AS unsent,
			SUM(email_sent_at IS NOT NULL AND email_problem IN ('bounced', 'suppressed')) AS bounced,
			SUM(email_sent_at IS NOT NULL AND email_problem = 'complained') AS complained,
			MIN(email_sent_at) AS first, MAX(email_sent_at) AS last
		FROM orders WHERE event_slug = ?1 AND status = 'approved'`,
		[slug]
	);
	const n = (/** @type {unknown} */ v) => Number(v ?? 0);
	if (!n(r?.approved)) return null;
	return {
		compras_aprobadas: n(r.approved),
		enviados: n(r.sent),
		sin_mail: n(r.no_address),
		no_pedidos: n(r.skipped),
		no_salieron: n(r.unsent),
		rebotaron: n(r.bounced),
		marcados_como_spam: n(r.complained),
		primero: iso(r.first),
		ultimo: iso(r.last),
		nota: '`sin_mail`: compras sin dirección (como una venta en la puerta sin mail), no hay a quién mandárselo. `no_pedidos`: tienen mail, pero al cargar la venta (a mano o en la puerta) no se tildó mandarlo, o el link de la puerta no lo mandó; no sale solo. `no_salieron`: tienen mail y no salió; se reintenta solo durante 48 h y después se reenvía desde Ventas › Órdenes. Cuál es cuál, en `ventas` (`mail` de cada orden).'
	};
}

/** @param {ToolContext} ctx @param {string} slug */
async function streamLinks(ctx, slug) {
	const list = await rows(
		ctx,
		`SELECT ${COUNTS('s')} FROM stream_link_sends s
		JOIN orders o ON o.id = s.order_id WHERE o.event_slug = ?1
		GROUP BY s.link_hash ORDER BY first`,
		[slug]
	);
	if (!list.length) return null;
	return {
		plantilla: await templateNow(ctx, slug, 'stream'),
		// Una tanda por link cargado (si se cambió el link, se mandó de nuevo).
		tandas: list.map((r, i) => ({ link: i + 1, ...counts(r) }))
	};
}

/** @param {ToolContext} ctx @param {string} slug */
async function dateChange(ctx, slug) {
	const [change] = await rows(ctx, 'SELECT * FROM event_date_changes WHERE event_slug = ?1', [
		slug
	]);
	if (!change) return null;
	const list = await rows(
		ctx,
		`SELECT d.version, ${COUNTS('d')} FROM date_change_sends d
		JOIN orders o ON o.id = d.order_id WHERE o.event_slug = ?1
		GROUP BY d.version ORDER BY first`,
		[slug]
	);
	return {
		ultimo_cambio: {
			cuando: iso(change.changed_at),
			quien: change.changed_by,
			antes: { inicio: change.old_start, fin: change.old_end },
			ahora: { inicio: change.new_start, fin: change.new_end },
			aviso_pedido: change.send_requested_at
				? { cuando: iso(change.send_requested_at), quien: change.send_requested_by }
				: null,
			aviso_terminado: iso(change.send_done_at),
			descartado: iso(change.dismissed_at)
		},
		plantilla: await templateNow(ctx, slug, 'date_change'),
		tandas: list.map((r) => ({
			del_cambio_de: iso(r.version),
			es_del_ultimo_cambio: Number(r.version) === Number(change.version),
			...counts(r)
		}))
	};
}

/** Cada tipo de mail de la lista de espera y su plantilla. */
const WAITLIST_KINDS = /** @type {const} */ ({
	offer: { que: 'oferta de un lugar', plantilla: 'waitlist_offer' },
	reminder: { que: 'recordatorio de la oferta', plantilla: 'waitlist_reminder' },
	expired: { que: 'la oferta venció', plantilla: 'waitlist_expired' },
	closed: { que: 'la lista se cerró', plantilla: 'waitlist_closed' }
});

/** @param {ToolContext} ctx @param {string} slug */
async function waitlist(ctx, slug) {
	const list = await rows(
		ctx,
		`SELECT w.kind, ${COUNTS('w')} FROM waitlist_sends w
		JOIN waitlist_entries e ON e.id = w.entry_id WHERE e.event_slug = ?1
		GROUP BY w.kind ORDER BY first`,
		[slug]
	);
	if (!list.length) return null;
	return Promise.all(
		list.map(async (r) => {
			const k = WAITLIST_KINDS[/** @type {keyof typeof WAITLIST_KINDS} */ (r.kind)];
			return {
				que: k?.que ?? String(r.kind),
				...counts(r),
				...(k ? { plantilla: await templateNow(ctx, slug, k.plantilla) } : {})
			};
		})
	);
}

/**
 * El envío pedido de un formulario «quienes tenían entrada» (`send_at`): para cuándo está
 * programado o, si ya llegó la hora, cuándo se pidió y a cuántas compras les falta.
 * @param {ToolContext} ctx
 * @param {number} id
 * @param {number} sendAt
 */
async function formSendState(ctx, id, sendAt) {
	if (sendAt > ctx.now)
		return {
			programado_para: iso(sendAt),
			programado_para_texto: `${argDeadline(sendAt)} (hora de Buenos Aires)`
		};
	const form = await getForm(ctx.db, id);
	return {
		pedido: iso(sendAt),
		faltan: form ? await pendingFormCount(ctx.db, form, { due: sendAt, now: ctx.now }) : 0
	};
}

/** @param {ToolContext} ctx @param {string} slug */
async function formLinks(ctx, slug) {
	const sent = await rows(
		ctx,
		`SELECT f.id, f.slug, f.title, f.kind, f.mail_subject, f.mail_body, f.send_at, ${COUNTS('s')}
		FROM form_sends s JOIN orders o ON o.id = s.order_id JOIN forms f ON f.id = s.form_id
		WHERE o.event_slug = ?1 GROUP BY s.form_id ORDER BY first`,
		[slug]
	);
	// Los pedidos o programados que todavía no mandaron nada.
	const asked = await rows(
		ctx,
		`SELECT f.id, f.slug, f.title, f.kind, f.mail_subject, f.mail_body, f.send_at FROM forms f
		WHERE f.event_slug = ?1 AND f.kind = 'form' AND f.access = 'ticket' AND f.deleted_at IS NULL
			AND f.send_at IS NOT NULL ORDER BY f.send_at`,
		[slug]
	);
	const list = [...sent, ...asked.filter((a) => !sent.some((r) => Number(r.id) === Number(a.id)))];
	if (!list.length) return null;
	const defaults = await getFormDefaults(ctx.db).catch(() => null);
	return Promise.all(
		list.map(async (r) => {
			const t = mailTexts(
				{ kind: String(r.kind), mailSubject: r.mail_subject, mailBody: r.mail_body },
				defaults
			);
			return {
				formulario: { slug: r.slug, titulo: r.title, es_encuesta: r.kind === 'survey' },
				...counts(r),
				...(r.send_at != null && r.kind === 'form'
					? { envio: await formSendState(ctx, Number(r.id), Number(r.send_at)) }
					: {}),
				plantilla: { asunto: t.subject, texto: t.body }
			};
		})
	);
}

/**
 * Una parte que no se pudo leer no tira abajo las demás (una migración sin aplicar, por ejemplo).
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T | { error: string }>}
 */
async function safe(fn) {
	try {
		return await fn();
	} catch {
		return { error: 'No se pudo leer esta parte.' };
	}
}

export const MAILS_TOOL = {
	definition: {
		name: 'mails',
		title: 'Mails de un evento',
		description:
			'Qué se le mandó por mail a la gente de un evento y cuándo. `avisos`: los de Mails › ' +
			'Mandar un aviso, más nuevos primero, con cuándo, quién, el asunto y el texto tal como se ' +
			'escribieron (el mail suma «Hola <nombre>:», el evento y su fecha), a quiénes, y cuántos ' +
			'salieron y fallaron. `automaticos`: el mail con las entradas (cuántas compras aprobadas, cuántos ' +
			'salieron, cuántas no tienen mail, cuántos no salieron, rebotaron o los marcaron como spam; cuál ' +
			'es cuál, en `ventas`), recordatorios, link de la transmisión, cambio de fecha y lista de espera, por tanda (cuántos salieron, fallaron o ' +
			'faltan, el primero y el último), con el texto de su plantilla de hoy (las variables ' +
			'{{así}} sin llenar; pudo cambiar después del envío). Nunca a quién le llegó cada uno. El ' +
			'evento va por slug o nombre.',
		inputSchema: {
			type: 'object',
			properties: {
				evento: { type: 'string', description: 'El slug o el nombre del evento.' },
				limite: {
					type: 'integer',
					minimum: 1,
					maximum: 100,
					default: 20,
					description: 'Cuántos avisos listar.'
				}
			},
			required: ['evento'],
			additionalProperties: false
		}
	},
	/**
	 * @param {ToolContext} ctx
	 * @param {Record<string, unknown>} args
	 * @returns {Promise<ToolOutput>}
	 */
	async run(ctx, args) {
		const query = typeof args.evento === 'string' ? args.evento.trim().slice(0, 200) : '';
		if (!query) throw new ToolInputError('Falta `evento`.');
		const limite =
			typeof args.limite === 'number' && Number.isFinite(args.limite)
				? Math.min(100, Math.max(1, Math.floor(args.limite)))
				: 20;
		const r = await resolveEvent(query);
		if (!r.event) {
			return {
				result: {
					encontrado: false,
					mensaje: r.options?.length
						? 'Hay varios eventos que coinciden: volvé a pedir con el slug.'
						: 'No encontré ningún evento con ese nombre.',
					opciones: r.options ?? []
				},
				log: {
					summary: `Claude: buscó los mails de «${query}» (sin un evento)`,
					detail: { query }
				}
			};
		}
		const { slug, title } = r.event;
		const [
			avisos,
			recordatorios,
			formularios,
			transmision,
			cambioDeFecha,
			listaDeEspera,
			entradas
		] = await Promise.all([
			safe(() => listBuyerMails(ctx.db, slug, { limit: limite })),
			safe(() => reminders(ctx, slug)),
			safe(() => formLinks(ctx, slug)),
			safe(() => streamLinks(ctx, slug)),
			safe(() => dateChange(ctx, slug)),
			safe(() => waitlist(ctx, slug)),
			safe(() => ticketMails(ctx, slug))
		]);
		return {
			result: {
				encontrado: true,
				slug,
				titulo: title,
				avisos: Array.isArray(avisos)
					? avisos.map((s) => ({
							cuando: iso(s.created_at),
							quien: s.created_by,
							asunto: s.subject,
							asunto_como_salio: s.subject.includes(title) ? s.subject : `${s.subject} · ${title}`,
							texto: s.body,
							a_quienes: 'quienes tienen una compra aprobada (un mail por persona)',
							enviados: Number(s.sent ?? 0),
							fallaron: Number(s.failed ?? 0),
							terminado: iso(s.finished_at) ?? 'todavía no (sigue en tandas)'
						}))
					: avisos,
				automaticos: {
					entradas,
					recordatorios,
					formularios,
					link_de_la_transmision: transmision,
					cambio_de_fecha: cambioDeFecha,
					lista_de_espera: listaDeEspera
				},
				panel: eventHref(slug, 'mail')
			},
			log: {
				summary: `Claude: miró los mails de «${title}»`,
				targetType: 'event',
				targetId: slug
			}
		};
	}
};
