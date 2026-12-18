/**
 * `/tienda <texto>` (ítem `tienda-bot` del plan, docs/telegram.md «Tienda»): busca en el espejo de
 * la tienda (`tienda_productos`, docs/tienda.md) por nombre, marca y categoría, sin tildes ni
 * mayúsculas, y contesta hasta 5 productos como tarjetas compactas (decisión 0061: el nombre, la
 * marca y el precio; nada de descripciones) con un botón al producto en la tienda.
 *
 * **Nunca le pregunta a Tiendanube**: solo lee el espejo, y del espejo solo lo publicado con stock
 * (o sin límite). Solo existe con el bot y el interruptor `tienda` prendidos (el router lo contesta
 * como un comando que no existe si no; commands.js, `TIENDA_COMMANDS`).
 *
 * Las funciones de la pantalla son puras; la consulta a la base es {@link botTienda}.
 */
import { formatARS } from '$lib/utils/money.js';
import { foldText } from '$lib/utils/text.js';
import { STORE_ORIGIN } from '$lib/server/tienda/api.js';
import { escapeHtml } from './format.js';
import { truncate } from './keyboards.js';
import { homeButton } from './siteScreens.js';
import { botText } from './texts.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./screens.js').Screen} Screen */
/** @typedef {import('./screens.js').Button} Button */

/**
 * Un producto del espejo, con lo justo para buscar y mostrar.
 *
 * @typedef {{ name: string, brand: string | null, categories: string[], price: number | null,
 *   url: string | null }} TiendaProduct `url`: la página del producto en la tienda (solo
 *   `https://tienda.kinkyvibe.ar/…`), o `null`.
 */

/**
 * Lo que el router necesita (`deps.tienda`): los productos que se pueden mostrar.
 *
 * @typedef {{ products: () => Promise<TiendaProduct[]> }} BotTienda
 */

/** Cuántos productos se muestran. */
export const TIENDA_MAX_RESULTS = 5;

/** La búsqueda de la tienda (verificado en tienda.kinkyvibe.ar, 16/12: `<form action="/search/">` con `q`). */
export const tiendaSearchUrl = (/** @type {string} */ query) =>
	`${STORE_ORIGIN}/search/?q=${encodeURIComponent(query)}`;

/** Lo buscado, en un renglón y hasta 100 caracteres. @param {unknown} args */
export const cleanQuery = (args) =>
	Array.from(
		String(args ?? '')
			.replace(/\s+/g, ' ')
			.trim()
	)
		.slice(0, 100)
		.join('')
		.trim();

/** Lo buscado como va en un texto (recortado, como en Buscar). @param {string} query */
const busqueda = (query) => truncate(query, 60);

/**
 * Las palabras de lo buscado, sin tildes ni mayúsculas ni signos.
 *
 * @param {string} query
 */
export function queryWords(query) {
	return foldText(query)
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);
}

/**
 * ¿Está la palabra en el texto? También en singular: «cuerdas» encuentra «cuerda» y «collares»,
 * «collar».
 *
 * @param {string} text ya sin tildes ni mayúsculas
 * @param {string} word
 */
function has(text, word) {
	if (text.includes(word)) return true;
	if (word.length > 4 && word.endsWith('es') && text.includes(word.slice(0, -2))) return true;
	return word.length > 3 && word.endsWith('s') && text.includes(word.slice(0, -1));
}

/**
 * Los productos que tienen **todas** las palabras de lo buscado en el nombre, la marca o alguna
 * categoría. Primero los que tienen más palabras en el nombre; después, por nombre.
 *
 * @param {readonly TiendaProduct[]} products
 * @param {string} query
 * @returns {TiendaProduct[]}
 */
export function matchProducts(products, query) {
	const words = queryWords(query);
	if (words.length === 0) return [];
	/** @type {{ product: TiendaProduct, inName: number }[]} */
	const found = [];
	for (const product of products) {
		const name = foldText(product.name);
		const rest = foldText([product.brand ?? '', ...product.categories].join(' '));
		let inName = 0;
		let ok = true;
		for (const word of words) {
			if (has(name, word)) inName++;
			else if (!has(rest, word)) {
				ok = false;
				break;
			}
		}
		if (ok) found.push({ product, inName });
	}
	found.sort((a, b) => b.inName - a.inName || a.product.name.localeCompare(b.product.name, 'es'));
	return found.map((f) => f.product);
}

/**
 * La tarjeta compacta de un producto (HTML de Telegram): el nombre y, abajo, la marca y el precio.
 *
 * @param {TiendaProduct} product
 */
export function productCard(product) {
	const meta = [
		product.brand?.trim() ? escapeHtml(truncate(product.brand, 80)) : '',
		product.price !== null && Number.isFinite(product.price) && product.price > 0
			? escapeHtml(formatARS(product.price))
			: ''
	].filter(Boolean);
	const title = `🛍 <b>${escapeHtml(truncate(product.name, 200))}</b>`;
	return meta.length ? `${title}\n${meta.join(' · ')}` : title;
}

/** @returns {Button} */
const storeButton = () => ({ text: botText('tienda.boton_tienda'), url: STORE_ORIGIN });

/**
 * La respuesta a `/tienda` (con o sin texto).
 *
 * @param {string} args lo que vino después del comando
 * @param {readonly TiendaProduct[]} products los que se pueden mostrar (publicados, con stock)
 * @returns {Screen}
 */
export function tiendaScreen(args, products) {
	const query = cleanQuery(args);
	if (queryWords(query).length === 0) {
		return { text: botText('tienda.ayuda'), keyboard: [[storeButton()], [homeButton()]] };
	}
	const found = matchProducts(products, query);
	if (found.length === 0) {
		return {
			text: botText('tienda.sin_resultados', { busqueda: busqueda(query) }),
			keyboard: [[storeButton()], [homeButton()]]
		};
	}
	const shown = found.slice(0, TIENDA_MAX_RESULTS);
	const head =
		found.length === 1
			? botText('tienda.encontre_uno', { busqueda: busqueda(query) })
			: botText('tienda.encontre', { cantidad: found.length, busqueda: busqueda(query) });
	const parts = [head, ...shown.map(productCard)];
	if (found.length > shown.length) {
		parts.push(botText('tienda.hay_mas', { mostrados: shown.length, cantidad: found.length }));
	}
	/** @type {Button[][]} */
	const rows = shown
		.filter((p) => p.url)
		.map((p) => [{ text: `${truncate(p.name, 40)} ↗`, url: /** @type {string} */ (p.url) }]);
	rows.push(
		found.length > shown.length
			? [{ text: botText('tienda.boton_ver_mas'), url: tiendaSearchUrl(query) }]
			: [storeButton()]
	);
	rows.push([homeButton()]);
	return { text: parts.join('\n\n'), keyboard: rows };
}

/**
 * La página de un producto: la del espejo si es de la tienda; si no, la armada con el handle.
 *
 * @param {unknown} url
 * @param {unknown} handle
 */
export function productUrl(url, handle) {
	const u = String(url ?? '');
	if (u.startsWith(`${STORE_ORIGIN}/`) && !/\s/.test(u)) return u;
	const h = String(handle ?? '').trim();
	return h ? `${STORE_ORIGIN}/productos/${encodeURIComponent(h)}/` : null;
}

/**
 * Los nombres de las categorías (`[{ id, name }]` en JSON). Un JSON roto: ninguna.
 *
 * @param {unknown} json
 * @returns {string[]}
 */
function categoryNames(json) {
	try {
		const list = JSON.parse(String(json ?? '[]'));
		return Array.isArray(list)
			? list.map((c) => (typeof c?.name === 'string' ? c.name : '')).filter(Boolean)
			: [];
	} catch {
		return [];
	}
}

/**
 * Lo que usa el bot: los productos publicados con stock (o sin límite) del espejo. Una consulta
 * por `/tienda` con texto (unos pocos cientos de filas chicas).
 *
 * @param {D1Database} db
 * @returns {BotTienda}
 */
export function botTienda(db) {
	return {
		products: async () => {
			const { results } = await db
				.prepare(
					`SELECT handle, url, name, brand, categories, price FROM tienda_productos
					WHERE published = 1 AND (stock IS NULL OR stock > 0)`
				)
				.all();
			return (results ?? []).map((/** @type {any} */ r) => ({
				name: String(r.name ?? ''),
				brand: r.brand == null ? null : String(r.brand),
				categories: categoryNames(r.categories),
				price: r.price == null ? null : Number(r.price),
				url: productUrl(r.url, r.handle)
			}));
		}
	};
}
