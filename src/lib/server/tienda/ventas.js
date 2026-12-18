/**
 * Ventas › Tienda › Ventas: lo vendido en la tienda según el espejo de órdenes (./pedidos.js;
 * docs/tienda.md «Pedidos»). Solo cuentan las órdenes pagadas y no canceladas
 * ({@link isCountedSale}); las que se pagaron y después se cancelaron, se reembolsaron enteras o
 * se anularon («bajas») quedan afuera del total y se muestran aparte, en el mes en que se pagaron.
 * Un reembolso parcial cuenta entero (la API no dice cuánto se devolvió): se avisa en la página.
 *
 * Los meses, en hora de Argentina, por la fecha de pago (o la de creación si no tiene).
 */
import { lastMonths, monthKey, monthLabel } from '$lib/server/admin/stats.js';
import { arMidnight } from '$lib/utils/dates.js';
import { COUNTED_SQL, isCountedSale, isReversal } from './pedidos.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./pedidos.js').OrderRow} OrderRow */

/** Cuántos productos y marcas muestra cada ranking. */
export const TOP_MAX = 20;

/** @typedef {{ key: string, label: string, from: number, to: number }} Period */

/**
 * El período elegido (`?periodo=`): `12m` (los últimos 12 meses, el de ahora incluido; es el de
 * siempre), un año (`2026`) o `todo`.
 *
 * @param {string | null} raw
 * @param {number} now
 * @param {number | null} first la fecha de la orden más vieja (para `todo`)
 * @returns {Period}
 */
export function periodOf(raw, now, first) {
	const [y, m] = monthKey(now).split('-').map(Number);
	if (raw === 'todo') {
		return { key: 'todo', label: 'Todo', from: first ?? arMidnight(y, m - 1, 1), to: now + 1 };
	}
	if (raw && /^\d{4}$/.test(raw) && Number(raw) >= 2000 && Number(raw) <= y) {
		const year = Number(raw);
		return { key: raw, label: raw, from: arMidnight(year, 0, 1), to: arMidnight(year + 1, 0, 1) };
	}
	return { key: '12m', label: 'Últimos 12 meses', from: arMidnight(y, m - 12, 1), to: now + 1 };
}

/**
 * Las claves de mes (`2026-09`) de un período, de la más vieja a la más nueva (sin pasar del mes de
 * ahora). Pura.
 *
 * @param {Period} period
 * @param {number} now
 */
export function periodMonths(period, now) {
	const last = Math.min(period.to - 1, now);
	const [y0, m0] = monthKey(period.from).split('-').map(Number);
	const [y1, m1] = monthKey(last).split('-').map(Number);
	const count = Math.max(1, (y1 - y0) * 12 + (m1 - m0) + 1);
	return lastMonths(last, Math.min(count, 600));
}

/**
 * @typedef {{
 *   month: string,
 *   label: string,
 *   orders: number,
 *   total: number,
 *   reversals: number,
 *   reversalsTotal: number
 * }} MonthRow
 */

/**
 * Lo vendido por mes: cantidad y total de las órdenes que cuentan, y aparte las bajas. Pura.
 *
 * @param {Pick<OrderRow, 'paid_at' | 'created_at' | 'status' | 'payment_status' | 'cancelled_at' | 'total'>[]} orders
 * @param {string[]} months las claves de los meses a mostrar (los de afuera se ignoran)
 * @returns {MonthRow[]}
 */
export function monthlySales(orders, months) {
	/** @type {Map<string, MonthRow>} */
	const by = new Map(
		months.map((month) => [
			month,
			{ month, label: monthLabel(month), orders: 0, total: 0, reversals: 0, reversalsTotal: 0 }
		])
	);
	for (const o of orders) {
		const at = o.paid_at ?? o.created_at;
		if (at == null) continue;
		const row = by.get(monthKey(at));
		if (!row) continue;
		if (isCountedSale(o)) {
			row.orders += 1;
			row.total += Number(o.total) || 0;
		} else if (isReversal(o)) {
			row.reversals += 1;
			row.reversalsTotal += Number(o.total) || 0;
		}
	}
	return [...by.values()];
}

/** La fecha de una orden para los períodos: la del pago o, si no tiene, la de creación. */
const AT = 'coalesce(o.paid_at, o.created_at)';

/**
 * Todo lo de la página para un período.
 *
 * @param {D1Database} db
 * @param {string | null} periodo
 * @param {number} [now]
 */
export async function loadStoreSales(db, periodo, now = Date.now()) {
	const firstRow = await db
		.prepare(`SELECT min(${AT}) AS first, count(*) AS n FROM tienda_pedidos o`)
		.first();
	const first = firstRow?.first == null ? null : Number(firstRow.first);
	const period = periodOf(periodo, now, first);
	const months = periodMonths(period, now);
	const range = [period.from, period.to];
	const [orders, products, brands] = await db.batch([
		db
			.prepare(
				`SELECT paid_at, created_at, status, payment_status, cancelled_at, total
				FROM tienda_pedidos o WHERE ${AT} >= ?1 AND ${AT} < ?2`
			)
			.bind(...range),
		db
			.prepare(
				`SELECT i.product_id, max(i.name) AS item_name, p.name AS product_name, p.url,
					sum(i.quantity) AS units, sum(i.quantity * coalesce(i.price, 0)) AS amount,
					count(DISTINCT o.id) AS orders
				FROM tienda_pedidos_items i
				JOIN tienda_pedidos o ON o.id = i.order_id
				LEFT JOIN tienda_productos p ON p.id = i.product_id
				WHERE ${COUNTED_SQL} AND ${AT} >= ?1 AND ${AT} < ?2
				GROUP BY coalesce(i.product_id, -1), CASE WHEN i.product_id IS NULL THEN i.name END
				ORDER BY amount DESC, units DESC LIMIT ?3`
			)
			.bind(...range, TOP_MAX),
		db
			.prepare(
				`SELECT coalesce(p.brand_key, '') AS brand_key, max(p.brand) AS brand,
					sum(i.quantity) AS units, sum(i.quantity * coalesce(i.price, 0)) AS amount,
					count(DISTINCT o.id) AS orders
				FROM tienda_pedidos_items i
				JOIN tienda_pedidos o ON o.id = i.order_id
				LEFT JOIN tienda_productos p ON p.id = i.product_id
				WHERE ${COUNTED_SQL} AND ${AT} >= ?1 AND ${AT} < ?2
				GROUP BY coalesce(p.brand_key, '')
				ORDER BY amount DESC, units DESC LIMIT ?3`
			)
			.bind(...range, TOP_MAX)
	]);
	const rows = /** @type {any[]} */ (orders.results);
	const byMonth = monthlySales(rows, months);
	const [nowYear] = monthKey(now).split('-').map(Number);
	const firstYear = first == null ? nowYear : Number(monthKey(first).slice(0, 4));
	/** @type {{ key: string, label: string }[]} */
	const periods = [{ key: '12m', label: 'Últimos 12 meses' }];
	for (let y = nowYear; y >= firstYear; y--) periods.push({ key: String(y), label: String(y) });
	periods.push({ key: 'todo', label: 'Todo' });
	return {
		total: Number(firstRow?.n ?? 0),
		period: { key: period.key, label: period.label },
		periods,
		months: byMonth,
		totals: byMonth.reduce(
			(t, m) => ({
				orders: t.orders + m.orders,
				total: t.total + m.total,
				reversals: t.reversals + m.reversals,
				reversalsTotal: t.reversalsTotal + m.reversalsTotal
			}),
			{ orders: 0, total: 0, reversals: 0, reversalsTotal: 0 }
		),
		partialRefunds: rows.filter(
			(o) => o.payment_status === 'partially_refunded' && isCountedSale(o)
		).length,
		products: /** @type {any[]} */ (products.results).map((r) => ({
			id: r.product_id == null ? null : Number(r.product_id),
			name: String(r.product_name || r.item_name || ''),
			url: r.url ? String(r.url) : null,
			units: Number(r.units) || 0,
			amount: Number(r.amount) || 0,
			orders: Number(r.orders) || 0
		})),
		brands: /** @type {any[]} */ (brands.results).map((r) => ({
			key: String(r.brand_key ?? ''),
			brand: r.brand ? String(r.brand) : '',
			units: Number(r.units) || 0,
			amount: Number(r.amount) || 0,
			orders: Number(r.orders) || 0
		}))
	};
}
