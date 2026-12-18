/**
 * `gastos` del conector (gorrite, 8/12: «el conector tiene que ver todo lo que ve el panel»): la
 * pestaña Gastos de un evento y Ventas › Cuentas del año, con las mismas funciones que el panel.
 * Solo lectura. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { insertOrder } from '$lib/server/admin/testRows.js';
import {
	cajaPart,
	closingSummary,
	computeAccount,
	emptyAccount,
	eventIncome,
	newPart
} from '$lib/admin/reparto.js';
import { closeAccount, saveAccount } from '$lib/server/tickets/cuentas.js';
import { listOrders } from '$lib/server/tickets/orders.js';
import { ACCOUNTS_DETAIL_TOOL } from './gastos.js';

const SLUG = 'taller-inventado';

vi.mock('$lib/server/tickets/events.js', () => ({
	getEventTickets: async (/** @type {string} */ slug) =>
		slug === 'taller-inventado' ? { title: 'Taller Inventado', types: [] } : null,
	isTestEventSlug: () => false,
	listTicketedEvents: async () => []
}));
vi.mock('$lib/server/eventos/index.js', () => ({
	listEvents: async () => [
		{ slug: 'taller-inventado', title: 'Taller Inventado', start: '2031-03-10T19:00:00-03:00' }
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

const NOW = Date.parse('2031-03-12T12:00:00Z');
const ctx = () =>
	/** @type {any} */ ({
		db: t.db,
		user: { id: 1, login: 'admin-de-prueba' },
		fetch: async () => new Response('{}'),
		now: NOW,
		origin: 'https://ejemplo.test'
	});

/** Una cuenta: lugar fijo de $ 3.000, un gasto pagado por la facilitadora y 50 % para ella. */
function account() {
	const data = emptyAccount({ kind: 'fijo', amount: 3000 });
	data.expenses = [
		{ id: 'g1', concept: 'Cuerdas', amount: 1000, paidBy: 'p1', paidAt: '2031-03-09' }
	];
	data.parts = [
		cajaPart({ rule: 'resto' }),
		newPart({ id: 'p1', name: 'Facilitadora Inventada', rule: 'pct', pct: 50 })
	];
	return data;
}

async function seed() {
	await insertOrder(t.db, { slug: SLUG, unitPrice: 10000, quantity: 1, created: NOW - 9e6 });
	await insertOrder(t.db, { slug: SLUG, unitPrice: 10000, quantity: 1, created: NOW - 8e6 });
	expect(await saveAccount(t.db, { slug: SLUG, data: account(), version: 0, by: 'admin' })).toEqual(
		expect.objectContaining({ ok: true })
	);
}

describe('gastos', () => {
	it('con `evento`: lo que entró, la cuenta y la cuenta hecha, como la pestaña', async () => {
		await seed();
		const out = await ACCOUNTS_DETAIL_TOOL.run(ctx(), { evento: 'Taller Inventado' });
		const r = /** @type {any} */ (out.result);
		expect(r.estado).toBe('abierta');
		expect(r.lo_que_entro.entradas).toBe(2);
		expect(r.cuenta.lugar).toMatchObject({ regla: 'monto fijo de $ 3000', pago: 'falta pagar' });
		expect(r.cuenta.otros_gastos).toEqual([
			{
				id: 'g1',
				concepto: 'Cuerdas',
				monto: 1000,
				pago: 'Facilitadora Inventada',
				el: '2031-03-09'
			}
		]);
		// La misma cuenta que la página.
		const income = eventIncome(await listOrders(t.db, SLUG));
		const expected = computeAccount(income, account());
		expect(r.resultado.ganancia).toBe(expected.profit);
		expect(r.resultado.gastos_total).toBe(4000);
		expect(r.resultado.reparto).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ parte: 'Facilitadora Inventada', monto: expected.profit / 2 })
			])
		);
		expect(r.panel).toBe('/admin/eventos/taller-inventado/gastos');
		expect(out.log.targetId).toBe(SLUG);
	});

	it('sin `evento`: los cierres del año, por mes y lo de cada parte', async () => {
		await seed();
		const income = eventIncome(await listOrders(t.db, SLUG));
		const result = computeAccount(income, account());
		await closeAccount(t.db, {
			slug: SLUG,
			title: 'Taller Inventado',
			date: '2031-03-10',
			summary: closingSummary(income, result),
			snapshot: { income, data: account() },
			by: 'admin'
		});
		const r = /** @type {any} */ ((await ACCOUNTS_DETAIL_TOOL.run(ctx(), { anio: 2031 })).result);
		expect(r.cierres).toEqual([
			expect.objectContaining({
				evento: { slug: SLUG, titulo: 'Taller Inventado' },
				ganancia: result.profit
			})
		]);
		expect(r.por_mes.map((/** @type {any} */ m) => m.mes)).toEqual(['2031-03']);
		expect(r.lo_de_cada_parte).toEqual(
			expect.arrayContaining([expect.objectContaining({ parte: 'Facilitadora Inventada' })])
		);
		// Cerrada, la pestaña muestra la foto del cierre.
		const ev = /** @type {any} */ (
			(await ACCOUNTS_DETAIL_TOOL.run(ctx(), { evento: SLUG })).result
		);
		expect(ev.estado).toBe('cerrada');
		expect(ev.resultado.ganancia).toBe(result.profit);
	});

	it('un evento que no existe da las opciones', async () => {
		const none = /** @type {any} */ (
			(await ACCOUNTS_DETAIL_TOOL.run(ctx(), { evento: 'nada' })).result
		);
		expect(none.encontrado).toBe(false);
	});
});
