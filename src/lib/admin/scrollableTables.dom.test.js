// @vitest-environment jsdom
/**
 * Una tabla del panel que se desplaza de costado recibe el foco y tiene nombre; si entra, no
 * (auditoría de accesibilidad de diciembre, B8; WCAG 2.1.1). jsdom no mide: los anchos se fijan
 * a mano.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { syncScrollable, tableLabel } from './scrollableTables.js';

/** @param {HTMLElement} el @param {number} scroll @param {number} client */
function widths(el, scroll, client) {
	Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scroll });
	Object.defineProperty(el, 'clientWidth', { configurable: true, value: client });
}
/** @param {string} html */
function mount(html) {
	document.body.innerHTML = html;
	return /** @type {HTMLElement} */ (document.querySelector('.kv-table-wrap'));
}
afterEach(() => (document.body.innerHTML = ''));

describe('syncScrollable', () => {
	it('si se desplaza: región con foco y nombre del título de su tarjeta', () => {
		const wrap = mount(
			'<section><h2>Códigos usados</h2><div class="kv-table-wrap"><table></table></div></section>'
		);
		widths(wrap, 600, 350);
		syncScrollable(wrap);
		expect(wrap.getAttribute('tabindex')).toBe('0');
		expect(wrap.getAttribute('role')).toBe('region');
		expect(wrap.getAttribute('aria-label')).toBe('Tabla: Códigos usados');
	});

	it('si entra, nada (ni una parada de Tab de más); si deja de desplazarse, se lo saca', () => {
		const wrap = mount('<div class="kv-table-wrap"><table></table></div>');
		widths(wrap, 350, 350);
		syncScrollable(wrap);
		expect(wrap.hasAttribute('tabindex')).toBe(false);
		widths(wrap, 600, 350);
		syncScrollable(wrap);
		expect(wrap.getAttribute('tabindex')).toBe('0');
		widths(wrap, 350, 350);
		syncScrollable(wrap);
		for (const a of ['tabindex', 'role', 'aria-label']) expect(wrap.hasAttribute(a)).toBe(false);
	});

	it('no pisa un tabindex que la página puso a propósito', () => {
		const wrap = mount('<div class="kv-table-wrap" tabindex="-1"><table></table></div>');
		widths(wrap, 600, 350);
		syncScrollable(wrap);
		expect(wrap.getAttribute('tabindex')).toBe('-1');
		expect(wrap.hasAttribute('role')).toBe(false);
	});
});

describe('tableLabel', () => {
	it('el caption primero; si no hay título, «Tabla»', () => {
		expect(
			tableLabel(
				mount(
					'<section><h2>Otro</h2><div class="kv-table-wrap"><table><caption> Ventas por día </caption></table></div></section>'
				)
			)
		).toBe('Tabla: Ventas por día');
		expect(tableLabel(mount('<div class="kv-table-wrap"><table></table></div>'))).toBe('Tabla');
	});
});
