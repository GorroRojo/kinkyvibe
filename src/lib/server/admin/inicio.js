/**
 * Datos del Inicio del panel (/admin): eventos próximos con sus números, "para revisar", plata
 * del mes, actividad y "desde tu última visita".
 *
 * Todo es a prueba de fallas: sin base de datos (o con un error en una consulta) cada parte
 * devuelve vacío y el Inicio muestra su estado vacío en lugar de romperse. Solo lo ven admins,
 * así que la actividad muestra nombres de compradores (decisión de gorrite, Q17), pero nunca DNI
 * ni tokens: las consultas no los piden.
 *
 * Las consultas van en tanda (una sola ida a la base, ver $lib/server/db/batch.js): cada `…Query`
 * es una consulta para `runQueries` (así la arma el load del Inicio), y la función del mismo nombre
 * sin `Query` la corre sola.
 */
import { isChargeReview } from '$lib/utils/chargeReview.js';
import { combineQueries, mapQuery, rowsOf, runQuery } from '$lib/server/db/batch.js';
import { orderReference, reviewReason } from '$lib/utils/tickets.js';
import {
	AR_UTC_OFFSET_MS,
	argDateList,
	arClock,
	arDayKey,
	arMidnight,
	arMonthWindow as monthWindowOf
} from '$lib/utils/dates.js';
import { formatARS } from '$lib/utils/money.js';
import {
	MP_FEE_ESTIMATED_SQL,
	MP_FEE_SQL,
	REVENUE_SQL,
	goalProgress
} from '$lib/utils/salesGoal.js';
import { FONDO_CONTRIBUTION_SQL } from '$lib/utils/donation.js';
import { checkinGroup } from '$lib/server/tickets/door.js';
import { KIND_LABELS } from '$lib/utils/perfiles.js';
import {
	DUE_REMINDER_WHERE,
	describeScheduledReminder,
	dueReminderParams,
	dueReminderPlan,
	failedReminderCountsStatement,
	readFailedReminderCounts,
	reminderSchedule,
	reminderId
} from '$lib/server/tickets/reminders.js';
import {
	failedStreamLinkStatements,
	readFailedStreamLinkCounts
} from '$lib/server/tickets/stream.js';
import {
	LAST_INTEGRITY_RUN_SQL,
	integrityRunFromRow,
	lastIntegrityRun
} from '$lib/server/objects/integrity.js';
import {
	accountHref,
	personHref,
	profileHref,
	ONLINE_MISMATCH_HREF,
	PROFILE_CLAIMS_HREF,
	PROFILES_TO_REVIEW_HREF
} from '$lib/admin/links.js';
import { ONLINE_MISMATCH_DAYS, onlineReviewTest } from '$lib/admin/eventList.js';
import { onlineTagMismatch } from '$lib/utils/onlineTagMismatch.js';
import { panelVenueText } from '$lib/admin/eventFormat.js';
import { panelEventVenuesFrom, panelEventVenuesStatement } from '$lib/server/amigues/venues.js';
import { parseEventDate, todayInArgentina } from '$lib/utils/eventDraft.js';
import {
	TAG_EDGE,
	tagEdgesColumn,
	tagEdgesFromColumn,
	withTagEdges
} from '$lib/server/contenido/etiquetasEdges.js';
import { ACCOUNT_EVENT_ACTIONS, ACCOUNT_EVENT_ACTOR } from './accountEvents.js';
import { countByChannel } from '$lib/utils/saleChannel.js';
import { fondoTipTotalsStatement, readFondoTipTotals } from '$lib/server/propinas/index.js';
import { tipCategoryLabel } from '$lib/utils/propinas.js';
import { SALE_AT_SQL } from './saleMonth.js';
import { unsentEmailSql } from '$lib/server/tickets/mailAddress.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/**
 * @template T
 * @typedef {import('$lib/server/db/batch.js').BatchQuery<T>} BatchQuery
 */
/** @typedef {import('$lib/server/eventos/index.js').EventSummary} EventSummary */
/** @typedef {import('$lib/server/tickets/config.js').EventTickets} EventTickets */

/** Una orden aprobada sin mail recién cuenta como problema después de esto (el envío es async). */
export const EMAIL_GRACE_MS = 10 * 60 * 1000;
/** Un recordatorio que debió salir hace más de esto y no salió cuenta como fallido. */
export const REMINDER_GRACE_MS = 2 * 60 * 60 * 1000;

/**
 * `YYYY-MM-DD` en hora de Argentina.
 * @param {number | string | Date} t
 */
export function arDay(t) {
	const ms = new Date(t).getTime();
	return Number.isFinite(ms) ? arDayKey(ms) : '';
}

/**
 * En qué grupo va un evento según su comienzo (ISO), con el criterio de la puerta
 * (`checkinGroup`, tickets/door.js): uno que empezó hace menos de 12 horas sigue siendo «hoy»
 * aunque haya pasado la medianoche.
 * @param {string | null | undefined} start
 * @param {number} now
 */
export const eventGroup = (start, now) =>
	checkinGroup(start ? new Date(start).getTime() : null, now);

/**
 * ¿El evento viene o está pasando? (ver {@link eventGroup})
 * @param {string | null | undefined} start
 * @param {number} now
 */
export function isUpcoming(start, now) {
	const group = eventGroup(start, now);
	return group === 'hoy' || group === 'proximos';
}

/**
 * Medianoche (Argentina) del día de `now`, en ms.
 * @param {number} now
 */
export function arDayStart(now) {
	const d = arClock(now);
	return arMidnight(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * Mes calendario (Argentina) que contiene `now`: `{ start, end }` en ms (fin exclusivo).
 * @param {number} now
 */
export function arMonthWindow(now) {
	const d = arClock(now);
	return monthWindowOf(d.getUTCFullYear(), d.getUTCMonth());
}

/**
 * Una consulta del Inicio (ver $lib/server/db/batch.js): sin sentencias si no hace falta ir a la
 * base (por ejemplo, sin eventos); `fallback` sin base o si falla.
 * @template T
 * @param {string} what
 * @param {T} fallback
 * @param {(db: D1Database) => import('@cloudflare/workers-types').D1PreparedStatement[]} statements
 * @param {(results: import('$lib/server/db/batch.js').D1Result[]) => T | Promise<T>} read
 * @returns {BatchQuery<T>}
 */
function query(what, fallback, statements, read) {
	return { what: `inicio: ${what}`, fallback, statements, read };
}

/**
 * @param {string[]} slugs
 */
const placeholders = (slugs) => slugs.map(() => '?').join(', ');

/**
 * El lugar vinculado («Sucede en») de cada evento de `slugs`, en una sentencia para todos: en el
 * Inicio manda sobre el «Dónde» en texto libre, como en la página del evento. Vacío sin eventos,
 * sin base o si falla (queda el texto libre).
 * @param {string[]} slugs
 * @returns {BatchQuery<Map<string, import('$lib/admin/eventFormat.js').PanelVenue>>}
 */
export function eventVenuesQuery(slugs) {
	return query(
		'lugares de los eventos',
		new Map(),
		(db) => {
			const statement = panelEventVenuesStatement(db, slugs);
			return statement ? [statement] : [];
		},
		(results) => panelEventVenuesFrom(rowsOf(results))
	);
}

/**
 * @typedef {{ sold: number, held: number, revenue: number, fondo: number, contribution: number,
 *   mpFee?: number, mpFeeEstimated?: number }} TypeTotals
 *
 * `mpFee`: la comisión de Mercado Pago de las órdenes aprobadas (MP_FEE_SQL en
 * $lib/utils/salesGoal.js), para lo neto de la meta de venta.
 */

/**
 * Totales por evento y tipo de entrada (una sola consulta para todos los eventos).
 *
 * @param {D1Database | null | undefined} db
 * @param {string[]} slugs
 * @param {number} now
 * @returns {Promise<Map<string, Map<string, TypeTotals>>>}
 */
export function ticketTotals(db, slugs, now) {
	return runQuery(db, ticketTotalsQuery(slugs, now));
}

/**
 * @param {string[]} slugs
 * @param {number} now
 * @returns {BatchQuery<Map<string, Map<string, TypeTotals>>>}
 */
export function ticketTotalsQuery(slugs, now) {
	return query(
		'totales por evento',
		new Map(),
		(db) =>
			slugs.length
				? [
						db
							.prepare(
								`SELECT event_slug, ticket_type,
					SUM(CASE WHEN status = 'approved' THEN quantity ELSE 0 END) AS sold,
					SUM(CASE WHEN status IN ('pending', 'rejected', 'awaiting_transfer') AND expires_at > ?
						THEN quantity ELSE 0 END) AS held,
					SUM(CASE WHEN status = 'approved' THEN ${REVENUE_SQL} ELSE 0 END) AS revenue,
					SUM(CASE WHEN status = 'approved' THEN fondo_amount ELSE 0 END) AS fondo,
					SUM(${FONDO_CONTRIBUTION_SQL}) AS contribution,
					SUM(CASE WHEN status = 'approved' THEN ${MP_FEE_SQL} ELSE 0 END) AS mp_fee,
					SUM(CASE WHEN status = 'approved' THEN ${MP_FEE_ESTIMATED_SQL} ELSE 0 END) AS mp_fee_estimated
				FROM orders WHERE event_slug IN (${placeholders(slugs)})
				GROUP BY event_slug, ticket_type`
							)
							.bind(now, ...slugs)
					]
				: [],
		(results) => {
			/** @type {Map<string, Map<string, TypeTotals>>} */
			const out = new Map();
			for (const r of rowsOf(results)) {
				const slug = String(r.event_slug);
				if (!out.has(slug)) out.set(slug, new Map());
				out.get(slug)?.set(String(r.ticket_type), {
					sold: Number(r.sold ?? 0),
					held: Number(r.held ?? 0),
					revenue: Number(r.revenue ?? 0),
					fondo: Number(r.fondo ?? 0),
					contribution: Number(r.contribution ?? 0),
					mpFee: Number(r.mp_fee ?? 0),
					mpFeeEstimated: Number(r.mp_fee_estimated ?? 0)
				});
			}
			return out;
		}
	);
}

/**
 * Entradas emitidas e ingresadas por evento (para la tarjeta "Hoy").
 *
 * @param {D1Database | null | undefined} db
 * @param {string[]} slugs
 * @returns {Promise<Map<string, { tickets: number, checkedIn: number }>>}
 */
export function checkinTotals(db, slugs) {
	return runQuery(db, checkinTotalsQuery(slugs));
}

/**
 * @param {string[]} slugs
 * @returns {BatchQuery<Map<string, { tickets: number, checkedIn: number }>>}
 */
export function checkinTotalsQuery(slugs) {
	return query(
		'ingresos',
		new Map(),
		(db) =>
			slugs.length
				? [
						db
							.prepare(
								`SELECT t.event_slug, COUNT(*) AS tickets,
					SUM(CASE WHEN t.checked_in_at IS NOT NULL THEN 1 ELSE 0 END) AS checked_in
				FROM tickets t JOIN orders o ON o.id = t.order_id
				WHERE o.status = 'approved' AND t.event_slug IN (${placeholders(slugs)})
				GROUP BY t.event_slug`
							)
							.bind(...slugs)
					]
				: [],
		(results) => {
			/** @type {Map<string, { tickets: number, checkedIn: number }>} */
			const out = new Map();
			for (const r of rowsOf(results)) {
				out.set(String(r.event_slug), {
					tickets: Number(r.tickets ?? 0),
					checkedIn: Number(r.checked_in ?? 0)
				});
			}
			return out;
		}
	);
}

/**
 * Transferencias esperando confirmación (vigentes), por evento, con el vencimiento más cercano.
 *
 * @param {D1Database | null | undefined} db
 * @param {number} now
 * @returns {Promise<{ slug: string, count: number, oldestExpiry: number }[]>}
 */
export function pendingTransfers(db, now) {
	return runQuery(db, pendingTransfersQuery(now));
}

/**
 * @param {number} now
 * @returns {BatchQuery<{ slug: string, count: number, oldestExpiry: number }[]>}
 */
export function pendingTransfersQuery(now) {
	return query(
		'transferencias',
		[],
		(db) => [
			db
				.prepare(
					`SELECT event_slug, COUNT(*) AS n, MIN(expires_at) AS oldest FROM orders
				WHERE status = 'awaiting_transfer' AND expires_at > ?
				GROUP BY event_slug ORDER BY oldest`
				)
				.bind(now)
		],
		(results) =>
			rowsOf(results).map((r) => ({
				slug: String(r.event_slug),
				count: Number(r.n),
				oldestExpiry: Number(r.oldest)
			}))
	);
}

/**
 * @typedef {{ slug: string, approved: number, approvedTotal: number, transfers: number }} CancelledLeftovers
 */

/**
 * Lo que queda por devolver de los eventos cancelados (decisión 0044: se devuelve todo desde el
 * panel): órdenes aprobadas (no reembolsadas) con su total, y transferencias esperando comprobante
 * todavía vigentes. Solo los eventos con algo de eso; sin mirar la fecha (un evento que ya pasó
 * sigue apareciendo mientras quede algo). Sin eventos cancelados, no va a la base.
 *
 * @param {string[]} slugs los eventos con `status: cancelado`
 * @param {number} now
 * @returns {BatchQuery<CancelledLeftovers[]>}
 */
export function cancelledLeftoversQuery(slugs, now) {
	return query(
		'eventos cancelados con órdenes',
		[],
		(db) =>
			slugs.length
				? [
						db
							.prepare(
								`SELECT event_slug,
					SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
					SUM(CASE WHEN status = 'approved' THEN ${REVENUE_SQL} ELSE 0 END) AS approved_total,
					SUM(CASE WHEN status = 'awaiting_transfer' THEN 1 ELSE 0 END) AS transfers
				FROM orders WHERE event_slug IN (${placeholders(slugs)})
					AND (status = 'approved' OR (status = 'awaiting_transfer' AND expires_at > ?))
				GROUP BY event_slug ORDER BY event_slug`
							)
							.bind(...slugs, now)
					]
				: [],
		(results) =>
			rowsOf(results).map((r) => ({
				slug: String(r.event_slug),
				approved: Number(r.approved ?? 0),
				approvedTotal: Number(r.approved_total ?? 0),
				transfers: Number(r.transfers ?? 0)
			}))
	);
}

/**
 * Cuánto tiempo queda en «Para revisar» un mail de entradas que rebotó o marcaron como spam
 * (`orders.email_problem`, webhook de Resend). Reenviarlo lo saca; si vuelve a rebotar, vuelve.
 */
export const EMAIL_PROBLEM_VISIBLE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * @typedef {{ id: string, ref: string, slug: string, buyerName: string, at: number,
 *   problem?: 'bounced' | 'complained' | 'suppressed' | null }} UnsentEmail
 */

/**
 * Órdenes aprobadas cuyo mail con las entradas no salió (`email_sent_at` vacío), más viejas que
 * {@link EMAIL_GRACE_MS} (sin las que no tienen mail, como una venta en la puerta sin mail, ni las
 * de mail no pedido; `unsentEmailSql`, la misma condición que el reintento de unsentOrders.js), y
 * las que salió pero Resend avisó que rebotó o lo marcaron como spam
 * (`problem`, de los últimos {@link EMAIL_PROBLEM_VISIBLE_MS}).
 *
 * @param {D1Database | null | undefined} db
 * @param {number} now
 * @returns {Promise<UnsentEmail[]>}
 */
export function unsentEmails(db, now) {
	return runQuery(db, unsentEmailsQuery(now));
}

/**
 * @param {number} now
 * @returns {BatchQuery<UnsentEmail[]>}
 */
export function unsentEmailsQuery(now) {
	return query(
		'mails sin enviar',
		[],
		(db) => [
			db
				.prepare(
					`SELECT id, event_slug, buyer_name, updated_at AS at, NULL AS email_problem FROM orders
				WHERE status = 'approved' AND ${unsentEmailSql()} AND updated_at < ?1
				UNION ALL
				SELECT id, event_slug, buyer_name, email_problem_at AS at, email_problem FROM orders
				WHERE email_problem IS NOT NULL AND email_problem_at > ?2 AND status = 'approved'
					AND email_sent_at IS NOT NULL
				ORDER BY at DESC LIMIT 20`
				)
				.bind(now - EMAIL_GRACE_MS, now - EMAIL_PROBLEM_VISIBLE_MS)
		],
		(results) =>
			rowsOf(results).map((r) => ({
				id: String(r.id),
				ref: orderReference(String(r.id)),
				slug: String(r.event_slug),
				buyerName: String(r.buyer_name),
				at: Number(r.at),
				problem: /** @type {UnsentEmail['problem']} */ (r.email_problem ?? null)
			}))
	);
}

/**
 * Órdenes marcadas para revisar a mano: pago tardío o duplicado (`needs_review`) o una venta en la
 * puerta hecha sin conexión que pasó un límite al sincronizarse (`offline_review`, migración 0051;
 * `reason` = 'door_offline'). Dos consultas unidas, cada una por su índice parcial. `total` y
 * `detail` (en un pago duplicado, el número del otro pago) dicen cuánto se cobró de más: el monto
 * de un pago tiene que ser el total de la orden (applyPayment).
 *
 * @typedef {{ id: string, ref: string, slug: string, reason: string, buyerName: string,
 *   total: number, detail: string | null }} ReviewOrder
 *
 * @param {D1Database | null | undefined} db
 * @returns {Promise<ReviewOrder[]>}
 */
export function reviewOrders(db) {
	return runQuery(db, reviewOrdersQuery());
}

/**
 * @returns {BatchQuery<ReviewOrder[]>}
 */
export function reviewOrdersQuery() {
	return query(
		'órdenes para revisar',
		[],
		(db) => [
			db.prepare(
				`SELECT id, event_slug, needs_review, buyer_name, updated_at, total, review_detail
				FROM orders WHERE needs_review IS NOT NULL
				UNION ALL
				SELECT id, event_slug, 'door_offline', buyer_name, updated_at, total, NULL FROM orders
				WHERE offline_review IS NOT NULL AND needs_review IS NULL
				ORDER BY updated_at DESC LIMIT 50`
			)
		],
		(results) =>
			rowsOf(results).map((r) => ({
				id: String(r.id),
				ref: orderReference(String(r.id)),
				slug: String(r.event_slug),
				reason: String(
					reviewReason(
						String(r.needs_review),
						r.review_detail == null ? null : String(r.review_detail)
					)
				),
				buyerName: String(r.buyer_name),
				total: Number(r.total ?? 0),
				detail:
					r.review_detail === null || r.review_detail === undefined ? null : String(r.review_detail)
			}))
	);
}

/**
 * Eventos (de la lista) que ya tienen cargado el link de la transmisión.
 *
 * @param {D1Database | null | undefined} db
 * @param {string[]} slugs
 * @returns {Promise<Set<string>>}
 */
export function streamLinkSlugs(db, slugs) {
	return runQuery(db, streamLinkSlugsQuery(slugs));
}

/**
 * @param {string[]} slugs
 * @returns {BatchQuery<Set<string>>}
 */
export function streamLinkSlugsQuery(slugs) {
	return query(
		'links de transmisión',
		new Set(),
		(db) =>
			slugs.length
				? [
						db
							.prepare(
								`SELECT event_slug FROM event_ticket_settings
				WHERE stream_link IS NOT NULL AND stream_link != '' AND event_slug IN (${placeholders(slugs)})`
							)
							.bind(...slugs)
					]
				: [],
		(results) => new Set(rowsOf(results).map((r) => String(r.event_slug)))
	);
}

/**
 * Recordatorios que ya tendrían que haber salido (hace más de {@link REMINDER_GRACE_MS}) y no
 * salieron: cuántas órdenes por evento. Usa la misma cuenta que el cron de recordatorios
 * (`dueReminderPlan` y `DUE_REMINDER_WHERE`): una consulta por recordatorio vencido, todas en la
 * misma tanda.
 *
 * @param {D1Database | null | undefined} db
 * @param {{
 *   events: { slug: string, start: number, reminders: boolean, cancelled: boolean }[],
 *   reminders: import('$lib/server/tickets/reminders.js').Reminder[],
 *   now: number
 * }} input
 * @returns {Promise<Map<string, number>>}
 */
export function failedReminders(db, input) {
	return runQuery(db, failedRemindersQuery(input));
}

/**
 * @param {Parameters<typeof failedReminders>[1]} input
 * @returns {BatchQuery<Map<string, number>>}
 */
export function failedRemindersQuery({ events, reminders, now }) {
	const late = now - REMINDER_GRACE_MS;
	const plan = dueReminderPlan({ events, reminders, now: late });
	return query(
		'recordatorios',
		new Map(),
		(db) =>
			plan.map((item) =>
				db
					.prepare(`SELECT COUNT(*) AS n FROM orders o WHERE ${DUE_REMINDER_WHERE}`)
					.bind(...dueReminderParams(item, late))
			),
		(results) => {
			/** @type {Map<string, number>} */
			const out = new Map();
			plan.forEach(({ slug }, i) => {
				const n = Number(rowsOf(results, i)[0]?.n ?? 0);
				if (n) out.set(slug, (out.get(slug) ?? 0) + n);
			});
			return out;
		}
	);
}

/**
 * Envíos masivos que se rindieron (fallaron todos sus intentos; ver tickets/sendState.js), por
 * evento: recordatorios y link de la transmisión (el actual). No se reintentan solos.
 *
 * @param {D1Database | null | undefined} db
 * @param {string[]} slugs
 * @returns {Promise<{ reminders: Map<string, number>, streamLinks: Map<string, number> }>}
 */
export function stuckSends(db, slugs) {
	return runQuery(db, stuckSendsQuery(slugs));
}

/**
 * @param {string[]} slugs
 * @returns {BatchQuery<{ reminders: Map<string, number>, streamLinks: Map<string, number> }>}
 */
export function stuckSendsQuery(slugs) {
	return query(
		'envíos fallidos',
		{ reminders: new Map(), streamLinks: new Map() },
		(db) =>
			slugs.length
				? [failedReminderCountsStatement(db, slugs), ...failedStreamLinkStatements(db, slugs)]
				: [],
		async (results) => ({
			reminders: readFailedReminderCounts(rowsOf(results, 0)),
			streamLinks: await readFailedStreamLinkCounts(rowsOf(results, 1), rowsOf(results, 2))
		})
	);
}

/**
 * La última corrida del chequeo nocturno de integridad de los objetos (null si no hubo ninguna
 * o si la base todavía no tiene la migración 0012).
 *
 * @param {D1Database | null | undefined} db
 * @returns {Promise<import('$lib/server/objects/integrity.js').IntegrityRun | null>}
 */
export function integrityRun(db) {
	return runQuery(db, integrityRunQuery());
}

/**
 * En la tanda la consulta va directo; si la tabla no existe, la tanda falla y, sola, mira antes si
 * existe (`lastIntegrityRun`).
 * @returns {BatchQuery<import('$lib/server/objects/integrity.js').IntegrityRun | null>}
 */
export function integrityRunQuery() {
	return {
		...query(
			'chequeo nocturno',
			/** @type {import('$lib/server/objects/integrity.js').IntegrityRun | null} */ (null),
			(db) => [db.prepare(LAST_INTEGRITY_RUN_SQL)],
			(results) => integrityRunFromRow(rowsOf(results)[0])
		),
		alone: lastIntegrityRun
	};
}

/**
 * Plata de entradas del mes calendario en curso (hora de Argentina): lo cobrado en órdenes
 * aprobadas de los eventos que empiezan este mes (el mes del evento, no el de la compra:
 * ./saleMonth.js), cuántas órdenes y entradas, y el neto del Fondo (aportes − lo que cubrió).
 * Los aportes son los de las entradas solidarias (`fondo_contribution`) más las propinas
 * "Para el Fondo" aprobadas este mes (`fondoTips`, ya sumadas en `fondoNet`; una propina no tiene
 * evento: va por su fecha de aprobación; docs/propinas.md) y lo donado al Fondo de las compras de
 * los eventos de este mes (`FONDO_CONTRIBUTION_SQL`, decisión 0071; en el mismo `fondo_net`).
 *
 * @param {D1Database | null | undefined} db
 * @param {number} now
 * @returns {Promise<MonthMoney | null>}
 */
export function monthMoney(db, now) {
	return runQuery(db, monthMoneyQuery(now));
}

/**
 * `total`: lo recaudado (sin los reembolsos parciales hechos en MP). `mpFee`: la comisión de MP
 * (la que cobró o, si no la informó, la estimada) y `mpFeeEstimated`, la parte estimada; lo neto
 * es `total − mpFee` ($lib/utils/salesGoal.js).
 * @typedef {{ start: number, total: number, orders: number, tickets: number, fondoNet: number,
 *   fondoTips: number, mpFee: number, mpFeeEstimated: number }} MonthMoney
 */

/**
 * Las órdenes del mes y las propinas al Fondo van en la misma tanda, pero si fallan las propinas
 * (sin sus migraciones) cuentan 0, sin romper el resto.
 * @param {number} now
 * @returns {BatchQuery<MonthMoney | null>}
 */
export function monthMoneyQuery(now) {
	const { start, end } = arMonthWindow(now);
	return combineQueries(
		'inicio: plata del mes',
		[
			query(
				'plata del mes',
				/** @type {Record<string, unknown> | null} */ (null),
				(db) => [
					db
						.prepare(
							`SELECT COALESCE(SUM(status = 'approved'), 0) AS orders,
					COALESCE(SUM(CASE WHEN status = 'approved' THEN quantity ELSE 0 END), 0) AS tickets,
					COALESCE(SUM(CASE WHEN status = 'approved' THEN ${REVENUE_SQL} ELSE 0 END), 0) AS total,
					COALESCE(SUM(CASE WHEN status = 'approved' THEN ${MP_FEE_SQL} ELSE 0 END), 0) AS mp_fee,
					COALESCE(SUM(CASE WHEN status = 'approved' THEN ${MP_FEE_ESTIMATED_SQL} ELSE 0 END), 0)
						AS mp_fee_estimated,
					COALESCE(SUM(${FONDO_CONTRIBUTION_SQL}
						- CASE WHEN status = 'approved' THEN fondo_amount ELSE 0 END), 0) AS fondo_net
				FROM orders o
				WHERE (status = 'approved' OR (status = 'refunded' AND donated_at IS NOT NULL))
					AND ${SALE_AT_SQL} >= ?1 AND ${SALE_AT_SQL} < ?2`
						)
						.bind(start, end)
				],
				(results) => rowsOf(results)[0] ?? {}
			),
			query(
				'propinas al fondo del mes',
				{ count: 0, total: 0 },
				(db) => [fondoTipTotalsStatement(db, { from: start, to: end })],
				(results) => readFondoTipTotals(rowsOf(results)[0])
			)
		],
		([row, tips]) =>
			row
				? {
						start,
						total: Number(row.total ?? 0),
						orders: Number(row.orders ?? 0),
						tickets: Number(row.tickets ?? 0),
						fondoNet: Number(row.fondo_net ?? 0) + tips.total,
						fondoTips: tips.total,
						mpFee: Number(row.mp_fee ?? 0),
						mpFeeEstimated: Number(row.mp_fee_estimated ?? 0)
					}
				: null
	);
}

/**
 * `kind: 'account'`: una cuenta o un perfil nuevos (no lo hizo une admin; ver accountEvents.js).
 * `kind: 'tip'`: una propina aprobada (docs/propinas.md).
 * `href`: a dónde lleva el ítem, si no sale de `slug`/`orderId` (cuentas y perfiles).
 * @typedef {{
 *   at: number,
 *   kind: 'order' | 'transfer' | 'refund' | 'audit' | 'checkin' | 'account' | 'tip',
 *   title: string,
 *   who: string,
 *   detail: string,
 *   slug: string | null,
 *   orderId: string | null,
 *   href?: string | null
 * }} ActivityItem
 */

/** Lo que dice el ítem de actividad de una novedad de cuentas (en vez del autor y la acción). */
const ACCOUNT_EVENT_WHO = /** @type {Record<string, string>} */ ({
	[ACCOUNT_EVENT_ACTIONS.accountCreated]: 'Cuenta nueva · Entrar',
	[ACCOUNT_EVENT_ACTIONS.profileCreated]: 'Perfil nuevo · Mi rincón',
	[ACCOUNT_EVENT_ACTIONS.venueResubmitted]: 'Lugar para aprobar · Mi rincón',
	[ACCOUNT_EVENT_ACTIONS.signupAnswersViewed]: 'Respuestas de inscripción · Mi rincón',
	[ACCOUNT_EVENT_ACTIONS.formResponsesViewed]: 'Respuestas de formularios · Mi rincón',
	[ACCOUNT_EVENT_ACTIONS.profileEdited]: 'Perfil editado · Mi rincón',
	[ACCOUNT_EVENT_ACTIONS.manageInviteAccepted]: 'Invitación aceptada · Mi rincón'
});

/**
 * A dónde lleva una entrada del registro que apunta a una cuenta o a un perfil.
 * @param {unknown} type
 * @param {unknown} id
 */
function auditTargetHref(type, id) {
	if (!id) return null;
	if (type === 'account') return accountHref(String(id));
	if (type === 'person') return personHref(String(id));
	if (type === 'profile') return profileHref(String(id));
	return null;
}

const ORDER_KIND = /** @type {const} */ ({
	approved: 'order',
	awaiting_transfer: 'transfer',
	refunded: 'refund'
});

/**
 * Últimos movimientos: compras, transferencias, reembolsos, ingresos en la puerta (juntados por
 * evento cada {@link CHECKIN_BUCKET_MS}, para que una noche de check-in no tape todo lo demás) y
 * acciones de admins (registro de actividad), de la más nueva a la más vieja. `since`: solo lo
 * posterior a ese instante.
 *
 * @param {D1Database | null | undefined} db
 * @param {{ limit?: number, since?: number, titles?: Map<string, string> }} [opts]
 * @returns {Promise<ActivityItem[]>}
 */
export function recentActivity(db, opts = {}) {
	return runQuery(db, recentActivityQuery(opts));
}

/**
 * {@link recentActivity} para una tanda.
 *
 * @param {{ limit?: number, since?: number, titles?: Map<string, string> }} [opts]
 * @returns {BatchQuery<ActivityItem[]>}
 */
export function recentActivityQuery({ limit = 12, since = 0, titles = new Map() } = {}) {
	return mapQuery(recentActivityRowsQuery({ limit, since }), (rows) =>
		activityItems(rows, { limit, titles })
	);
}

/**
 * @typedef {{
 *   orders: Record<string, unknown>[],
 *   audit: Record<string, unknown>[],
 *   checkins: Record<string, unknown>[],
 *   tips: Record<string, unknown>[]
 * }} ActivityRows
 */

/**
 * Las filas de la actividad (sin armar: los títulos de los eventos se pueden poner después, con
 * {@link activityItems}). Las cuatro consultas van juntas y cada una conserva su respaldo (por
 * ejemplo, sin la migración de propinas la de propinas da `[]` y las otras siguen).
 *
 * @param {{ limit?: number, since?: number }} [opts]
 * @returns {BatchQuery<ActivityRows>}
 */
export function recentActivityRowsQuery({ limit = 12, since = 0 } = {}) {
	/** @type {Record<string, unknown>[]} */
	const none = [];
	/**
	 * @param {string} what
	 * @param {string} sql
	 * @param {unknown[]} params
	 */
	const part = (what, sql, params) =>
		query(
			what,
			none,
			(db) => [db.prepare(sql).bind(...params)],
			(results) => rowsOf(results)
		);
	return combineQueries(
		'inicio: actividad',
		[
			part(
				'actividad: órdenes',
				`SELECT id, event_slug, status, buyer_name, buyer_pronouns, quantity, ticket_type, total,
						payment_method, updated_at, created_at, donated_at
					FROM orders WHERE status IN ('approved', 'awaiting_transfer', 'refunded') AND updated_at > ?
					ORDER BY updated_at DESC LIMIT ?`,
				[since, limit]
			),
			part(
				'actividad: registro',
				`SELECT id, at, actor_login, action, target_type, target_id, summary FROM admin_audit
					WHERE at > ? ORDER BY at DESC LIMIT ?`,
				[since, limit]
			),
			part(
				'actividad: ingresos',
				`SELECT event_slug, COUNT(*) AS n, MIN(checked_in_at) AS first, MAX(checked_in_at) AS last
					FROM tickets WHERE checked_in_at > ?1
					GROUP BY event_slug, CAST(checked_in_at / ?3 AS INTEGER) ORDER BY last DESC LIMIT ?2`,
				[since, limit, CHECKIN_BUCKET_MS]
			),
			// Sin la migración 0019 (propinas) la consulta falla y da []. Solo las de Mercado Pago
			// (en pesos): las de PayPal (0071) son en dólares.
			part(
				'actividad: propinas',
				`SELECT id, amount, post_category, post_slug, approved_at FROM tips
					WHERE status = 'approved' AND provider = 'mp' AND approved_at > ?
					ORDER BY approved_at DESC LIMIT ?`,
				[since, limit]
			)
		],
		([orders, audit, checkins, tips]) => ({ orders, audit, checkins, tips })
	);
}

/**
 * Arma la actividad con las filas de {@link recentActivityRowsQuery}.
 *
 * @param {ActivityRows} rows
 * @param {{ limit: number, titles?: Map<string, string> }} opts
 * @returns {ActivityItem[]}
 */
export function activityItems({ orders, audit, checkins, tips }, { limit, titles = new Map() }) {
	/** @type {ActivityItem[]} */
	const items = [];
	for (const o of orders) {
		const kind = ORDER_KIND[/** @type {keyof typeof ORDER_KIND} */ (String(o.status))];
		if (!kind) continue;
		const slug = String(o.event_slug);
		const ref = orderReference(String(o.id));
		const title =
			kind === 'order'
				? o.payment_method === 'transferencia'
					? 'Transferencia confirmada'
					: 'Compra'
				: kind === 'transfer'
					? 'Reservó por transferencia'
					: o.donated_at != null
						? 'Donada al Fondo'
						: 'Reembolso';
		items.push({
			at: Number(o.updated_at),
			kind,
			title,
			who: o.buyer_pronouns ? `${o.buyer_name} (${o.buyer_pronouns})` : String(o.buyer_name),
			detail: `${ref} · ${o.quantity} × ${o.ticket_type} · ${titles.get(slug) ?? slug}`,
			slug,
			orderId: String(o.id)
		});
	}
	for (const a of audit) {
		const accountEvent = ACCOUNT_EVENT_WHO[String(a.action)];
		items.push({
			at: Number(a.at),
			kind: accountEvent ? 'account' : 'audit',
			title: String(a.summary),
			who: accountEvent ?? String(a.actor_login),
			detail: accountEvent ? '' : String(a.action),
			slug: a.target_type === 'event' && a.target_id ? String(a.target_id) : null,
			orderId: null,
			href: auditTargetHref(a.target_type, a.target_id)
		});
	}
	for (const c of checkins) {
		const slug = String(c.event_slug);
		const n = Number(c.n);
		const first = Number(c.first);
		const last = Number(c.last);
		items.push({
			at: last,
			kind: 'checkin',
			title: n === 1 ? '1 ingreso en la puerta' : `${n} ingresos en la puerta`,
			who: titles.get(slug) ?? slug,
			detail:
				n === 1 || arTime(first) === arTime(last)
					? arTime(last)
					: `${arTime(first)} a ${arTime(last)}`,
			slug,
			orderId: null
		});
	}
	for (const t of tips) {
		items.push({
			at: Number(t.approved_at),
			kind: 'tip',
			title: `Propina de ${formatARS(Number(t.amount))}`,
			// Sin publicación (`post_slug` vacío) = desde fondo.kinkyvibe.ar (migración 0052). Se mira
			// el slug y no `source` para que la consulta ande igual sin esa migración.
			who: String(t.post_slug ?? '') || 'Fondo Kinky Vibe',
			detail: t.post_slug ? tipCategoryLabel(String(t.post_category)) : 'fondo.kinkyvibe.ar',
			slug: null,
			orderId: null,
			href: '/admin/estadisticas/propinas'
		});
	}
	items.sort((a, b) => b.at - a.at);
	return items.slice(0, limit);
}

/**
 * Resumen de "desde tu última visita": cuántas compras, transferencias nuevas y acciones de
 * otres admins hubo desde `since`, más la lista de movimientos. Las cuentas y los perfiles nuevos
 * van en la lista pero no cuentan como acciones de admins.
 *
 * @param {D1Database | null | undefined} db
 * @param {{ since: number, login?: string, titles?: Map<string, string> }} opts
 */
export function sinceLastVisit(db, opts) {
	return runQuery(db, sinceLastVisitQuery(opts));
}

/**
 * @typedef {{ since: number, orders: number, money: number, transfers: number, audit: number, items: ActivityItem[] }} SinceLastVisit
 */

/**
 * {@link sinceLastVisit} para una tanda: las cuentas y la lista van juntas. Las tres cuentas de
 * órdenes salen de una sola pasada por `orders`.
 *
 * @param {{ since: number, login?: string, titles?: Map<string, string> }} opts
 * @returns {BatchQuery<SinceLastVisit | null>}
 */
export function sinceLastVisitQuery({ since, login = '', titles }) {
	return combineQueries(
		'inicio: desde tu última visita',
		[
			query(
				'desde tu última visita',
				/** @type {{ orders: number, money: number, transfers: number, audit: number } | null} */ (
					null
				),
				(db) => [
					db
						.prepare(
							`SELECT o.orders, o.money, o.transfers,
								(SELECT COUNT(*) FROM admin_audit WHERE at > ?1 AND actor_login != ?2 AND actor_login != ?3) AS audit
							FROM (
								SELECT
									COALESCE(SUM(CASE WHEN status = 'approved' AND updated_at > ?1 THEN 1 ELSE 0 END), 0) AS orders,
									COALESCE(SUM(CASE WHEN status = 'approved' AND updated_at > ?1 THEN ${REVENUE_SQL} ELSE 0 END), 0) AS money,
									COALESCE(SUM(CASE WHEN status = 'awaiting_transfer' AND created_at > ?1 THEN 1 ELSE 0 END), 0) AS transfers
								FROM orders WHERE status IN ('approved', 'awaiting_transfer')
							) o`
						)
						.bind(since, login, ACCOUNT_EVENT_ACTOR)
				],
				(results) => {
					const row = rowsOf(results)[0];
					return {
						orders: Number(row?.orders ?? 0),
						money: Number(row?.money ?? 0),
						transfers: Number(row?.transfers ?? 0),
						audit: Number(row?.audit ?? 0)
					};
				}
			),
			recentActivityQuery({ since, limit: 15, titles })
		],
		([counts, items]) => (counts ? { since, ...counts, items } : null)
	);
}

/**
 * @typedef {{
 *   slug: string,
 *   title: string,
 *   start: string,
 *   day: string,
 *   location: string,
 *   status: string,
 *   draft: boolean,
 *   unlisted: boolean,
 *   today: boolean,
 *   hasImage: boolean,
 *   thumb: string,
 *   ticketed: boolean,
 *   online: boolean,
 *   fondoEnabled: boolean,
 *   salesNotYet: boolean,
 *   capacity: number | null,
 *   sold: number,
 *   held: number,
 *   revenue: number,
 *   fondoNet: number,
 *   oversold: { type: string, sold: number, capacity: number }[],
 *   progress: import('$lib/utils/salesGoal.js').GoalProgress | null,
 *   profit: import('$lib/admin/ganancia.js').EventProfit | null,
 *   transfers: number,
 *   review: number,
 *   missingStream: boolean,
 *   failedReminders: number,
 *   stuckReminders: number,
 *   stuckStreamLinks: number,
 *   checkedIn: number,
 *   issued: number
 * }} UpcomingEvent
 */

/**
 * Junta los eventos próximos (desde hoy, hora de Argentina, más el de anoche mientras sigue:
 * {@link eventGroup}) con sus números. Sin límite de cantidad (Q16: todos los próximos), del más
 * cercano al más lejano. Los eventos no publicados
 * (`force_unpublished`) no entran; los no listados sí, como borradores.
 *
 * @param {{
 *   events: EventSummary[],
 *   ticketed: Map<string, EventTickets>,
 *   totals?: Map<string, Map<string, TypeTotals>>,
 *   checkins?: Map<string, { tickets: number, checkedIn: number }>,
 *   transfers?: { slug: string, count: number }[],
 *   review?: { slug: string }[],
 *   streamLinks?: Set<string>,
 *   reminders?: Map<string, number>,
 *   stuck?: { reminders: Map<string, number>, streamLinks: Map<string, number> },
 *   venues?: Map<string, import('$lib/admin/eventFormat.js').PanelVenue>,
 *   profits?: Map<string, import('$lib/admin/ganancia.js').EventProfit> | null,
 *   now: number,
 *   skip?: (slug: string) => boolean
 * }} input `venues`: el lugar vinculado de cada evento ({@link eventVenuesQuery}); manda sobre
 *   el «Dónde» en texto libre en `location`. `profits`: la ganancia de cada evento
 *   ($lib/server/tickets/ganancia.js; `null` con Gastos y reparto apagado).
 * @returns {UpcomingEvent[]}
 */
export function upcomingEvents({
	events,
	ticketed,
	totals = new Map(),
	checkins = new Map(),
	transfers = [],
	review = [],
	streamLinks = new Set(),
	reminders = new Map(),
	stuck = { reminders: new Map(), streamLinks: new Map() },
	venues = new Map(),
	profits = null,
	now,
	skip = () => false
}) {
	const transferBy = new Map(transfers.map((t) => [t.slug, t.count]));
	/** @type {Map<string, number>} */
	const reviewBy = new Map();
	for (const r of review) reviewBy.set(r.slug, (reviewBy.get(r.slug) ?? 0) + 1);
	/** @type {UpcomingEvent[]} */
	const out = [];
	for (const e of events) {
		if (e.unpublished || !e.start || skip(e.slug)) continue;
		const group = eventGroup(e.start, now);
		if (group !== 'hoy' && group !== 'proximos') continue;
		const day = arDay(e.start);
		const config = ticketed.get(e.slug);
		const byType = totals.get(e.slug) ?? new Map();
		// `null`: algún tipo no tiene cupo (sin límite), así que el evento tampoco.
		/** @type {number | null} */
		let capacity = 0;
		let sold = 0;
		let held = 0;
		let revenue = 0;
		let mpFee = 0;
		let mpFeeEstimated = 0;
		let fondoNet = 0;
		/** @type {UpcomingEvent['oversold']} */
		const oversold = [];
		for (const t of config?.types ?? []) {
			const c = byType.get(t.id);
			/** @type {number | null} */
			const cap = t.capacity ?? null;
			capacity = capacity === null || cap === null ? null : capacity + cap;
			sold += c?.sold ?? 0;
			held += c?.held ?? 0;
			if (c && cap !== null && c.sold > cap)
				oversold.push({ type: t.name, sold: c.sold, capacity: cap });
		}
		for (const c of byType.values()) {
			revenue += c.revenue;
			mpFee += c.mpFee ?? 0;
			mpFeeEstimated += c.mpFeeEstimated ?? 0;
			fondoNet += c.contribution - c.fondo;
		}
		const ci = checkins.get(e.slug);
		// La ganancia (estimada hasta cerrar la cuenta), solo de los que venden entradas.
		const profit = (config && profits?.get(e.slug)) || null;
		out.push({
			slug: e.slug,
			title: e.title,
			start: e.start,
			day,
			// Un lugar vinculado manda sobre el «Dónde» en texto libre (como en la página).
			location: venues.has(e.slug)
				? panelVenueText(
						/** @type {import('$lib/admin/eventFormat.js').PanelVenue} */ (venues.get(e.slug))
					) || e.location
				: e.location,
			status: config?.status ?? e.status,
			// Borrador = la marca de la agenda (`borrador: true`), que espera «Confirmar». Un evento no
			// listado a propósito no es un borrador: no se destaca ni se pide revisarlo (una sola
			// palabra para cada cosa, como el filtro «A confirmar» y el contador del menú).
			draft: e.unlisted && e.draft === true,
			unlisted: e.unlisted,
			today: group === 'hoy',
			hasImage: Boolean(e.thumb),
			// La portada, tal como la usan las tarjetas del sitio ('' si no tiene): la miniatura del
			// recuadro «Hoy» del Inicio (achicada en producción con `thumbnailUrl`, seo.js).
			thumb: e.thumb ?? '',
			ticketed: Boolean(config),
			online: Boolean(config?.online),
			fondoEnabled: Boolean(config?.fondoEnabled),
			salesNotYet: Boolean(config && config.opensAt !== null && now < config.opensAt),
			capacity,
			sold,
			held,
			revenue,
			fondoNet,
			oversold,
			// Avance contra la meta de venta (`meta_venta`; la de plata, neta de la comisión de MP);
			// sin meta, null (se muestra el cupo).
			progress: config
				? goalProgress(config.goal, { sold, revenue, mpFee, mpFeeEstimated, profit })
				: null,
			profit,
			transfers: transferBy.get(e.slug) ?? 0,
			review: reviewBy.get(e.slug) ?? 0,
			missingStream: Boolean(config?.online && sold > 0 && !streamLinks.has(e.slug)),
			failedReminders: reminders.get(e.slug) ?? 0,
			stuckReminders: stuck.reminders.get(e.slug) ?? 0,
			stuckStreamLinks: stuck.streamLinks.get(e.slug) ?? 0,
			checkedIn: ci?.checkedIn ?? 0,
			issued: ci?.tickets ?? 0
		});
	}
	out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
	return out;
}

/**
 * @typedef {{
 *   id: string,
 *   tone: 'warn' | 'bad' | 'info',
 *   icon: string,
 *   title: string,
 *   text: string,
 *   action: string,
 *   href?: string,
 *   resend?: { orderId: string },
 *   group?: ReviewGroupKind,
 *   name?: string,
 *   retryReminders?: { slug: string },
 *   retryFormSends?: { formId: number },
 *   altFix?: { profileId: number, index: number, src: string, thumb: string },
 *   shrink?: { ownerId: number, imageId: number, url: string, title: string, alt: string, size: number }
 * }} ReviewItem
 *   `altFix`: «Fotos sin descripción» (un campo para escribir qué se ve, contentReview.js);
 *   `shrink`: «Portadas pesadas» (el botón «Achicar»).
 */

/**
 * Tipos de ítem de "Para revisar" que se juntan si hay varios: la higiene de contenido (sin
 * imagen, borradores), los perfiles nuevos de cuentas y los pedidos "Es mi perfil" (ver
 * `groupReviewItems`).
 * @typedef {'image' | 'draft' | 'profile' | 'claim'} ReviewGroupKind
 */

/**
 * "Para revisar": un ítem por cada perfil creado por una cuenta que ninguna admin revisó todavía
 * (`profilesToReview` en cuentas.js). Queda hasta que une admin lo marca como revisado, lo oculta
 * o lo borra desde su ficha; si son varios, `groupReviewItems` los junta en una fila que lleva a
 * Perfiles filtrado.
 *
 * @param {{ id: number, title: string, kind: import('$lib/server/objects/types/perfil.js').ProfileKind, createdAt: number }[]} profiles
 * @param {{ formatWhen?: (ms: number) => string }} [opts]
 * @returns {ReviewItem[]}
 */
export function profileReviewItems(profiles, { formatWhen } = {}) {
	return profiles.map((p) => ({
		id: `profile-${p.id}`,
		tone: 'info',
		icon: 'profile',
		title: `Perfil nuevo: ${p.title}`,
		text: `${KIND_LABELS[p.kind] ?? 'Persona'} · creado desde Mi rincón${formatWhen ? ` ${formatWhen(p.createdAt)}` : ''}`,
		action: 'Revisar',
		href: profileHref(p.id),
		group: 'profile',
		name: p.title
	}));
}

/**
 * "Para revisar": un ítem por cada pedido "Es mi perfil" pendiente (`listClaims` en
 * src/lib/server/amigues/claims.js). Sin el mail de la cuenta: se ve en la ficha del perfil.
 *
 * @param {{ id: number, profileId: number, profileTitle: string, createdAt: number }[]} claims
 * @param {{ formatWhen?: (ms: number) => string }} [opts]
 * @returns {ReviewItem[]}
 */
export function claimReviewItems(claims, { formatWhen } = {}) {
	return claims.map((c) => ({
		id: `claim-${c.id}`,
		tone: 'info',
		icon: 'profile',
		title: `«Es mi perfil»: ${c.profileTitle}`,
		text: `Una cuenta pide hacerse cargo${formatWhen ? ` · ${formatWhen(c.createdAt)}` : ''}`,
		action: 'Revisar',
		href: profileHref(c.profileId),
		group: 'claim',
		name: c.profileTitle
	}));
}

/**
 * "Para revisar" (Q14: todo lo de la propuesta): cada ítem con su acción.
 *
 * @param {{
 *   upcoming: UpcomingEvent[],
 *   transfers: { slug: string, count: number, oldestExpiry: number }[],
 *   unsent: { id: string, ref: string, slug: string, buyerName: string,
 *     problem?: UnsentEmail['problem'] }[],
 *   review: { id: string, ref: string, slug: string, reason: string, buyerName: string,
 *     total?: number, detail?: string | null }[],
 *   titles: Map<string, string>,
 *   links: {
 *     transfers: (slug: string) => string,
 *     order: (slug: string, id?: string) => string,
 *     stream: (slug: string) => string,
 *     edit: (slug: string) => string
 *   },
 *   formatWhen: (ms: number) => string
 * }} input
 * @returns {ReviewItem[]}
 */
export function reviewItems({ upcoming, transfers, unsent, review, titles, links, formatWhen }) {
	/** @type {ReviewItem[]} */
	const items = [];
	/** @param {string} slug */
	const title = (slug) => titles.get(slug) ?? slug;
	/** @param {number} n @param {string} one @param {string} many */
	const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

	for (const t of transfers) {
		items.push({
			id: `transfer-${t.slug}`,
			tone: 'warn',
			icon: 'transfer',
			title: `${plural(t.count, 'transferencia', 'transferencias')} esperando confirmación`,
			text: `${title(t.slug)} · la más vieja vence ${formatWhen(t.oldestExpiry)}`,
			action: 'Revisar',
			href: links.transfers(t.slug)
		});
	}
	for (const o of review) {
		// Un pago de más de una diferencia: es de otro monto que la orden (va en el detalle).
		if (isChargeReview(o.detail)) {
			items.push({
				id: `review-${o.id}`,
				tone: 'bad',
				icon: 'alert',
				title: `Pago de más de una diferencia: ${o.buyerName}`,
				text: `${o.ref} · ${title(o.slug)} · ${o.detail}`,
				action: 'Ver orden',
				href: links.order(o.slug, o.id)
			});
			continue;
		}
		items.push({
			id: `review-${o.id}`,
			tone: 'bad',
			icon: 'alert',
			title:
				o.reason === 'duplicate_payment'
					? `Pago duplicado de ${o.buyerName}`
					: o.reason === 'chargeback_won'
						? `Contracargo resuelto a favor: compra de ${o.buyerName}`
						: o.reason === 'door_offline'
							? `Venta sin conexión de ${o.buyerName} para revisar`
							: `Pago tardío de ${o.buyerName} (la reserva había vencido)`,
			// Un pago duplicado es del mismo monto que la orden: cuánto se cobró de más y con qué pago.
			text:
				o.reason === 'duplicate_payment' && o.total
					? `${o.ref} · ${title(o.slug)} · otro cobro de ${formatARS(o.total)}${o.detail ? ` (Mercado Pago n.° ${o.detail})` : ''}`
					: `${o.ref} · ${title(o.slug)}`,
			action: 'Ver orden',
			href: links.order(o.slug, o.id)
		});
	}
	for (const o of unsent) {
		// Salió, pero Resend avisó que rebotó o que lo marcaron como spam: reenviar a la misma
		// dirección no sirve; se mira la orden (docs/mails.md, «Rebotes y quejas»).
		if (o.problem) {
			items.push({
				id: `mail-${o.id}`,
				tone: 'bad',
				icon: 'mail',
				title:
					o.problem === 'complained'
						? `${o.buyerName} marcó como spam el mail de las entradas`
						: `Rebotó el mail de ${o.buyerName}`,
				text: `${o.ref} · ${title(o.slug)}`,
				action: 'Ver orden',
				href: links.order(o.slug, o.id)
			});
			continue;
		}
		items.push({
			id: `mail-${o.id}`,
			tone: 'bad',
			icon: 'mail',
			title: `No salió el mail de ${o.buyerName}`,
			text: `${o.ref} · ${title(o.slug)}`,
			action: 'Reenviar',
			resend: { orderId: o.id }
		});
	}
	for (const e of upcoming) {
		for (const o of e.oversold) {
			items.push({
				id: `oversold-${e.slug}-${o.type}`,
				tone: 'bad',
				icon: 'alert',
				title: `Cupo sobrevendido: ${e.title}`,
				text: `${o.type}: ${o.sold} vendidas para un cupo de ${o.capacity}`,
				action: 'Ver ventas',
				href: links.order(e.slug)
			});
		}
		if (e.missingStream) {
			items.push({
				id: `stream-${e.slug}`,
				tone: 'warn',
				icon: 'link',
				title: `${e.title}: falta el link de la transmisión`,
				text: `${plural(e.sold, 'persona compró', 'personas compraron')} y lo espera${e.sold === 1 ? '' : 'n'}`,
				action: 'Cargar link',
				href: links.stream(e.slug)
			});
		}
		if (e.failedReminders) {
			items.push({
				id: `reminder-${e.slug}`,
				tone: 'bad',
				icon: 'bell',
				title: `Recordatorios que no salieron: ${e.title}`,
				text: `${plural(e.failedReminders, 'orden sin su recordatorio', 'órdenes sin su recordatorio')}; el próximo cron lo reintenta`,
				action: 'Ver evento',
				href: links.order(e.slug)
			});
		}
		if (e.stuckReminders) {
			items.push({
				id: `reminder-failed-${e.slug}`,
				tone: 'bad',
				icon: 'bell',
				title: `Recordatorios que fallaron: ${e.title}`,
				text: `${plural(e.stuckReminders, 'orden', 'órdenes')} sin su recordatorio después de varios intentos (ver logs); ya no se reintenta solo`,
				action: 'Reintentar',
				retryReminders: { slug: e.slug }
			});
		}
		if (e.stuckStreamLinks) {
			items.push({
				id: `stream-failed-${e.slug}`,
				tone: 'bad',
				icon: 'link',
				title: `El link de la transmisión no le llegó a todes: ${e.title}`,
				text: `${plural(e.stuckStreamLinks, 'orden', 'órdenes')} sin el link después de varios intentos (ver logs); "Enviar el link a todes" lo reintenta`,
				action: 'Ver link',
				href: links.stream(e.slug)
			});
		}
	}
	// Los borradores también: así la cuenta coincide con el filtro "Sin imagen" de Eventos.
	for (const e of upcoming) {
		if (!e.hasImage) {
			items.push({
				id: `image-${e.slug}`,
				tone: 'info',
				icon: 'image',
				title: `${e.title} no tiene imagen`,
				text: 'Sin imagen no se ve bien en el calendario ni al compartir',
				action: 'Agregar',
				href: links.edit(e.slug),
				group: 'image',
				name: e.title
			});
		}
	}
	for (const e of upcoming) {
		if (e.draft) {
			items.push({
				id: `draft-${e.slug}`,
				tone: 'info',
				icon: 'draft',
				title: `Borrador sin publicar: ${e.title}`,
				text: 'No aparece en el calendario',
				action: 'Revisar',
				href: links.edit(e.slug),
				group: 'draft',
				name: e.title
			});
		}
	}
	return items;
}

/** Dónde se cargan los datos para transferir. */
export const TRANSFER_SETTINGS_HREF = '/admin/ajustes/cobros';
/** El aviso cuando un evento ofrece transferencia y no hay datos (el editor dice lo mismo). */
export const TRANSFER_MISSING_TEXT =
	'Activaste transferencia pero faltan los datos en Ajustes → Cobros: por ahora no se ofrece';

/**
 * "Para revisar": un aviso si algún evento que viene (con entradas y no cancelado) tiene tildada
 * «Transferencia» pero no hay datos para transferir (ni en Ajustes → Cobros ni en
 * TICKETS_TRANSFER_INFO). La compra esconde la opción en silencio (`methodsFor` en
 * tickets/checkout.js); esto lo hace visible. Nunca muestra los datos en sí: solo si faltan.
 *
 * @param {{
 *   upcoming: UpcomingEvent[],
 *   ticketed: Map<string, Pick<EventTickets, 'paymentMethods'>>,
 *   transferReady: boolean
 * }} input
 * @returns {ReviewItem | null}
 */
export function transferMissingItem({ upcoming, ticketed, transferReady }) {
	if (transferReady) return null;
	const events = upcoming.filter(
		(e) =>
			e.ticketed &&
			e.status !== 'cancelado' &&
			ticketed.get(e.slug)?.paymentMethods?.includes('transferencia')
	);
	if (!events.length) return null;
	return {
		id: 'transfer-missing',
		tone: 'warn',
		icon: 'transfer',
		title: TRANSFER_MISSING_TEXT,
		text: `${events.length === 1 ? 'En' : `En ${events.length} eventos:`} ${events.map((e) => e.title).join(', ')}`,
		action: 'Completar',
		href: TRANSFER_SETTINGS_HREF
	};
}

/**
 * Una fila de "Para revisar" que junta varios ítems del mismo tipo. Con `href` la fila lleva a
 * una lista filtrada que muestra exactamente esos ítems; sin `href`, se despliega ahí mismo.
 * @typedef {{
 *   id: string,
 *   tone: 'info' | 'bad',
 *   icon: string,
 *   title: string,
 *   text: string,
 *   action: string,
 *   href?: string,
 *   items: ReviewItem[]
 * }} ReviewGroup
 */

/** @typedef {({ kind: 'item' } & ReviewItem) | ({ kind: 'group' } & ReviewGroup)} ReviewRow */

/**
 * Agrupa lo repetitivo de "Para revisar": lo urgente (plata, entradas, gente) queda de a uno,
 * y cada tipo de higiene de contenido con `min` o más ítems pasa a ser una sola fila con la
 * cuenta. Con menos, quedan de a uno (un solo ítem es más útil con su acción directa).
 * Conserva el orden: los grupos van donde estaba su primer ítem.
 *
 * @param {ReviewItem[]} items
 * @param {{ links: { noImage: string, profiles?: string }, min?: number }} opts
 * @returns {ReviewRow[]}
 */
export function groupReviewItems(items, { links, min = 2 }) {
	/** @type {Map<ReviewGroupKind, ReviewItem[]>} */
	const byKind = new Map();
	for (const i of items) {
		if (i.group) byKind.set(i.group, [...(byKind.get(i.group) ?? []), i]);
	}
	/** @param {number} n @param {string} one @param {string} many */
	const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
	/** @type {Record<ReviewGroupKind, (list: ReviewItem[]) => ReviewGroup>} */
	const make = {
		image: (list) => ({
			id: 'group-image',
			tone: 'info',
			icon: 'image',
			title: plural(list.length, 'evento próximo sin imagen', 'eventos próximos sin imagen'),
			text: 'Sin imagen no se ven bien en el calendario ni al compartir',
			action: 'Ver',
			href: links.noImage,
			items: list
		}),
		// El filtro "Borradores" de Eventos incluye los de eventos pasados: se despliega acá.
		draft: (list) => ({
			id: 'group-draft',
			tone: 'info',
			icon: 'draft',
			title: plural(list.length, 'borrador sin publicar', 'borradores sin publicar'),
			text: 'Eventos próximos que no aparecen en el calendario',
			action: 'Ver',
			items: list
		}),
		profile: (list) => ({
			id: 'group-profile',
			tone: 'info',
			icon: 'profile',
			title: plural(list.length, 'perfil nuevo para revisar', 'perfiles nuevos para revisar'),
			text: 'Creados desde Mi rincón; quedan acá hasta que los marques como revisados',
			action: 'Ver',
			href: links.profiles ?? PROFILES_TO_REVIEW_HREF,
			items: list
		}),
		claim: (list) => ({
			id: 'group-claim',
			tone: 'info',
			icon: 'profile',
			title: plural(list.length, 'pedido «Es mi perfil»', 'pedidos «Es mi perfil»'),
			text: 'Cuentas que piden hacerse cargo de un perfil que ya existe',
			action: 'Ver',
			href: PROFILE_CLAIMS_HREF,
			items: list
		})
	};
	/** @type {ReviewRow[]} */
	const rows = [];
	/** @type {Set<ReviewGroupKind>} */
	const placed = new Set();
	for (const i of items) {
		const list = i.group ? (byKind.get(i.group) ?? []) : [];
		if (!i.group || list.length < min) {
			rows.push({ kind: 'item', ...i });
		} else if (!placed.has(i.group)) {
			placed.add(i.group);
			rows.push({ kind: 'group', ...make[i.group](list) });
		}
	}
	return rows;
}

/**
 * "Para revisar": una sola fila con lo que encontró el último chequeo nocturno de integridad de
 * los objetos (se despliega con cada problema: código y slug). Nada si la última corrida salió
 * bien o si no hubo ninguna.
 *
 * @param {import('$lib/server/objects/integrity.js').IntegrityRun | null} run
 * @param {{ formatWhen?: (ms: number) => string }} [opts]
 * @returns {ReviewRow | null}
 */
export function integrityReviewRow(run, { formatWhen } = {}) {
	if (!run || run.count <= 0) return null;
	/** @param {number} n @param {string} one @param {string} many */
	const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
	/** @type {Map<string, number>} */
	const byCode = new Map();
	for (const p of run.problems) byCode.set(p.code, (byCode.get(p.code) ?? 0) + 1);
	const codes = [...byCode].map(([code, n]) => (n > 1 ? `${code} ×${n}` : code)).join(', ');
	/** @type {ReviewItem[]} */
	const items = run.problems.map((p, i) => {
		const where =
			p.slug ??
			(p.objectId !== undefined
				? `objeto ${p.objectId}`
				: p.edgeId !== undefined
					? `relación ${p.edgeId}`
					: (p.type ?? ''));
		return {
			id: `integrity-${i}`,
			tone: 'bad',
			icon: 'alert',
			title: p.code,
			text: '',
			action: '',
			name: where ? `${p.code} · ${where}` : p.code
		};
	});
	const hidden = run.count - run.problems.length;
	if (hidden > 0) {
		items.push({
			id: 'integrity-more',
			tone: 'bad',
			icon: 'alert',
			title: 'más',
			text: '',
			action: '',
			name: `y ${plural(hidden, 'problema más', 'problemas más')} (ver los logs del cron)`
		});
	}
	const when = formatWhen ? ` · revisado ${formatWhen(run.ranAt)}` : '';
	return {
		kind: 'group',
		id: 'group-integrity',
		tone: 'bad',
		icon: 'alert',
		title: `Chequeo nocturno: ${plural(run.count, 'problema', 'problemas')} en los datos`,
		text: `${codes || 'sin detalle'}${when}. No se arregla solo.`,
		action: 'Ver',
		items
	};
}

/**
 * La etiqueta Online en la base: los eventos cuya lista de etiquetas (lo que quedó en `data.tags`
 * o un edge `etiqueta`, ver etiquetasEdges.js) tiene algo que dice «online» o «virtual». Es solo
 * un primer corte barato (en SQL no se puede sacar tildes como `normalizePlaceText`): quién avisa
 * de verdad lo decide `onlineTagMismatch`, en JS, sobre estos pocos.
 */
const ONLINE_TAG_LIKE = `(lower(TAG) LIKE '%online%' OR lower(TAG) LIKE '%virtual%')`;

/**
 * "Para revisar": cuántos eventos tienen la etiqueta «Online» y además un lugar (vinculado o en
 * texto libre), con la misma regla que el aviso del editor, la ficha y el filtro de Eventos
 * (`onlineTagMismatch`) y la misma ventana que ese filtro (`onlineReviewTest`: los que vienen y
 * los de los últimos 30 días, sin los despublicados). Las etiquetas y el «Dónde» están en el JSON
 * del evento, así que no se puede contar del todo en SQL: una sola sentencia trae los candidatos
 * (los que tienen una etiqueta que dice online o virtual, que son pocos) con si tienen lugar
 * vinculado, y el resto se decide acá. Corre en cada carga del panel (la tanda del Inicio y la de
 * los contadores del menú): no trae los eventos viejos ni el cuerpo, que no mira.
 * `null` si falla (el contador y la fila no aparecen).
 *
 * @param {number} now
 * @returns {BatchQuery<number | null>}
 */
export function onlineMismatchCountQuery(now) {
	return query(
		'eventos «Online» con lugar',
		null,
		(db) => [
			db
				.prepare(
					`SELECT o.title, CASE WHEN json_valid(o.data) THEN json_remove(o.data, '$.body') ELSE o.data END AS data,
					o.visibility, ${tagEdgesColumn('o')} AS tag_edges,
					EXISTS (SELECT 1 FROM edges v JOIN objects p ON p.id = v.to_id
						WHERE v.from_id = o.id AND v.kind = 'lugar' AND p.deleted_at IS NULL) AS has_venue
				FROM objects o
				WHERE o.type = 'evento' AND o.deleted_at IS NULL AND (o.start_at IS NULL OR o.start_at >= ?1) AND (
					EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(o.data) THEN o.data ELSE '{}' END, '$.tags') j
						WHERE j.type = 'text' AND ${ONLINE_TAG_LIKE.replaceAll('TAG', 'j.value')})
					OR EXISTS (SELECT 1 FROM edges e JOIN objects t ON t.id = e.to_id
						WHERE e.from_id = o.id AND e.kind = '${TAG_EDGE}'
						AND ${ONLINE_TAG_LIKE.replaceAll('TAG', "json_extract(t.data, '$.key')")}))`
				)
				// Con margen: el corte exacto, por día de Argentina, lo hace `onlineReviewTest`.
				.bind(now - (ONLINE_MISMATCH_DAYS + 2) * 24 * 60 * 60 * 1000)
		],
		(results) => {
			const inWindow = onlineReviewTest(todayInArgentina(new Date(now)));
			return rowsOf(results).filter((r) => {
				const meta = onlineCandidateMeta(r);
				if (!meta) return false;
				return inWindow({
					start: parseEventDate(/** @type {any} */ (meta.start)).date,
					unpublished: r.visibility === 'hidden',
					onlineMismatch: onlineTagMismatch(meta, { hasVenue: Number(r.has_venue) === 1 })
				});
			}).length;
		}
	);
}

/**
 * Lo que mira `onlineTagMismatch` de un candidato, como lo arma `eventToMeta` (contenido/eventos.js):
 * lo de `data.extra` y encima lo de `data`, con la lista de etiquetas entera. `null` si el JSON está
 * roto.
 * @param {Record<string, unknown>} row
 * @returns {Record<string, unknown> | null}
 */
function onlineCandidateMeta(row) {
	let data;
	try {
		data = JSON.parse(String(row.data));
	} catch {
		return null;
	}
	if (!data || typeof data !== 'object') return null;
	const full = withTagEdges(data, tagEdgesFromColumn(row.tag_edges));
	const extra = full.extra && typeof full.extra === 'object' ? full.extra : {};
	/** @type {Record<string, unknown>} */
	const meta = { ...extra, tags: Array.isArray(full.tags) ? full.tags : [] };
	for (const key of ['start', 'location', 'location_name']) {
		if (full[key] !== undefined) meta[key] = full[key];
	}
	return meta;
}

/**
 * Lo mismo que {@link onlineMismatchCountQuery}, solo.
 * @param {D1Database | null | undefined} db
 * @param {number} now
 */
export function onlineMismatchCount(db, now) {
	return runQuery(db, onlineMismatchCountQuery(now));
}

/**
 * "Para revisar": la fila de los eventos con lugar y etiqueta «Online», que lleva a esa lista en
 * Panel → Eventos. Nada si no hay ninguno (o si la cuenta falló).
 * @param {number | null} count ver {@link onlineMismatchCountQuery}
 * @returns {ReviewItem | null}
 */
export function onlineMismatchItem(count) {
	if (!count || count <= 0) return null;
	return {
		id: 'online-mismatch',
		tone: 'warn',
		icon: 'place',
		title: `${count} ${count === 1 ? 'evento' : 'eventos'} con lugar y etiqueta «Online»`,
		text: 'Cada parte del sitio los lee distinto: si es presencial, sacale la etiqueta; si es online, el lugar',
		action: 'Ver',
		href: ONLINE_MISMATCH_HREF
	};
}

/**
 * "en 3 h", "en 40 min" o "jue 2, 14:00" (hora de Argentina).
 * @param {number} ms
 * @param {number} now
 */
export function whenLabel(ms, now) {
	const diff = ms - now;
	if (diff > 0 && diff < 60 * 60 * 1000) return `en ${Math.max(1, Math.round(diff / 60000))} min`;
	if (diff > 0 && diff < 24 * 60 * 60 * 1000) return `en ${Math.round(diff / 3600000)} h`;
	return argDateList(ms, { now });
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Días que cubre la agenda del Inicio (hoy incluido). */
export const AGENDA_DAYS = 7;
/** En la actividad, los ingresos en la puerta se juntan por evento y por esta ventana. */
export const CHECKIN_BUCKET_MS = 30 * 60 * 1000;

const WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

/**
 * "Hoy", "Mañana", "Ayer" o "vie 2/10" para un día `YYYY-MM-DD`.
 * @param {string} day
 * @param {string} today
 */
export function dayLabel(day, today) {
	const d = new Date(`${day}T12:00:00Z`);
	const diff = Math.round((d.getTime() - new Date(`${today}T12:00:00Z`).getTime()) / DAY_MS);
	if (diff === 0) return 'Hoy';
	if (diff === 1) return 'Mañana';
	if (diff === -1) return 'Ayer';
	return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
}

/**
 * "21:30" en hora de Argentina.
 * @param {number} ms
 */
export function arTime(ms) {
	const d = arClock(ms);
	return `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/**
 * Transferencias esperando confirmación que vencen entre `now` y `until`, por evento y día
 * (hora de Argentina): cuántas y la primera en vencer. Para la agenda.
 *
 * @param {D1Database | null | undefined} db
 * @param {number} now
 * @param {number} until
 * @returns {Promise<{ slug: string, day: string, count: number, first: number }[]>}
 */
export function expiringTransfers(db, now, until) {
	return runQuery(db, expiringTransfersQuery(now, until));
}

/**
 * @param {number} now
 * @param {number} until
 * @returns {BatchQuery<{ slug: string, day: string, count: number, first: number }[]>}
 */
export function expiringTransfersQuery(now, until) {
	return query(
		'transferencias por vencer',
		[],
		(db) => [
			db
				.prepare(
					`SELECT event_slug, COUNT(*) AS n, MIN(expires_at) AS first FROM orders
				WHERE status = 'awaiting_transfer' AND expires_at > ?1 AND expires_at < ?2
				GROUP BY event_slug, CAST((expires_at + ?3) / ?4 AS INTEGER) ORDER BY first`
				)
				.bind(now, until, AR_UTC_OFFSET_MS, DAY_MS)
		],
		(results) =>
			rowsOf(results).map((r) => ({
				slug: String(r.event_slug),
				day: arDay(Number(r.first)),
				count: Number(r.n),
				first: Number(r.first)
			}))
	);
}

/**
 * @typedef {{
 *   id: string,
 *   at: number,
 *   kind: 'event' | 'sales-open' | 'sales-close' | 'type-close' | 'transfers' | 'reminder',
 *   title: string,
 *   text: string,
 *   href: string | null,
 *   past: boolean,
 *   time?: string
 * }} AgendaItem
 * @typedef {{ day: string, label: string, items: AgendaItem[] }} AgendaDay
 */

/**
 * Agenda de los próximos {@link AGENDA_DAYS} días (desde la medianoche de hoy, hora de
 * Argentina): eventos, aperturas y cierres de venta, cierres de un tipo de entrada (la
 * anticipada), transferencias que vencen y recordatorios por mail programados. Agrupada por día
 * (solo los días con algo), cada ítem con su link en el panel. Lo de hoy que ya pasó queda
 * marcado con `past`.
 *
 * @param {{
 *   events: EventSummary[],
 *   ticketed: Map<string, EventTickets>,
 *   transfers?: { slug: string, count: number, first: number }[],
 *   reminders?: import('$lib/server/tickets/reminders.js').Reminder[],
 *   now: number,
 *   days?: number,
 *   skip?: (slug: string) => boolean,
 *   links: {
 *     event: (slug: string, opts?: { tickets?: boolean }) => string,
 *     orders: (slug: string) => string,
 *     transfers: (slug: string) => string,
 *     reminders: string
 *   }
 * }} input
 * @returns {AgendaDay[]}
 */
export function agendaItems({
	events,
	ticketed,
	transfers = [],
	reminders = [],
	now,
	days = AGENDA_DAYS,
	skip = () => false,
	links
}) {
	const from = arDayStart(now);
	const until = from + days * DAY_MS;
	const today = arDay(now);
	/** @param {number | null | undefined} t @returns {t is number} */
	const inWindow = (t) => typeof t === 'number' && Number.isFinite(t) && t >= from && t < until;
	/** @type {AgendaItem[]} */
	const items = [];
	/** @type {Map<string, string>} */
	const titles = new Map();

	for (const e of events) {
		if (e.unpublished || !e.start || skip(e.slug)) continue;
		titles.set(e.slug, e.title);
		const config = ticketed.get(e.slug);
		const start = Date.parse(e.start);
		const cancelled = (config?.status ?? e.status) === 'cancelado';
		if (inWindow(start)) {
			items.push({
				id: `event-${e.slug}`,
				at: start,
				kind: 'event',
				title: e.title,
				text: [
					cancelled ? 'Cancelado' : '',
					e.draft === true ? 'Borrador' : e.unlisted ? 'No listado' : '',
					config?.online ? 'Online' : e.location
				]
					.filter(Boolean)
					.join(' · '),
				href: links.event(e.slug, { tickets: Boolean(config) }),
				past: start < now
			});
		}
		if (!config || cancelled) continue;
		if (inWindow(config.opensAt)) {
			items.push({
				id: `open-${e.slug}`,
				at: config.opensAt,
				kind: 'sales-open',
				title: `Abre la venta: ${e.title}`,
				text: '',
				href: links.orders(e.slug),
				past: config.opensAt < now
			});
		}
		// Si la venta cierra al empezar el evento, ese cierre ya es el evento mismo.
		if (inWindow(config.closesAt) && config.closesAt !== start) {
			items.push({
				id: `close-${e.slug}`,
				at: config.closesAt,
				kind: 'sales-close',
				title: `Cierra la venta: ${e.title}`,
				text: '',
				href: links.orders(e.slug),
				past: config.closesAt < now
			});
		}
		for (const t of config.types) {
			const at = t.closesAt;
			if (!inWindow(at)) continue;
			if (config.closesAt !== null && at >= config.closesAt) continue;
			items.push({
				id: `type-${e.slug}-${t.id}`,
				at,
				kind: 'type-close',
				title: `Cierra «${t.name}»: ${e.title}`,
				text: 'Los otros tipos siguen a la venta',
				href: links.orders(e.slug),
				past: at < now
			});
		}
		if (config.reminders && Number.isFinite(start) && start > now) {
			for (const { reminder: r, due: at, eve } of reminderSchedule(reminders, start)) {
				if (!inWindow(at)) continue;
				items.push({
					id: `reminder-${e.slug}-${reminderId(r)}`,
					at,
					kind: 'reminder',
					title: `Recordatorio por mail: ${e.title}`,
					text: describeScheduledReminder(r, eve),
					href: links.reminders,
					past: at < now
				});
			}
		}
	}
	for (const t of transfers) {
		if (!inWindow(t.first) || skip(t.slug)) continue;
		items.push({
			id: `transfers-${t.slug}-${arDay(t.first)}`,
			at: t.first,
			kind: 'transfers',
			title: t.count === 1 ? 'Vence 1 transferencia' : `Vencen ${t.count} transferencias`,
			text: `${titles.get(t.slug) ?? t.slug} · sin confirmar`,
			href: links.transfers(t.slug),
			past: t.first < now
		});
	}
	items.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
	/** @type {AgendaDay[]} */
	const out = [];
	for (const item of items) {
		const day = arDay(item.at);
		let group = out.at(-1);
		if (!group || group.day !== day) {
			group = { day, label: dayLabel(day, today), items: [] };
			out.push(group);
		}
		group.items.push({ ...item, time: arTime(item.at) });
	}
	return out;
}

/**
 * `channels`: entradas por canal (la regla única de $lib/utils/saleChannel.js).
 * @typedef {{ days: { day: string, count: number }[],
 *   channels: Record<import('$lib/utils/saleChannel.js').SaleChannel, number> }} SalesTrend
 */

/**
 * Ventas de un evento por día (fecha de la compra, hora de Argentina) en los últimos `days` días
 * hasta hoy inclusive, y cuántas entradas salieron por cada canal (online, puerta, cortesía y
 * cargadas a mano: {@link countByChannel}). La columna `channel` llega con la migración del modo
 * puerta: sin ella todo lo cobrado cuenta como online.
 * Una sola ida a la base (un batch).
 *
 * @param {D1Database | null | undefined} db
 * @param {string} slug
 * @param {number} now
 * @param {number} [days]
 * @returns {Promise<SalesTrend | null>}
 */
export function eventSalesTrend(db, slug, now, days = 7) {
	return runQuery(db, eventSalesTrendQuery(slug, now, days));
}

/**
 * {@link eventSalesTrend} para una tanda. Sin la columna `channel` la tanda falla y, sola, vuelve a
 * probar sin ella.
 *
 * @param {string} slug
 * @param {number} now
 * @param {number} [days]
 * @returns {BatchQuery<SalesTrend | null>}
 */
export function eventSalesTrendQuery(slug, now, days = 7) {
	const from = arDayStart(now) - (days - 1) * DAY_MS;
	/** @param {D1Database} db */
	const byDay = (db) =>
		db
			.prepare(
				`SELECT CAST((created_at - ?1) / ?2 AS INTEGER) AS d, SUM(quantity) AS n FROM orders
				WHERE event_slug = ?3 AND status = 'approved' AND created_at >= ?1
				GROUP BY d`
			)
			.bind(from, DAY_MS, slug);
	/** @param {D1Database} db @param {boolean} withChannel */
	const byChannel = (db, withChannel) =>
		db
			.prepare(
				`SELECT ${withChannel ? 'channel' : "'online'"} AS channel, payment_method,
					SUM(quantity) AS quantity
					FROM orders WHERE event_slug = ? AND status = 'approved' GROUP BY 1, 2`
			)
			.bind(slug);
	/** @param {import('$lib/server/db/batch.js').D1Result[]} res */
	const read = (res) => {
		/** @type {Map<number, number>} */
		const counts = new Map();
		for (const r of rowsOf(res, 0)) counts.set(Number(r.d), Number(r.n ?? 0));
		const channels = countByChannel(
			rowsOf(res, 1).map((r) => ({
				channel: r.channel == null ? null : String(r.channel),
				payment_method: r.payment_method == null ? null : String(r.payment_method),
				quantity: Number(r.quantity ?? 0)
			}))
		);
		return {
			days: Array.from({ length: days }, (_, i) => ({
				day: arDay(from + i * DAY_MS),
				count: counts.get(i) ?? 0
			})),
			channels
		};
	};
	return {
		...query(
			'ventas por día',
			/** @type {SalesTrend | null} */ (null),
			(db) => [byDay(db), byChannel(db, true)],
			read
		),
		alone: async (db) => {
			let res;
			try {
				res = await db.batch([byDay(db), byChannel(db, true)]);
			} catch (error) {
				if (!/channel/i.test(String(/** @type {Error} */ (error)?.message ?? error))) throw error;
				res = await db.batch([byDay(db), byChannel(db, false)]);
			}
			return read(/** @type {import('$lib/server/db/batch.js').D1Result[]} */ (res));
		}
	};
}

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   sold: number,
 *   held: number,
 *   capacity: number | null,
 *   over: number,
 *   closed: boolean
 * }} SalesType
 * @typedef {{
 *   event: UpcomingEvent,
 *   others: { slug: string, title: string }[],
 *   when: string,
 *   types: SalesType[],
 *   trend: (Omit<SalesTrend, 'days'> & { days: { day: string, label: string, count: number }[] }) | null
 * }} SalesSummary
 */

/** @param {UpcomingEvent[]} upcoming */
function focusCandidates(upcoming) {
	const candidates = upcoming.filter((e) => e.ticketed && !e.draft && e.status !== 'cancelado');
	return { candidates, today: candidates.filter((e) => e.today) };
}

/**
 * Los eventos que puede elegir {@link salesFocus}, sin saber todavía cuánto vendió cada uno (no
 * cambia ni cuáles son ni su orden): todos los de hoy con entradas o, si no hay, el próximo. Así
 * su tendencia de ventas va en la misma tanda que los totales.
 *
 * @param {UpcomingEvent[]} upcoming
 * @returns {string[]}
 */
export function salesFocusSlugs(upcoming) {
	const { candidates, today } = focusCandidates(upcoming);
	return (today.length ? today : candidates.slice(0, 1)).map((e) => e.slug);
}

/**
 * El evento del bloque de ventas: de los de hoy con entradas, el que más vendió; si no hay, el
 * próximo con entradas. Cancelados y borradores no cuentan. `others`: los otros de hoy.
 *
 * @param {UpcomingEvent[]} upcoming
 * @returns {{ event: UpcomingEvent, others: { slug: string, title: string }[] } | null}
 */
export function salesFocus(upcoming) {
	const { candidates, today } = focusCandidates(upcoming);
	if (today.length) {
		const event = today.reduce((best, e) => (e.sold > best.sold ? e : best));
		return {
			event,
			others: today.filter((e) => e !== event).map((e) => ({ slug: e.slug, title: e.title }))
		};
	}
	return candidates.length ? { event: candidates[0], others: [] } : null;
}

/**
 * Resumen de ventas del evento elegido: por tipo (vendidas, reservadas, cupo o `null` si no
 * tiene, cuánto se pasó del cupo, si ese tipo ya cerró) y la tendencia por día.
 *
 * @param {{
 *   focus: { event: UpcomingEvent, others: { slug: string, title: string }[] },
 *   config: EventTickets | undefined,
 *   totals: Map<string, Map<string, TypeTotals>>,
 *   trend: SalesTrend | null,
 *   now: number
 * }} input
 * @returns {SalesSummary}
 */
export function salesSummary({ focus, config, totals, trend, now }) {
	const byType = totals.get(focus.event.slug) ?? new Map();
	const today = arDay(now);
	const start = Date.parse(focus.event.start);
	return {
		...focus,
		when: `${dayLabel(focus.event.day, today)}${Number.isFinite(start) ? ` · ${arTime(start)}` : ''}`,
		types: (config?.types ?? []).map((t) => {
			const c = byType.get(t.id);
			const sold = c?.sold ?? 0;
			/** @type {number | null} */
			const capacity = t.capacity ?? null;
			return {
				id: t.id,
				name: t.name,
				sold,
				held: c?.held ?? 0,
				capacity,
				over: capacity !== null && sold > capacity ? sold - capacity : 0,
				closed: t.closesAt != null && t.closesAt <= now
			};
		}),
		trend: trend
			? { ...trend, days: trend.days.map((d) => ({ ...d, label: dayLabel(d.day, today) })) }
			: null
	};
}

/** Cuántos días para atrás mira «Ganancia de los últimos eventos» del Inicio. */
export const PAST_PROFIT_DAYS = 30;

/**
 * Los eventos con entradas que ya pasaron en los últimos {@link PAST_PROFIT_DAYS} días (los que
 * ya no están entre los próximos, {@link isUpcoming}), del más nuevo al más viejo, hasta `limit`: el
 * Inicio muestra su ganancia o «falta cerrar la cuenta» (Gastos y reparto). Sin los no publicados ni los de prueba
 * (`skip`).
 *
 * @param {{
 *   events: EventSummary[],
 *   ticketed: Map<string, EventTickets>,
 *   now: number,
 *   skip?: (slug: string) => boolean,
 *   limit?: number
 * }} input
 * @returns {{ slug: string, title: string, start: string }[]}
 */
export function recentPastTicketed({ events, ticketed, now, skip = () => false, limit = 5 }) {
	const since = arDay(now - PAST_PROFIT_DAYS * 24 * 60 * 60 * 1000);
	return events
		.filter((e) => {
			if (e.unpublished || !e.start || skip(e.slug) || !ticketed.has(e.slug)) return false;
			return arDay(e.start) >= since && !isUpcoming(e.start, now);
		})
		.sort((a, b) => b.start.localeCompare(a.start))
		.slice(0, limit)
		.map((e) => ({ slug: e.slug, title: e.title, start: e.start }));
}

/**
 * Los eventos con entradas de este mes (el mes del evento, hora de Argentina, como «Entradas este
 * mes»), pasados y próximos.
 *
 * @param {{ events: EventSummary[], ticketed: Map<string, EventTickets>, now: number,
 *   skip?: (slug: string) => boolean }} input
 * @returns {string[]}
 */
export function monthTicketedSlugs({ events, ticketed, now, skip = () => false }) {
	const month = arDay(now).slice(0, 7);
	return events
		.filter(
			(e) =>
				!e.unpublished &&
				e.start &&
				!skip(e.slug) &&
				ticketed.has(e.slug) &&
				arDay(e.start).slice(0, 7) === month
		)
		.map((e) => e.slug);
}

/**
 * La ganancia de los eventos de este mes, sumada: `closed` cuántos tienen la cuenta cerrada (el
 * resto suma su ganancia estimada). `null` sin ninguno con ganancia.
 *
 * @param {string[]} slugs {@link monthTicketedSlugs}
 * @param {Map<string, import('$lib/admin/ganancia.js').EventProfit> | null} profits
 * @returns {{ amount: number, events: number, closed: number } | null}
 */
export function monthProfit(slugs, profits) {
	if (!profits) return null;
	const list = slugs.flatMap((s) => {
		const p = profits.get(s);
		return p ? [p] : [];
	});
	if (!list.length) return null;
	return {
		amount: list.reduce((s, p) => s + p.amount, 0),
		events: list.length,
		closed: list.filter((p) => p.closed).length
	};
}
