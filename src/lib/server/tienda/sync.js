/**
 * El espejo de los productos de la tienda en D1 (`tienda_productos`, migración 0092;
 * docs/tienda.md, decisión 0066). Es el único que escribe esa tabla.
 *
 * - {@link fullSync}: trae todas las páginas de productos y borra del espejo los que ya no están.
 *   La corren el cron de las 06:00 UTC y «Sincronizar ahora».
 * - {@link syncOne}: vuelve a pedir un producto a la API (o lo borra del espejo si ya no existe).
 *   La usan los avisos de la tienda: nunca se guarda lo que trae el aviso.
 * - {@link registerWebhooks}: registra los avisos de productos y de órdenes que falten.
 * - {@link setMirrorBrand}: la marca nueva después de cambiarla en la tienda (./cambios.js).
 *
 * Las dos sincronizaciones miran también qué productos **se quedaron sin stock** (de más de 0 a 0,
 * {@link stockOuts}) y se los pasan a `onStockOut` (el aviso «Sin stock en la tienda»,
 * ./avisos.js). Solo los que ya estaban en el espejo: la primera sincronización no avisa nada.
 *
 * Cada página se guarda con UNA sentencia (`json_each` sobre la página en JSON), así una
 * sincronización completa son unas pocas consultas aunque haya miles de productos.
 *
 * Solo imports relativos.
 */
import { MAX_PAGES, PER_PAGE, STORE_ORIGIN } from './api.js';
import { brandKey } from './marcas.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./api.js').ApiProduct} ApiProduct */
/** @typedef {import('./api.js').TiendaApi} TiendaApi */

/**
 * Los avisos que registra «Conectar avisos de la tienda»: los de productos (el espejo) y los de
 * órdenes (los avisos a admins por Telegram; `order/updated` para ver los reembolsos).
 */
export const WEBHOOK_EVENTS = Object.freeze([
	'product/created',
	'product/updated',
	'product/deleted',
	'order/paid',
	'order/cancelled',
	'order/updated'
]);

/** Un producto que se quedó sin stock: solo lo que va en el aviso. */
/** @typedef {{ id: number, name: string, url: string }} StockOut */
/** @typedef {(products: StockOut[]) => unknown} OnStockOut */

/**
 * @typedef {{
 *   id: number,
 *   handle: string,
 *   url: string,
 *   name: string,
 *   brand: string | null,
 *   brand_key: string,
 *   categories: string,
 *   price: number | null,
 *   stock: number | null,
 *   published: 0 | 1,
 *   image_url: string | null,
 *   updated_at: number | null,
 *   synced_at: number
 * }} MirrorRow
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
function money(v) {
	const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''));
	return Number.isFinite(n) && n > 0 ? n : null;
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
 * La fila del espejo para un producto de la API.
 *
 * @param {ApiProduct} p
 * @param {number} now
 * @returns {MirrorRow}
 */
export function productToRow(p, now) {
	const handle = localized(p.handle).slice(0, 300);
	const brand = typeof p.brand === 'string' && p.brand.trim() ? p.brand.trim().slice(0, 200) : null;
	const variants = Array.isArray(p.variants) ? p.variants : [];
	const prices = variants
		.map((v) => money(v.promotional_price) ?? money(v.price))
		.filter((n) => n !== null);
	// Sin límite si alguna variante no lleva stock; si no, la suma.
	const unlimited =
		!variants.length ||
		variants.some((v) => v.stock_management === false || v.stock === null || v.stock === undefined);
	const stock = unlimited
		? null
		: variants.reduce((n, v) => n + Math.max(0, Number(v.stock) || 0), 0);
	const images = (Array.isArray(p.images) ? p.images : [])
		.filter((i) => typeof i?.src === 'string')
		.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
	const categories = (Array.isArray(p.categories) ? p.categories : []).map((c) =>
		typeof c === 'number' ? { id: c } : { id: Number(c?.id), name: localized(c?.name) }
	);
	return {
		id: Number(p.id),
		handle,
		url: handle ? `${STORE_ORIGIN}/productos/${encodeURIComponent(handle)}/` : '',
		name: localized(p.name).slice(0, 500),
		brand,
		brand_key: brandKey(brand),
		categories: JSON.stringify(categories),
		price: prices.length ? Math.min(...prices) : null,
		stock,
		published: p.published ? 1 : 0,
		image_url: images[0]?.src ?? null,
		updated_at: parseDate(p.updated_at),
		synced_at: now
	};
}

const COLUMNS = /** @type {const} */ ([
	'id',
	'handle',
	'url',
	'name',
	'brand',
	'brand_key',
	'categories',
	'price',
	'stock',
	'published',
	'image_url',
	'updated_at',
	'synced_at'
]);

/** Guarda varias filas en una sola sentencia. El `WHERE true` lo pide SQLite para el upsert. */
const UPSERT_SQL = `INSERT INTO tienda_productos (${COLUMNS.join(', ')})
	SELECT ${COLUMNS.map((c) => `json_extract(value, '$.${c}')`).join(', ')}
	FROM json_each(?1) WHERE true
	ON CONFLICT (id) DO UPDATE SET ${COLUMNS.filter((c) => c !== 'id')
		.map((c) => `${c} = excluded.${c}`)
		.join(', ')}`;

/**
 * @param {D1Database} db
 * @param {MirrorRow[]} rows
 */
export async function upsertRows(db, rows) {
	const valid = rows.filter((r) => Number.isSafeInteger(r.id) && r.id > 0);
	if (!valid.length) return 0;
	await db.prepare(UPSERT_SQL).bind(JSON.stringify(valid)).run();
	return valid.length;
}

/**
 * El stock que tenía cada producto en el espejo (los que no estaban, no aparecen).
 *
 * @param {D1Database} db
 * @param {number[]} ids
 * @returns {Promise<Map<number, number | null>>}
 */
async function stocksBefore(db, ids) {
	if (!ids.length) return new Map();
	const { results } = await db
		.prepare('SELECT id, stock FROM tienda_productos WHERE id IN (SELECT value FROM json_each(?1))')
		.bind(JSON.stringify(ids))
		.all();
	return new Map(results.map((r) => [Number(r.id), r.stock === null ? null : Number(r.stock)]));
}

/**
 * Los productos publicados que se quedaron sin stock: estaban en el espejo con stock mayor que 0
 * y ahora tienen 0. Un producto nuevo en el espejo (o la primera sincronización) no cuenta, ni
 * uno sin límite de stock. Pura.
 *
 * @param {MirrorRow[]} rows
 * @param {Map<number, number | null>} before
 * @returns {StockOut[]}
 */
export function stockOuts(rows, before) {
	return rows
		.filter((r) => r.published === 1 && r.stock === 0 && Number(before.get(r.id) ?? 0) > 0)
		.map((r) => ({ id: r.id, name: r.name, url: r.url }));
}

/**
 * Sincronización completa: todas las páginas y, solo si llegaron todas, borra del espejo lo que
 * no vino (productos borrados en la tienda). Si una página falla, tira y no borra nada.
 *
 * @param {D1Database} db
 * @param {TiendaApi} api
 * @param {{ now?: () => number, onStockOut?: OnStockOut }} [opts] `onStockOut`: los que se
 *   quedaron sin stock, una sola vez al final (también si una página falló: lo de las anteriores
 *   ya quedó guardado)
 * @returns {Promise<{ count: number, removed: number, pages: number, outOfStock: number }>}
 */
export async function fullSync(db, api, { now = Date.now, onStockOut } = {}) {
	const start = now();
	let count = 0;
	let pages = 0;
	/** @type {StockOut[]} */
	const outs = [];
	try {
		for (let page = 1; page <= MAX_PAGES; page++) {
			const products = await api.listProducts(page);
			pages = page;
			const rows = products.map((p) => productToRow(p, start));
			const before = onStockOut
				? await stocksBefore(
						db,
						rows.map((r) => r.id)
					)
				: new Map();
			count += await upsertRows(db, rows);
			outs.push(...stockOuts(rows, before));
			if (products.length < PER_PAGE) break;
			if (page === MAX_PAGES)
				throw new Error(`tienda: más de ${MAX_PAGES} páginas; no se borra nada`);
		}
	} finally {
		if (outs.length && onStockOut) await onStockOut(outs);
	}
	const removed = await db
		.prepare('DELETE FROM tienda_productos WHERE synced_at < ?1')
		.bind(start)
		.run();
	return { count, removed: Number(removed.meta?.changes ?? 0), pages, outOfStock: outs.length };
}

/**
 * Vuelve a pedir un producto a la API: si existe, lo guarda; si no, lo saca del espejo.
 *
 * @param {D1Database} db
 * @param {TiendaApi} api
 * @param {number} id
 * @param {{ now?: number, onStockOut?: OnStockOut }} [opts]
 * @returns {Promise<'guardado' | 'borrado'>}
 */
export async function syncOne(db, api, id, { now = Date.now(), onStockOut } = {}) {
	const product = await api.getProduct(id);
	if (!product || Number(product.id) !== id) {
		await db.prepare('DELETE FROM tienda_productos WHERE id = ?1').bind(id).run();
		return 'borrado';
	}
	const row = productToRow(product, now);
	const before = onStockOut ? await stocksBefore(db, [id]) : new Map();
	await upsertRows(db, [row]);
	const outs = stockOuts([row], before);
	if (outs.length && onStockOut) await onStockOut(outs);
	return 'guardado';
}

/**
 * Después de cambiar la marca de un producto en la tienda (./cambios.js): la marca nueva en el
 * espejo, sin volver a pedir el producto. Marca la fila como recién sincronizada, así el aviso
 * `product/updated` que manda la tienda por ese cambio no lo vuelve a pedir enseguida (y si llega
 * más tarde, lo relee y trae la misma marca: nunca escribe en la tienda, así que no hay vuelta).
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {string | null} brand
 * @param {number} [now]
 */
export async function setMirrorBrand(db, id, brand, now = Date.now()) {
	const clean = typeof brand === 'string' && brand.trim() ? brand.trim().slice(0, 200) : null;
	await db
		.prepare('UPDATE tienda_productos SET brand = ?1, brand_key = ?2, synced_at = ?3 WHERE id = ?4')
		.bind(clean, brandKey(clean), now, id)
		.run();
}

/**
 * Cuándo se sincronizó por última vez un producto (ms), o `null` si no está en el espejo.
 *
 * @param {D1Database} db
 * @param {number} id
 */
export async function lastSyncedAt(db, id) {
	const row = await db
		.prepare('SELECT synced_at FROM tienda_productos WHERE id = ?1')
		.bind(id)
		.first();
	return row ? Number(row.synced_at) : null;
}

/**
 * Registra en la tienda los avisos de {@link WEBHOOK_EVENTS} que todavía no apuntan a `url`.
 *
 * @param {TiendaApi} api
 * @param {string} url
 * @returns {Promise<{ created: string[], existing: string[] }>}
 */
export async function registerWebhooks(api, url) {
	const current = await api.listWebhooks();
	/** @type {string[]} */
	const created = [];
	/** @type {string[]} */
	const existing = [];
	for (const event of WEBHOOK_EVENTS) {
		if (current.some((w) => w.event === event && w.url === url)) {
			existing.push(event);
		} else {
			await api.createWebhook(event, url);
			created.push(event);
		}
	}
	return { created, existing };
}
