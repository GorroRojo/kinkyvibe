/**
 * El modo inline con `telegram_enriquecido`: lo que se manda es siempre la tarjeta compacta
 * (compact.js, como un ítem de las listas del sitio) con la vista previa chica del link, nunca el
 * texto de la página ni un mensaje enriquecido (gorrite, 8/12); y el botón «📅 Abrir en el
 * calendario» (el link directo a la Mini App en ese evento). Datos inventados.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { inlineArticle, miniAppEventLink, planInlineQuery, resetInlineRate } from './inline.js';
import { makeInlineSource } from './inlineSource.js';

const NOW = Date.parse('2031-01-10T12:00:00-03:00');
const PROD = 'https://kinkyvibe.ar';
const BOT = 'BotInventadoBot';

/** @typedef {import('$lib/utils/search').SearchDoc} SearchDoc */

/** @type {SearchDoc} */
const WIKI = {
	c: 'wiki',
	h: '/wiki/cuerdas-inventadas',
	t: 'Cuerdas inventadas',
	i: '🪢',
	s: 'Una definición inventada.',
	b: 'Un texto inventado para la prueba.',
	g: ['atar']
};
/** @type {SearchDoc} */
const EVENT = {
	c: 'calendario',
	h: '/calendario/fiesta-inventada',
	t: 'Fiesta inventada',
	d: '2031-01-20T23:00:00.000Z',
	s: 'Resumen inventado.'
};
/** @type {SearchDoc} */
const PERSON = { c: 'amigues', h: '/amigues/persona-inventada', t: 'Persona inventada' };

const source = makeInlineSource(
	{ raw: { v: 1, docs: [WIKI, EVENT, PERSON], tags: {} }, posts: [], wikiPosts: [], profiles: [] },
	{}
);

beforeEach(() => resetInlineRate());

describe('miniAppEventLink', () => {
	it('el link directo a la Main Mini App, con el mismo id que los deep links del bot', () => {
		expect(miniAppEventLink(BOT, 'fiesta-inventada')).toBe(
			`https://t.me/${BOT}?startapp=ev-fiesta-inventada`
		);
		// Una dirección rara va con su hash (solo A-Za-z0-9_-).
		expect(miniAppEventLink(BOT, 'fiesta con espacios')).toMatch(
			/^https:\/\/t\.me\/BotInventadoBot\?startapp=ev-_[a-z0-9]+$/
		);
		expect(miniAppEventLink(null, 'fiesta-inventada')).toBeNull();
	});
});

describe('inlineArticle: siempre la tarjeta compacta', () => {
	it('cada tipo manda la tarjeta compacta con la vista previa chica, nunca el texto de la página', () => {
		for (const doc of [WIKI, EVENT, PERSON]) {
			const a = inlineArticle('0', doc, undefined, undefined, { origin: PROD, now: NOW });
			expect(a.input_message_content).toEqual({
				message_text: expect.stringMatching(/^<b>/),
				parse_mode: 'HTML',
				link_preview_options: {
					url: `${PROD}${doc.h}`,
					prefer_small_media: true,
					show_above_text: true
				}
			});
			expect(JSON.stringify(a)).not.toContain('rich_message');
			expect(JSON.stringify(a)).not.toContain('Un texto inventado');
		}
	});

	it('la Kinkipedia: título, qué es, resumen y etiquetas con su nombre visible', () => {
		const a = inlineArticle('0', WIKI, undefined, undefined, {
			origin: PROD,
			now: NOW,
			tagNames: { atar: ['Atar'] }
		});
		expect(/** @type {any} */ (a.input_message_content).message_text).toBe(
			'<b>🪢 Cuerdas inventadas</b>\n📖 Kinkipedia\n\nUna definición inventada.\n🏷 Atar'
		);
	});

	it('un evento con el usuario del bot: «📅 Abrir en el calendario»; sin https, nada', () => {
		const a = inlineArticle('0', EVENT, undefined, undefined, {
			origin: PROD,
			now: NOW,
			botUsername: BOT
		});
		expect(a.reply_markup?.inline_keyboard.at(-1)).toEqual([
			{
				text: '📅 Abrir en el calendario',
				url: `https://t.me/${BOT}?startapp=ev-fiesta-inventada`
			}
		]);
		const local = inlineArticle('0', EVENT, undefined, undefined, {
			origin: 'http://localhost:5173',
			now: NOW,
			botUsername: BOT
		});
		expect(JSON.stringify(local)).not.toContain('startapp');
		// Sin el usuario del bot (el interruptor apagado), tampoco.
		const off = inlineArticle('0', EVENT, undefined, undefined, { origin: PROD, now: NOW });
		expect(JSON.stringify(off)).not.toContain('startapp');
	});
});

describe('planInlineQuery con el interruptor de enriquecidos', () => {
	it('igual que sin él: un solo paso, sin vuelta atrás ni mensajes enriquecidos', async () => {
		for (const more of [{}, { rich: true, botUsername: BOT }]) {
			const plan = await planInlineQuery(
				{ id: 'iq', from: { id: 7 }, query: '', offset: '' },
				{ source: async () => source, origin: PROD, now: () => NOW, ...more }
			);
			expect(plan?.fallback).toBeUndefined();
			expect(plan?.steps).toHaveLength(1);
			expect(JSON.stringify(plan)).not.toContain('rich_message');
		}
		resetInlineRate();
		const plan = await planInlineQuery(
			{ id: 'iq', from: { id: 7 }, query: '', offset: '' },
			{ source: async () => source, origin: PROD, now: () => NOW, botUsername: BOT }
		);
		// El botón del calendario no depende de los mensajes enriquecidos.
		expect(JSON.stringify(plan)).toContain('startapp=ev-fiesta-inventada');
	});
});
