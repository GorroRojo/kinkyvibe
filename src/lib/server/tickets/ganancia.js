/**
 * La ganancia de varios eventos a la vez, para las listas del panel (Inicio, Eventos,
 * Estadísticas, el bot): la cuenta de $lib/admin/ganancia.js con UNA consulta de cuatro sentencias,
 * sea cual sea la cantidad de eventos (nada de una consulta por evento). Sin la migración 0078,
 * nada (las páginas se ven como antes).
 *
 * - lo que entró, sumado en SQL por evento, canal, medio de pago y tipo de entrada (con lo devuelto de las que
 *   siguen aprobadas, `refunded_amount`, con su tope por orden, y lo cobrado aparte con una
 *   diferencia, `charged_amount` y su comisión): `eventIncome` es lineal en cada
 *   columna, así que sumar las órdenes antes de pasárselas da lo mismo que pasarlas una por
 *   una (lo que importa para la ganancia; la cantidad de órdenes por fuente no se usa). La
 *   comisión del pago va sumada como `mp_fee_amount` (`PAYMENT_MP_FEE_SQL`: la real, o el recargo si
 *   el pago no la informó; decisión 0065), así que `eventIncome` la usa tal cual; la de las
 *   diferencias va aparte, en `charged_fee_amount` (con `MP_FEE_SQL` se contaría dos veces). Por tipo
 *   de entrada también, por las contrataciones con un % de las ventas de algunos tipos (`feeCost`);
 * - lo guardado de cada cuenta (`event_accounts`);
 * - la regla por defecto del lugar de cada evento (`venue_cost_rules`): sin cuenta guardada, la
 *   ganancia estimada usa la cuenta que muestra Gastos y reparto (`shownAccount`);
 * - el cierre de cada cuenta (`event_account_closings`).
 */
import { cleanAccount, cleanVenueRule, eventIncome } from '$lib/admin/reparto.js';
import { eventProfit } from '$lib/admin/ganancia.js';
import { eventVenueRulesStatement } from '$lib/server/amigues/venues.js';
import { rowsOf, runQuery } from '$lib/server/db/batch.js';
import { PAYMENT_MP_FEE_SQL } from '$lib/utils/salesGoal.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('$lib/admin/ganancia.js').EventProfit} EventProfit */

/** Las direcciones como una lista JSON (un solo parámetro), o todas (`null`). */
const IN_SLUGS = `event_slug IN (SELECT value FROM json_each(?1))`;

/**
 * La consulta (para ir en tanda, $lib/server/db/batch.js) de la ganancia de esos eventos (o de
 * todos, con `null`). Da un `Map` dirección → ganancia, solo de los eventos con alguna venta
 * aprobada o con la cuenta cerrada. Si falla (por ejemplo, sin la migración 0078), un `Map`
 * vacío: las páginas se ven sin la ganancia.
 *
 * @param {string[] | null} slugs
 * @returns {import('$lib/server/db/batch.js').BatchQuery<Map<string, EventProfit>>}
 */
export function profitsQuery(slugs) {
	const where = slugs === null ? '1 = 1' : IN_SLUGS;
	const bind = slugs === null ? [] : [JSON.stringify(slugs)];
	return {
		what: 'ganancia de los eventos',
		fallback: new Map(),
		statements: (db) =>
			slugs !== null && slugs.length === 0
				? []
				: [
						db
							.prepare(
								`SELECT event_slug, channel, payment_method, ticket_type, 'approved' AS status,
									SUM(quantity) AS quantity, SUM(total) AS total,
									SUM(COALESCE(surcharge_amount, 0)) AS surcharge_amount,
									SUM(${PAYMENT_MP_FEE_SQL}) AS mp_fee_amount,
									SUM(COALESCE(fondo_amount, 0)) AS fondo_amount,
									SUM(COALESCE(fondo_contribution, 0)) AS fondo_contribution,
									SUM(COALESCE(extras_amount, 0)) AS extras_amount,
									SUM(MIN(MAX(COALESCE(refunded_amount, 0), 0), MAX(total, 0)))
										AS refunded_amount,
									SUM(MAX(COALESCE(charged_amount, 0), 0)) AS charged_amount,
									SUM(MAX(COALESCE(charged_fee_amount, 0), 0)) AS charged_fee_amount
								FROM orders WHERE status = 'approved' AND ${where}
								GROUP BY event_slug, channel, payment_method, ticket_type`
							)
							.bind(...bind),
						db.prepare(`SELECT event_slug, data FROM event_accounts WHERE ${where}`).bind(...bind),
						db
							.prepare(
								`SELECT event_slug, profit, income_total, expenses_total
								FROM event_account_closings WHERE ${where}`
							)
							.bind(...bind),
						eventVenueRulesStatement(db, slugs)
					],
		read: (results) =>
			profitsFromRows(
				rowsOf(results, 0),
				rowsOf(results, 1),
				rowsOf(results, 2),
				rowsOf(results, 3)
			)
	};
}

/**
 * Arma la ganancia de cada evento con las filas de {@link profitsQuery}.
 * @param {Record<string, unknown>[]} orderRows
 * @param {Record<string, unknown>[]} accountRows
 * @param {Record<string, unknown>[]} closingRows
 * @param {Record<string, unknown>[]} [venueRuleRows] `event_slug`, `rule` (la del lugar)
 * @returns {Map<string, EventProfit>}
 */
export function profitsFromRows(orderRows, accountRows, closingRows, venueRuleRows = []) {
	/** @type {Map<string, any[]>} */
	const orders = new Map();
	for (const r of orderRows) {
		const slug = String(r.event_slug);
		orders.set(slug, [...(orders.get(slug) ?? []), r]);
	}
	const accounts = new Map(
		accountRows.map((r) => [String(r.event_slug), cleanAccount(parse(String(r.data)))])
	);
	const closings = new Map(closingRows.map((r) => [String(r.event_slug), r]));
	/** @type {Map<string, import('$lib/admin/reparto.js').VenueRule>} */
	const venueRules = new Map();
	for (const r of venueRuleRows) {
		const slug = String(r.event_slug);
		const rule = cleanVenueRule(parse(String(r.rule)));
		if (rule && !venueRules.has(slug)) venueRules.set(slug, rule);
	}
	/** @type {Map<string, EventProfit>} */
	const out = new Map();
	for (const slug of new Set([...orders.keys(), ...closings.keys()])) {
		const c = closings.get(slug);
		const p = eventProfit({
			income: orders.has(slug) ? eventIncome(orders.get(slug) ?? []) : null,
			account: accounts.get(slug) ?? null,
			venueRule: venueRules.get(slug) ?? null,
			closing: c
				? {
						profit: Number(c.profit),
						income_total: Number(c.income_total),
						expenses_total: Number(c.expenses_total)
					}
				: null
		});
		if (p) out.set(slug, p);
	}
	return out;
}

/** @param {string} s @returns {unknown} */
function parse(s) {
	try {
		return JSON.parse(s);
	} catch {
		return null;
	}
}

/**
 * La ganancia de esos eventos (o de todos, `null`), o `null` sin base.
 * @param {D1Database | null | undefined} db
 * @param {string[] | null} slugs
 * @returns {Promise<Map<string, EventProfit> | null>}
 */
export async function eventProfits(db, slugs) {
	if (!db) return null;
	return runQuery(db, profitsQuery(slugs));
}
