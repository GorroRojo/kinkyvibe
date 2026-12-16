/**
 * El informe de Ventas › Tienda (docs/tienda.md): solo lee el espejo (`tienda_productos`) y los
 * objetos del sitio. Nada de esto escribe en la tienda.
 *
 * - Las marcas agrupadas por parecido (./marcas.js), con productos y productos con stock.
 * - Cada marca contra los perfiles de Amigues: por el nombre (la misma clave o casi) o porque un
 *   link del perfil apunta a la tienda (a un producto de esa marca, o a una dirección con su
 *   nombre). El perfil que ya nombra la marca en «Marcas en la tienda» (`tienda_marcas`) está
 *   vinculado (`linked`); a los demás, el panel les ofrece «Vincular».
 * - El material que enlaza a productos de la tienda: qué producto es, su stock y su precio, y los
 *   links que no llevan a ningún producto del espejo.
 */
import { brandKey, groupBrands, hasStock, similarKeys } from './marcas.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

const STORE_HOST = 'tienda.kinkyvibe.ar';
/** Los links a la tienda dentro de un texto (Markdown o HTML). */
const STORE_LINK = /https?:\/\/tienda\.kinkyvibe\.ar[^\s)"'<>\]]*/gi;

/**
 * @typedef {{
 *   id: number,
 *   handle: string,
 *   url: string,
 *   name: string,
 *   brand: string | null,
 *   brand_key: string,
 *   price: number | null,
 *   stock: number | null,
 *   published: number
 * }} ProductRow
 * @typedef {{ slug: string, title: string, links: string[], brands?: string[] }} ProfileRow
 * @typedef {{ slug: string, title: string, texts: string[] }} MaterialRow
 */

/**
 * El handle de un link a un producto (`/productos/<handle>/`), o `null`.
 * @param {string} href
 */
export function productHandleOf(href) {
	try {
		const u = new URL(href);
		if (u.hostname.toLowerCase() !== STORE_HOST) return null;
		const m = u.pathname.match(/^\/productos\/([^/]+)/);
		return m ? decodeURIComponent(m[1]).toLowerCase() : null;
	} catch {
		return null;
	}
}

/**
 * Las palabras de un link a la tienda que pueden nombrar una marca (partes de la dirección y
 * valores de la consulta), como claves de marca.
 * @param {string} href
 */
function storeLinkKeys(href) {
	try {
		const u = new URL(href);
		if (u.hostname.toLowerCase() !== STORE_HOST) return [];
		const parts = [
			...u.pathname.split('/').map((p) => decodeURIComponent(p)),
			...[...u.searchParams.values()]
		];
		return parts.map((p) => brandKey(p.replace(/-/g, ' '))).filter((k) => k.length >= 3);
	} catch {
		return [];
	}
}

/**
 * @param {{ products: ProductRow[], profiles: ProfileRow[], materials: MaterialRow[] }} input
 */
export function buildReport({ products, profiles, materials }) {
	const byHandle = new Map(products.map((p) => [p.handle.toLowerCase(), p]));
	const groups = groupBrands(products);

	const brands = groups.map((g) => {
		/** @type {Map<string, { slug: string, title: string, via: 'marca' | 'nombre' | 'link', linked: boolean }>} */
		const matched = new Map();
		for (const profile of profiles) {
			if ((profile.brands ?? []).some((b) => g.keys.includes(brandKey(b)))) {
				matched.set(profile.slug, {
					slug: profile.slug,
					title: profile.title,
					via: 'marca',
					linked: true
				});
				continue;
			}
			const key = brandKey(profile.title);
			if (g.keys.some((k) => similarKeys(k, key))) {
				matched.set(profile.slug, {
					slug: profile.slug,
					title: profile.title,
					via: 'nombre',
					linked: false
				});
				continue;
			}
			const viaLink = profile.links.some((href) => {
				const handle = productHandleOf(href);
				const product = handle ? byHandle.get(handle) : null;
				if (product) return g.keys.includes(product.brand_key);
				return storeLinkKeys(href).some((k) => g.keys.some((gk) => similarKeys(gk, k)));
			});
			if (viaLink) {
				matched.set(profile.slug, {
					slug: profile.slug,
					title: profile.title,
					via: 'link',
					linked: false
				});
			}
		}
		return { ...g, profiles: [...matched.values()] };
	});

	const links = materials.flatMap((m) => {
		const hrefs = new Set(m.texts.flatMap((t) => t.match(STORE_LINK) ?? []));
		return [...hrefs].flatMap((href) => {
			const handle = productHandleOf(href);
			if (!handle) return [];
			const p = byHandle.get(handle) ?? null;
			return [
				{
					material: { slug: m.slug, title: m.title },
					href,
					product: p
						? {
								name: p.name,
								url: p.url,
								price: p.price,
								stock: p.stock,
								inStock: hasStock(p),
								published: p.published === 1
							}
						: null
				}
			];
		});
	});
	links.sort(
		(a, b) =>
			Number(a.product !== null) - Number(b.product !== null) ||
			a.material.title.localeCompare(b.material.title, 'es')
	);

	return {
		totals: {
			products: products.length,
			inStock: products.filter(hasStock).length,
			published: products.filter((p) => p.published === 1).length,
			withoutBrand: products.filter((p) => !p.brand_key).length,
			brands: brands.length,
			duplicated: brands.filter((b) => b.spellings.length > 1).length,
			withoutProfile: brands.filter((b) => !b.profiles.length).length
		},
		brands,
		links
	};
}

/**
 * Lee lo que necesita el informe. Si falta la tabla del espejo (migración 0092 sin aplicar), tira:
 * quien llama decide qué mostrar.
 *
 * @param {D1Database} db
 */
export async function loadReportInput(db) {
	const [products, profiles, materials, last] = await Promise.all([
		db
			.prepare(
				`SELECT id, handle, url, name, brand, brand_key, price, stock, published
				FROM tienda_productos`
			)
			.all(),
		db
			.prepare(
				`SELECT slug, title, json_extract(data, '$.links') AS links,
					json_extract(data, '$.tienda_marcas') AS brands
				FROM objects WHERE type = 'perfil' AND deleted_at IS NULL`
			)
			.all(),
		db
			.prepare(
				`SELECT slug, title, json_extract(data, '$.link') AS link, json_extract(data, '$.body') AS body
				FROM objects
				WHERE type = 'material' AND deleted_at IS NULL AND data LIKE '%tienda.kinkyvibe.ar/productos%'`
			)
			.all(),
		db.prepare('SELECT MAX(synced_at) AS at FROM tienda_productos').first()
	]);
	/** @param {unknown} v @returns {string[]} */
	const list = (v) => {
		try {
			const parsed = typeof v === 'string' ? JSON.parse(v) : v;
			return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
		} catch {
			return [];
		}
	};
	return {
		products: /** @type {ProductRow[]} */ (/** @type {unknown} */ (products.results)),
		profiles: profiles.results.map((r) => ({
			slug: String(r.slug),
			title: String(r.title),
			links: list(r.links),
			brands: list(r.brands)
		})),
		materials: materials.results.map((r) => ({
			slug: String(r.slug),
			title: String(r.title),
			texts: [r.link, r.body].filter((t) => typeof t === 'string')
		})),
		lastSync: last?.at ? Number(last.at) : null
	};
}
