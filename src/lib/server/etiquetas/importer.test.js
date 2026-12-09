/**
 * Importación de etiquetas sobre el archivo REAL y los textos reales de la wiki, en una base de
 * prueba (D1 de miniflare): lo importado, leído de vuelta, da el mismo árbol; no pisa ni revive lo
 * tocado en el panel; y por tandas (`budget`) llega al mismo resultado. Que la segunda vez no cambie
 * nada lo prueba importer-tandas.test.js (con la base entera y la cuenta de consultas).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedRawsByPath } from '$lib/server/semilla/testing.js';
import { createTestDB, resetDB, restoreDB, snapshotDB } from '$lib/server/db/testing.js';
import seedTagList from '$lib/server/semilla/etiquetas.json';
import tagsFactory from '$lib/utils/tags.js';
import { saveObject } from '../objects/save.js';
import { TAG_TYPE } from '../objects/types/etiqueta.js';
import { freeTagSlug, importTags, summarizeTagImport } from './importer.js';
import { recordsToRawTags, tagsToRecords } from './model.js';
import { loadTagRecords } from './read.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const wikiRaw = /** @type {Record<string, string>} */ (seedRawsByPath('wiki'));
const wikiFiles = Object.entries(wikiRaw).map(([p, raw]) => ({
	name: p.slice(p.lastIndexOf('/') + 1, -3),
	raw
}));
const fresh = () => JSON.parse(JSON.stringify(seedTagList));
const source = () => ({ rawTags: fresh(), wikiFiles });
const ACTOR = 'admin-de-prueba';

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});
beforeEach(async () => {
	await resetDB(t.db);
});

/**
 * La base justo después de importar `source()` en una base vacía (lo que hace la primera prueba).
 * Las pruebas que solo la necesitan como punto de partida ponen esa copia (`restoreDB`: exactamente
 * las mismas filas, en un solo pedido) en vez de importar de nuevo, que tarda ~10 s con la máquina
 * cargada.
 * @type {import('$lib/server/db/testing.js').DBSnapshot | undefined}
 */
let imported;

/** Como `importTags(t.db, source(), { actor: ACTOR })` en la base vacía, pero de la copia si hay. */
async function importSource() {
	if (imported) return restoreDB(t.db, imported);
	await importTags(t.db, source(), { actor: ACTOR });
	imported = await snapshotDB(t.db);
}

/** @param {string} key */
async function tagByKey(key) {
	const records = await loadTagRecords(t.db);
	return records.find((r) => r.key === key);
}

describe('importTags', () => {
	it('importa todo y, leído de la base, coincide con lo que sale del archivo', async () => {
		const expected = tagsToRecords(fresh(), wikiFiles).records;
		const preview = await importTags(t.db, source(), { actor: ACTOR, dryRun: true });
		expect(summarizeTagImport(preview.results).created).toBe(expected.length);
		const { count } = /** @type {any} */ (
			await t.db.prepare('SELECT count(*) AS count FROM objects').first()
		);
		expect(count).toBe(0); // la vista previa no escribe

		const run = await importTags(t.db, source(), { actor: ACTOR });
		imported ??= await snapshotDB(t.db);
		const s = summarizeTagImport(run.results);
		expect(s).toMatchObject({ created: expected.length, error: 0, pending: 0 });

		const fromDb = await loadTagRecords(t.db);
		const strip = (/** @type {any[]} */ rs) =>
			rs.map(({ key, title, data, parents, related, aliasOf }) => ({
				key,
				title,
				data,
				parents,
				related,
				aliasOf
			}));
		expect(strip(fromDb)).toEqual(strip(expected));
		// Y el árbol que arma tagsFactory es el mismo que con los registros del archivo.
		const a = tagsFactory(/** @type {any} */ (recordsToRawTags(fromDb)));
		const b = tagsFactory(/** @type {any} */ (recordsToRawTags(expected)));
		expect(a.tagIDs()).toEqual(b.tagIDs());
		expect(a.get('Rancheadita Kinky').getAllParents()).toEqual(
			b.get('Rancheadita Kinky').getAllParents()
		);
		expect((await tagByKey('edad'))?.data.wiki_title).toBe('Juegos con la edad');
	});

	it('deja UNA versión por etiqueta en el historial (la completa, no la de solo el nombre)', async () => {
		const expected = tagsToRecords(fresh(), wikiFiles).records;
		await importTags(t.db, source(), { actor: ACTOR });
		const row = /** @type {any} */ (
			await t.db
				.prepare(
					`SELECT count(*) AS revisions, count(DISTINCT object_id) AS tags,
						sum(r.version = o.version) AS current, sum(r.source = 'import') AS imported
					FROM object_revisions r JOIN objects o ON o.id = r.object_id`
				)
				.first()
		);
		expect(row).toEqual({
			revisions: expected.length,
			tags: expected.length,
			current: expected.length,
			imported: expected.length
		});
	});

	it('actualiza lo que cambió en el archivo, salvo lo editado o borrado en el panel', async () => {
		await importSource();
		const bondage = /** @type {any} */ (await tagByKey('bondage'));
		const cine = /** @type {any} */ (await tagByKey('Cine para Sucixs'));
		// Une admin edita «bondage» y borra «Cine para Sucixs».
		await saveObject(
			t.db,
			{
				id: bondage.id,
				type: TAG_TYPE,
				version: bondage.version,
				data: { key: 'bondage', ...bondage.data, icon: '🔗' }
			},
			{ actor: ACTOR }
		);
		await saveObject(
			t.db,
			{ id: cine.id, type: TAG_TYPE, version: cine.version, deleted: true },
			{ actor: ACTOR }
		);
		// El archivo cambia en las dos y en una tercera.
		const raw = fresh();
		for (const e of raw) {
			if (e.id === 'bondage' || e.id === 'Cine para Sucixs' || e.id === 'cine') e.icon = '🆕';
		}
		const run = await importTags(t.db, { rawTags: raw, wikiFiles }, { actor: ACTOR });
		const byKey = Object.fromEntries(run.results.map((r) => [r.key, r.action]));
		expect(byKey.bondage).toBe('skipped_edited');
		expect(byKey['Cine para Sucixs']).toBe('skipped_deleted');
		expect(byKey.cine).toBe('updated');
		expect((await tagByKey('bondage'))?.data.icon).toBe('🔗');
		expect((await tagByKey('cine'))?.data.icon).toBe('🆕');
		expect(await tagByKey('Cine para Sucixs')).toBeUndefined();
	});

	it('no toca una etiqueta creada en el panel con el mismo nombre, pero la usa para relacionar', async () => {
		const panel = await saveObject(
			t.db,
			{ type: TAG_TYPE, title: 'Evento Recurrente', data: { key: 'evento recurrente' } },
			{ actor: ACTOR }
		);
		const run = await importTags(t.db, source(), { actor: ACTOR });
		expect(run.results.find((r) => r.key === 'evento recurrente')).toMatchObject({
			action: 'skipped_panel',
			id: panel.id
		});
		const picantearla = await tagByKey('Picantearla');
		expect(picantearla?.parents).toEqual([{ key: 'evento recurrente', orden: 0 }]);
		expect((await tagByKey('evento recurrente'))?.title).toBe('Evento Recurrente');
	});

	it('por tandas llega a lo mismo, sin perder relaciones', async () => {
		let rounds = 0;
		let pending = Infinity;
		while (pending > 0 && rounds < 30) {
			const run = await importTags(t.db, source(), { actor: ACTOR, budget: 120 });
			pending = run.pending;
			rounds++;
		}
		expect(pending).toBe(0);
		expect(rounds).toBeGreaterThan(2);
		const expected = tagsToRecords(fresh(), wikiFiles).records;
		const fromDb = await loadTagRecords(t.db);
		expect(fromDb.map((r) => [r.key, r.title, r.data, r.parents, r.related, r.aliasOf])).toEqual(
			expected.map((r) => [r.key, r.title, r.data, r.parents, r.related, r.aliasOf])
		);
	});

	it('direcciones internas libres («español» y «espanol»)', () => {
		const taken = new Set(['espanol']);
		expect(freeTagSlug('español', new Set())).toBe('espanol');
		expect(freeTagSlug('espanol', taken)).toBe('espanol-2');
		expect(freeTagSlug('¿?', new Set())).toBe('etiqueta');
	});
});
