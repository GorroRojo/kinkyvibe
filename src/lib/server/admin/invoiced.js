/**
 * «Facturada»: la marca que pone une admin cuando ya facturó una compra (docs/tickets.md,
 * «Compras para facturar»; migración 0076). Se marca y desmarca en Ventas › Órdenes de cada
 * evento y en Ventas › Compras para facturar (`/admin/ventas/facturar`). Solo admins: les
 * organizadores y la página pública nunca la ven.
 *
 * Qué compra es «para facturar» ({@link TO_INVOICE_SQL}, {@link countsForInvoicing}): una orden
 * aprobada con plata **por las entradas** que no se devolvió entera: `total` mayor que 0 y lo pagado
 * por las entradas menos el reembolso parcial ({@link INVOICE_AMOUNT_SQL}) mayor que 0. Ese es
 * también el monto que muestra la lista (auditoría de plata 2026-12, R2). Los extras no se facturan
 * (gorrite, Mesa 9/12: «los extras van a la barra directamente comúnmente, así que no haría falta
 * facturarlos»): una compra con las entradas en $ 0 y solo extras no aparece.
 * Entra cualquier canal y medio (online, puerta, cargada a mano). No entran las cortesías ni lo
 * que salió $ 0 a la gorra, las reservas sin pagar ni las reembolsadas.
 *
 * Marcarla no toca `updated_at` (el panel y el bot lo usan como el momento de la venta).
 *
 * Lo de «para facturar» de una orden es lo de su pago ({@link INVOICE_AMOUNT_SQL}). Lo cobrado aparte
 * con «Cobrar la diferencia» al pasarla a un evento más caro (`order_charges`, migración 0090,
 * decisión 0062) es otro pago de Mercado Pago, con su propia factura: cada cobro aprobado (al que
 * no se le devolvió todo) es otra fila de Compras para facturar, con su propia casilla
 * ({@link setChargeInvoiced}) y en el mes en que se pagó.
 */
import { PAYMENT_REVENUE_SQL, paymentRevenue } from '$lib/utils/salesGoal.js';
import { MONTHS_ES, arClock, arMonthWindow, AR_UTC_OFFSET_MS } from '$lib/utils/dates.js';
import { orderReference } from '$lib/utils/tickets.js';
import { saleChannel } from '$lib/utils/saleChannel.js';
import { EVENT_START_SQL } from '$lib/server/admin/saleMonth.js';
import { logAdminAction } from '$lib/server/admin/audit.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

/**
 * Lo que hay que facturar de una orden, en SQL: lo que se pagó por las entradas (`total`, con el
 * recargo de MP) menos lo devuelto (`refunded_amount`), sin los extras. Lo devuelto se resta
 * primero de las entradas y solo lo que pase de `total` sería de los extras: es la regla que hoy
 * usa «Recaudado» para el pago de la orden (`PAYMENT_REVENUE_SQL`), y la que eligió gorrite (Mesa
 * 18/12, `plata-reembolso-parcial-extras`). Sin lo cobrado aparte con «Cobrar la diferencia»
 * (`charged_amount`): eso se factura en su propia fila ({@link CHARGE_TO_INVOICE_SQL}).
 */
export const INVOICE_AMOUNT_SQL = PAYMENT_REVENUE_SQL;

/** La condición de una orden «para facturar», sobre la tabla `orders` (con o sin alias). */
export const TO_INVOICE_SQL = `status = 'approved' AND total > 0 AND ${INVOICE_AMOUNT_SQL} > 0`;

/**
 * La condición de un cobro de una diferencia «para facturar», sobre `order_charges` con alias `c`:
 * aprobado y al que no se le devolvió todo.
 */
export const CHARGE_TO_INVOICE_SQL = `c.status = 'approved' AND c.approved_at IS NOT NULL
	AND MAX(0, c.amount - COALESCE(c.refunded_amount, 0)) > 0`;

/** Cuántas compras sin facturar trae la lista como mucho (las más viejas). */
export const INVOICE_LIST_LIMIT = 500;

/**
 * {@link INVOICE_AMOUNT_SQL} sobre una orden ya leída.
 * @param {{ total: number, refunded_amount?: number | null }} order
 */
export function invoiceAmount(order) {
	return paymentRevenue(order);
}

/**
 * {@link TO_INVOICE_SQL} sobre una orden ya leída.
 * @param {{ status: string, total: number, extras_amount?: number | null, refunded_amount?: number | null }} order
 */
export function countsForInvoicing(order) {
	return order.status === 'approved' && Number(order.total) > 0 && invoiceAmount(order) > 0;
}

/**
 * El mes de Argentina de la compra (`YYYY-MM`), el que agrupa la lista: el de la fecha de compra.
 * @param {number} ms
 */
export function invoiceMonthKey(ms) {
	return arClock(ms).toISOString().slice(0, 7);
}

/**
 * «Octubre 2026».
 * @param {string} key `YYYY-MM`
 */
export function invoiceMonthLabel(key) {
	const [y, m] = key.split('-').map(Number);
	const name = MONTHS_ES[m - 1] ?? key;
	return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}`;
}

/** Un `YYYY-MM` válido de la URL, o ''. @param {unknown} value */
export function parseMonthKey(value) {
	const s = String(value ?? '');
	return /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? s : '';
}

/**
 * Marca (o desmarca) una orden como facturada. Marcar solo anda en una orden «para facturar»;
 * desmarcar, en cualquiera que esté marcada.
 *
 * @param {D1Database} db
 * @param {string} orderId
 * @param {boolean} invoiced
 * @param {string} by el login de quien la marca
 * @param {{ eventSlug?: string, now?: number }} [opts] con `eventSlug`, solo si la orden es de ese
 *   evento (si no, `not_found`)
 * @returns {Promise<{ result: 'done' | 'already' | 'not_found' | 'not_eligible',
 *   order: import('$lib/server/tickets/orders.js').Order | null }>}
 */
export async function setOrderInvoiced(
	db,
	orderId,
	invoiced,
	by,
	{ eventSlug, now = Date.now() } = {}
) {
	if (typeof orderId !== 'string' || !orderId || orderId.length > 64) {
		return { result: 'not_found', order: null };
	}
	const slug = eventSlug ?? null;
	const res = invoiced
		? await db
				.prepare(
					`UPDATE orders SET invoiced_at = ?2, invoiced_by = ?3
					WHERE id = ?1 AND (?4 IS NULL OR event_slug = ?4) AND invoiced_at IS NULL
						AND ${TO_INVOICE_SQL}`
				)
				.bind(orderId, now, by, slug)
				.run()
		: await db
				.prepare(
					`UPDATE orders SET invoiced_at = NULL, invoiced_by = NULL
					WHERE id = ?1 AND (?2 IS NULL OR event_slug = ?2) AND invoiced_at IS NOT NULL`
				)
				.bind(orderId, slug)
				.run();
	const order = /** @type {import('$lib/server/tickets/orders.js').Order | null} */ (
		await db.prepare('SELECT * FROM orders WHERE id = ?1').bind(orderId).first()
	);
	if (!order || (slug !== null && order.event_slug !== slug)) {
		return { result: 'not_found', order: null };
	}
	if (res.meta.changes === 1) return { result: 'done', order };
	if (invoiced && !order.invoiced_at && !countsForInvoicing(order)) {
		return { result: 'not_eligible', order };
	}
	return { result: 'already', order };
}

/**
 * La casilla «Facturada» del panel (acción `invoiced` de Ventas › Órdenes y de Compras para
 * facturar): marca o desmarca y lo deja en Actividad (`order.invoiced` / `order.uninvoiced`).
 * Con `eventSlug`, la orden tiene que ser de ese evento. También la usa la barra de varias
 * compras de Órdenes (orderActions.js, con `bulk`); `result` dice qué pasó.
 *
 * @param {D1Database} db
 * @param {App.Locals} locals
 * @param {{ orderId: string, invoiced: boolean, by: string, eventSlug?: string, now?: number,
 *   bulk?: boolean }} input
 */
export async function invoicedFromPanel(
	db,
	locals,
	{ orderId, invoiced, by, eventSlug, now, bulk = false }
) {
	const r = await setOrderInvoiced(db, orderId, invoiced, by, { eventSlug, now });
	if (!r.order) {
		return {
			result: r.result,
			ok: false,
			status: 404,
			body: { invoiced: { ok: false, order: orderId, message: 'No encontramos esa orden.' } }
		};
	}
	const order = r.order;
	if (r.result === 'not_eligible') {
		return {
			result: r.result,
			ok: false,
			status: 400,
			body: {
				invoiced: {
					ok: false,
					order: order.id,
					message: 'Esa orden no tiene un pago para facturar.'
				}
			}
		};
	}
	if (r.result === 'done') {
		const reference = orderReference(order.id);
		await logAdminAction(db, locals, {
			action: invoiced ? 'order.invoiced' : 'order.uninvoiced',
			targetType: 'order',
			targetId: order.id,
			summary: invoiced
				? `Marcó como facturada la orden ${reference}`
				: `Desmarcó como facturada la orden ${reference}`,
			detail: { event: order.event_slug, total: order.total, ...(bulk ? { bulk: true } : {}) }
		});
	}
	const message =
		r.result === 'done'
			? invoiced
				? 'Marcada como facturada.'
				: 'Marcada como sin facturar.'
			: invoiced
				? 'Esa orden ya estaba facturada.'
				: 'Esa orden ya estaba sin facturar.';
	return {
		result: r.result,
		ok: true,
		status: 200,
		body: {
			invoiced: {
				ok: true,
				order: order.id,
				message,
				invoicedAt: order.invoiced_at ?? null,
				invoicedBy: order.invoiced_by ?? null
			}
		}
	};
}

/** Lo que trae cada fila de la lista de Compras para facturar. */
const ROW_SQL = `SELECT o.id, o.event_slug, o.buyer_name, o.payment_method, o.channel, o.status,
	o.total, o.refunded_amount, o.quantity, o.created_at, o.invoiced_at, o.invoiced_by,
	NULL AS charge_id,
	(SELECT ev.title FROM objects ev WHERE ev.type = 'evento' AND ev.slug = o.event_slug) AS event_title,
	${EVENT_START_SQL} AS event_start
	FROM orders o`;

/**
 * Lo mismo para un cobro de una diferencia: lo cobrado (menos lo devuelto), por Mercado Pago, con
 * la fecha en que se pagó.
 */
const CHARGE_ROW_SQL = `SELECT o.id, o.event_slug, o.buyer_name, 'mercadopago' AS payment_method,
	o.channel, o.status, MAX(0, c.amount - COALESCE(c.refunded_amount, 0)) AS total,
	0 AS refunded_amount, o.quantity, c.approved_at AS created_at, c.invoiced_at, c.invoiced_by,
	c.id AS charge_id,
	(SELECT ev.title FROM objects ev WHERE ev.type = 'evento' AND ev.slug = o.event_slug) AS event_title,
	${EVENT_START_SQL} AS event_start
	FROM order_charges c JOIN orders o ON o.id = c.order_id`;

/**
 * @typedef {{ id: string, key: string, chargeId: string | null, reference: string, slug: string,
 *   event: string, eventStart: number | null, name: string, method: string,
 *   channel: import('$lib/utils/saleChannel.js').SaleChannel, total: number,
 *   quantity: number, createdAt: number, month: string,
 *   invoicedAt: number | null, invoicedBy: string | null }} InvoiceRow
 * `id`: la orden (también en la fila de un cobro); `chargeId`: el cobro, o `null` si es la compra;
 * `key`: única en la lista; `createdAt`: cuándo se compró (o, un cobro, cuándo se pagó).
 */

/**
 * @param {Record<string, unknown>} r
 * @returns {InvoiceRow}
 */
function toRow(r) {
	const id = String(r.id);
	const chargeId = r.charge_id == null ? null : String(r.charge_id);
	const createdAt = Number(r.created_at);
	return {
		id,
		key: chargeId ? `diferencia-${chargeId}` : id,
		chargeId,
		reference: orderReference(id),
		slug: String(r.event_slug),
		event: r.event_title ? String(r.event_title) : String(r.event_slug),
		eventStart: typeof r.event_start === 'number' ? r.event_start : null,
		name: String(r.buyer_name ?? ''),
		method: String(r.payment_method),
		channel: saleChannel({
			channel: /** @type {string | null} */ (r.channel),
			payment_method: /** @type {string | null} */ (r.payment_method)
		}),
		// Lo que hay que facturar (las entradas, menos un reembolso parcial; sin los extras).
		total: invoiceAmount(/** @type {any} */ (r)),
		quantity: Number(r.quantity),
		createdAt,
		month: invoiceMonthKey(createdAt),
		invoicedAt: r.invoiced_at == null ? null : Number(r.invoiced_at),
		invoicedBy: r.invoiced_by == null ? null : String(r.invoiced_by)
	};
}

/**
 * Las filas de los cobros de una consulta; sin la migración 0090, ninguna.
 * @param {D1Database} db
 * @param {string} sql
 * @param {unknown[]} binds
 * @returns {Promise<Record<string, unknown>[]>}
 */
async function chargeRows(db, sql, binds) {
	try {
		const { results } = await db
			.prepare(sql)
			.bind(...binds)
			.all();
		return results;
	} catch (error) {
		console.error('[tickets] cobros para facturar:', error);
		return [];
	}
}

/** Por fecha y después por clave. @param {InvoiceRow} a @param {InvoiceRow} b */
const byDate = (a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key);

/**
 * Las compras sin facturar de todos los eventos, de la más vieja a la más nueva.
 *
 * @param {D1Database} db
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<InvoiceRow[]>}
 */
export async function listUninvoicedOrders(db, { limit = INVOICE_LIST_LIMIT } = {}) {
	const [{ results }, charges] = await Promise.all([
		db
			.prepare(
				`${ROW_SQL} WHERE o.invoiced_at IS NULL AND ${TO_INVOICE_SQL}
				ORDER BY o.created_at ASC, o.id ASC LIMIT ?1`
			)
			.bind(limit)
			.all(),
		chargeRows(
			db,
			`${CHARGE_ROW_SQL} WHERE c.invoiced_at IS NULL AND ${CHARGE_TO_INVOICE_SQL}
			ORDER BY c.approved_at ASC, c.id ASC LIMIT ?1`,
			[limit]
		)
	]);
	return [...results, ...charges].map(toRow).sort(byDate).slice(0, limit);
}

/**
 * Las facturadas de un mes de compra (`YYYY-MM`, en hora de Argentina).
 *
 * @param {D1Database} db
 * @param {string} month
 * @returns {Promise<InvoiceRow[]>}
 */
export async function listInvoicedInMonth(db, month) {
	const key = parseMonthKey(month);
	if (!key) return [];
	const [y, m] = key.split('-').map(Number);
	const { start, end } = arMonthWindow(y, m - 1);
	const [{ results }, charges] = await Promise.all([
		db
			.prepare(
				`${ROW_SQL} WHERE o.invoiced_at IS NOT NULL AND ${TO_INVOICE_SQL}
					AND o.created_at >= ?1 AND o.created_at < ?2
				ORDER BY o.created_at ASC, o.id ASC`
			)
			.bind(start, end)
			.all(),
		chargeRows(
			db,
			`${CHARGE_ROW_SQL} WHERE c.invoiced_at IS NOT NULL AND ${CHARGE_TO_INVOICE_SQL}
				AND c.approved_at >= ?1 AND c.approved_at < ?2`,
			[start, end]
		)
	]);
	return [...results, ...charges].map(toRow).sort(byDate);
}

/**
 * Por mes de compra: cuántas compras «para facturar» faltan y cuántas ya están facturadas. Del
 * más viejo al más nuevo.
 *
 * @param {D1Database} db
 * @returns {Promise<{ month: string, pending: number, invoiced: number }[]>}
 */
export async function invoiceMonths(db) {
	const monthSql = (/** @type {string} */ col) =>
		`strftime('%Y-%m', (${col} + ?1) / 1000, 'unixepoch')`;
	const [{ results }, charges] = await Promise.all([
		db
			.prepare(
				`SELECT ${monthSql('created_at')} AS month,
					SUM(CASE WHEN invoiced_at IS NULL THEN 1 ELSE 0 END) AS pending,
					SUM(CASE WHEN invoiced_at IS NOT NULL THEN 1 ELSE 0 END) AS invoiced
				FROM orders WHERE ${TO_INVOICE_SQL}
				GROUP BY month ORDER BY month`
			)
			.bind(AR_UTC_OFFSET_MS)
			.all(),
		chargeRows(
			db,
			`SELECT ${monthSql('c.approved_at')} AS month,
				SUM(CASE WHEN c.invoiced_at IS NULL THEN 1 ELSE 0 END) AS pending,
				SUM(CASE WHEN c.invoiced_at IS NOT NULL THEN 1 ELSE 0 END) AS invoiced
			FROM order_charges c WHERE ${CHARGE_TO_INVOICE_SQL}
			GROUP BY month`,
			[AR_UTC_OFFSET_MS]
		)
	]);
	/** @type {Map<string, { month: string, pending: number, invoiced: number }>} */
	const out = new Map();
	for (const r of [...results, ...charges]) {
		const month = String(r.month);
		const m = out.get(month) ?? { month, pending: 0, invoiced: 0 };
		m.pending += Number(r.pending ?? 0);
		m.invoiced += Number(r.invoiced ?? 0);
		out.set(month, m);
	}
	return [...out.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * Cuántas compras faltan facturar, de todos los eventos (el número del botón en Ventas).
 * @param {D1Database} db
 */
export async function countUninvoicedOrders(db) {
	const [row, charges] = await Promise.all([
		db
			.prepare(`SELECT COUNT(*) AS n FROM orders WHERE invoiced_at IS NULL AND ${TO_INVOICE_SQL}`)
			.first(),
		chargeRows(
			db,
			`SELECT COUNT(*) AS n FROM order_charges c
			WHERE c.invoiced_at IS NULL AND ${CHARGE_TO_INVOICE_SQL}`,
			[]
		)
	]);
	return Number(row?.n ?? 0) + Number(charges[0]?.n ?? 0);
}

/**
 * Marca (o desmarca) como facturado un cobro de una diferencia. Marcar solo anda en uno «para
 * facturar» ({@link CHARGE_TO_INVOICE_SQL}); desmarcar, en cualquiera que esté marcado.
 *
 * @param {D1Database} db
 * @param {string} chargeId
 * @param {boolean} invoiced
 * @param {string} by
 * @param {{ now?: number }} [opts]
 * @returns {Promise<{ result: 'done' | 'already' | 'not_found' | 'not_eligible',
 *   charge: (import('$lib/server/tickets/charges.js').Charge & { event_slug: string }) | null }>}
 */
export async function setChargeInvoiced(db, chargeId, invoiced, by, { now = Date.now() } = {}) {
	if (typeof chargeId !== 'string' || !chargeId || chargeId.length > 64) {
		return { result: 'not_found', charge: null };
	}
	const res = invoiced
		? await db
				.prepare(
					`UPDATE order_charges AS c SET invoiced_at = ?2, invoiced_by = ?3
					WHERE c.id = ?1 AND c.invoiced_at IS NULL AND ${CHARGE_TO_INVOICE_SQL}`
				)
				.bind(chargeId, now, by)
				.run()
		: await db
				.prepare(
					`UPDATE order_charges SET invoiced_at = NULL, invoiced_by = NULL
					WHERE id = ?1 AND invoiced_at IS NOT NULL`
				)
				.bind(chargeId)
				.run();
	const charge = /** @type {any} */ (
		await db
			.prepare(
				`SELECT c.*, o.event_slug FROM order_charges c JOIN orders o ON o.id = c.order_id
				WHERE c.id = ?1`
			)
			.bind(chargeId)
			.first()
	);
	if (!charge) return { result: 'not_found', charge: null };
	if (res.meta.changes === 1) return { result: 'done', charge };
	if (invoiced && !charge.invoiced_at) return { result: 'not_eligible', charge };
	return { result: 'already', charge };
}

/**
 * La casilla «Facturada» de un cobro de una diferencia (Compras para facturar): marca o desmarca y
 * lo deja en Actividad (`order.charge_invoiced` / `order.charge_uninvoiced`).
 *
 * @param {D1Database} db
 * @param {App.Locals} locals
 * @param {{ chargeId: string, invoiced: boolean, by: string, now?: number }} input
 */
export async function chargeInvoicedFromPanel(db, locals, { chargeId, invoiced, by, now }) {
	const r = await setChargeInvoiced(db, chargeId, invoiced, by, { now });
	const charge = r.charge;
	if (!charge) {
		return {
			ok: false,
			status: 404,
			body: { invoiced: { ok: false, message: 'No encontramos ese cobro.' } }
		};
	}
	if (r.result === 'not_eligible') {
		return {
			ok: false,
			status: 400,
			body: { invoiced: { ok: false, message: 'Esa diferencia no tiene un pago para facturar.' } }
		};
	}
	if (r.result === 'done') {
		const reference = orderReference(charge.order_id);
		await logAdminAction(db, locals, {
			action: invoiced ? 'order.charge_invoiced' : 'order.charge_uninvoiced',
			targetType: 'order',
			targetId: charge.order_id,
			summary: invoiced
				? `Marcó como facturada la diferencia de ${reference}`
				: `Desmarcó como facturada la diferencia de ${reference}`,
			detail: { event: charge.event_slug, charge: charge.id, amount: charge.amount }
		});
	}
	const message =
		r.result === 'done'
			? invoiced
				? 'Marcada como facturada.'
				: 'Marcada como sin facturar.'
			: invoiced
				? 'Esa diferencia ya estaba facturada.'
				: 'Esa diferencia ya estaba sin facturar.';
	return {
		ok: true,
		status: 200,
		body: {
			invoiced: {
				ok: true,
				message,
				invoicedAt: charge.invoiced_at ?? null,
				invoicedBy: charge.invoiced_by ?? null
			}
		}
	};
}
