/**
 * Las dos partes del índice del buscador con la semilla pública (src/lib/server/semilla/, D1 de
 * miniflare), por sus endpoints: el índice no crece (cada cuerpo, a lo sumo `BODY_MAX`, y el JSON
 * bajo un techo medido con esta semilla), la segunda parte trae el resto de los cuerpos cortados y
 * con ella se encuentra una palabra que solo está al final de un cuerpo largo (docs/buscar.md).
 */
import { brotliCompressSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDB } from '$lib/server/db/testing.js';
import { loadSeed } from '$lib/server/semilla/index.js';
import etiquetas from '$lib/server/semilla/etiquetas.json';
import wiki from '$lib/server/semilla/wiki.json';
import amigues from '$lib/server/semilla/amigues.json';
import calendario from '$lib/server/semilla/calendario.json';
import material from '$lib/server/semilla/material.json';
import { BODY_MAX } from '$lib/server/search/siteIndex.js';
import { extendIndex, find, prepareIndex, tokenize } from '$lib/utils/search.js';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });
vi.mock('$env/dynamic/private', () => ({ env: {} }));

/**
 * Techos del índice (la primera parte) con esta semilla, en bytes. Medido el 8/12/2026: 544 295
 * crudo y 74 518 con brotli (la segunda parte, aparte: 503 063 y 74 496); con los cuerpos enteros
 * en el índice serían ~1 027 000 y ~138 000. Si la semilla crece a propósito, se suben acá con la
 * medida nueva (en el PR); si el índice crece por llevar más cuerpo, no.
 */
const INDEX_MAX_RAW = 600_000;
const INDEX_MAX_BROTLI = 85_000;

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
/** @type {string} */
let indexJson;
/** @type {string} */
let restJson;
beforeAll(async () => {
	t = await createTestDB();
	const r = await loadSeed(
		t.db,
		{ etiquetas, wiki, amigues, calendario, material },
		{ actor: 'prueba', now: Date.UTC(2026, 9, 1) }
	);
	expect(r.errors).toEqual([]);
	const event = /** @type {any} */ ({ platform: t.platform });
	const index = await import('../search-index.json/+server.js');
	const rest = await import('./+server.js');
	const [a, b] = await Promise.all([index.GET(event), rest.GET(event)]);
	expect(b.headers.get('cache-control')).toBe(a.headers.get('cache-control'));
	indexJson = await a.text();
	restJson = await b.text();
});
afterAll(async () => {
	await t?.dispose();
});

/** @param {string} s */
const brotli = (s) => brotliCompressSync(Buffer.from(s)).length;

describe('las dos partes del índice con la semilla', () => {
	it('el índice no crece: cada cuerpo recortado y el JSON bajo su techo', () => {
		const raw = JSON.parse(indexJson);
		expect(raw.docs.length).toBeGreaterThan(500);
		for (const d of raw.docs) {
			// + el barrio de un lugar o la descripción de una etiqueta, que van delante.
			expect((d.b ?? '').length, d.h).toBeLessThanOrEqual((BODY_MAX[d.c] ?? 1000) + 400);
		}
		const sizes = {
			index: { raw: Buffer.byteLength(indexJson), brotli: brotli(indexJson) },
			rest: { raw: Buffer.byteLength(restJson), brotli: brotli(restJson) }
		};
		expect(sizes.index.raw).toBeLessThanOrEqual(INDEX_MAX_RAW);
		expect(sizes.index.brotli).toBeLessThanOrEqual(INDEX_MAX_BROTLI);
	});

	it('la segunda parte: solo el resto de cuerpos del índice, que coincide con su largo', () => {
		const raw = JSON.parse(indexJson);
		const rest = JSON.parse(restJson);
		const byHref = new Map(raw.docs.map((/** @type {any} */ d) => [d.h, d]));
		const entries = Object.entries(rest.b);
		expect(entries.length).toBeGreaterThan(100);
		for (const [href, [length, tail]] of /** @type {[string, [number, string]][]} */ (entries)) {
			const doc = byHref.get(href);
			expect(doc, href).toBeDefined();
			expect(doc.b.length, href).toBe(length);
			expect(doc.b.endsWith('…'), href).toBe(true);
			expect(tail.length, href).toBeGreaterThan(0);
		}
	});

	it('una palabra que solo está al final de un cuerpo largo se encuentra con la segunda parte', () => {
		const first = prepareIndex(JSON.parse(indexJson));
		const rest = JSON.parse(restJson);
		// Una palabra del resto de algún cuerpo que no está en ningún lado del índice.
		const known = new Set(first.vocab);
		/** @type {[string, string] | undefined} */
		let pick;
		for (const [href, [, tail]] of /** @type {[string, [number, string]][]} */ (
			Object.entries(rest.b)
		)) {
			const word = tokenize(tail).find((w) => w.length >= 7 && !known.has(w) && /^[a-z]+$/.test(w));
			if (word) {
				pick = [href, word];
				break;
			}
		}
		expect(pick).toBeDefined();
		const [href, word] = /** @type {[string, string]} */ (pick);
		expect(find(first, word).map((h) => h.doc.h)).not.toContain(href);
		const full = extendIndex(first, rest);
		expect(find(full, word).map((h) => h.doc.h)).toContain(href);
	});
});
