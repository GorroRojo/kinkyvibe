// @vitest-environment jsdom
/**
 * /ayuda/buscar, montada: la guía del sitio en una página (las líneas y las frases del registro,
 * como en el buscador) y cada ejemplo abre el buscador con ese ejemplo escrito.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { searchOpen, searchPrefill } from '$lib/utils/stores';
import { SEARCH_GUIDE_TEXT, searchHelp } from '$lib/utils/searchSyntax.js';
import Page from './+page.svelte';

afterEach(() => {
	cleanup();
	searchOpen.set(false);
	searchPrefill.set('');
});

describe('/ayuda/buscar', () => {
	it('muestra la guía del sitio que arma el registro', () => {
		const { container } = render(Page);
		expect(container.querySelector('h1')?.textContent?.trim()).toBe(SEARCH_GUIDE_TEXT.title);
		const text = container.textContent ?? '';
		expect(text).toContain(SEARCH_GUIDE_TEXT.pagina.lead);
		expect(text).toContain(SEARCH_GUIDE_TEXT.sitio.intro);
		const rows = [...container.querySelectorAll('.help-row')].map((row) => ({
			label: row.querySelector('dt')?.textContent?.trim(),
			example: row.querySelector('button.example')?.textContent?.trim()
		}));
		expect(rows).toEqual(searchHelp('sitio').map((r) => ({ label: r.label, example: r.example })));
	});

	it('tocar un ejemplo abre el buscador con el ejemplo escrito; el botón, vacío', async () => {
		const { container } = render(Page);
		const first = searchHelp('sitio')[0];
		const example = /** @type {HTMLButtonElement} */ (container.querySelector('button.example'));
		await fireEvent.click(example);
		expect(get(searchPrefill)).toBe(first.example);
		expect(get(searchOpen)).toBe(true);

		searchOpen.set(false);
		const open = /** @type {HTMLButtonElement} */ (container.querySelector('.abrir button'));
		expect(open.textContent?.trim()).toBe(SEARCH_GUIDE_TEXT.pagina.open);
		await fireEvent.click(open);
		expect(get(searchPrefill)).toBe('');
		expect(get(searchOpen)).toBe(true);
	});
});
