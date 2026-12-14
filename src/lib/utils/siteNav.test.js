import { describe, expect, it } from 'vitest';
import { siteNavLinks } from './siteNav.js';

describe('siteNavLinks', () => {
	it('apagado: el menú de siempre, en su orden y todas iguales', () => {
		const links = siteNavLinks(false);
		expect(links.map((l) => l.name)).toEqual([
			'Material',
			'Amigues',
			'Calendario',
			'Tienda',
			'Kinkipedia'
		]);
		expect(new Set(links.map((l) => l.tier))).toEqual(new Set(['normal']));
	});

	it('prendido: Calendario primero y destacado; Kinkipedia y Tienda al final, secundarias', () => {
		const links = siteNavLinks(true);
		expect(links.map((l) => [l.name, l.tier])).toEqual([
			['Calendario', 'principal'],
			['Material', 'normal'],
			['Amigues', 'normal'],
			['Kinkipedia', 'secundaria'],
			['Tienda', 'secundaria']
		]);
	});

	it('las mismas secciones, con las mismas direcciones, prendido o apagado', () => {
		const byKey = (/** @type {boolean} */ on) =>
			Object.fromEntries(siteNavLinks(on).map(({ tier: _t, ...l }) => [l.key, l]));
		expect(byKey(true)).toEqual(byKey(false));
		expect(byKey(true).tienda).toMatchObject({ target: '_blank' });
	});
});
