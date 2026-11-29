/**
 * Cómo salen por defecto los formularios (docs/formularios.md, «Cómo salen por defecto»): la
 * encuesta de después de cada evento (si sale sola, cuántos días después, su privacidad, quién ve
 * las respuestas y su mail), los formularios nuevos (quién responde y privacidad) y el mail con el
 * link de un formulario «quienes tenían entrada». Se cambian en Comunidad › Formularios › Cómo
 * salen por defecto. La encuesta sale siempre, aunque sea tarde (gorrite, 5/11): no hay corte.
 *
 * Se guardan en `ticket_settings` (la tabla de los ajustes del panel, como el ajuste de PayPal o
 * la clave de los links), en una sola fila JSON (`forms_defaults`): sin migración. Sin fila, o con
 * un valor raro, vale {@link FORM_DEFAULTS} (lo de siempre); cada campo se lee por separado, así un
 * campo roto no se lleva puestos a los demás.
 */

import { mailTextError } from './email.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

/** La clave de `ticket_settings`. */
export const FORM_DEFAULTS_KEY = 'forms_defaults';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Días después del fin del evento en que sale la encuesta: de 0 a 14. */
export const SURVEY_DELAY_DAYS_MAX = 14;

/** Una hora «HH:MM» de 00:00 a 23:59. */
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Argentina no tiene horario de verano: UTC−3 todo el año. */
const AR_OFFSET_MS = 3 * 60 * 60 * 1000;
/**
 * Un evento que termina antes de esta hora (Buenos Aires) cuenta como de la noche anterior: «al
 * día siguiente» de una fiesta que termina el sábado a la 1:00 es el sábado (gorrite, Mesa 29/11).
 */
const NIGHT_ENDS_HOUR = 6;

/**
 * @typedef {{
 *   surveyAuto: boolean,
 *   surveyDelayDays: number,
 *   surveyTime: string,
 *   surveyPrivacy: import('$lib/utils/formularios.js').Privacy,
 *   surveyAudience: import('$lib/utils/formularios.js').Audience,
 *   formAccess: 'link' | 'account',
 *   formPrivacy: import('$lib/utils/formularios.js').Privacy,
 *   surveyMailSubject: string,
 *   surveyMailBody: string,
 *   formMailSubject: string,
 *   formMailBody: string
 * }} FormDefaults
 */

/**
 * Lo de siempre (lo que hacía el código antes de que se pudiera cambiar). Los textos del mail
 * vacíos = los de siempre (`email.js`).
 * @type {Readonly<FormDefaults>}
 */
export const FORM_DEFAULTS = Object.freeze({
	surveyAuto: true,
	surveyDelayDays: 1,
	// A qué hora sale (Buenos Aires) el día que toca; vacío = a la misma hora en que terminó el
	// evento. gorrite, 29/11: con un evento que termina a las 00:00 salía a la medianoche.
	surveyTime: '10:00',
	surveyPrivacy: 'anonymous',
	surveyAudience: 'organizers',
	formAccess: 'link',
	formPrivacy: 'named',
	surveyMailSubject: '',
	surveyMailBody: '',
	formMailSubject: '',
	formMailBody: ''
});

const PRIVACIES = ['named', 'anonymous', 'choose'];
const AUDIENCES = ['organizers', 'admins'];
/** Un formulario nuevo no tiene evento: «quienes tenían entrada» no se puede elegir de entrada. */
const NEW_FORM_ACCESS = ['link', 'account'];

/**
 * @param {unknown} v
 * @param {number} min
 * @param {number} max
 */
function intIn(v, min, max) {
	const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
	return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/**
 * Lo guardado, campo por campo, con lo de siempre donde falta o no vale.
 *
 * @param {unknown} raw el JSON guardado (texto) o un objeto
 * @returns {FormDefaults}
 */
export function parseFormDefaults(raw) {
	/** @type {Record<string, unknown>} */
	let v = {};
	if (typeof raw === 'string') {
		try {
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) v = parsed;
		} catch {
			// Un valor roto: lo de siempre.
		}
	} else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
		v = /** @type {Record<string, unknown>} */ (raw);
	}
	const d = FORM_DEFAULTS;
	/** @param {unknown} x @param {string[]} list @param {string} fallback */
	const oneOf = (x, list, fallback) => (typeof x === 'string' && list.includes(x) ? x : fallback);
	/** @param {unknown} x @param {'subject' | 'body'} part */
	const text = (x, part) =>
		typeof x === 'string' && !mailTextError(x.trim(), part) ? x.trim() : '';
	return {
		surveyAuto: typeof v.surveyAuto === 'boolean' ? v.surveyAuto : d.surveyAuto,
		surveyDelayDays: intIn(v.surveyDelayDays, 0, SURVEY_DELAY_DAYS_MAX) ?? d.surveyDelayDays,
		surveyTime:
			typeof v.surveyTime === 'string' && (v.surveyTime === '' || TIME_RE.test(v.surveyTime))
				? v.surveyTime
				: d.surveyTime,
		surveyPrivacy: /** @type {FormDefaults['surveyPrivacy']} */ (
			oneOf(v.surveyPrivacy, PRIVACIES, d.surveyPrivacy)
		),
		surveyAudience: /** @type {FormDefaults['surveyAudience']} */ (
			oneOf(v.surveyAudience, AUDIENCES, d.surveyAudience)
		),
		formAccess: /** @type {FormDefaults['formAccess']} */ (
			oneOf(v.formAccess, NEW_FORM_ACCESS, d.formAccess)
		),
		formPrivacy: /** @type {FormDefaults['formPrivacy']} */ (
			oneOf(v.formPrivacy, PRIVACIES, d.formPrivacy)
		),
		surveyMailSubject: text(v.surveyMailSubject, 'subject'),
		surveyMailBody: text(v.surveyMailBody, 'body'),
		formMailSubject: text(v.formMailSubject, 'subject'),
		formMailBody: text(v.formMailBody, 'body')
	};
}

/**
 * Valida lo que llega del formulario de «Cómo salen por defecto».
 *
 * @param {FormData} fd
 * @returns {{ ok: true, value: FormDefaults } | { ok: false, errors: Partial<Record<keyof FormDefaults, string>> }}
 */
export function validateFormDefaults(fd) {
	/** @type {Partial<Record<keyof FormDefaults, string>>} */
	const errors = {};
	const delay = intIn(fd.get('surveyDelayDays'), 0, SURVEY_DELAY_DAYS_MAX);
	if (delay === null)
		errors.surveyDelayDays = `Poné un número de días de 0 a ${SURVEY_DELAY_DAYS_MAX}.`;
	const time = String(fd.get('surveyTime') ?? '').trim();
	if (time && !TIME_RE.test(time)) errors.surveyTime = 'Poné una hora como 10:00, o dejala vacía.';
	/** @param {'surveyMailSubject' | 'surveyMailBody' | 'formMailSubject' | 'formMailBody'} key */
	const mail = (key) => {
		const x = String(fd.get(key) ?? '').trim();
		const err = mailTextError(x, key.endsWith('Subject') ? 'subject' : 'body');
		if (err) errors[key] = err;
		return x;
	};
	/** @param {string} key @param {string[]} list */
	const pick = (key, list) => {
		const x = String(fd.get(key) ?? '');
		if (!list.includes(x)) errors[/** @type {keyof FormDefaults} */ (key)] = 'Elegí una opción.';
		return x;
	};
	const value = {
		surveyAuto: fd.get('surveyAuto') === 'on',
		surveyDelayDays: delay ?? 0,
		surveyTime: time,
		surveyPrivacy: /** @type {FormDefaults['surveyPrivacy']} */ (pick('surveyPrivacy', PRIVACIES)),
		surveyAudience: /** @type {FormDefaults['surveyAudience']} */ (
			pick('surveyAudience', AUDIENCES)
		),
		formAccess: /** @type {FormDefaults['formAccess']} */ (pick('formAccess', NEW_FORM_ACCESS)),
		formPrivacy: /** @type {FormDefaults['formPrivacy']} */ (pick('formPrivacy', PRIVACIES)),
		surveyMailSubject: mail('surveyMailSubject'),
		surveyMailBody: mail('surveyMailBody'),
		formMailSubject: mail('formMailSubject'),
		formMailBody: mail('formMailBody')
	};
	return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

/**
 * Lo que vale hoy. Sin base, sin la tabla o con la base caída: lo de siempre (nunca frena el
 * cron ni una página).
 *
 * @param {D1Database | null | undefined} db
 * @returns {Promise<FormDefaults & { updatedAt: number | null, updatedBy: string | null }>}
 */
export async function getFormDefaults(db) {
	if (!db) return { ...FORM_DEFAULTS, updatedAt: null, updatedBy: null };
	try {
		const r = await db
			.prepare('SELECT value, updated_at, updated_by FROM ticket_settings WHERE key = ?1')
			.bind(FORM_DEFAULTS_KEY)
			.first();
		if (r) {
			return {
				...parseFormDefaults(r.value),
				updatedAt: Number(r.updated_at) || null,
				updatedBy: r.updated_by == null ? null : String(r.updated_by)
			};
		}
	} catch {
		// Lo de siempre.
	}
	return { ...FORM_DEFAULTS, updatedAt: null, updatedBy: null };
}

/**
 * Guarda lo que vale desde ahora (ya validado).
 *
 * @param {D1Database} db
 * @param {FormDefaults} value
 * @param {{ by: string, now?: number }} meta
 */
export async function saveFormDefaults(db, value, { by, now = Date.now() }) {
	const json = JSON.stringify(parseFormDefaults(value));
	await db
		.prepare(
			`INSERT INTO ticket_settings (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
			ON CONFLICT (key) DO UPDATE SET value = ?2, updated_at = ?3, updated_by = ?4`
		)
		.bind(FORM_DEFAULTS_KEY, json, now, by)
		.run();
}

/** @param {Pick<FormDefaults, 'surveyDelayDays'>} d cuánto después del fin sale la encuesta (ms) */
export const surveyDelayMs = (d) => d.surveyDelayDays * DAY_MS;

/**
 * Cuándo sale la encuesta de un evento que terminó en `end` (ms). Con 0 días, apenas termina. Si
 * no, ese día (contado en Buenos Aires) a la hora de `surveyTime`; sin hora, a la misma hora en
 * que terminó.
 *
 * @param {number} end
 * @param {Pick<FormDefaults, 'surveyDelayDays' | 'surveyTime'>} d
 */
export function surveyDueAfter(end, d) {
	if (d.surveyDelayDays === 0) return end;
	const m = TIME_RE.exec(d.surveyTime ?? '');
	if (!m) return end + surveyDelayMs(d);
	const local = new Date(end - AR_OFFSET_MS);
	// De madrugada, el día del evento es el anterior (la noche que empezó).
	const night = local.getUTCHours() < NIGHT_ENDS_HOUR ? 1 : 0;
	const at = (/** @type {number} */ extra) =>
		Date.UTC(
			local.getUTCFullYear(),
			local.getUTCMonth(),
			local.getUTCDate() + d.surveyDelayDays - night + extra,
			Number(m[1]),
			Number(m[2])
		) + AR_OFFSET_MS;
	// Nunca antes de que termine (termina a las 5:30 y la hora es 5:00: al otro día).
	return at(0) > end ? at(0) : at(1);
}

/**
 * «apenas termina el evento», «un día después del evento, a las 10:00», «3 días después del
 * evento»: para los textos del panel.
 * @param {number} days
 * @param {string} [time] la hora («HH:MM»), si sale a una hora fija
 */
export function delayText(days, time = '') {
	if (days === 0) return 'apenas termina el evento';
	const when =
		days === 1
			? 'al día siguiente del evento'
			: days === 7
				? 'una semana después del evento'
				: `${days} días después del evento`;
	return TIME_RE.test(time) ? `${when}, a las ${time}` : when;
}
