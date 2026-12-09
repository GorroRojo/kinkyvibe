import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const env = vi.hoisted(() => ({ value: /** @type {Record<string, string>} */ ({}) }));
vi.mock('$env/dynamic/private', () => ({ env: env.value }));

const { CONTRASTE_AA_CLASS, addContrasteAaClass, withContrasteAa } =
	await import('./contrasteAa.js');
const { clearFlagCache } = await import('./flags.js');

/** La plantilla real del sitio. */
const appHtml = fs.readFileSync(path.resolve('src/app.html'), 'utf8');

/**
 * Lo que devuelve `resolve` con un pedazo de HTML, pasando por el `transformPageChunk` que reciba.
 * @param {string} chunk
 * @param {any} [opts]
 */
async function render(chunk, opts) {
	/** @type {any} */
	const resolve = async (/** @type {any} */ _event, /** @type {any} */ o) => {
		const html = o?.transformPageChunk
			? await o.transformPageChunk({ html: chunk, done: true })
			: chunk;
		return new Response(html);
	};
	const event = /** @type {any} */ ({ url: new URL('http://localhost/'), platform: undefined });
	return (await withContrasteAa(resolve)(event, opts)).text();
}

describe('interruptor «Más contraste y toques de 24 px»', () => {
	beforeEach(() => {
		for (const k of Object.keys(env.value)) delete env.value[k];
		clearFlagCache();
	});

	it('la plantilla tiene el <html> que se busca (si no, este test no prueba nada)', () => {
		expect(addContrasteAaClass(appHtml)).toContain(
			`<html lang="es-AR" class="${CONTRASTE_AA_CLASS}">`
		);
	});

	it('apagado (sin base ni variable), la página sale igual', async () => {
		expect(await render(appHtml)).toBe(appHtml);
	});

	it('prendido, el <html> lleva la clase', async () => {
		env.value.CONTRASTE_AA_ENABLED = '1';
		const html = await render(appHtml);
		expect(html).toContain('<html lang="es-AR" class="kv-aa">');
		expect(html.replace(' class="kv-aa"', '')).toBe(appHtml);
	});

	it('un pedazo sin el <html> no cambia', async () => {
		env.value.CONTRASTE_AA_ENABLED = '1';
		expect(await render('<p>hola</p>')).toBe('<p>hola</p>');
	});

	it('respeta un transformPageChunk que ya venga', async () => {
		env.value.CONTRASTE_AA_ENABLED = '1';
		const html = await render(appHtml, {
			transformPageChunk: (/** @type {{ html: string }} */ { html }) =>
				html.replace('%sveltekit.body%', 'cuerpo')
		});
		expect(html).toContain('class="kv-aa"');
		expect(html).toContain('cuerpo');
	});
});
