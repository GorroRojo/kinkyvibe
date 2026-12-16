/**
 * `registro`, `interruptores` y `salud` del conector (gorrite, 8/12: «el conector tiene que ver
 * todo lo que ve el panel»): Ajustes › Actividad, Interruptores y Automatizaciones con el chequeo
 * nocturno, con las mismas funciones que el panel. Solo lectura. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { AUDIT_TOOL, FLAGS_TOOL, HEALTH_TOOL } from './sitio.js';

vi.mock('$lib/server/eventos/index.js', () => ({
	listEvents: async () => [
		{ slug: 'fiesta-inventada', title: 'Fiesta Inventada', start: '2031-01-10T21:00:00-03:00' }
	]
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

const NOW = Date.parse('2031-01-09T12:00:00Z');
const ctx = () =>
	/** @type {any} */ ({
		db: t.db,
		user: { id: 1, login: 'admin-de-prueba' },
		fetch: async () => new Response('{}'),
		now: NOW,
		origin: 'https://ejemplo.test'
	});

/** @param {string} sql @param {...unknown} binds */
const run = (sql, ...binds) =>
	t.db
		.prepare(sql)
		.bind(...binds)
		.run();

/** @param {string} login @param {string} action @param {string | null} type @param {string | null} id @param {string} summary */
const audit = (login, action, type, id, summary) =>
	run(
		`INSERT INTO admin_audit (at, actor_id, actor_login, action, target_type, target_id, summary, detail)
		VALUES (?1, 1, ?2, ?3, ?4, ?5, ?6, '{"mail":"secreto@example.com"}')`,
		NOW - 1000,
		login,
		action,
		type,
		id,
		summary
	);

describe('registro', () => {
	it('las entradas como Ajustes › Actividad, sin el detalle; con filtros', async () => {
		await audit('admin-una', 'discount.create', 'discount', 'AMIGUES', 'Creó el código AMIGUES');
		await audit('admin-otra', 'event.update', 'event', 'fiesta-inventada', 'Editó la fiesta');
		const all = /** @type {any} */ ((await AUDIT_TOOL.run(ctx(), {})).result);
		expect(all.mostradas).toBe(2);
		expect(all.entradas[0]).toEqual({
			cuando: expect.any(String),
			quien: 'admin-otra',
			accion: 'event.update',
			familia: 'Eventos',
			sobre: 'Evento',
			cual: 'fiesta-inventada',
			resumen: 'Editó la fiesta'
		});
		expect(JSON.stringify(all)).not.toContain('secreto@example.com');
		expect(all.admins).toEqual(['admin-otra', 'admin-una']);

		const byEvent = /** @type {any} */ (
			(await AUDIT_TOOL.run(ctx(), { evento: 'Fiesta Inventada' })).result
		);
		expect(byEvent.entradas.map((/** @type {any} */ e) => e.accion)).toEqual(['event.update']);
		const byFamily = /** @type {any} */ (
			(await AUDIT_TOOL.run(ctx(), { tipo: 'discount' })).result
		);
		expect(byFamily.entradas.map((/** @type {any} */ e) => e.quien)).toEqual(['admin-una']);
		await expect(AUDIT_TOOL.run(ctx(), { tipo: 'a b' })).rejects.toThrow(/tipo/);
	});
});

describe('interruptores', () => {
	it('cada uno con su estado y quién lo cambió, y las pausas', async () => {
		await run(
			`INSERT INTO feature_flags (key, enabled, updated_at, updated_by) VALUES ('lista_espera', 1, ?1, 'admin-una')`,
			NOW
		);
		const r = /** @type {any} */ ((await FLAGS_TOOL.run(ctx())).result);
		const flag = r.interruptores.find((/** @type {any} */ f) => f.clave === 'lista_espera');
		expect(flag).toMatchObject({ prendido: true, por: 'admin-una' });
		expect(r.interruptores.find((/** @type {any} */ f) => f.clave === 'paypal').prendido).toBe(
			false
		);
		expect(r.pausas).toEqual({ venta_de_entradas: 'no', mails_en_tanda: 'no' });
	});
});

describe('salud', () => {
	it('las automatizaciones y lo que encontró el chequeo nocturno', async () => {
		await run(
			`INSERT INTO integrity_runs (ran_at, problem_count, problems) VALUES (?1, 1, ?2)`,
			NOW - 3_600_000,
			JSON.stringify([{ code: 'edge_missing_target', slug: 'fiesta-inventada' }])
		);
		const r = /** @type {any} */ ((await HEALTH_TOOL.run(ctx())).result);
		expect(r.automatizaciones.map((/** @type {any} */ a) => a.nombre)).toEqual(
			expect.arrayContaining(['Vuelta de mails', 'Backup nocturno'])
		);
		expect(r.chequeo_nocturno).toMatchObject({
			problemas: 1,
			cuales: [{ codigo: 'edge_missing_target', donde: 'fiesta-inventada' }]
		});
	});
});
