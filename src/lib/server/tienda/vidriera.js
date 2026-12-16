/**
 * «En la tienda» (docs/tienda.md, «En el sitio»): los productos de la tienda que se ven en la
 * página de un perfil (por sus marcas, `tienda_marcas`) y en la de un término de la Kinkipedia
 * (por las categorías de la tienda vinculadas a la etiqueta, `tienda_categorias`).
 *
 * - Lee **solo el espejo** (`tienda_productos`): nunca llama a la tienda desde una página pública.
 * - Una sola consulta por página, solo con el interruptor `tienda` prendido (lo decide quien
 *   llama) y solo productos **publicados y con stock** (sin límite o más de 0), con link.
 * - Si algo falla (por ejemplo, falta la tabla), no se muestra nada: la página sale igual.
 *
 * Solo imports relativos.
 */
import { STORE_ORIGIN } from './api.js';
import { brandKey } from './marcas.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

/** Cuántos productos como mucho. */
export const SHOWCASE_MAX = 8;
/** Cuántas marcas o categorías como mucho por perfil o término. */
export const SHOWCASE_KEYS_MAX = 10;

/**
 * @typedef {{ name: string, url: string, price: number | null, image: string | null }} ShowcaseProduct
 * @typedef {{ products: ShowcaseProduct[], moreUrl: string }} Showcase
 */

/** Lo que tiene que cumplir un producto para mostrarse (columnas de `tienda_productos`). */
const VISIBLE = `published = 1 AND (stock IS NULL OR stock > 0) AND url <> ''`;
const COLUMNS = 'name, url, price, image_url';
const ORDER = `ORDER BY updated_at IS NULL, updated_at DESC, id DESC LIMIT ${SHOWCASE_MAX}`;

/**
 * La búsqueda de la tienda («Ver todo en la tienda»). La búsqueda de Tiendanube encuentra también
 * por marca (verificado en tienda.kinkyvibe.ar el 16/12/2026).
 *
 * @param {string} query
 */
export function storeSearchUrl(query) {
	return `${STORE_ORIGIN}/search/?q=${encodeURIComponent(query.trim())}`;
}

/**
 * La foto chica del producto: la tienda guarda `…-1024-1024.png` y su CDN sirve el mismo archivo
 * en otros anchos (`…-480-0.png`). Una dirección que no tiene esa forma queda igual.
 *
 * @param {string | null | undefined} url
 */
export function thumbUrl(url) {
	if (!url) return null;
	return url.replace(/-\d+-\d+(\.(?:png|jpe?g|webp|gif))$/i, '-480-0$1');
}

/**
 * Una lista de texto guardada (`data.tienda_marcas`, `data.tienda_categorias`), limpia.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
export function textList(value) {
	if (!Array.isArray(value)) return [];
	return value
		.filter((v) => typeof v === 'string')
		.map((v) => v.trim())
		.filter(Boolean);
}

/** @param {Record<string, unknown>[]} rows @returns {ShowcaseProduct[]} */
function toProducts(rows) {
	return rows.map((r) => ({
		name: String(r.name ?? ''),
		url: String(r.url ?? ''),
		price: typeof r.price === 'number' ? r.price : null,
		image: thumbUrl(typeof r.image_url === 'string' ? r.image_url : null)
	}));
}

/**
 * Los productos de las marcas de un perfil (por la clave normalizada: «Mr. H. Kinks» y
 * «mr h kinks» son la misma). Usa el índice de `brand_key` (migración 0095). Sin marcas, `null`
 * sin consultar nada.
 *
 * @param {D1Database} db
 * @param {readonly string[]} brands como las cargó el perfil
 * @returns {Promise<Showcase | null>}
 */
export async function brandShowcase(db, brands) {
	const named = brands.filter((b) => brandKey(b)).slice(0, SHOWCASE_KEYS_MAX);
	const keys = [...new Set(named.map(brandKey))];
	if (!keys.length) return null;
	const marks = keys.map((_, i) => `?${i + 1}`).join(', ');
	const { results } = await db
		.prepare(
			`SELECT ${COLUMNS} FROM tienda_productos
			WHERE brand_key IN (${marks}) AND ${VISIBLE} ${ORDER}`
		)
		.bind(...keys)
		.all();
	const products = toProducts(results);
	return products.length ? { products, moreUrl: storeSearchUrl(named[0]) } : null;
}

/**
 * Los productos de las categorías de la tienda vinculadas a una etiqueta (por su `key`), en una
 * sola consulta: las categorías salen de la etiqueta (índice `objects_etiqueta_key`) y cada
 * producto trae las suyas en `categories` (JSON). Sin categorías vinculadas, `null`.
 *
 * «Ver todo en la tienda» busca el nombre de la primera categoría (el espejo no guarda la dirección
 * de la categoría en la tienda).
 *
 * @param {D1Database} db
 * @param {string} tagKey
 * @returns {Promise<Showcase | null>}
 */
export async function categoryShowcase(db, tagKey) {
	if (!tagKey) return null;
	const { results } = await db
		.prepare(
			`WITH cats AS (
				SELECT CAST(t.value AS INTEGER) AS id
				FROM objects o, json_each(o.data, '$.tienda_categorias') t
				WHERE o.type = 'etiqueta' AND o.deleted_at IS NULL AND json_extract(o.data, '$.key') = ?1
				LIMIT ${SHOWCASE_KEYS_MAX}
			)
			SELECT ${COLUMNS}, categories, (SELECT json_group_array(id) FROM cats) AS linked
			FROM tienda_productos
			WHERE EXISTS (SELECT 1 FROM cats) AND ${VISIBLE}
				AND EXISTS (
					SELECT 1 FROM json_each(categories) c
					WHERE json_extract(c.value, '$.id') IN (SELECT id FROM cats)
				)
			${ORDER}`
		)
		.bind(tagKey)
		.all();
	if (!results.length) return null;
	return { products: toProducts(results), moreUrl: storeSearchUrl(categoryName(results)) };
}

/**
 * El nombre de la primera categoría vinculada, de las que traen los productos.
 *
 * @param {Record<string, unknown>[]} rows
 */
function categoryName(rows) {
	const parse = (/** @type {unknown} */ v) => {
		try {
			const out = JSON.parse(String(v ?? '[]'));
			return Array.isArray(out) ? out : [];
		} catch {
			return [];
		}
	};
	const linked = parse(rows[0].linked).map(Number);
	/** @type {Map<number, string>} */
	const names = new Map();
	for (const r of rows) {
		for (const c of parse(r.categories)) {
			if (typeof c?.name === 'string' && c.name.trim()) names.set(Number(c.id), c.name.trim());
		}
	}
	for (const id of linked) if (names.has(id)) return /** @type {string} */ (names.get(id));
	return '';
}

/**
 * Para las páginas públicas: «En la tienda» o `null`, sin tirar nunca (un error se anota y la
 * página sale sin la sección).
 *
 * @param {Promise<boolean>} enabled el interruptor `tienda`
 * @param {() => Promise<Showcase | null>} read
 * @returns {Promise<Showcase | null>}
 */
export async function showcaseOrNull(enabled, read) {
	try {
		if (!(await enabled)) return null;
		return await read();
	} catch (e) {
		console.error('[tienda] «En la tienda»:', e);
		return null;
	}
}

/**
 * Las categorías de la tienda que hay en el espejo, con cuántos productos visibles tiene cada una
 * (para elegirlas en el editor de la Kinkipedia).
 *
 * @param {D1Database} db
 * @returns {Promise<{ id: string, name: string, visible: number }[]>}
 */
export async function storeCategories(db) {
	const { results } = await db
		.prepare(
			`SELECT json_extract(c.value, '$.id') AS id, MAX(json_extract(c.value, '$.name')) AS name,
				SUM(CASE WHEN ${VISIBLE} THEN 1 ELSE 0 END) AS visible
			FROM tienda_productos, json_each(categories) c
			GROUP BY json_extract(c.value, '$.id')`
		)
		.all();
	return results
		.filter((r) => r.id !== null && r.id !== undefined)
		.map((r) => ({
			id: String(r.id),
			name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : `#${r.id}`,
			visible: Number(r.visible ?? 0)
		}))
		.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
