/**
 * Mensajes enriquecidos (rich.js): la tarjeta compacta de compact.js con la foto arriba y el pie,
 * nunca el texto de la página; qué no va (amigues, algo sin resumen que no es un evento) y el
 * escape de la foto. Datos inventados.
 */
import { describe, expect, it } from 'vitest';
import { compactParts } from './compact.js';
import { richDocMessage } from './rich.js';
import { runWithBotTexts } from './texts.js';

const NOW = Date.parse('2031-01-10T12:00:00-03:00');

/** @typedef {import('$lib/utils/search').SearchDoc} SearchDoc */

/** @param {Partial<SearchDoc>} o @returns {SearchDoc} */
const wiki = (o = {}) => ({
	c: 'wiki',
	h: '/wiki/cuerdas-inventadas',
	t: 'Cuerdas inventadas',
	s: 'Una definición inventada.',
	b: 'Un texto inventado que no tiene que aparecer. Con dos oraciones.',
	g: ['atar'],
	...o
});

/** @param {SearchDoc} doc @param {any} [event] */
const parts = (doc, event) => compactParts(doc, undefined, event, { now: NOW, title: doc.t });

describe('richDocMessage', () => {
	it('una entrada de la Kinkipedia: título, qué es, resumen, etiquetas y el pie; sin el texto', () => {
		const doc = wiki();
		expect(richDocMessage(doc, parts(doc))).toEqual({
			html:
				'<h3>Cuerdas inventadas</h3>' +
				'<p>📖 Kinkipedia</p>' +
				'<p><i>Una definición inventada.</i></p>' +
				'<p>🏷 atar</p>' +
				'<footer>Kinkipedia · Kinky Vibe</footer>'
		});
	});

	it('la foto va arriba, escapada', () => {
		const doc = wiki();
		const m = richDocMessage(doc, parts(doc), { photo: 'https://x.test/a.jpg?a=1&b="2"' });
		expect(m?.html).toMatch(
			/^<figure><img src="https:\/\/x\.test\/a\.jpg\?a=1&amp;b=&quot;2&quot;"\/><\/figure><h3>/
		);
	});

	it('un evento: la fecha (tg-time), el lugar como la página, la venta si no se puede comprar', () => {
		const doc = /** @type {SearchDoc} */ ({
			c: 'calendario',
			h: '/calendario/fiesta-inventada',
			t: 'Fiesta inventada',
			d: '2031-01-20T23:00:00.000Z',
			s: 'Resumen inventado.',
			b: 'Cuerpo que no va.'
		});
		const html =
			richDocMessage(
				doc,
				parts(doc, { place: 'Barrio Inventado', ticket: { kind: 'note', text: 'Agotadas' } })
			)?.html ?? '';
		expect(html).toMatch(/^<h3>Fiesta inventada<\/h3><p>📅 <tg-time unix="\d+" format="wdt">/);
		expect(html).toContain('<p>📍 Barrio Inventado</p>');
		expect(html).toContain('<p>🎟 Agotadas</p>');
		expect(html).toContain('<p><i>Resumen inventado.</i></p>');
		expect(html).not.toContain('Cuerpo');
		expect(html).toContain('<footer>Evento · Kinky Vibe</footer>');
	});

	it('amigues no va; algo sin resumen que no es un evento, tampoco (alcanza la de texto)', () => {
		const persona = /** @type {SearchDoc} */ ({ c: 'amigues', h: '/amigues/x', t: 'X', s: 'Bio' });
		expect(richDocMessage(persona, parts(persona))).toBeNull();
		const material = /** @type {SearchDoc} */ ({
			c: 'material',
			h: '/material/x',
			t: 'X',
			b: 'Texto'
		});
		expect(richDocMessage(material, parts(material))).toBeNull();
	});

	it('usa los textos cambiados en el panel', () => {
		const doc = wiki();
		const m = runWithBotTexts(
			{ 'compartir.pie': '{tipo} en el sitio de la comunidad', 'sitio.tipo_wiki': 'Wiki' },
			() => richDocMessage(doc, parts(doc))
		);
		expect(m?.html).toContain('<p>📖 Wiki</p>');
		expect(m?.html).toContain('<footer>Wiki en el sitio de la comunidad</footer>');
	});
});
