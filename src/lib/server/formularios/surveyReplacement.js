/**
 * «Usar como la encuesta del evento» (docs/formularios.md, plan `formulario-como-encuesta`): un
 * formulario «quienes tenían entrada» atado a un evento reemplaza la encuesta de siempre de ese
 * evento. La encuesta de siempre no sale (un solo mail por persona) y el formulario sale solo, a la
 * hora de la encuesta, con el mismo mecanismo (send.js, un link por entrada).
 *
 * Se guarda en `ticket_settings` (sin migración), una fila por evento:
 * `forms_survey_form:<evento>` → el id del formulario. La clave es la del evento, así hay uno solo
 * por evento. Vale solo mientras el formulario existe (no borrado), es «quienes tenían entrada» y
 * sigue atado a ese evento: si no, la encuesta de siempre vuelve a salir.
 */

import { rowToForm } from './store.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./store.js').Form} Form */

/** El principio de la clave de `ticket_settings` (sigue el slug del evento). */
export const SURVEY_FORM_KEY_PREFIX = 'forms_survey_form:';

/** @param {string} eventSlug */
const keyOf = (eventSlug) => `${SURVEY_FORM_KEY_PREFIX}${eventSlug}`;

/**
 * ¿Este formulario puede ser la encuesta de su evento? Solo uno común, «quienes tenían entrada»,
 * con evento.
 *
 * @param {Pick<Form, 'kind' | 'access' | 'eventSlug'>} form
 */
export const canReplaceSurvey = (form) =>
	form.kind === 'form' && form.access === 'ticket' && Boolean(form.eventSlug);

/**
 * Las filas que valen: el formulario existe, es «quienes tenían entrada» y es del evento de la
 * clave. `?1` es el largo del principio de la clave.
 */
const VALID_SQL = `SELECT s.value AS stored, substr(s.key, ?1 + 1) AS replaced_event, f.*
	FROM ticket_settings s
	JOIN forms f ON f.id = CAST(s.value AS INTEGER)
	WHERE substr(s.key, 1, ?1) = ?2 AND f.deleted_at IS NULL AND f.kind = 'form'
		AND f.access = 'ticket' AND f.event_slug = substr(s.key, ?1 + 1)`;

/**
 * El formulario que reemplaza la encuesta de un evento, o `null`.
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 * @returns {Promise<Form | null>}
 */
export async function getSurveyReplacement(db, eventSlug) {
	const r = await db
		.prepare(`${VALID_SQL} AND s.key = ?3`)
		.bind(SURVEY_FORM_KEY_PREFIX.length, SURVEY_FORM_KEY_PREFIX, keyOf(eventSlug))
		.first();
	return r ? rowToForm(r) : null;
}

/**
 * Todos los reemplazos que valen, por evento (para el cron).
 *
 * @param {D1Database} db
 * @returns {Promise<Map<string, Form>>}
 */
export async function listSurveyReplacements(db) {
	const { results } = await db
		.prepare(VALID_SQL)
		.bind(SURVEY_FORM_KEY_PREFIX.length, SURVEY_FORM_KEY_PREFIX)
		.all();
	return new Map(results.map((r) => [String(r.replaced_event), rowToForm(r)]));
}

/**
 * ¿La encuesta de siempre de este evento ya salió (a alguien)? Entonces ya no se reemplaza.
 * Cuenta también una encuesta borrada.
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 */
export async function eventSurveySent(db, eventSlug) {
	const r = await db
		.prepare(
			`SELECT 1 FROM form_sends s JOIN forms f ON f.id = s.form_id
			WHERE f.kind = 'survey' AND f.event_slug = ?1 LIMIT 1`
		)
		.bind(eventSlug)
		.first();
	return r != null;
}

/**
 * ¿Ya salió este formulario como la encuesta? Es así si ya tocaba (`due`) y tiene links mandados:
 * deshacerlo ahora haría salir también la encuesta de siempre (dos mails).
 *
 * @param {D1Database} db
 * @param {Form} form
 * @param {{ due: number | null, now?: number }} opts
 */
export async function replacementSent(db, form, { due, now = Date.now() }) {
	if (due === null || due > now) return false;
	const r = await db
		.prepare('SELECT 1 FROM form_sends WHERE form_id = ?1 LIMIT 1')
		.bind(form.id)
		.first();
	return r != null;
}

/**
 * Cómo está este formulario respecto de la encuesta de su evento, para su página en el panel:
 *
 * - `current`: es la encuesta del evento;
 * - `other`: otro formulario ya es la encuesta del evento;
 * - `surveySent`: la encuesta de siempre ya salió (no se ofrece);
 * - `locked`: es la encuesta y ya salió (no se puede deshacer).
 *
 * `null` si el formulario no puede ser la encuesta (no es «quienes tenían entrada» con evento).
 *
 * @param {D1Database} db
 * @param {Form} form
 * @param {{ due: number | null, now?: number }} opts
 */
export async function surveyReplacementState(db, form, { due, now = Date.now() }) {
	if (!canReplaceSurvey(form)) return null;
	const slug = /** @type {string} */ (form.eventSlug);
	const current = await getSurveyReplacement(db, slug);
	const isCurrent = current?.id === form.id;
	return {
		current: isCurrent,
		other: current && !isCurrent ? { id: current.id, title: current.title } : null,
		surveySent: !isCurrent && (await eventSurveySent(db, slug)),
		locked: isCurrent && (await replacementSent(db, form, { due, now }))
	};
}

/**
 * «Usar como la encuesta del evento»: este formulario reemplaza la encuesta de su evento y queda
 * abierto (sale solo a la hora de la encuesta). Uno por evento: si otro ya la reemplaza, `taken`.
 * Si la encuesta de siempre ya salió, `sent`. Sin preguntas, `empty`.
 *
 * @param {D1Database} db
 * @param {Form} form
 * @param {{ by: string, now?: number }} opts
 * @returns {Promise<'ok' | 'invalid' | 'empty' | 'taken' | 'sent'>}
 */
export async function setSurveyReplacement(db, form, { by, now = Date.now() }) {
	if (!canReplaceSurvey(form)) return 'invalid';
	if (!form.questions.length) return 'empty';
	const slug = /** @type {string} */ (form.eventSlug);
	const current = await getSurveyReplacement(db, slug);
	if (current && current.id !== form.id) return 'taken';
	if (await eventSurveySent(db, slug)) return 'sent';
	// Lo guardado antes (un formulario que ya no vale, o este mismo): se pisa solo si sigue igual,
	// así dos pedidos a la vez dejan uno solo.
	const before = await db
		.prepare('SELECT value FROM ticket_settings WHERE key = ?1')
		.bind(keyOf(slug))
		.first();
	const res = await db
		.prepare(
			`INSERT INTO ticket_settings (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
			ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
				updated_by = excluded.updated_by
			WHERE ticket_settings.value IS ?5`
		)
		.bind(keyOf(slug), String(form.id), now, by, before ? String(before.value) : null)
		.run();
	if (res.meta.changes !== 1) return 'taken';
	await db
		.prepare('UPDATE forms SET open = 1, updated_at = ?2, updated_by = ?3 WHERE id = ?1')
		.bind(form.id, now, by)
		.run();
	return 'ok';
}

/**
 * «Dejar de usarlo como encuesta»: la encuesta de siempre vuelve a salir. `locked` si este
 * formulario ya salió como la encuesta ({@link replacementSent}); `missing` si no era la encuesta.
 *
 * @param {D1Database} db
 * @param {Form} form
 * @param {{ due: number | null, now?: number }} opts
 * @returns {Promise<'ok' | 'missing' | 'locked'>}
 */
export async function clearSurveyReplacement(db, form, { due, now = Date.now() }) {
	if (!form.eventSlug) return 'missing';
	if ((await getSurveyReplacement(db, form.eventSlug))?.id !== form.id) return 'missing';
	if (await replacementSent(db, form, { due, now })) return 'locked';
	const res = await db
		.prepare('DELETE FROM ticket_settings WHERE key = ?1 AND value = ?2')
		.bind(keyOf(form.eventSlug), String(form.id))
		.run();
	return res.meta.changes === 1 ? 'ok' : 'missing';
}
