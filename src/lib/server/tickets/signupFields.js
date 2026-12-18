/**
 * Preguntas de inscripción (B8): lecturas y escrituras en D1 (migración 0018). Las reglas de
 * forma (tipos, largos, opciones, validar respuestas) están en src/lib/utils/signupFields.js.
 *
 * - `signup_fields`: cada pregunta; `event_slug` NULL = general. Lo propio de cada tipo (ayuda,
 *   mínimo y máximo, extremos del puntaje) va en `settings` (JSON, migración 0084).
 * - `event_signup_general`: qué generales usa cada evento (y, en ese evento, a qué tipos de
 *   entrada aplica cada una: `ticket_types`, migración 0026).
 * - `order_answers`: las respuestas de cada orden (datos de quien compra: admins y, de su evento,
 *   les organizadores; ver src/lib/server/personas/organiza.js). Se
 *   escriben en la MISMA tanda que la orden (reserveOrder, `answersStatement`).
 *
 * Borrar una pregunta es suave (`deleted_at`, migración 0049; decisión 0033): todo lo de acá
 * saltea las borradas, lo que eligió cada evento queda guardado y «Recuperar» de Actividad la
 * vuelve a poner (src/lib/server/admin/deletions.js).
 *
 * Sin base, {@link eventSignupFields} devuelve `[]` y la compra queda como siempre (el
 * interruptor `personas_eventos` quedó prendido para siempre).
 */
import { logDBError } from '$lib/server/db';
import { parseQuestionSettings, questionSettings } from '$lib/utils/questions.js';
import {
	MAX_EVENT_FIELDS,
	MAX_GENERAL_FIELDS,
	fieldInputName,
	isFieldKind,
	parseOptions,
	parseStoredAnswers,
	parseTicketTypes
} from '$lib/utils/signupFields.js';
import { MAX_TICKETS_PER_FORM } from '$lib/utils/tickets.js';
import { fieldDeletionPath, softDeletionStatement } from '$lib/server/admin/deletions.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('@cloudflare/workers-types').D1PreparedStatement} D1PreparedStatement */
/** @typedef {import('$lib/utils/signupFields.js').SignupField} SignupField */
/** @typedef {import('$lib/utils/signupFields.js').Answer} Answer */
/** @typedef {SignupField & { eventSlug: string | null, position: number, updatedAt: number, updatedBy: string }} StoredField */

const BASE_COLUMNS =
	'f.id, f.event_slug, f.label, f.kind, f.required, f.options, f.position, f.updated_at, f.updated_by, f.per_ticket, f.short_label, f.settings, f.on_new_events';
/** Las de la pregunta, con sus propios tipos de entrada. */
const COLUMNS = `${BASE_COLUMNS}, f.ticket_types`;

/**
 * @param {Record<string, unknown>} r
 * @returns {StoredField}
 */
function rowToField(r) {
	/** @type {string[]} */
	let options = [];
	try {
		options = parseOptions(JSON.parse(String(r.options ?? '[]')));
	} catch {
		// JSON roto: sin opciones (la pregunta no se puede responder hasta que se arregle).
	}
	const kind = isFieldKind(r.kind) ? r.kind : 'text';
	return {
		id: Number(r.id),
		eventSlug: r.event_slug == null ? null : String(r.event_slug),
		label: String(r.label),
		...(r.short_label ? { shortLabel: String(r.short_label) } : {}),
		kind,
		...parseQuestionSettings(kind, r.settings ?? '{}'),
		required: Number(r.required) === 1,
		options,
		perTicket: Number(r.per_ticket) === 1,
		ticketTypes: parseTicketTypes(r.ticket_types ?? '[]'),
		// Una general que se elige sola en los eventos nuevos (migración 0097).
		...(r.event_slug == null && Number(r.on_new_events) === 1 ? { onNewEvents: true } : {}),
		position: Number(r.position ?? 0),
		updatedAt: Number(r.updated_at),
		updatedBy: String(r.updated_by ?? '')
	};
}

/**
 * Las preguntas generales.
 * @param {D1Database} db
 */
export async function listGeneralFields(db) {
	const { results } = await db
		.prepare(
			`SELECT ${COLUMNS} FROM signup_fields f WHERE f.event_slug IS NULL AND f.deleted_at IS NULL
			ORDER BY f.position, f.id`
		)
		.all();
	return results.map(rowToField);
}

/**
 * Las preguntas propias de un evento.
 * @param {D1Database} db
 * @param {string} slug
 */
export async function listOwnFields(db, slug) {
	const { results } = await db
		.prepare(
			`SELECT ${COLUMNS} FROM signup_fields f WHERE f.event_slug = ?1 AND f.deleted_at IS NULL
			ORDER BY f.position, f.id`
		)
		.bind(slug)
		.all();
	return results.map(rowToField);
}

/** Lo que eligió un evento, sin las generales borradas (quedan guardadas para cuando vuelvan). */
const CHOSEN = `FROM event_signup_general g
	JOIN signup_fields f ON f.id = g.field_id AND f.event_slug IS NULL AND f.deleted_at IS NULL
	WHERE g.event_slug = ?1 ORDER BY g.position, g.field_id`;

/**
 * Los ids de las generales que usa un evento.
 * @param {D1Database} db
 * @param {string} slug
 * @returns {Promise<number[]>}
 */
export async function chosenGeneralIds(db, slug) {
	const { results } = await db.prepare(`SELECT g.field_id ${CHOSEN}`).bind(slug).all();
	return results.map((r) => Number(r.field_id));
}

/**
 * Las generales que usa un evento, con los tipos de entrada a los que las acotó (`[]` = todos).
 * @param {D1Database} db
 * @param {string} slug
 * @returns {Promise<{ id: number, ticketTypes: string[] }[]>}
 */
export async function chosenGeneral(db, slug) {
	const { results } = await db
		.prepare(`SELECT g.field_id, g.ticket_types ${CHOSEN}`)
		.bind(slug)
		.all();
	return results.map((r) => ({
		id: Number(r.field_id),
		ticketTypes: parseTicketTypes(r.ticket_types ?? '[]')
	}));
}

/**
 * Todo lo que pregunta un evento al comprar, en orden: primero las generales que eligió,
 * después las propias. Sin mirar el interruptor (lo usa el panel). Los tipos de entrada de una
 * general son los que eligió el evento al usarla.
 *
 * @param {D1Database} db
 * @param {string} slug
 * @returns {Promise<StoredField[]>}
 */
export async function fieldsForEvent(db, slug) {
	const { results } = await db
		.prepare(
			`SELECT ${BASE_COLUMNS}, g.ticket_types, 0 AS grp, g.position AS ord FROM event_signup_general g
				JOIN signup_fields f ON f.id = g.field_id AND f.event_slug IS NULL
					AND f.deleted_at IS NULL
				WHERE g.event_slug = ?1
			UNION ALL
			SELECT ${COLUMNS}, 1 AS grp, f.position AS ord FROM signup_fields f
				WHERE f.event_slug = ?1 AND f.deleted_at IS NULL
			ORDER BY grp, ord, id`
		)
		.bind(slug)
		.all();
	return results.map(rowToField);
}

/**
 * Lo que pregunta el formulario de compra: `[]` sin base o si falla
 * (la compra sigue funcionando sin preguntas extra).
 *
 * @param {D1Database | null | undefined} db
 * @param {string} slug
 * @returns {Promise<SignupField[]>}
 */
export async function eventSignupFields(db, slug) {
	if (!db) return [];
	try {
		return (await fieldsForEvent(db, slug)).map(
			// Lo del panel (dónde va, quién la cambió, la etiqueta corta) no va al formulario de compra.
			({ eventSlug, position, updatedAt, updatedBy, shortLabel, onNewEvents, ...field }) => field
		);
	} catch (error) {
		logDBError('preguntas de inscripción', error);
		return [];
	}
}

/**
 * Las respuestas del formulario, por `name` (solo los campos de estas preguntas, recortadas).
 * Las de "una vez por entrada", una por entrada (hasta `quantity`, con el tope del formulario).
 * Las de «Varias opciones» repiten el `name` (una casilla por opción): llegan como lista.
 *
 * @param {FormData} form
 * @param {readonly SignupField[]} fields
 * @param {unknown} [quantity] lo que mandó el formulario
 * @returns {Record<string, string | string[]>}
 */
export function readAnswers(form, fields, quantity = 1) {
	const n = Math.min(Math.max(1, Math.trunc(Number(quantity)) || 1), MAX_TICKETS_PER_FORM);
	/** @type {Record<string, string | string[]>} */
	const out = {};
	for (const f of fields) {
		const names = f.perTicket
			? Array.from({ length: n }, (_, i) => fieldInputName(f.id, i))
			: [fieldInputName(f.id)];
		for (const name of names) {
			if (f.kind === 'multi') {
				const all = form.getAll(name).filter((v) => typeof v === 'string');
				if (all.length) out[name] = all.slice(0, 50).map((v) => String(v).slice(0, 200));
				continue;
			}
			const v = form.get(name);
			if (typeof v === 'string') out[name] = v.slice(0, 2000);
		}
	}
	return out;
}

/**
 * Crea una pregunta (general si `eventSlug` es null). Con tope por evento y de generales (las
 * borradas no cuentan; su lugar sí, así una que vuelve no se pisa con otra).
 *
 * @param {D1Database} db
 * @param {string | null} eventSlug
 * @param {Omit<SignupField, 'id'>} field ya validada (validateFieldDef y validateFieldScope)
 * @param {{ by: string, now?: number }} opts
 * @returns {Promise<{ ok: true, id: number } | { ok: false, message: string }>}
 */
export async function createField(db, eventSlug, field, { by, now = Date.now() }) {
	const max = eventSlug === null ? MAX_GENERAL_FIELDS : MAX_EVENT_FIELDS;
	const row = await db
		.prepare(
			`INSERT INTO signup_fields (event_slug, label, kind, required, options, position,
				created_at, updated_at, updated_by, per_ticket, ticket_types, short_label, settings,
				on_new_events)
			SELECT ?1, ?2, ?3, ?4, ?5,
				(SELECT COALESCE(MAX(position), -1) + 1 FROM signup_fields WHERE event_slug IS ?1),
				?6, ?6, ?7, ?9, ?10, ?11, ?12, ?13
			WHERE (SELECT COUNT(*) FROM signup_fields WHERE event_slug IS ?1 AND deleted_at IS NULL) < ?8
			RETURNING id`
		)
		.bind(
			eventSlug,
			field.label,
			field.kind,
			field.required ? 1 : 0,
			JSON.stringify(field.options),
			now,
			by,
			max,
			field.perTicket ? 1 : 0,
			JSON.stringify(eventSlug === null ? [] : (field.ticketTypes ?? [])),
			field.shortLabel || null,
			JSON.stringify(questionSettings(field)),
			eventSlug === null && field.onNewEvents ? 1 : 0
		)
		.first();
	if (!row) {
		return {
			ok: false,
			message:
				eventSlug === null
					? `Hasta ${MAX_GENERAL_FIELDS} preguntas generales.`
					: `Hasta ${MAX_EVENT_FIELDS} preguntas propias por evento.`
		};
	}
	return { ok: true, id: Number(row.id) };
}

/**
 * Edita una pregunta (de ese evento, o general con `eventSlug` null): texto, tipo, opciones,
 * obligatoria, lo propio del tipo y alcance. Las respuestas ya guardadas no cambian (tienen la pregunta copiada como
 * estaba al comprar). Devuelve el texto anterior, o `null` si no existe.
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {string | null} eventSlug
 * @param {Omit<SignupField, 'id'>} field ya validada (validateFieldDef y validateFieldScope)
 * @param {{ by: string, now?: number }} opts
 */
export async function updateField(db, id, eventSlug, field, { by, now = Date.now() }) {
	if (!Number.isSafeInteger(id) || id <= 0) return null;
	const before = await db
		.prepare(
			'SELECT label FROM signup_fields WHERE id = ?1 AND event_slug IS ?2 AND deleted_at IS NULL'
		)
		.bind(id, eventSlug)
		.first();
	if (!before) return null;
	const res = await db
		.prepare(
			`UPDATE signup_fields SET label = ?3, kind = ?4, required = ?5, options = ?6,
				per_ticket = ?7, ticket_types = ?8, updated_at = ?9, updated_by = ?10, short_label = ?11,
				settings = ?12, on_new_events = ?13
			WHERE id = ?1 AND event_slug IS ?2 AND deleted_at IS NULL`
		)
		.bind(
			id,
			eventSlug,
			field.label,
			field.kind,
			field.required ? 1 : 0,
			JSON.stringify(field.options),
			field.perTicket ? 1 : 0,
			JSON.stringify(eventSlug === null ? [] : (field.ticketTypes ?? [])),
			now,
			by,
			field.shortLabel || null,
			JSON.stringify(questionSettings(field)),
			eventSlug === null && field.onNewEvents ? 1 : 0
		)
		.run();
	return res.meta.changes === 1 ? String(before.label) : null;
}

/**
 * Borra (suave) una pregunta (de ese evento, o general con `eventSlug` null): `deleted_at` y, en
 * la MISMA tanda, su fila de `panel_deletions` para «Recuperar» en Actividad. Las respuestas ya
 * guardadas quedan (tienen la pregunta copiada) y, si era general, lo que eligió cada evento
 * también (vuelve con ella). Devuelve la pregunta borrada, o `null`.
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {string | null} eventSlug
 * @param {{ by?: string, now?: number }} [opts]
 */
export async function deleteField(db, id, eventSlug, { by = 'panel', now = Date.now() } = {}) {
	if (!Number.isSafeInteger(id) || id <= 0) return null;
	const row = await db
		.prepare(
			'SELECT label FROM signup_fields WHERE id = ?1 AND event_slug IS ?2 AND deleted_at IS NULL'
		)
		.bind(id, eventSlug)
		.first();
	if (!row) return null;
	const label = String(row.label);
	const [res] = await db.batch([
		db
			.prepare(
				`UPDATE signup_fields SET deleted_at = ?3
				WHERE id = ?1 AND event_slug IS ?2 AND deleted_at IS NULL`
			)
			.bind(id, eventSlug, now),
		await softDeletionStatement(
			db,
			{
				kind: 'calendario',
				slug: eventSlug ?? '',
				title: label,
				path: fieldDeletionPath(id),
				object: id
			},
			{ login: by, now }
		)
	]);
	return res?.meta?.changes ? label : null;
}

/**
 * Elige qué preguntas generales usa un evento (reemplaza la elección anterior). Los ids que no
 * son de generales (o son de una borrada) se ignoran; lo elegido de una borrada queda guardado,
 * para cuando vuelva. Devuelve cuántas quedaron elegidas. `typesById`: a qué tipos de
 * entrada aplica cada una en este evento (ya validados; sin entrada o `[]` = todos).
 *
 * @param {D1Database} db
 * @param {string} slug
 * @param {readonly number[]} ids
 * @param {Record<number, string[]>} [typesById]
 */
export async function setChosenGeneral(db, slug, ids, typesById = {}) {
	const unique = [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))].slice(
		0,
		MAX_GENERAL_FIELDS
	);
	const results = await db.batch([
		db
			.prepare(
				`DELETE FROM event_signup_general WHERE event_slug = ?1
				AND field_id NOT IN (SELECT id FROM signup_fields WHERE deleted_at IS NOT NULL)`
			)
			.bind(slug),
		...unique.map((id, position) =>
			db
				.prepare(
					`INSERT INTO event_signup_general (event_slug, field_id, position, ticket_types)
					SELECT ?1, id, ?3, ?4 FROM signup_fields
					WHERE id = ?2 AND event_slug IS NULL AND deleted_at IS NULL`
				)
				.bind(slug, id, position, JSON.stringify(parseTicketTypes(typesById[id] ?? [])))
		)
	]);
	// Cuántas quedaron elegidas (las que no eran generales no se insertan).
	return results.slice(1).reduce((n, r) => n + (r.meta.changes ?? 0), 0);
}

/**
 * La sentencia que guarda las respuestas de una orden, para la MISMA tanda que la crea: solo
 * inserta si la orden quedó creada (la reserva puede no entrar por cupo o por los topes).
 *
 * @param {D1Database} db
 * @param {string} orderId
 * @param {readonly Answer[]} answers
 * @param {number} now
 * @returns {D1PreparedStatement}
 */
export function answersStatement(db, orderId, answers, now) {
	return db
		.prepare(
			`INSERT INTO order_answers (order_id, answers, created_at)
			SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM orders WHERE id = ?1)`
		)
		.bind(
			orderId,
			JSON.stringify(
				answers.map(({ id, label, value, ticket, kind }) => ({
					id,
					label,
					value,
					...(ticket ? { ticket } : {}),
					...(kind ? { kind } : {})
				}))
			),
			now
		);
}

/**
 * Las respuestas de las órdenes de un evento, por orden. Sin la migración o con un error, vacío
 * (el panel sigue andando).
 *
 * @param {D1Database} db
 * @param {string} slug
 * @returns {Promise<Map<string, Answer[]>>}
 */
export async function answersByOrder(db, slug) {
	/** @type {Map<string, Answer[]>} */
	const out = new Map();
	try {
		const { results } = await db
			.prepare(
				`SELECT a.order_id, a.answers FROM order_answers a JOIN orders o ON o.id = a.order_id
				WHERE o.event_slug = ?1`
			)
			.bind(slug)
			.all();
		for (const r of results) out.set(String(r.order_id), parseStoredAnswers(r.answers));
	} catch (error) {
		logDBError('respuestas de las órdenes', error);
	}
	return out;
}

/**
 * Las respuestas de una orden (el aviso «Cada venta» por Telegram). Sin la migración, sin
 * respuestas o con un error, ninguna.
 *
 * @param {D1Database} db
 * @param {string} orderId
 * @returns {Promise<Answer[]>}
 */
export async function orderAnswers(db, orderId) {
	try {
		const row = await db
			.prepare('SELECT answers FROM order_answers WHERE order_id = ?1')
			.bind(orderId)
			.first();
		return row ? parseStoredAnswers(row.answers) : [];
	} catch (error) {
		logDBError('respuestas de una orden', error);
		return [];
	}
}

/**
 * Guarda el orden de las preguntas (de ese evento, o generales con `eventSlug` null): cada id en
 * su lugar de la lista (`position` 0, 1, 2…). Los ids que no son de ahí no cambian nada.
 *
 * @param {D1Database} db
 * @param {string | null} eventSlug
 * @param {readonly number[]} ids
 */
export async function setFieldPositions(db, eventSlug, ids) {
	if (!ids.length) return;
	await db.batch(
		ids.map((id, position) =>
			db
				.prepare(
					`UPDATE signup_fields SET position = ?3
					WHERE id = ?1 AND event_slug IS ?2 AND deleted_at IS NULL`
				)
				.bind(id, eventSlug, position)
		)
	);
}

/**
 * Al duplicar un evento: la copia lleva sus preguntas de inscripción como estaban, en su orden (las
 * propias, copiadas, y la elección de generales con sus tipos de entrada). Las borradas no. Solo
 * si la copia todavía no tiene preguntas (un evento recién creado). Devuelve cuántas propias copió.
 *
 * @param {D1Database} db
 * @param {string} fromSlug
 * @param {string} toSlug
 * @param {{ by: string, now?: number }} opts
 */
export async function copyEventSignupFields(db, fromSlug, toSlug, { by, now = Date.now() }) {
	const [res] = await db.batch([
		db
			.prepare(
				`INSERT INTO signup_fields (event_slug, label, kind, required, options, position, per_ticket,
					ticket_types, short_label, settings, created_at, updated_at, updated_by)
				SELECT ?2, label, kind, required, options, position, per_ticket, ticket_types, short_label,
					settings, ?3, ?3, ?4
				FROM signup_fields
				WHERE event_slug = ?1 AND deleted_at IS NULL
					AND NOT EXISTS (SELECT 1 FROM signup_fields WHERE event_slug = ?2)
				ORDER BY position, id`
			)
			.bind(fromSlug, toSlug, now, by),
		db
			.prepare(
				`INSERT INTO event_signup_general (event_slug, field_id, position, ticket_types)
				SELECT ?2, g.field_id, g.position, g.ticket_types FROM event_signup_general g
				JOIN signup_fields f ON f.id = g.field_id AND f.deleted_at IS NULL
				WHERE g.event_slug = ?1
					AND NOT EXISTS (SELECT 1 FROM event_signup_general WHERE event_slug = ?2)`
			)
			.bind(fromSlug, toSlug)
	]);
	return res.meta.changes ?? 0;
}

/**
 * Un evento recién creado: las generales marcadas «Usar en los eventos nuevos» que todavía no elige
 * (migración 0097), después de las que ya tiene y para todos los tipos de entrada. Lo que ya
 * eligió (copiado de otro evento al duplicar) queda como está. Devuelve cuántas sumó.
 *
 * @param {D1Database} db
 * @param {string} slug
 */
export async function addDefaultGeneral(db, slug) {
	const res = await db
		.prepare(
			`INSERT INTO event_signup_general (event_slug, field_id, position, ticket_types)
			SELECT ?1, f.id,
				(SELECT COALESCE(MAX(position), -1) + 1 FROM event_signup_general WHERE event_slug = ?1)
					+ f.position,
				'[]'
			FROM signup_fields f
			WHERE f.event_slug IS NULL AND f.deleted_at IS NULL AND f.on_new_events = 1
				AND NOT EXISTS (SELECT 1 FROM event_signup_general
					WHERE event_slug = ?1 AND field_id = f.id)
			ORDER BY f.position, f.id`
		)
		.bind(slug)
		.run();
	return res.meta.changes ?? 0;
}
