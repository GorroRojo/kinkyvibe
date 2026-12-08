// The Markdown extensions of docs/enlaces.md (`enlaces-markdown`), written exactly as the doc
// says, through both body paths: `libre` (freeHtml.js) and the short sanitized list
// (amigues/render.js + sanitize.js). Old bodies: semilla-render.test.js.
import { describe, expect, it } from 'vitest';
import { renderContentBody } from './render.js';

/** @param {string} body @param {'libre' | 'corta'} body_html */
const render = async (body, body_html) =>
	(await renderContentBody({ body, body_html }, 'material', 'x')).html;

const PATHS = /** @type {const} */ (['libre', 'corta']);

describe('tablas (GFM)', () => {
	const md = '| Nudo | Uso |\n| :-- | --: |\n| ballestrinque | amarre |\n';

	it.each(PATHS)('%s: a plain <table> with its header and alignment', async (path) => {
		const html = await render(md, path);
		expect(html).toContain('<table>');
		expect(html).toMatch(/<th align="left">Nudo<\/th>\s*<th align="right">Uso<\/th>/);
		expect(html).toMatch(/<td align="left">ballestrinque<\/td>/);
	});
});

describe('notas al pie (GFM): `texto[^1]` y `[^1]: la nota`', () => {
	const md = 'Texto[^1] y otra vez[^1].\n\n[^1]: la nota\n';

	it.each(PATHS)('%s: the number links to the note and «↩» back, in Spanish', async (path) => {
		const html = await render(md, path);
		// The number, linked to the note (both ends with the same id, once prefixed).
		expect(html).toContain(
			'<sup><a href="#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref=""'
		);
		expect(html).toContain('<li id="user-content-fn-1">');
		// «volver», once per reference, with its Spanish label for screen readers.
		expect(html).toContain('href="#user-content-fnref-1" data-footnote-backref=""');
		expect(html).toContain('aria-label="Volver a la referencia 1"');
		expect(html).toContain('aria-label="Volver a la referencia 1-2"');
		expect(html).not.toMatch(/Back to reference|Footnotes/);
		// The notes go in their own section, with a heading only for screen readers.
		expect(html).toMatch(/<section[^>]* class="footnotes">/);
		expect(html).toMatch(
			/<h2 id="(user-content-)?footnote-label" class="visually-hidden">Notas<\/h2>/
		);
	});

	it.each(PATHS)('%s: every in-page link points at an id that exists', async (path) => {
		const html = await render(md, path);
		const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
		const targets = [...html.matchAll(/ (?:href="#|aria-describedby=")([^"]+)"/g)].map((m) => m[1]);
		expect(targets.length).toBeGreaterThan(0);
		for (const target of targets) expect(ids, target).toContain(target);
	});

	it('libre: the notes heading gets no section anchors and stays out of the index', async () => {
		const html = await render(`## Uno\n\nA[^a]\n\n## Dos\n\nB\n\n[^a]: nota\n`, 'libre');
		expect(html).toContain('aria-label="Índice"');
		expect(html).not.toContain('href="#footnote-label"');
		expect(html).toContain('<h2 id="footnote-label" class="visually-hidden">Notas</h2>');
	});

	it('libre: a single heading plus the notes heading still makes no index', async () => {
		const html = await render(`## Uno\n\nA[^a]\n\n[^a]: nota\n`, 'libre');
		expect(html).not.toContain('aria-label="Índice"');
	});

	it('corta: the sanitizer keeps only what the notes need', async () => {
		const html = await render(
			'<section class="otra" onclick="x()"><h2 class="grande">T</h2><a href="#x" data-footnote-ref="" class="malo">y</a></section>',
			'corta'
		);
		// (A class the schema doesn't list is emptied, as always with this sanitizer.)
		expect(html).toBe(
			'<section class=""><h2 class="">T</h2><a href="#x" data-footnote-ref="" class="">y</a></section>'
		);
	});
});
