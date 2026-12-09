/**
 * `uso_del_bot` y `visitas` del conector (gorrite, 8/12: «el conector tiene que ver todo lo que ve
 * el panel»): Estadísticas › Bot y Visitas, con las mismas funciones que el panel. Nunca el id de
 * Telegram. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { BOT_USAGE_TOOL, VISITS_TOOL } from './estadisticas.js';

vi.mock('$lib/server/telegram/inlineSource.js', () => ({ inlineSource: async () => null }));
vi.mock('$lib/server/telegram/usoPanel.js', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	titlesFromSource: () => async () => new Map()
}));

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

const NOW = Date.parse('2031-02-12T15:00:00-03:00');
const ctx = () =>
	/** @type {any} */ ({
		db: t.db,
		user: { id: 1, login: 'admin-de-prueba' },
		fetch: async () => new Response('{}'),
		now: NOW,
		origin: 'https://ejemplo.test'
	});

describe('uso_del_bot', () => {
	it('las personas y la semana, como la página; nunca el id de Telegram', async () => {
		const statements = [];
		for (let i = 1; i <= 5; i++) {
			statements.push(
				t.db
					.prepare(
						`INSERT INTO telegram_uso_personas (telegram_id, dia, interacciones, nombre, usuario)
						VALUES (?1, '2031-02-11', ?2, ?3, '')`
					)
					.bind(String(987650 + i), i, `Persona Inventada ${i}`)
			);
		}
		statements.push(
			t.db
				.prepare(
					`INSERT INTO telegram_uso_totales (semana, tipo, clave, n) VALUES ('2031-W07', 'busqueda', 'cuerdas', 6)`
				)
				.bind()
		);
		await t.db.batch(statements);
		const out = await BOT_USAGE_TOOL.run(ctx(), { semana: '2031-W07' });
		const r = /** @type {any} */ (out.result);
		expect(r.personas).toHaveLength(5);
		expect(r.personas[0]).toMatchObject({ nombre: 'Persona Inventada 5', veces: 5 });
		expect(r.detalle_de_la_semana.listas.busqueda.items).toEqual([{ clave: 'cuerdas', n: 6 }]);
		expect(JSON.stringify(r)).not.toContain('98765');
		await expect(BOT_USAGE_TOOL.run(ctx(), { periodo: '1y' })).rejects.toThrow(/periodo/);
	});
});

describe('visitas', () => {
	it('sin las credenciales de Cloudflare: lo mismo que la página, qué falta', async () => {
		const r = /** @type {any} */ ((await VISITS_TOOL.run(ctx(), { periodo: '7d' })).result);
		expect(r.periodo).toBe('7d');
		expect(r.visitas.configured).toBe(false);
		expect(r.visitas.missing.length).toBeGreaterThan(0);
		await expect(VISITS_TOOL.run(ctx(), { pagina: 'https://otro.example.com' })).rejects.toThrow(
			/pagina/
		);
	});
});
