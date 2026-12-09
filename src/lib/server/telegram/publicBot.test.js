/**
 * El bot en las páginas públicas (decisión 0044, «Bot en el sitio»): `publicBot` solo devuelve el
 * link con el interruptor `telegram_bot` prendido y el usuario del bot cargado; el pie y el
 * calendario lo muestran solo entonces. Datos inventados.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import Footer from '$lib/components/Footer.svelte';

const env = vi.hoisted(() => ({ value: /** @type {Record<string, string>} */ ({}) }));
vi.mock('$env/dynamic/private', () => ({ env: env.value }));
const flag = vi.hoisted(() => ({ on: true }));
vi.mock('$lib/server/flags.js', () => ({
	isFlagOn: vi.fn(async (/** @type {any} */ _db, /** @type {string} */ key) =>
		key === 'telegram_bot' ? flag.on : false
	)
}));

const { publicBot } = await import('./web.js');

/** @type {any} */
const platform = { env: { DB: { prepare() {} }, KV_D1_TANDAS: 'off' } };

beforeEach(() => {
	for (const k of Object.keys(env.value)) delete env.value[k];
	flag.on = true;
});

describe('publicBot', () => {
	it('con el bot prendido y su usuario: el link a t.me', async () => {
		env.value.TELEGRAM_BOT_USERNAME = '@BotInventadoBot';
		expect(await publicBot(platform)).toEqual({
			username: 'BotInventadoBot',
			href: 'https://t.me/BotInventadoBot'
		});
	});

	it('con el interruptor apagado, sin usuario o sin base: nada', async () => {
		env.value.TELEGRAM_BOT_USERNAME = 'BotInventadoBot';
		flag.on = false;
		expect(await publicBot(platform)).toBeNull();
		flag.on = true;
		expect(await publicBot(undefined)).toBeNull();
		delete env.value.TELEGRAM_BOT_USERNAME;
		expect(await publicBot(platform)).toBeNull();
		env.value.TELEGRAM_BOT_USERNAME = 'no vale';
		expect(await publicBot(platform)).toBeNull();
	});
});

describe('Footer', () => {
	const html = (/** @type {any} */ data) => render(Footer, { props: { data } }).body;

	it('con el bot: «Bot de Telegram» en Redes', () => {
		const out = html({
			bot: { username: 'BotInventadoBot', href: 'https://t.me/BotInventadoBot' }
		});
		expect(out).toMatch(/<a href="https:\/\/t\.me\/BotInventadoBot"[^>]*>.*Bot de Telegram<\/a>/s);
	});

	it('sin el bot: no aparece', () => {
		expect(html({ bot: null })).not.toContain('Bot de Telegram');
		expect(html({})).not.toContain('Bot de Telegram');
	});
});
