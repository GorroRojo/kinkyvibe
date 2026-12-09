/**
 * Menú del sitio: en el celu el buscador es el botón flotante de abajo a la derecha, no un ítem de
 * la barra (decisión de gorrite, 4/10, después de ver las dos versiones en la revisión de UX).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { compileString } from 'sass';
import { render } from 'svelte/server';
import { readable } from 'svelte/store';
import { BookOpen } from '@lucide/svelte';

vi.mock('$app/stores', () => ({
	page: readable({ url: new URL('http://localhost/material') })
}));

const { default: Navbar } = await import('./Navbar.svelte');

describe('Navbar', () => {
	const body = render(Navbar, {
		props: { links: [{ icon: BookOpen, name: 'Material', sub: 'Textos', href: '/material' }] }
	}).body;

	it('el buscador es el botón flotante, que abre el diálogo', () => {
		expect(body).toMatch(/<button[^>]*data-search-trigger="fab"[^>]*aria-haspopup="dialog"/);
	});

	it('la barra no tiene un ítem «Buscar»', () => {
		expect(body).not.toContain('search-item');
	});
});

describe('Navbar: foco con teclado (WCAG 2.4.7)', () => {
	const source = readFileSync(new URL('./Navbar.svelte', import.meta.url), 'utf8');
	const scss = source.match(/<style lang="scss">([\s\S]*)<\/style>/)?.[1] ?? '';
	const css = compileString(scss).css;
	/** Los cuerpos de las reglas cuyo selector contiene `needle`. */
	const bodies = (/** @type {string} */ needle) =>
		[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
			.filter((m) => m[1].includes(needle))
			.map((m) => m[2]);

	it('los links del menú muestran el anillo de foco del sitio', () => {
		expect(bodies('nav a:focus-visible').join('')).toMatch(/outline: var\(--focus-ring\)/);
	});

	it('ninguna regla del menú apaga el contorno (antes, en el celu, `outline: none`)', () => {
		expect(css).not.toMatch(/outline:\s*(none|0)\b/);
	});

	it('el contorno no usa `--color`, que está en el <span> y no en el <a>', () => {
		for (const body of bodies('nav a:focus')) expect(body).not.toContain('var(--color)');
	});
});
