/**
 * El término de la página de la wiki es un par `dt`/`dd` (GlosarioItem) y va dentro de un `<dl>`:
 * suelto, el título y la descripción no quedan unidos para un lector de pantalla (auditoría de
 * accesibilidad de diciembre, B7; WCAG 1.3.1, axe `dlitem`). Datos inventados.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import { readable } from 'svelte/store';

vi.mock('$app/stores', () => ({
	page: readable({
		url: new URL('http://localhost/wiki/bondage'),
		params: { term: 'bondage' },
		data: { wiki: [] }
	})
}));

const { default: Page } = await import('./+page.svelte');

const html = render(Page, {
	props: {
		data: /** @type {any} */ ({
			meta: { title: 'Bondage', wiki: 'bondage', postID: 'bondage', category: 'wiki' },
			path: '/wiki/bondage',
			html: '<p>Un texto inventado de la wiki.</p>',
			css: '',
			parts: null,
			relatedPosts: [],
			relatedPastCount: 0
		})
	}
}).body;

describe('wiki: el término va en un <dl>', () => {
	it('cada <dt> y <dd> tiene un <dl> abierto antes', () => {
		const tags = [...html.matchAll(/<(\/?)(dl|dt|dd)\b/g)];
		expect(tags.some((m) => m[2] === 'dt')).toBe(true);
		let open = 0;
		for (const [, close, tag] of tags) {
			if (tag === 'dl') open += close ? -1 : 1;
			else if (!close) expect(open, `<${tag}> fuera de un <dl>`).toBeGreaterThan(0);
		}
	});
});
