/**
 * «Pasar la entrada» a otra persona (Ventas › Órdenes, solo admins; docs/tickets.md, «Pasar una
 * entrada»; gorrite, Mesa 29/11, opción A).
 *
 * - Solo una entrada ya emitida de una compra aprobada, que todavía no entró.
 * - En una sola tanda (`passTicket`): la entrada queda a nombre de la persona nueva (nombre,
 *   pronombres y su mail en `tickets.holder_email`, migración 0088), con token y código nuevos (el
 *   QR, el link y el código de antes dejan de andar en la puerta y en la página de la entrada) y
 *   `link_version + 1` (el link de los formularios de antes de esa entrada deja de andar:
 *   formularios/invite.js). Se borran las respuestas de esa entrada a las preguntas de inscripción
 *   (eran de la persona de antes: las contesta la nueva) y la marca de «ya respondió» de los
 *   formularios de esa entrada (así la persona nueva puede responder con su link). Queda en el
 *   historial de la compra (`order_edits`, con la marca `pass.<n>`) y no se deshace
 *   (`undoOrderEdit`): para volver atrás, se pasa de nuevo.
 * - Las respuestas que son de esa entrada: las de «una vez por entrada» de esa entrada y, en una
 *   compra de una sola entrada, también las de «una vez por compra» (ahí la compra es de esa
 *   persona). Son las mismas que la persona nueva contesta en `/entradas/t/<token>/preguntas`
 *   (`passAnswerSlots`), que solo abre para una entrada pasada.
 * - Después (`passLinks` y `sendPassEmail` en index.js) le sale el mail en el momento, con la
 *   entrada, el link a sus preguntas (si el evento tiene) y su link a cada formulario «quienes
 *   tenían entrada» del evento que ya les salió a quienes compraron (`form_sends` de la orden),
 *   abierto, con el interruptor `formularios` prendido.
 * - Quien compró deja de ver esa entrada en sus mails y páginas (`buyerTickets` en orders.js).
 */
import { formulariosEnabled } from '$lib/server/flags.js';
import { inviteSigner, inviteUrl } from '$lib/server/formularios/invite.js';
import {
	answersUpsert,
	applyAnswerChanges,
	readEditState,
	recordStatement
} from '$lib/server/admin/orderEdits.js';
import { PASS_QUESTIONS_LABEL } from './email.js';
import { getOrderTickets, newTicketCode, newToken } from './orders.js';
import {
	answerFormValue,
	answerKindTag,
	answerTicketLabel,
	fieldAppliesTo,
	fieldInputName,
	validateAnswer
} from '$lib/utils/signupFields.js';
import {
	checkName,
	checkPronouns,
	cleanText,
	normalizeBuyerEmail
} from '$lib/utils/ticketBuyer.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./orders.js').Order} Order */
/** @typedef {import('./orders.js').Ticket} Ticket */
/** @typedef {import('$lib/utils/signupFields.js').SignupField} SignupField */
/** @typedef {import('$lib/utils/signupFields.js').Answer} Answer */
/** @typedef {import('$lib/server/admin/orderEdits.js').Change} Change */

/**
 * Lo que mandó el formulario de «Pasar la entrada». `index`: la entrada, desde 0 (como `holder.<n>`
 * de «Editar»).
 * @typedef {{ orderId: string, index: number, name: string, pronouns: string, email: string }} PassInput
 */

/**
 * @param {FormData} form
 * @returns {PassInput}
 */
export function readPassInput(form) {
	/** @param {string} name @param {number} max */
	const str = (name, max) => {
		const v = form.get(name);
		return typeof v === 'string' ? v.slice(0, max) : '';
	};
	const index = Number(form.get('ticket'));
	return {
		orderId: str('order', 64),
		index: Number.isSafeInteger(index) && index >= 0 ? index : -1,
		name: str('name', 200),
		pronouns: str('pronouns', 100),
		email: str('email', 300)
	};
}

/**
 * Los datos de la persona nueva, con las reglas de la compra (nombre, pronombres y mail
 * obligatorios). Los errores van por el `name` del campo.
 *
 * @param {PassInput} input
 * @returns {{ ok: true, values: { name: string, pronouns: string, email: string } }
 *   | { ok: false, errors: Record<string, string> }}
 */
export function validatePassInput(input) {
	/** @type {Record<string, string>} */
	const errors = {};
	const name = checkName(input.name, 'Poné un nombre (entre 2 y 80 letras).');
	if (name.error) errors.name = name.error;
	const pronouns = checkPronouns(input.pronouns, 'Poné los pronombres de esta persona.');
	if (pronouns.error) errors.pronouns = pronouns.error;
	const email = normalizeBuyerEmail(input.email);
	if (!email) errors.email = 'Revisá el mail: no parece un mail.';
	if (Object.keys(errors).length || !email) return { ok: false, errors };
	return {
		ok: true,
		values: { name: name.value ?? '', pronouns: pronouns.value ?? '', email }
	};
}

/**
 * Las preguntas que son de la entrada `index` de una compra: las de «una vez por entrada» y, si la
 * compra es de una sola entrada, las de «una vez por compra». `slot`: el de `fieldInputName` (el
 * índice de la entrada, o `null`); `ticket`: el de `order_answers` (desde 1, o nada).
 *
 * @template {Pick<SignupField, 'perTicket' | 'ticketTypes'>} F
 * @param {readonly F[]} fields
 * @param {Pick<Order, 'ticket_type' | 'quantity'>} order
 * @param {number} index
 * @returns {{ field: F, slot: number | null, ticket: number | undefined }[]}
 */
export function passAnswerSlots(fields, order, index) {
	/** @type {{ field: F, slot: number | null, ticket: number | undefined }[]} */
	const out = [];
	for (const f of fields) {
		if (!fieldAppliesTo(f, order.ticket_type)) continue;
		if (f.perTicket) out.push({ field: f, slot: index, ticket: index + 1 });
		else if (order.quantity === 1) out.push({ field: f, slot: null, ticket: undefined });
	}
	return out;
}

/** Cómo se llama una pregunta en el historial (su etiqueta corta, si tiene; como `diffEdit`). */
const shortLabel = (/** @type {SignupField} */ f) =>
	String(/** @type {{ shortLabel?: string }} */ (f).shortLabel || f.label);

/**
 * La clave de un dato de `order_edits` para una respuesta (como `diffEdit`).
 * @param {number} id
 * @param {number | undefined} ticket
 */
const answerChangeKey = (id, ticket) => (ticket ? `answer.${id}.${ticket}` : `answer.${id}`);

/**
 * Pasa la entrada `index` de la compra a otra persona (ver arriba). No manda nada: el mail lo
 * manda quien llama, con la entrada que devuelve (ya con el token nuevo).
 *
 * @param {D1Database} db
 * @param {{ order: Order, index: number, values: { name: string, pronouns: string, email: string },
 *   fields: readonly SignupField[], by: string, now?: number }} input
 * @returns {Promise<{ ok: true, ticket: Ticket, editId: number, changes: Change[] }
 *   | { ok: false, status: number, message: string }>}
 */
export async function passTicket(db, { order, index, values, fields, by, now = Date.now() }) {
	if (order.status !== 'approved') {
		return { ok: false, status: 409, message: 'Solo se pasan entradas de compras confirmadas.' };
	}
	const [tickets, state] = await Promise.all([
		getOrderTickets(db, order.id),
		readEditState(db, order)
	]);
	const ticket = tickets[index];
	if (!ticket) return { ok: false, status: 404, message: 'No encontramos esa entrada.' };
	if (ticket.checked_in_at) {
		return { ok: false, status: 409, message: 'Esa entrada ya ingresó: no se puede pasar.' };
	}
	const n = index + 1;
	const label = answerTicketLabel(n);
	const current = state.holders[index] ?? { name: '', pronouns: '', email: '' };

	/** @type {Change[]} */
	const changes = [];
	if (cleanText(values.name) !== cleanText(current.name)) {
		changes.push({
			key: `holder.${index}.name`,
			label: `${label}: nombre`,
			before: current.name,
			after: values.name
		});
	}
	if (cleanText(values.pronouns) !== cleanText(current.pronouns)) {
		changes.push({
			key: `holder.${index}.pronouns`,
			label: `${label}: pronombres`,
			before: current.pronouns,
			after: values.pronouns
		});
	}
	if (values.email.toLowerCase() !== (current.email ?? '').trim().toLowerCase()) {
		changes.push({
			key: `holder.${index}.email`,
			label: `${label}: mail`,
			before: current.email ?? '',
			after: values.email
		});
	}
	// Las respuestas de esa entrada eran de la persona de antes: se borran.
	/** @type {Change[]} */
	const cleared = [];
	for (const { field, ticket: t } of passAnswerSlots(fields, order, index)) {
		const found = state.answers.find((a) => a.id === field.id && (a.ticket ?? undefined) === t);
		if (!found?.value) continue;
		cleared.push({
			key: answerChangeKey(field.id, t),
			label: t ? `${answerTicketLabel(t)}: ${shortLabel(field)}` : shortLabel(field),
			question: found.label || field.label,
			before: found.value,
			after: '',
			...answerKindTag(field.kind)
		});
	}
	changes.push(...cleared, {
		key: `pass.${index}`,
		label: `${label}: se pasó a otra persona (QR nuevo)`,
		before: '',
		after: ''
	});

	const token = newToken();
	/** Que la entrada ya tenga el token nuevo: lo demás de la tanda solo pasa si el UPDATE pasó. */
	const guard = (/** @type {number} */ at) => ({
		sql: `EXISTS (SELECT 1 FROM tickets WHERE id = ?${at} AND token = ?${at + 1})`,
		args: [ticket.id, token]
	});
	const statements = [
		db
			.prepare(
				`UPDATE tickets SET holder_name = ?3, holder_pronouns = ?4, holder_email = ?5, token = ?6,
					code = (
						SELECT c.column1 FROM (VALUES (?7), (?8), (?9)) c
						WHERE c.column1 NOT IN (
							SELECT code FROM tickets WHERE event_slug = ?10 AND code IS NOT NULL
						) LIMIT 1
					),
					last_seen_at = NULL, link_version = link_version + 1
				WHERE id = ?1 AND order_id = ?2 AND token = ?11 AND checked_in_at IS NULL
					AND (SELECT status FROM orders WHERE id = ?2) = 'approved'`
			)
			.bind(
				ticket.id,
				order.id,
				values.name,
				values.pronouns || null,
				values.email,
				token,
				newTicketCode(),
				newTicketCode(),
				newTicketCode(),
				order.event_slug,
				ticket.token
			)
	];
	if (cleared.length) {
		statements.push(answersUpsert(db, order, applyAnswerChanges(state.answers, cleared), guard(4)));
	}
	// El link de los formularios de esa entrada vuelve a «sin responder» (el de antes ya no anda).
	statements.push(
		index === 0
			? db
					.prepare(
						`UPDATE form_sends SET used = 0 WHERE order_id = ?1 AND used = 1
						AND ${guard(2).sql}`
					)
					.bind(order.id, ...guard(2).args)
			: db
					.prepare(
						`DELETE FROM form_ticket_uses WHERE order_id = ?1 AND ticket = ?2 AND ${guard(3).sql}`
					)
					.bind(order.id, n, ...guard(3).args),
		recordStatement(db, order, changes, { by, now, when: guard(7) })
	);
	const results = await db.batch(statements);
	if (!results[0].meta.changes) {
		return {
			ok: false,
			status: 409,
			message: 'Esa entrada cambió recién (ingresó o ya se pasó). Volvé a cargar la página.'
		};
	}
	const editId = Number(/** @type {any} */ (results.at(-1))?.results?.[0]?.id ?? 0);
	const fresh = (await getOrderTickets(db, order.id)).find((t) => t.id === ticket.id);
	if (!fresh) return { ok: false, status: 404, message: 'No encontramos esa entrada.' };
	return { ok: true, ticket: fresh, editId, changes };
}

/**
 * Los links de «Antes del evento» del mail de una entrada pasada: sus preguntas de inscripción (si
 * el evento tiene para esa entrada) y su link a cada formulario «quienes tenían entrada» del
 * evento, abierto, que ya le salió a esta compra (`form_sends`), solo con el interruptor
 * `formularios` prendido. El link del formulario es el de la versión nueva de la entrada.
 *
 * @param {D1Database} db
 * @param {{ order: Order, ticket: Ticket, index: number,
 *   fields: readonly Pick<SignupField, 'perTicket' | 'ticketTypes'>[], origin: string,
 *   platform: App.Platform | undefined }} input
 * @returns {Promise<{ label: string, href: string }[]>}
 */
export async function passLinks(db, { order, ticket, index, fields, origin, platform }) {
	/** @type {{ label: string, href: string }[]} */
	const links = [];
	if (passAnswerSlots(fields, order, index).length) {
		links.push({
			label: PASS_QUESTIONS_LABEL,
			href: `${origin}/entradas/t/${ticket.token}/preguntas`
		});
	}
	if (!(await formulariosEnabled(platform))) return links;
	const { results } = await db
		.prepare(
			`SELECT f.id, f.kind, f.slug, f.event_slug, f.title FROM forms f
			JOIN form_sends s ON s.form_id = f.id AND s.order_id = ?1
			WHERE f.event_slug = ?2 AND f.access = 'ticket' AND f.open = 1 AND f.deleted_at IS NULL
			ORDER BY f.id`
		)
		.bind(order.id, order.event_slug)
		.all();
	if (!results.length) return links;
	const sign = await inviteSigner(db);
	for (const f of results) {
		const key = await sign(Number(f.id), order.id, index + 1, Number(ticket.link_version ?? 0));
		links.push({
			label: String(f.title),
			href: inviteUrl(
				origin,
				{ kind: String(f.kind), slug: String(f.slug), eventSlug: String(f.event_slug) },
				key
			)
		});
	}
	return links;
}

/**
 * La entrada pasada de un token, para su página de preguntas: la entrada, la compra (aprobada) y en
 * qué lugar está la entrada en la compra. `null` si no es una entrada pasada de una compra aprobada
 * (la página da 404: las entradas de quien compró se contestan al comprar).
 *
 * @param {D1Database} db
 * @param {(Ticket & { order_status: string }) | null} ticket la de `getTicketByToken`
 * @param {Order | null} order
 * @returns {Promise<{ ticket: Ticket, order: Order, index: number } | null>}
 */
export async function passedTicket(db, ticket, order) {
	if (!ticket || !order || ticket.order_status !== 'approved' || order.status !== 'approved')
		return null;
	if (!ticket.holder_email || !Number(ticket.link_version)) return null;
	const index = (await getOrderTickets(db, order.id)).findIndex((t) => t.id === ticket.id);
	return index < 0 ? null : { ticket, order, index };
}

/**
 * Lo que va en cada campo de la página de preguntas (lo guardado, como lo arranca «Editar»).
 *
 * @param {readonly SignupField[]} fields
 * @param {Order} order
 * @param {number} index
 * @param {readonly Answer[]} answers
 * @returns {Record<string, string | string[]>}
 */
export function passFormValues(fields, order, index, answers) {
	/** @type {Record<string, string | string[]>} */
	const values = {};
	for (const { field, slot, ticket } of passAnswerSlots(fields, order, index)) {
		const stored = answers.find(
			(a) => a.id === field.id && (a.ticket ?? undefined) === ticket
		)?.value;
		values[fieldInputName(field.id, slot)] = answerFormValue(field, stored);
	}
	return values;
}

/**
 * Guarda lo que contestó la persona a la que le pasaron la entrada: solo las preguntas de esa
 * entrada (`passAnswerSlots`), cada una validada como en la compra (`validateAnswer`). Las demás
 * respuestas de la compra no se tocan.
 *
 * @param {D1Database} db
 * @param {{ order: Order, index: number, fields: readonly SignupField[], form: FormData,
 *   answers: readonly Answer[] }} input `answers`: las guardadas hoy
 * @returns {Promise<{ ok: true } | { ok: false, errors: Record<string, string>,
 *   values: Record<string, string | string[]> }>}
 */
export async function saveTicketAnswers(db, { order, index, fields, form, answers }) {
	/** @type {Record<string, string>} */
	const errors = {};
	/** @type {Record<string, string | string[]>} */
	const values = {};
	/** @type {Change[]} */
	const changes = [];
	for (const { field, slot, ticket } of passAnswerSlots(fields, order, index)) {
		const name = fieldInputName(field.id, slot);
		/** @type {string | string[] | undefined} */
		let raw;
		if (field.kind === 'multi') {
			raw = form
				.getAll(name)
				.filter((v) => typeof v === 'string')
				.slice(0, 50)
				.map((v) => String(v).slice(0, 200));
		} else {
			const v = form.get(name);
			raw = typeof v === 'string' ? v.slice(0, 2000) : undefined;
		}
		if (raw !== undefined) values[name] = raw;
		const r = validateAnswer(field, raw);
		if ('error' in r) {
			errors[name] = r.error;
			continue;
		}
		const stored = answers.find((a) => a.id === field.id && (a.ticket ?? undefined) === ticket);
		const after = r.value ?? '';
		if (after === (stored?.value ?? '')) continue;
		changes.push({
			key: answerChangeKey(field.id, ticket),
			label: field.label,
			question: field.label,
			before: stored?.value ?? '',
			after,
			...answerKindTag(field.kind)
		});
	}
	if (Object.keys(errors).length) return { ok: false, errors, values };
	if (changes.length) await answersUpsert(db, order, applyAnswerChanges(answers, changes)).run();
	return { ok: true };
}
