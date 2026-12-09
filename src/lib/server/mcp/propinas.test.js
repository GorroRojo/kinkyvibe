/**
 * `propinas` del conector (gorrite, 8/12): las propinas y el Fondo como Estadísticas › Propinas y
 * Ajustes › Fondo. Solo lectura, nunca quién dio una propina. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { TIPS_TOOL } from './propinas.js';

const flags = vi.hoisted(() => ({ paypal: false }));
vi.mock('$lib/server/flags.js', () => ({
	isFlagOn: async (/** @type {unknown} */ _db, /** @type {string} */ key) =>
		key === 'paypal' && flags.paypal
}));
vi.mock('$lib/server/tickets/fondo.js', () => ({
	resolveFondoPercent: async () => ({ percent: 15, source: 'live', updatedAt: 1_900_000_000_000 })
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
	flags.paypal = false;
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

let n = 0;
/**
 * Una propina de Mercado Pago.
 * @param {{ amount: number, status?: string, destination?: string, slug?: string, message?: string | null }} o
 */
async function tip({
	amount,
	status = 'approved',
	destination = 'fondo',
	slug = 'una-guia',
	message = null
}) {
	n++;
	const at = NOW - n * 60_000;
	await t.db
		.prepare(
			`INSERT INTO tips (id, amount, status, post_category, post_slug, message, created_at,
				updated_at, approved_at, destination, source, provider)
			VALUES (?1, ?2, ?3, 'material', ?4, ?5, ?6, ?6, ?7, ?8, 'post', 'mp')`
		)
		.bind(
			crypto.randomUUID(),
			amount,
			status,
			slug,
			message,
			at,
			status === 'approved' ? at : null,
			destination
		)
		.run();
}

describe('propinas', () => {
	it('el Fondo, el resumen y la lista, como el panel', async () => {
		await tip({ amount: 1000, message: '¡Gracias por la guía!' });
		await tip({ amount: 2500, destination: 'kinkyvibe' });
		await tip({ amount: 700, status: 'refunded' });
		await tip({ amount: 900, status: 'pending' });
		const out = await TIPS_TOOL.run(ctx(), {});
		const r = /** @type {any} */ (out.result);
		expect(r.fondo).toMatchObject({
			porcentaje_ahora: 15,
			de_donde_sale: 'el del mes de fondo.kinkyvibe.ar'
		});
		expect(r.resumen_mercado_pago.aprobadas).toBe(2);
		expect(r.resumen_mercado_pago.por_destino['Para el Fondo'].cantidad).toBe(1);
		expect(r.resumen_mercado_pago.sin_aprobar).toEqual({
			pendientes: 1,
			rechazadas: 0,
			reembolsadas: 1
		});
		// La lista no trae las que nunca se pagaron, como la página.
		expect(r.propinas).toHaveLength(3);
		expect(r.propinas[0]).toMatchObject({
			estado: 'Aprobada',
			destino: 'Para el Fondo',
			publicacion: 'material/una-guia',
			mensaje: '¡Gracias por la guía!'
		});
		expect(r.paypal).toBeUndefined();
		expect(out.log.summary).toContain('propinas');
	});

	it('`destino` filtra la lista; uno que no existe es un error', async () => {
		await tip({ amount: 1000 });
		await tip({ amount: 2500, destination: 'kinkyvibe' });
		const r = /** @type {any} */ ((await TIPS_TOOL.run(ctx(), { destino: 'kinkyvibe' })).result);
		expect(r.propinas.map((/** @type {any} */ p) => p.destino)).toEqual(['Para Kinky Vibe']);
		await expect(TIPS_TOOL.run(ctx(), { destino: 'otro' })).rejects.toThrow(/destino/);
	});

	it('con PayPal prendido: el reparto por mes Fondo y los retiros', async () => {
		flags.paypal = true;
		await t.db
			.prepare(
				`INSERT INTO paypal_withdrawals (day, usd_cents, ars, note, created_at, created_by)
				VALUES ('2031-01-05', 10000, 120000, 'retiro inventado', ?1, 'admin-de-prueba')`
			)
			.bind(NOW)
			.run();
		const r = /** @type {any} */ ((await TIPS_TOOL.run(ctx(), {})).result);
		expect(r.paypal.reparto_por_mes_fondo.length).toBeGreaterThan(0);
		expect(r.paypal.retiros).toEqual([
			expect.objectContaining({
				dia: '2031-01-05',
				cotizacion_real: 1200,
				nota: 'retiro inventado'
			})
		]);
	});
});
