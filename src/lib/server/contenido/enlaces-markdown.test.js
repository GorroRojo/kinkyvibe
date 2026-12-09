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
		// In its own box, which scrolls sideways on a phone (never the page).
		expect(html).toContain('<div class="tabla-md"><table>');
		expect(html).toMatch(/<th align="left">Nudo<\/th>\s*<th align="right">Uso<\/th>/);
		expect(html).toMatch(/<td align="left">ballestrinque<\/td>/);
	});
});

describe('tablas escritas a mano', () => {
	it('libre: a hand-written <table> stays as written (its own styles), without the box', async () => {
		const html = await render('<table class="mia"><tr><td>a</td></tr></table>', 'libre');
		expect(html).not.toContain('tabla-md');
		expect(html).toContain('<table class="mia">');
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

	it.each(PATHS)(
		'%s: a copy of the note next to its number, for reading it in place',
		async (path) => {
			const html = await render(
				'Texto[^1] y otra vez[^1].\n\n[^1]: la **nota** [link](https://x.org)\n',
				path
			);
			const p = 'user-content-';
			// Right after the number (inside the paragraph), tied to it with aria-controls.
			expect(html).toContain(
				`aria-controls="${p}fnref-1-nota">1</a></sup><span class="nota-al-lado" id="${p}fnref-1-nota" role="note"><span class="nota-al-lado-n">1</span> <span class="nota-al-lado-p">la <strong>nota</strong> <a href="https://x.org"`
			);
			// Once per reference, each with its own id; no «volver» and no repeated ids in the copy.
			expect(html).toContain(`id="${p}fnref-1-2-nota"`);
			const copy = html.slice(html.indexOf('<span class="nota-al-lado"'), html.indexOf('</p>'));
			expect(copy).not.toMatch(/data-footnote-backref|id="user-content-fn-/);
			// The list at the end is still there.
			expect(html).toContain(`<li id="${p}fn-1">`);
		}
	);

	it.each(PATHS)(
		'%s: no copy where it would not fit (a note with a list, a ref in a table)',
		async (path) => {
			const html = await render(
				'Texto[^a].\n\n| A |\n| - |\n| x[^b] |\n\n[^a]: lista:\n\n    - uno\n\n[^b]: nota\n',
				path
			);
			expect(html).not.toContain('nota-al-lado');
			expect(html).not.toContain('aria-controls');
			expect(html).toContain('data-footnote-ref');
		}
	);
});

describe('`[[a|b]]` y secciones `[[a#sección]]` (Obsidian)', () => {
	/** @param {string} html */
	const links = (html) =>
		[
			...html.matchAll(
				/<a href="([^"]*)" class="wikilink">([^<]*)<\/a>|<a class="wikilink" href="([^"]*)">([^<]*)<\/a>/g
			)
		].map((m) => [m[1] ?? m[3], (m[2] ?? m[4]).replaceAll('&gt;', '>')]);

	it.each(PATHS)('%s: each form, written as in enlaces.md', async (path) => {
		const html = await render(
			[
				'[[Consentimiento|lo que dijimos]]',
				'[[Consentimiento#En la práctica]]',
				'[[Consentimiento#En la práctica|lo que dijimos]]',
				'[[Consentimiento#En la práctica : lo que dijimos]]',
				'[[#En la práctica]]',
				'[[Reducción de daños#^a1b2]]',
				'[[Consentimiento : lo que dijimos]]',
				'[[Consentimiento]]'
			].join('\n\n'),
			path
		);
		const old = path === 'libre' ? '/wiki/consentimiento' : '/wiki/Consentimiento';
		expect(links(html)).toEqual([
			['/wiki/consentimiento', 'lo que dijimos'],
			['/wiki/consentimiento#en-la-práctica', 'Consentimiento > En la práctica'],
			['/wiki/consentimiento#en-la-práctica', 'lo que dijimos'],
			['/wiki/consentimiento#en-la-práctica', 'lo que dijimos'],
			['#en-la-práctica', 'En la práctica'],
			['/wiki/reducción-de-daños', 'Reducción de daños'],
			// The old forms, exactly as before in each path.
			[old, 'lo que dijimos'],
			[old, 'Consentimiento']
		]);
	});

	it.each(PATHS)('%s: inside a table, with `\\|`', async (path) => {
		const html = await render('| Tema |\n| --- |\n| [[Consentimiento\\|lo que dijimos]] |\n', path);
		expect(links(html)).toEqual([['/wiki/consentimiento', 'lo que dijimos']]);
	});

	it.each(PATHS)('%s: not inside code', async (path) => {
		const html = await render('`[[a|b]]`\n\n```\n[[a#b]]\n```\n', path);
		expect(links(html)).toEqual([]);
		expect(html).toContain('[[a|b]]');
	});

	// (`libre` is the superadmins' free HTML: raw HTML stays raw there, by design.)
	it('corta: the visible text is escaped', async () => {
		const html = await render('[[x|<img src=x onerror=alert(1)>]]', 'corta');
		expect(html).not.toContain('<img');
	});
});
