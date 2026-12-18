/**
 * El espejo de las órdenes de la tienda en D1 (`tienda_pedidos` y `tienda_pedidos_items`,
 * migración 0095; docs/tienda.md «Pedidos», decisión 0069). Es el único que escribe esas tablas.
 *
 * - **Lista cerrada** (como la de 0058): {@link orderToRow} copia de la orden de la API solo los
 *   campos permitidos. De quien compró, el nombre y el mail (en minúsculas); nunca el teléfono, el
 *   documento, la dirección, el objeto `customer` ni nada del pago. Lo demás que traiga la API se
 *   descarta ahí.
 * - **Se llena** con {@link mirrorOrder} (cada aviso de orden: la orden se vuelve a pedir a la API,
 *   nunca se usa el cuerpo del aviso), {@link backfillOrders} («Traer pedidos» en Ventas › Tienda ›
 *   Ventas: todas las páginas, una vez) y {@link syncRecentOrders} (la sincronización de la noche:
 *   las órdenes que cambiaron en los últimos {@link RECENT_DAYS} días, por si se perdió un aviso).
 * - Guardar es idempotente: la orden se pisa entera y sus productos se reemplazan (una tanda de D1,
 *   que es una transacción).
 * - {@link buyerStoreOrders}: las órdenes de un mail, para «Compras en la tienda» de la ficha de
 *   una persona (solo admins, interruptor `tienda_compradores`).
 *
 * Solo imports relativos.
 */
import { MAX_PAGES, ORDER_MIRROR_FIELDS, PER_PAGE } from './api.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./api.js').ApiOrder} ApiOrder */
/** @typedef {import('./api.js').TiendaApi} TiendaApi */

/** La sincronización de la noche vuelve a mirar las órdenes que cambiaron en estos días. */
export const RECENT_DAYS = 30;
/** Tope de páginas de «Traer pedidos» (200 × 100 = 20.000 órdenes). */
export const MAX_ORDER_PAGES = 100;
/** Hasta cuántos caracteres de un nombre (de producto o de quien compró) o de un mail. */
const TEXT_MAX = 200;
/** Hasta cuántos productos de una orden se guardan. */
const ITEMS_MAX = 100;

/**
 * @typedef {{
 *   id: number,
 *   number: string,
 *   created_at: number | null,
 *   paid_at: number | null,
 *   cancelled_at: number | null,
 *   status: string,
 *   payment_status: string,
 *   shipping_status: string,
 *   total: number | null,
 *   currency: string,
 *   buyer_name: string,
 *   buyer_email: string,
 *   synced_at: number
 * }} OrderRow
 */

/**
 * @typedef {{
 *   order_id: number,
 *   position: number,
 *   product_id: number | null,
 *   variant_id: number | null,
 *   name: string,
 *   quantity: number,
 *   price: number | null
 * }} ItemRow
 */

/**
 * Un texto de la API, que puede venir por idioma (`{ es: '…', pt: '…' }`).
 * @param {unknown} v
 */
function localized(v) {
	if (typeof v === 'string') return v;
	if (v && typeof v === 'object') {
		const o = /** @type {Record<string, unknown>} */ (v);
		const first = o.es ?? Object.values(o).find((x) => typeof x === 'string' && x);
		return typeof first === 'string' ? first : '';
	}
	return '';
}

/** @param {unknown} v */
const text = (v) => localized(v).trim().slice(0, TEXT_MAX);

/** @param {unknown} v */
function amount(v) {
	const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''));
	return Number.isFinite(n) ? n : null;
}

/** @param {unknown} v */
function positiveId(v) {
	const n = Number(v);
	return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Las fechas de la API vienen como `2026-12-02T17:38:27+0000`.
 * @param {unknown} v
 */
function parseDate(v) {
	if (typeof v !== 'string' || !v) return null;
	const t = Date.parse(v.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
	return Number.isFinite(t) ? t : null;
}

/**
 * El mail como se guarda y se compara: sin espacios y en minúsculas. Vacío si no parece un mail.
 * @param {unknown} v
 */
export function storeEmail(v) {
	const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
	return /^[^\s@]+@[^\s@]+$/.test(e) && e.length <= TEXT_MAX ? e : '';
}

/**
 * La lista cerrada: lo único de una orden de la API que se guarda. Pura.
 *
 * @param {ApiOrder} order
 * @param {number} now
 * @returns {{ order: OrderRow, items: ItemRow[] } | null} `null` si la orden no tiene un id válido
 */
export function orderToRow(order, now) {
	const id = positiveId(order?.id);
	if (!id) return null;
	const products = Array.isArray(order.products) ? order.products.slice(0, ITEMS_MAX) : [];
	/** @type {ItemRow[]} */
	const items = products.map((p, position) => {
		const line = /** @type {Record<string, unknown>} */ (p ?? {});
		return {
			order_id: id,
			position,
			product_id: positiveId(line.product_id),
			variant_id: positiveId(line.variant_id),
			name: text(line.name),
			quantity: Math.max(1, Math.floor(Number(line.quantity) || 1)),
			price: amount(line.price)
		};
	});
	return {
		order: {
			id,
			number: String(order.number ?? '').slice(0, 20),
			created_at: parseDate(order.created_at),
			paid_at: parseDate(order.paid_at),
			cancelled_at: parseDate(order.cancelled_at),
			status: String(order.status ?? '').slice(0, 30),
			payment_status: String(order.payment_status ?? '').slice(0, 30),
			shipping_status: String(order.shipping_status ?? '').slice(0, 30),
			total: amount(order.total),
			currency: String(order.currency || 'ARS').slice(0, 3),
			buyer_name: text(order.contact_name),
			buyer_email: storeEmail(order.contact_email),
			synced_at: now
		},
		items
	};
}

const ORDER_COLUMNS = /** @type {const} */ ([
	'id',
	'number',
	'created_at',
	'paid_at',
	'cancelled_at',
	'status',
	'payment_status',
	'shipping_status',
	'total',
	'currency',
	'buyer_name',
	'buyer_email',
	'synced_at'
]);
const ITEM_COLUMNS = /** @type {const} */ ([
	'order_id',
	'position',
	'product_id',
	'variant_id',
	'name',
	'quantity',
	'price'
]);

/** @param {readonly string[]} cols */
const fromJson = (cols) => cols.map((c) => `json_extract(value, '$.${c}')`).join(', ');

/** Varias órdenes en una sentencia. El `WHERE true` lo pide SQLite para el upsert. */
const UPSERT_ORDERS_SQL = `INSERT INTO tienda_pedidos (${ORDER_COLUMNS.join(', ')})
	SELECT ${fromJson(ORDER_COLUMNS)} FROM json_each(?1) WHERE true
	ON CONFLICT (id) DO UPDATE SET ${ORDER_COLUMNS.filter((c) => c !== 'id')
		.map((c) => `${c} = excluded.${c}`)
		.join(', ')}`;
const DELETE_ITEMS_SQL =
	'DELETE FROM tienda_pedidos_items WHERE order_id IN (SELECT value FROM json_each(?1))';
const INSERT_ITEMS_SQL = `INSERT INTO tienda_pedidos_items (${ITEM_COLUMNS.join(', ')})
	SELECT ${fromJson(ITEM_COLUMNS)} FROM json_each(?1)`;

/**
 * Guarda órdenes de la API (pasadas por {@link orderToRow}): en una tanda, pisa cada orden y
 * reemplaza sus productos.
 *
 * @param {D1Database} db
 * @param {ApiOrder[]} orders
 * @param {number} now
 * @returns {Promise<number>} cuántas se guardaron
 */
export async function upsertOrders(db, orders, now) {
	const rows = orders.map((o) => orderToRow(o, now)).filter((r) => r !== null);
	if (!rows.length) return 0;
	const ids = JSON.stringify(rows.map((r) => r.order.id));
	const items = rows.flatMap((r) => r.items);
	await db.batch([
		db.prepare(UPSERT_ORDERS_SQL).bind(JSON.stringify(rows.map((r) => r.order))),
		db.prepare(DELETE_ITEMS_SQL).bind(ids),
		...(items.length ? [db.prepare(INSERT_ITEMS_SQL).bind(JSON.stringify(items))] : [])
	]);
	return rows.length;
}

/**
 * Lo que dijo la API de una orden (ya pedida por quien llama): si existe, se guarda; si no
 * (`null`), se saca del espejo.
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {ApiOrder | null} order
 * @param {number} [now]
 * @returns {Promise<'guardada' | 'borrada'>}
 */
export async function mirrorOrder(db, id, order, now = Date.now()) {
	if (order && Number(order.id) === id) {
		await upsertOrders(db, [order], now);
		return 'guardada';
	}
	await db.batch([
		db.prepare('DELETE FROM tienda_pedidos WHERE id = ?1').bind(id),
		db.prepare('DELETE FROM tienda_pedidos_items WHERE order_id = ?1').bind(id)
	]);
	return 'borrada';
}

/**
 * Trae y guarda todas las páginas de una consulta de órdenes.
 *
 * @param {D1Database} db
 * @param {Pick<TiendaApi, 'listOrders'>} api
 * @param {Record<string, string>} filters
 * @param {number} now
 * @param {number} maxPages
 */
async function mirrorPages(db, api, filters, now, maxPages) {
	let count = 0;
	let pages = 0;
	for (let page = 1; page <= maxPages; page++) {
		const list = await api.listOrders(filters, page, ORDER_MIRROR_FIELDS);
		pages = page;
		count += await upsertOrders(db, list, now);
		if (list.length < PER_PAGE) return { count, pages, complete: true };
	}
	return { count, pages, complete: false };
}

/**
 * «Traer pedidos»: todas las órdenes de la tienda (de cualquier estado), de a 200. Se puede volver
 * a correr: pisa lo que ya estaba.
 *
 * @param {D1Database} db
 * @param {Pick<TiendaApi, 'listOrders'>} api
 * @param {{ now?: number }} [opts]
 */
export function backfillOrders(db, api, { now = Date.now() } = {}) {
	return mirrorPages(db, api, { status: 'any' }, now, MAX_ORDER_PAGES);
}

/**
 * La sincronización de la noche: las órdenes que cambiaron en los últimos {@link RECENT_DAYS}
 * días (pagos, cancelaciones o reembolsos cuyo aviso se perdió).
 *
 * @param {D1Database} db
 * @param {Pick<TiendaApi, 'listOrders'>} api
 * @param {{ now?: number }} [opts]
 */
export function syncRecentOrders(db, api, { now = Date.now() } = {}) {
	const since = new Date(now - RECENT_DAYS * 24 * 60 * 60 * 1000).toISOString();
	return mirrorPages(db, api, { status: 'any', updated_at_min: since }, now, MAX_PAGES);
}

/**
 * Cuántas órdenes hay en el espejo y cuándo se trajo la última (ms), para el panel.
 *
 * @param {D1Database} db
 * @returns {Promise<{ count: number, lastSync: number | null }>}
 */
export async function mirrorStatus(db) {
	const row = await db
		.prepare('SELECT count(*) AS n, max(synced_at) AS last FROM tienda_pedidos')
		.first();
	return { count: Number(row?.n ?? 0), lastSync: row?.last == null ? null : Number(row.last) };
}

// ---------------------------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------------------------

/** @typedef {Pick<OrderRow, 'status' | 'payment_status' | 'cancelled_at'>} OrderState */

/** ¿La orden está cancelada? */
const isCancelled = (/** @type {OrderState} */ o) =>
	o.status === 'cancelled' || o.cancelled_at != null;

/**
 * ¿Cuenta como venta? Pagada (o con un reembolso parcial) y no cancelada. Lo mismo que
 * {@link COUNTED_SQL}. Pura.
 *
 * @param {OrderState} o
 */
export function isCountedSale(o) {
	return (
		(o.payment_status === 'paid' || o.payment_status === 'partially_refunded') && !isCancelled(o)
	);
}

/** {@link isCountedSale} en SQL, sobre `tienda_pedidos` con el alias `o`. */
export const COUNTED_SQL = `(o.payment_status IN ('paid', 'partially_refunded')
	AND o.status != 'cancelled' AND o.cancelled_at IS NULL)`;

/**
 * ¿Es una baja? Se había pagado y después se canceló, se reembolsó entera o se anuló el pago. Pura.
 *
 * @param {OrderState & Pick<OrderRow, 'paid_at'>} o
 */
export function isReversal(o) {
	if (o.paid_at == null) return false;
	return o.payment_status === 'refunded' || o.payment_status === 'voided' || isCancelled(o);
}

/**
 * El estado de una orden como lo dice el panel. Pura.
 *
 * @param {OrderState} o
 */
export function orderStatusLabel(o) {
	if (o.payment_status === 'refunded') return 'Reembolsada';
	if (isCancelled(o)) return 'Cancelada';
	switch (o.payment_status) {
		case 'paid':
			return 'Pagada';
		case 'partially_refunded':
			return 'Reembolso parcial';
		case 'voided':
			return 'Pago anulado';
		case 'pending':
		case 'authorized':
		case 'partially_paid':
			return 'Sin pagar';
		case 'abandoned':
			return 'Abandonada';
		default:
			return o.payment_status || '—';
	}
}

// ---------------------------------------------------------------------------------------------
// «Compras en la tienda» de la ficha
// ---------------------------------------------------------------------------------------------

/**
 * @typedef {{
 *   number: string,
 *   at: number | null,
 *   total: number | null,
 *   currency: string,
 *   status: string,
 *   products: { name: string, quantity: number }[]
 * }} BuyerStoreOrder
 */

/** Hasta cuántas órdenes muestra la ficha. */
export const BUYER_ORDERS_MAX = 100;

/**
 * Las órdenes de la tienda de un mail (comparado en minúsculas), la más nueva primero, con sus
 * productos. Solo para admins: la ficha y el conector lo piden con el interruptor
 * `tienda_compradores` prendido.
 *
 * @param {D1Database} db
 * @param {string} email
 * @returns {Promise<BuyerStoreOrder[]>}
 */
export async function buyerStoreOrders(db, email) {
	const e = storeEmail(email);
	if (!e) return [];
	const { results } = await db
		.prepare(
			`SELECT o.id, o.number, coalesce(o.paid_at, o.created_at) AS at, o.total, o.currency,
				o.status, o.payment_status, o.cancelled_at,
				(SELECT json_group_array(json_object('name', i.name, 'quantity', i.quantity))
					FROM (SELECT name, quantity FROM tienda_pedidos_items WHERE order_id = o.id
						ORDER BY position) i) AS products
			FROM tienda_pedidos o WHERE o.buyer_email = ?1
			ORDER BY at DESC, o.id DESC LIMIT ?2`
		)
		.bind(e, BUYER_ORDERS_MAX)
		.all();
	return results.map((r) => ({
		number: String(r.number ?? ''),
		at: r.at == null ? null : Number(r.at),
		total: r.total == null ? null : Number(r.total),
		currency: String(r.currency ?? 'ARS'),
		status: orderStatusLabel({
			status: String(r.status ?? ''),
			payment_status: String(r.payment_status ?? ''),
			cancelled_at: r.cancelled_at == null ? null : Number(r.cancelled_at)
		}),
		products: JSON.parse(String(r.products ?? '[]')).map(
			(/** @type {{ name: unknown, quantity: unknown }} */ p) => ({
				name: String(p.name ?? ''),
				quantity: Number(p.quantity) || 1
			})
		)
	}));
}
