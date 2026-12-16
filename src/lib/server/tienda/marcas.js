/**
 * Marcas de la tienda: agrupar las escrituras de la misma marca («Badowska» y «Badoswka»,
 * «Sexshop Mayorista» y «sexshopmayorista»), para que se vean las repetidas (docs/tienda.md).
 * Acá solo se calcula: los cambios en la tienda los hace ./cambios.js.
 *
 * Dos marcas van juntas si su clave normalizada ({@link brandKey}) es igual o casi igual
 * ({@link similarKeys}: hasta 1 letra de diferencia, o 2 en las largas; una letra cambiada de
 * lugar cuenta como 1). Las claves cortas solo se juntan si son iguales.
 *
 * Funciones puras, sin imports.
 */

/**
 * Minúsculas, sin tildes, sin espacios ni signos: «Mr. H. Kinks» → `mrhkinks`.
 *
 * @param {string | null | undefined} brand
 */
export function brandKey(brand) {
	return String(brand ?? '')
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]/g, '');
}

/**
 * Distancia de edición con transposiciones (Damerau, versión «alineación óptima»), cortando apenas
 * pasa de `max`.
 *
 * @param {string} a
 * @param {string} b
 * @param {number} max
 * @returns {number} la distancia, o `max + 1` si es mayor
 */
export function editDistance(a, b, max) {
	if (Math.abs(a.length - b.length) > max) return max + 1;
	/** @type {number[][]} */
	const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
	for (let j = 1; j <= b.length; j++) d[0][j] = j;
	for (let i = 1; i <= a.length; i++) {
		let rowMin = Infinity;
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				v = Math.min(v, d[i - 2][j - 2] + 1);
			}
			d[i][j] = v;
			if (v < rowMin) rowMin = v;
		}
		if (rowMin > max) return max + 1;
	}
	return Math.min(d[a.length][b.length], max + 1);
}

/**
 * Cuánta diferencia se acepta entre dos claves: ninguna si la más corta tiene menos de 5 letras,
 * 1 hasta 11 y 2 desde 12.
 *
 * @param {string} a
 * @param {string} b
 */
export function similarKeys(a, b) {
	if (!a || !b) return false;
	if (a === b) return true;
	const shortest = Math.min(a.length, b.length);
	const max = shortest < 5 ? 0 : shortest < 12 ? 1 : 2;
	return max > 0 && editDistance(a, b, max) <= max;
}

/**
 * @typedef {{ brand: string | null, stock: number | null }} BrandedProduct
 * @typedef {{ brand: string, count: number, inStock: number }} Spelling
 * @typedef {{
 *   label: string,
 *   keys: string[],
 *   spellings: Spelling[],
 *   count: number,
 *   inStock: number
 * }} BrandGroup
 */

/** Con stock: sin límite (`null`) o más de 0. @param {{ stock: number | null }} p */
export const hasStock = (p) => p.stock === null || p.stock > 0;

/**
 * Las marcas agrupadas, primero las que tienen más de una escritura y después por cantidad de
 * productos. Los productos sin marca no entran.
 *
 * @param {readonly BrandedProduct[]} products
 * @returns {BrandGroup[]}
 */
export function groupBrands(products) {
	/** @type {Map<string, Map<string, Spelling>>} clave → escritura → conteo */
	const byKey = new Map();
	for (const p of products) {
		const brand = (p.brand ?? '').trim();
		const key = brandKey(brand);
		if (!key) continue;
		let spellings = byKey.get(key);
		if (!spellings) byKey.set(key, (spellings = new Map()));
		const s = spellings.get(brand) ?? { brand, count: 0, inStock: 0 };
		s.count++;
		if (hasStock(p)) s.inStock++;
		spellings.set(brand, s);
	}
	// Juntar claves parecidas (unión de conjuntos).
	const keys = [...byKey.keys()];
	const parent = keys.map((_, i) => i);
	/** @param {number} i @returns {number} */
	const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
	for (let i = 0; i < keys.length; i++) {
		for (let j = i + 1; j < keys.length; j++) {
			if (similarKeys(keys[i], keys[j])) parent[root(j)] = root(i);
		}
	}
	/** @type {Map<number, string[]>} */
	const clusters = new Map();
	keys.forEach((k, i) => {
		const r = root(i);
		clusters.set(r, [...(clusters.get(r) ?? []), k]);
	});
	const groups = [...clusters.values()].map((groupKeys) => {
		const spellings = groupKeys
			.flatMap((k) => [...(byKey.get(k)?.values() ?? [])])
			.sort((a, b) => b.count - a.count || a.brand.localeCompare(b.brand, 'es'));
		return {
			label: spellings[0].brand,
			keys: groupKeys.sort(),
			spellings,
			count: spellings.reduce((n, s) => n + s.count, 0),
			inStock: spellings.reduce((n, s) => n + s.inStock, 0)
		};
	});
	return groups.sort(
		(a, b) =>
			Number(b.spellings.length > 1) - Number(a.spellings.length > 1) ||
			b.count - a.count ||
			a.label.localeCompare(b.label, 'es')
	);
}

/** El largo máximo de una marca (el mismo que guarda el espejo). */
export const MAX_BRAND = 200;

/**
 * La marca nueva que escribió le admin, limpia: sin espacios de más ni caracteres de control, o
 * `null` si queda vacía o es demasiado larga.
 *
 * @param {unknown} value
 */
export function cleanBrand(value) {
	const brand = String(value ?? '')
		// eslint-disable-next-line no-control-regex -- sacar caracteres de control es la idea
		.replace(/[\u0000-\u001f\u007f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return brand && brand.length <= MAX_BRAND ? brand : null;
}

/**
 * @typedef {{ id: number, name: string, brand: string | null }} NamedProduct
 * @typedef {{ id: number, name: string, from: string, to: string }} BrandChange
 */

/**
 * La vista previa de «Unificar» o «Renombrar»: cada producto cuya marca es una de `from` (tal
 * cual, sin espacios alrededor) y no es ya `to`, con su marca actual y la nueva. Ordenados por
 * marca actual y nombre.
 *
 * @param {readonly NamedProduct[]} products
 * @param {readonly string[]} from las escrituras que se cambian
 * @param {string} to la marca que queda
 * @returns {BrandChange[]}
 */
export function brandChanges(products, from, to) {
	const wanted = new Set(from.map((b) => b.trim()).filter(Boolean));
	return products
		.map((p) => ({ id: p.id, name: p.name, from: (p.brand ?? '').trim(), to }))
		.filter((c) => wanted.has(c.from) && c.from !== to)
		.sort((a, b) => a.from.localeCompare(b.from, 'es') || a.name.localeCompare(b.name, 'es'));
}
