/**
 * Recordatorios por mail antes de cada evento con entradas.
 *
 * - Qué recordatorios hay se configura en /admin/mensajes/configuracion (se guarda como JSON en
 *   `ticket_settings`, clave `reminders`). Cada uno: activado o no, y cuándo:
 *   - `hours_before`: N horas antes del comienzo ("2 días antes" = 48 h);
 *   - `day_at`: N días antes (0 = el mismo día) a una hora fija, en horario de Argentina.
 *   Por defecto: 48 h antes y el mismo día a las 9:00.
 * - Un evento puede no mandarlos con `recordatorios: false` en el frontmatter.
 * - Los manda POST /api/cron/recordatorios (lo llama cada 15 minutos el cron del Worker,
 *   src/lib/server/scheduled.js), en tandas: cada corrida manda como mucho "de a cuántos" (Mensajes → Configuración) y
 *   la siguiente sigue. Idempotente: `reminder_sends` (orden + id del recordatorio) se reserva
 *   antes de mandar; si el envío falla se reintenta en la próxima corrida, hasta 3 intentos, y
 *   después queda 'failed' y aparece en "Para revisar" (ver sendState.js).
 * - Solo a órdenes aprobadas (no canceladas ni reembolsadas), de eventos que todavía no
 *   empezaron, y compradas antes de que el recordatorio "venciera" (quien compra una hora antes
 *   del evento ya tiene el mail de las entradas: no le llega el de "faltan 2 días"). Una compra que
 *   vino de otro evento cuenta desde que se pasó (`JOINED_EVENT_SQL` en sendState.js).
 * - Talleres en varias partes con una sola entrada (docs/talleres-partes.md): además de los del
 *   taller (la parte 1), cada otra parte es un ítem más con su fecha (`part`): quienes tienen la
 *   entrada del taller reciben los recordatorios de cada parte. Su id en `reminder_sends` lleva la
 *   parte (`h48@<parte>`), así cada parte se manda una vez.
 * - Un recordatorio «el mismo día a las HH:MM» de un evento que empieza antes de esa hora (o justo a
 *   esa hora: a la madrugada, a las 8...) sale **el día anterior a las 20:00** ({@link EVE_TIME}),
 *   con el mismo id (así nadie lo recibe dos veces, aunque después el evento cambie de horario) y
 *   el mail dice «es mañana». No sale si otro recordatorio activado ya cae en las 24 horas antes del
 *   comienzo (ver {@link reminderSchedule}).
 */

import { arClock } from '$lib/utils/dates.js';
import { DEFAULT_MAIL_BATCH_SIZE } from './batchSize.js';
import { hasBuyerEmailSql } from './mailAddress.js';
import {
	JOINED_EVENT_SQL,
	STALE_CLAIM_MS,
	expireStaleClaims,
	pendingSendSql,
	sendBatch
} from './sendState.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/**
 * `eve`: solo en lo que le llega a `send` (nunca se guarda): un «el mismo día» que sale el día
 * anterior porque el evento empieza antes de esa hora (ver {@link reminderSchedule}).
 *
 * @typedef {{ kind: 'hours_before', hours: number, enabled: boolean }
 *   | { kind: 'day_at', days: number, time: string, enabled: boolean, eve?: boolean }} Reminder
 */

/** Argentina no tiene horario de verano desde 2009: UTC−3 todo el año. */
const AR_OFFSET = '-03:00';
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_REMINDERS = 5;

/** @type {Reminder[]} */
export const DEFAULT_REMINDERS = [
	{ kind: 'hours_before', hours: 48, enabled: true },
	{ kind: 'day_at', days: 0, time: '09:00', enabled: true }
];

/**
 * Id estable de un recordatorio (sale de cuándo se manda: si se cambia el horario, es otro
 * recordatorio y se puede volver a mandar).
 *
 * @param {Reminder} r
 */
export function reminderId(r) {
	return r.kind === 'hours_before' ? `h${r.hours}` : `d${r.days}-${r.time.replace(':', '')}`;
}

/**
 * "2 días antes" / "3 horas antes" / "el mismo día a las 9:00" / "el día anterior a las 20:00".
 *
 * @param {Reminder} r
 */
export function describeReminder(r) {
	if (r.kind === 'hours_before') {
		return r.hours % 24 === 0
			? `${r.hours / 24 === 1 ? '1 día' : `${r.hours / 24} días`} antes`
			: `${r.hours === 1 ? '1 hora' : `${r.hours} horas`} antes`;
	}
	const time = r.time.replace(/^0/, '');
	if (r.days === 0) return `el mismo día a las ${time}`;
	if (r.days === 1) return `el día anterior a las ${time}`;
	return `${r.days} días antes a las ${time}`;
}

/**
 * Valida un recordatorio (de JSON o del formulario). `null` si no es válido.
 *
 * @param {any} raw
 * @returns {Reminder | null}
 */
export function normalizeReminder(raw) {
	const enabled = raw?.enabled !== false && raw?.enabled !== 'false';
	if (raw?.kind === 'hours_before') {
		const hours = Number(raw.hours);
		return Number.isInteger(hours) && hours >= 1 && hours <= 14 * 24
			? { kind: 'hours_before', hours, enabled }
			: null;
	}
	if (raw?.kind === 'day_at') {
		const days = Number(raw.days);
		const m = String(raw.time ?? '').match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
		if (!Number.isInteger(days) || days < 0 || days > 14 || !m) return null;
		return { kind: 'day_at', days, time: `${m[1].padStart(2, '0')}:${m[2]}`, enabled };
	}
	return null;
}

/**
 * Lista guardada en los ajustes → recordatorios (vacío o roto = los de por defecto).
 *
 * @param {string | null | undefined} json
 * @returns {Reminder[]}
 */
export function parseReminders(json) {
	if (!json) return DEFAULT_REMINDERS;
	try {
		const list = JSON.parse(json);
		if (!Array.isArray(list)) return DEFAULT_REMINDERS;
		return list
			.map(normalizeReminder)
			.filter(/** @returns {r is Reminder} */ (r) => r !== null)
			.slice(0, MAX_REMINDERS);
	} catch {
		return DEFAULT_REMINDERS;
	}
}

/**
 * Cuándo se manda un recordatorio para un evento que empieza en `start` (ms).
 *
 * @param {Reminder} r
 * @param {number} start
 */
export function reminderDueAt(r, start) {
	if (r.kind === 'hours_before') return start - r.hours * 60 * 60 * 1000;
	// Fecha del evento en Argentina, menos `days` días, a la hora `time` de Argentina.
	const local = arClock(start);
	local.setUTCDate(local.getUTCDate() - r.days);
	const date = local.toISOString().slice(0, 10);
	return Date.parse(`${date}T${r.time}:00${AR_OFFSET}`);
}

/**
 * Hora (de Argentina) del día anterior a la que sale un recordatorio «el mismo día» cuando el evento
 * empieza antes de la hora de ese recordatorio. Las 20:00: la noche anterior, a una hora en la que
 * la gente todavía lee el mail (no a la madrugada, cuando ya pasó la hora del recordatorio
 * original), el mismo ejemplo de {@link describeReminder}, y antes de que salga para un evento de
 * madrugada. Como los demás, sale en la primera vuelta del cron (cada 15 minutos) después de esa hora.
 */
export const EVE_TIME = '20:00';

/**
 * Qué recordatorios activados tocan a un evento que empieza en `start` (ms), y cuándo, en el orden
 * de la lista:
 * - cada uno a su hora ({@link reminderDueAt});
 * - un «el mismo día a las HH:MM» cuya hora no es antes del comienzo (un evento a las 8 y el de las
 *   9:00) sale el día anterior a las {@link EVE_TIME}, con `eve: true`. Salvo que otro recordatorio
 *   activado ya caiga en las 24 horas antes del comienzo (quien compró ya recibe uno de último
 *   momento) o que otro «el mismo día» ya haya pasado al día anterior (uno solo por evento).
 * Los «horas antes» y los de días anteriores siempre caen antes del comienzo.
 *
 * @param {Reminder[]} reminders
 * @param {number} start
 * @returns {{ reminder: Reminder, due: number, eve: boolean }[]}
 */
export function reminderSchedule(reminders, start) {
	const enabled = reminders.filter((r) => r.enabled);
	const raw = enabled.map((r) => reminderDueAt(r, start));
	const shortNotice = raw.some((due) => due < start && due >= start - DAY_MS);
	/** @type {{ reminder: Reminder, due: number, eve: boolean }[]} */
	const out = [];
	let eveTaken = false;
	enabled.forEach((reminder, i) => {
		const due = raw[i];
		if (due < start) {
			out.push({ reminder, due, eve: false });
			return;
		}
		if (reminder.kind !== 'day_at' || reminder.days !== 0 || shortNotice || eveTaken) return;
		eveTaken = true;
		out.push({
			reminder,
			due: reminderDueAt({ kind: 'day_at', days: 1, time: EVE_TIME, enabled: true }, start),
			eve: true
		});
	});
	return out;
}

/**
 * «el mismo día a las 9:00», o, si sale el día anterior (ver {@link reminderSchedule}), «el mismo
 * día a las 9:00 → el día anterior a las 20:00 (empieza antes)».
 *
 * @param {Reminder} r
 * @param {boolean} eve
 */
export function describeScheduledReminder(r, eve) {
	return eve
		? `${describeReminder(r)} → el día anterior a las ${EVE_TIME} (empieza antes)`
		: describeReminder(r);
}

/**
 * Un evento para los recordatorios. `slug`: el de las órdenes. `part`: si es una parte (2 en
 * adelante) de un taller con una sola entrada, la dirección de la parte (y `start` es el de la
 * parte); las órdenes son las del taller (`slug`).
 *
 * @typedef {{ slug: string, start: number, reminders: boolean, cancelled: boolean, part?: string }} ReminderEvent
 */

/**
 * Id de un recordatorio para un evento: el del recordatorio y, en una parte de un taller, la
 * parte (`h48@taller-parte-2`).
 *
 * @param {Reminder} r
 * @param {string} [part]
 */
export function reminderKey(r, part) {
	return part ? `${reminderId(r)}@${part}` : reminderId(r);
}

/**
 * Órdenes a las que les toca un recordatorio ahora (y todavía no lo recibieron ni se agotaron
 * sus intentos), del evento más cercano al más lejano.
 *
 * @param {D1Database} db
 * @param {{
 *   events: ReminderEvent[],
 *   reminders: Reminder[],
 *   now: number
 * }} input
 * `reminder` lleva `eve: true` si es un «el mismo día» que sale el día anterior.
 * @returns {Promise<{ order: import('./orders.js').Order, reminder: Reminder, id: string, slug: string, part: string | null }[]>}
 */
export async function dueReminderOrders(db, { events, reminders, now }) {
	const out = [];
	for (const item of dueReminderPlan({ events, reminders, now })) {
		const { results } = await db
			.prepare(`SELECT o.* FROM orders o WHERE ${DUE_REMINDER_WHERE} ORDER BY o.created_at`)
			.bind(...dueReminderParams(item, now))
			.all();
		for (const order of /** @type {import('./orders.js').Order[]} */ (results)) {
			out.push({
				order,
				// `eve` solo sale de un «el mismo día» (`day_at`).
				reminder: item.eve
					? /** @type {Reminder} */ ({ ...item.reminder, eve: true })
					: item.reminder,
				id: item.id,
				slug: item.slug,
				part: item.part
			});
		}
	}
	return out;
}

/**
 * Qué recordatorios de qué eventos ya tocan a `now` (sin mirar la base), del evento más cercano
 * al más lejano: lo que recorre {@link dueReminderOrders}, una consulta por cada uno.
 *
 * @param {{
 *   events: ReminderEvent[],
 *   reminders: Reminder[],
 *   now: number
 * }} input
 * El id es el del recordatorio aunque salga el día anterior (`eve`): una sola vez por compra.
 * @returns {{ slug: string, reminder: Reminder, id: string, due: number, eve: boolean, part: string | null }[]}
 */
export function dueReminderPlan({ events, reminders, now }) {
	const out = [];
	const sorted = [...events].sort((a, b) => a.start - b.start);
	for (const e of sorted) {
		if (!e.reminders || e.cancelled || !(e.start > now)) continue;
		for (const { reminder: r, due, eve } of reminderSchedule(reminders, e.start)) {
			if (due > now || due >= e.start) continue;
			out.push({
				slug: e.slug,
				reminder: r,
				id: reminderKey(r, e.part),
				due,
				eve,
				part: e.part ?? null
			});
		}
	}
	return out;
}

/**
 * Qué órdenes (alias `o`) cuentan para los recordatorios: las aprobadas (no las canceladas,
 * reembolsadas ni pendientes). También lo usa «Lo que sigo» para no mandar su recordatorio a
 * quien ya tiene entrada ($lib/server/sigo/notify.js).
 */
export const REMINDER_ORDER_SQL = `o.status = 'approved'`;

/**
 * Las órdenes (alias `o`) a las que les toca un recordatorio del plan y todavía no lo recibieron
 * ni se agotaron sus intentos. Con mail: sin dirección no hay a quién mandárselo. Parámetros: {@link dueReminderParams}.
 */
export const DUE_REMINDER_WHERE = `o.event_slug = ?1 AND ${REMINDER_ORDER_SQL}
	AND ${hasBuyerEmailSql('o')} AND ${JOINED_EVENT_SQL} < ?2
	AND ${pendingSendSql('reminder_sends', { key: 3, stale: 4 })}`;

/**
 * @param {{ slug: string, id: string, due: number }} item un ítem de {@link dueReminderPlan}
 * @param {number} now
 */
export function dueReminderParams(item, now) {
	return [item.slug, item.due, item.id, now - STALE_CLAIM_MS];
}

/**
 * Manda una tanda de los recordatorios que tocan: como mucho `limit` mails (el resto, en la
 * próxima corrida del cron). Idempotente: ver sendState.js.
 *
 * @param {D1Database} db
 * @param {{
 *   events: ReminderEvent[],
 *   reminders: Reminder[],
 *   now?: number,
 *   limit?: number,
 *   send: (order: import('./orders.js').Order, reminder: Reminder, part: string | null) => Promise<boolean>
 * }} input
 * @returns {Promise<import('./sendState.js').BatchResult>}
 */
export async function sendDueReminders(
	db,
	{ events, reminders, now = Date.now(), limit = DEFAULT_MAIL_BATCH_SIZE, send }
) {
	await expireStaleClaims(db, 'reminder_sends', now);
	const items = await dueReminderOrders(db, { events, reminders, now });
	return sendBatch(db, 'reminder_sends', {
		items,
		limit,
		now,
		label: 'el recordatorio',
		claim: ({ order, id }) => ({ orderId: order.id, key: id }),
		send: ({ order, reminder, part }) => send(order, reminder, part)
	});
}

/**
 * Recordatorios que se intentaron {@link import('./sendState.js').MAX_ATTEMPTS} veces sin
 * éxito, por evento (solo órdenes aprobadas).
 *
 * @param {D1Database} db
 * @param {string[]} slugs
 * @returns {Promise<Map<string, number>>}
 */
export async function failedReminderCounts(db, slugs) {
	if (!slugs.length) return new Map();
	const { results } = await failedReminderCountsStatement(db, slugs).all();
	return readFailedReminderCounts(results);
}

/**
 * La consulta de {@link failedReminderCounts} (para correrla en una tanda). `slugs` no vacío.
 *
 * @param {D1Database} db
 * @param {string[]} slugs
 */
export function failedReminderCountsStatement(db, slugs) {
	return db
		.prepare(
			`SELECT o.event_slug AS slug, COUNT(*) AS n FROM reminder_sends s
			JOIN orders o ON o.id = s.order_id
			WHERE s.status = 'failed' AND o.status = 'approved'
				AND o.event_slug IN (${slugs.map((_, i) => `?${i + 1}`).join(', ')})
			GROUP BY o.event_slug`
		)
		.bind(...slugs);
}

/**
 * @param {Record<string, unknown>[]} rows lo que devolvió {@link failedReminderCountsStatement}
 * @returns {Map<string, number>}
 */
export function readFailedReminderCounts(rows) {
	/** @type {Map<string, number>} */
	const out = new Map();
	for (const r of rows) out.set(String(r.slug), Number(r.n));
	return out;
}

/**
 * "Reintentar" desde el panel: los recordatorios que fallaron de un evento vuelven a la cola
 * (con sus intentos en cero). Devuelve cuántos.
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 */
export async function retryFailedReminders(db, eventSlug) {
	const res = await db
		.prepare(
			`UPDATE reminder_sends SET status = 'retry', attempts = 0
			WHERE status = 'failed'
				AND order_id IN (SELECT id FROM orders WHERE event_slug = ?1 AND status = 'approved')`
		)
		.bind(eventSlug)
		.run();
	return res.meta.changes ?? 0;
}

/**
 * Cuando cambia el comienzo de un evento (auditoría de plata, D13): los recordatorios que ya
 * salieron para la fecha de antes vuelven a quedar pendientes, así salen también para la fecha
 * nueva. La clave de `reminder_sends` no cambia de formato (cambiarla reenviaría lo ya mandado de
 * todos los eventos): se borran las filas `sent` del evento con ese id.
 *
 * Solo los recordatorios que en la fecha nueva **todavía no tocan** (`due > now`): uno cuya hora
 * nueva ya pasó no se borra, así no sale de nuevo enseguida (correr el evento una hora después del
 * de «faltan 2 días» no lo repite). Las filas `sending`, `retry` y `failed` quedan como están.
 * Un evento que ya empezó (o que empieza ya) no se toca.
 *
 * `slug`: el de las órdenes; `part`: en una parte de un taller con una sola entrada, la dirección
 * de la parte (las claves son `h48@<parte>` en las órdenes del taller).
 *
 * @param {D1Database} db
 * @param {{ slug: string, part?: string | null, start: number, reminders: Reminder[],
 *   now?: number }} input `start`: el comienzo nuevo (ms)
 * @returns {Promise<number>} cuántos envíos volvieron a quedar pendientes
 */
export async function reopenRemindersForNewStart(
	db,
	{ slug, part = null, start, reminders, now = Date.now() }
) {
	if (!Number.isFinite(start) || !(start > now)) return 0;
	const statements = reminderSchedule(reminders, start)
		.filter(({ due }) => due > now)
		.map(({ reminder, due }) =>
			db
				.prepare(
					`DELETE FROM reminder_sends
					WHERE reminder_id = ?1 AND status = 'sent' AND sent_at < ?2
						AND order_id IN (SELECT id FROM orders WHERE event_slug = ?3)`
				)
				.bind(reminderKey(reminder, part ?? undefined), due, slug)
		);
	if (!statements.length) return 0;
	const results = await db.batch(statements);
	return results.reduce((n, r) => n + Number(r.meta?.changes ?? 0), 0);
}
