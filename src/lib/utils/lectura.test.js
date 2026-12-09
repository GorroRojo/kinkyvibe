import { describe, expect, it } from 'vitest';
import { LECTURA_DEFAULT, applyLectura, parseLectura } from './lectura.js';

describe('parseLectura', () => {
	it('lo guardado bien pasa', () => {
		expect(parseLectura('{"tamano":"grande","tema":"oscuro"}')).toEqual({
			tamano: 'grande',
			tema: 'oscuro'
		});
	});
	it('lo raro vuelve a lo de siempre', () => {
		expect(parseLectura(null)).toEqual(LECTURA_DEFAULT);
		expect(parseLectura('no es json')).toEqual(LECTURA_DEFAULT);
		expect(parseLectura('{"tamano":"gigante","tema":"sepia"}')).toEqual({
			tamano: 'normal',
			tema: 'sepia'
		});
	});
});

describe('applyLectura', () => {
	it('pone solo lo que no es lo de siempre y lo saca con null', () => {
		const root = /** @type {HTMLElement} */ (/** @type {unknown} */ ({ dataset: {} }));
		applyLectura({ tamano: 'grande', tema: 'claro' }, root);
		expect(root.dataset).toEqual({ lecturaTamano: 'grande' });
		applyLectura(null, root);
		expect(root.dataset).toEqual({});
	});
});
