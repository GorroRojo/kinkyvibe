/**
 * Agrupar las escrituras de una marca (./marcas.js). Marcas inventadas.
 */
import { describe, expect, it } from 'vitest';
import { brandKey, groupBrands, brandChanges, cleanBrand } from './marcas.js';

describe('groupBrands', () => {
	it('junta mayúsculas, tildes, espacios, signos y una letra cambiada; no junta prefijos ni cortas', () => {
		/** @param {string | null} brand @param {number | null} [stock] */
		const p = (brand, stock = 1) => ({ brand, stock });
		const groups = groupBrands([
			p('Pulpo Rosa'),
			p('pulpo rosa', 0),
			p('Pulpo Rósa', null),
			p('Pulpo-Rosa'),
			p('Lunaria'),
			p('Lunaira', 0),
			p('Lunaria Toys'),
			p('Eco'),
			p('Eso'),
			p(null),
			p('  ')
		]);
		expect(brandKey('Mr. H. Kinks')).toBe('mrhkinks');
		const byKey = Object.fromEntries(groups.map((g) => [g.keys.join('+'), g]));
		expect(byKey.pulporosa).toMatchObject({ count: 4, inStock: 3 });
		expect(byKey.pulporosa.spellings).toHaveLength(4);
		expect(byKey['lunaira+lunaria']).toMatchObject({ count: 2, inStock: 1 });
		expect(byKey.lunariatoys.count).toBe(1);
		expect(groups.filter((g) => g.spellings.length === 1).map((g) => g.label)).toEqual([
			'Eco',
			'Eso',
			'Lunaria Toys'
		]);
		// Las repetidas primero.
		expect(groups.slice(0, 2).every((g) => g.spellings.length > 1)).toBe(true);
	});
});

describe('brandChanges (la vista previa)', () => {
	const products = [
		{ id: 1, name: 'Arnés', brand: 'Marca Falsa' },
		{ id: 2, name: 'Collar', brand: 'marca falsa ' },
		{ id: 3, name: 'Látigo', brand: 'MarcaFalsa' },
		{ id: 4, name: 'Vela', brand: 'Otra Marca' },
		{ id: 5, name: 'Sin marca', brand: null }
	];

	it('lista solo los de las escrituras elegidas que no tienen ya la marca nueva', () => {
		expect(
			brandChanges(products, ['marca falsa', 'MarcaFalsa', 'Marca Falsa'], 'Marca Falsa')
		).toEqual([
			{ id: 2, name: 'Collar', from: 'marca falsa', to: 'Marca Falsa' },
			{ id: 3, name: 'Látigo', from: 'MarcaFalsa', to: 'Marca Falsa' }
		]);
	});

	it('renombrar una sola marca a una escritura nueva', () => {
		expect(brandChanges(products, ['Otra Marca'], 'Otra')).toEqual([
			{ id: 4, name: 'Vela', from: 'Otra Marca', to: 'Otra' }
		]);
	});

	it('limpia la marca escrita a mano', () => {
		expect(cleanBrand('  Marca \n Nueva ')).toBe('Marca Nueva');
		expect(cleanBrand('   ')).toBeNull();
		expect(cleanBrand('x'.repeat(201))).toBeNull();
	});
});
