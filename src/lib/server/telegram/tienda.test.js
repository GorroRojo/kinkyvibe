/**
 * `/tienda`: cómo busca en el espejo (productos inventados). Lo que contesta está en la golden
 * (`router: /tienda…`, bot.fixtures.js).
 */
import { describe, expect, it } from 'vitest';
import { matchProducts, productUrl, tiendaSearchUrl } from './tienda.js';

/** @param {string} name @param {string | null} brand @param {string[]} categories */
const p = (name, brand, categories) => ({ name, brand, categories, price: 1000, url: null });

const PRODUCTS = [
	p('Cuerda de yute «Inventada»', 'Marca Ñandú', ['Bondage']),
	p('Pinzas inventadas', 'Otra Marca', ['Juguetes', 'Pinzas']),
	p('Collar de prueba', null, ['Accesorios']),
	p('Libro de cuerdas', 'Editorial Inventada', ['Libros'])
];
/** @param {string} q */
const names = (q) => matchProducts(PRODUCTS, q).map((x) => x.name);

describe('matchProducts', () => {
	it('busca por nombre, marca y categoría, sin tildes ni mayúsculas', () => {
		expect(names('YUTE')).toEqual(['Cuerda de yute «Inventada»']);
		expect(names('nandu')).toEqual(['Cuerda de yute «Inventada»']);
		expect(names('juguetes')).toEqual(['Pinzas inventadas']);
		expect(names('libros')).toEqual(['Libro de cuerdas']);
	});

	it('todas las palabras tienen que estar; también en singular; primero las del nombre', () => {
		expect(names('cuerdas')).toEqual(['Cuerda de yute «Inventada»', 'Libro de cuerdas']);
		expect(names('collares')).toEqual(['Collar de prueba']);
		expect(names('inventada')).toEqual([
			'Cuerda de yute «Inventada»',
			'Pinzas inventadas',
			'Libro de cuerdas'
		]);
		expect(names('cuerda bondage')).toEqual(['Cuerda de yute «Inventada»']);
		expect(names('cuerda pinzas')).toEqual([]);
		expect(names('  ¿? ')).toEqual([]);
	});

	it('solo links de la tienda; la búsqueda de la tienda va con `q`', () => {
		expect(productUrl('https://tienda.kinkyvibe.ar/productos/x/', 'x')).toBe(
			'https://tienda.kinkyvibe.ar/productos/x/'
		);
		expect(productUrl('https://otro.test/x', 'x y')).toBe(
			'https://tienda.kinkyvibe.ar/productos/x%20y/'
		);
		expect(productUrl('', '')).toBeNull();
		expect(tiendaSearchUrl('látigo & más')).toBe(
			'https://tienda.kinkyvibe.ar/search/?q=l%C3%A1tigo%20%26%20m%C3%A1s'
		);
	});
});
