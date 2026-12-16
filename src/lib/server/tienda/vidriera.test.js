/**
 * «En la tienda» (./vidriera.js): qué productos del espejo se muestran. Datos inventados.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDB } from '$lib/server/db/testing.js';
import { saveObject } from '$lib/server/objects/index.js';
import { brandShowcase, categoryShowcase, SHOWCASE_MAX, thumbUrl } from './vidriera.js';
import { brandKey } from './marcas.js';

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
let nextId = 1;

/**
 * @param {string} name
 * @param {{ brand?: string, stock?: number | null, published?: number, categories?: number[] }} [o]
 */
function product(name, { brand = 'Pulpo Rosa', stock = 1, published = 1, categories = [] } = {}) {
	const id = nextId++;
	return t.db
		.prepare(
			`INSERT INTO tienda_productos (id, handle, url, name, brand, brand_key, categories, price,
				stock, published, image_url, updated_at, synced_at)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1000, ?8, ?9, ?10, ?1, 0)`
		)
		.bind(
			id,
			`p-${id}`,
			`https://tienda.kinkyvibe.ar/productos/p-${id}/`,
			name,
			brand,
			brandKey(brand),
			JSON.stringify(categories.map((c) => ({ id: c, name: `Categoría ${c}` }))),
			stock,
			published,
			`https://cdn.example/p-${id}-1024-1024.png`
		)
		.run();
}

beforeAll(async () => {
	t = await createTestDB();
	await product('Con stock', { categories: [10] });
	await product('Sin límite', { stock: null });
	await product('Sin stock', { stock: 0, categories: [10] });
	await product('Sin publicar', { published: 0, categories: [10] });
	await product('De otra marca', { brand: 'Lunaria', categories: [20] });
	await saveObject(
		t.db,
		{
			type: 'etiqueta',
			title: 'Cuerdas',
			slug: 'cuerdas',
			data: { key: 'Cuerdas', tienda_categorias: ['10'] }
		},
		{ actor: 'prueba' }
	);
});
afterAll(async () => {
	await t?.dispose();
});

describe('brandShowcase', () => {
	it('solo publicados con stock de la marca (sin importar cómo se escribe), y la búsqueda de la tienda', async () => {
		const s = await brandShowcase(t.db, ['pulpo-rosa']);
		expect(s?.products.map((p) => p.name).sort()).toEqual(['Con stock', 'Sin límite']);
		expect(s?.products[0].image).toMatch(/-480-0\.png$/);
		expect(s?.moreUrl).toBe('https://tienda.kinkyvibe.ar/search/?q=pulpo-rosa');
	});
	it('sin marcas o sin productos visibles, nada', async () => {
		expect(await brandShowcase(t.db, [])).toBeNull();
		expect(await brandShowcase(t.db, ['Marca que no existe'])).toBeNull();
	});
	it(`como mucho ${SHOWCASE_MAX}`, async () => {
		for (let i = 0; i < SHOWCASE_MAX + 2; i++) await product(`Muchos ${i}`, { brand: 'Eco Kink' });
		expect((await brandShowcase(t.db, ['Eco Kink']))?.products).toHaveLength(SHOWCASE_MAX);
	});
});

describe('categoryShowcase', () => {
	it('los productos visibles de las categorías vinculadas a la etiqueta', async () => {
		const s = await categoryShowcase(t.db, 'Cuerdas');
		expect(s?.products.map((p) => p.name)).toEqual(['Con stock']);
		expect(s?.moreUrl).toBe('https://tienda.kinkyvibe.ar/search/?q=Categor%C3%ADa%2010');
		expect(await categoryShowcase(t.db, 'Otra etiqueta')).toBeNull();
	});
});

it('thumbUrl deja igual lo que no tiene el tamaño en el nombre', () => {
	expect(thumbUrl('https://cdn.example/a.png')).toBe('https://cdn.example/a.png');
	expect(thumbUrl(null)).toBeNull();
});
