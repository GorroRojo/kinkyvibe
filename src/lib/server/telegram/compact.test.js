/**
 * La tarjeta compacta (compact.js): lo mismo que un ítem de las listas del sitio (PostListItem)
 * para cada tipo, nunca el texto de la página, las etiquetas como la fila de chips (hasta 5 y
 * «+N») y el escape de todo lo que viene del sitio. Datos inventados.
 */
import { describe, expect, it } from 'vitest';
import { COMPACT_SUMMARY_MAX, compactParts, compactTags, compactText } from './compact.js';

const NOW = Date.parse('2031-01-10T12:00:00-03:00');

/** @typedef {import('$lib/utils/search').SearchDoc} SearchDoc */

const TAG_NAMES = {
	cuerdas: ['Cuerdas', 'shibari'],
	atar: ['Atar'],
	KinkyVibe: ['KinkyVibe'],
	descargable: ['Descargable']
};

/** @param {SearchDoc} doc @param {any} [extra] @param {any} [event] */
const card = (doc, extra, event) =>
	compactText(compactParts(doc, extra, event, { now: NOW, title: doc.t, tagNames: TAG_NAMES }));

describe('compactParts y compactText, por tipo', () => {
	it('un evento: fecha, lugar, venta si no se puede comprar, resumen y etiquetas; sin el texto', () => {
		const text = card(
			{
				c: 'calendario',
				h: '/calendario/taller-inventado',
				t: 'Taller inventado',
				d: '2031-01-20T23:00:00.000Z',
				s: 'Un resumen inventado.',
				b: 'El texto entero de la página, que no va.',
				g: ['cuerdas', 'KinkyVibe']
			},
			undefined,
			{ place: 'Lugar Inventado', ticket: { kind: 'note', text: 'Agotadas' } }
		);
		expect(text).toMatch(
			/^<b>Taller inventado<\/b>\n📅 <tg-time unix="\d+" format="wdt">[^<]+<\/tg-time>\n📍 Lugar Inventado\n🎟 Agotadas\n\nUn resumen inventado\.\n🏷 Cuerdas$/
		);
		expect(text).not.toContain('texto entero');
	});

	it('un material: el ícono como la lista (descargable), autores, fecha, resumen y etiquetas', () => {
		expect(
			card({
				c: 'material',
				h: '/material/guia-inventada',
				t: 'Guía inventada',
				a: ['Autore Inventade'],
				d: '2030-03-05T12:00:00.000Z',
				s: 'Cómo empezar.',
				b: 'Cuerpo que no va.',
				g: ['descargable', 'cuerdas']
			})
		).toBe(
			'<b>Guía inventada</b>\n⬇️ Material · Autore Inventade · mar 5 mar 2030\n\nCómo empezar.\n🏷 Descargable · Cuerdas'
		);
	});

	it('la Kinkipedia: qué es y el resumen; sin la etiqueta de la propia entrada', () => {
		expect(
			card({
				c: 'wiki',
				h: '/wiki/cuerdas',
				t: 'Cuerdas',
				i: '🪢',
				s: 'Atar con cuerdas.',
				b: 'Cuerpo que no va.',
				g: ['cuerdas', 'atar']
			})
		).toBe('<b>Cuerdas</b>\n📖 Kinkipedia\n\nAtar con cuerdas.\n🏷 Atar');
	});

	it('una serie de eventos', () => {
		expect(card({ c: 'serie', h: '/wiki/noche', t: 'Noche inventada', s: 'Cada mes.' })).toBe(
			'<b>Noche inventada</b>\n📖 Serie de eventos\n\nCada mes.'
		);
	});

	it('un perfil: el tipo de perfil y el resumen', () => {
		expect(
			card(
				{ c: 'amigues', h: '/amigues/x', t: 'Persona inventada', s: 'Da talleres.' },
				{ kind: 'proyecto' }
			)
		).toBe('<b>Persona inventada</b>\n👥 Proyecto\n\nDa talleres.');
		expect(card({ c: 'amigues', h: '/amigues/y', t: 'Otra' })).toBe('<b>Otra</b>\n👥 Persona');
	});
});

describe('compactParts: escape y largos', () => {
	it('todo lo que viene del sitio va escapado', () => {
		const text = card({
			c: 'material',
			h: '/material/x',
			t: '<i>T</i> & co',
			a: ['<b>A</b>'],
			s: 'Resumen <script>',
			g: ['<etiqueta>']
		});
		expect(text).toContain('<b>&lt;i&gt;T&lt;/i&gt; &amp; co</b>');
		expect(text).toContain('&lt;b&gt;A&lt;/b&gt;');
		expect(text).toContain('Resumen &lt;script&gt;');
		expect(text).toContain('🏷 &lt;etiqueta&gt;');
		expect(text).not.toContain('<script>');
	});

	it('un resumen largo se corta', () => {
		const p = compactParts(
			{ c: 'wiki', h: '/wiki/x', t: 'X', s: 'palabra '.repeat(100) },
			undefined,
			undefined,
			{ now: NOW, title: 'X' }
		);
		expect(Array.from(p.summary).length).toBeLessThanOrEqual(COMPACT_SUMMARY_MAX);
		expect(p.summary.endsWith('…')).toBe(true);
	});
});

describe('compactTags', () => {
	it('hasta 5 y cuántas quedan, con el nombre visible (o el id si no hay nombre)', () => {
		const doc = /** @type {SearchDoc} */ ({
			c: 'material',
			h: '/material/x',
			t: 'X',
			g: ['cuerdas', 'atar', 'a', 'b', 'c', 'd', 'e', 'KinkyVibe']
		});
		expect(compactTags(doc, TAG_NAMES)).toEqual({
			shown: ['Cuerdas', 'Atar', 'a', 'b', 'c'],
			extra: 2
		});
		expect(
			compactText(
				compactParts(doc, undefined, undefined, { now: NOW, title: 'X', tagNames: TAG_NAMES })
			)
		).toContain('🏷 Cuerdas · Atar · a · b · c +2');
	});
});
