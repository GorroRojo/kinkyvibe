/**
 * «Comprar» (checkout.js) no espera a la base más veces de las que hace falta: está lejos y cada
 * consulta que espera a otra es una ida y vuelta más para quien compra. D1 de miniflare con una
 * demora por consulta; Mercado Pago simulado; datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { countingDB, createTestDB, resetDB } from '$lib/server/db/testing.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

vi.mock('./index.js', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	getGateway: async () => ({
		createPreference: async () => ({
			id: 'pref-inventada',
			init_point: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-inventada'
		})
	})
}));
vi.mock('./events.js', async () => {
	const { parseTicketConfig } = await import('./config.js');
	const meta = {
		title: 'Evento de prueba',
		start: '2099-12-01T20:00-03:00',
		status: 'abierto',
		payment_methods: ['mercadopago', 'transferencia'],
		tickets: [{ id: 'general', name: 'General', price: 10000, capacity: 5 }]
	};
	return {
		isValidEventSlug: () => true,
		isTestEventSlug: () => false,
		getEventTickets: async (/** @type {string} */ _slug, /** @type {any} */ opts) =>
			parseTicketConfig(meta, opts),
		listTicketedEvents: async () => []
	};
});

const { ORDERS_COOKIE, buyAction, rememberedOrders } = await import('./checkout.js');
const { saveSalesSettings } = await import('./settings.js');

const ORIGIN = 'http://localhost';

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
	await saveSalesSettings(
		t.db,
		{ transfer_alias: 'alias.inventado', mp_fee_percent: '5' },
		{ by: 'admin-de-prueba' }
	);
	for (const level of /** @type {const} */ (['log', 'warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

/** Una galletita que se acuerda, como el navegador. */
function cookieJar() {
	/** @type {Map<string, string>} */
	const jar = new Map();
	return /** @type {any} */ ({
		get: (/** @type {string} */ k) => jar.get(k),
		set: (/** @type {string} */ k, /** @type {string} */ v) => jar.set(k, v),
		delete: (/** @type {string} */ k) => jar.delete(k)
	});
}

/** @param {'mercadopago' | 'transferencia'} method @param {any} [cookies] */
async function buy(method, cookies = cookieJar()) {
	const counted = countingDB(t.db, { delayMs: 15 });
	const body = new FormData();
	for (const [k, v] of Object.entries({
		type: 'general',
		method,
		quantity: '1',
		name: 'Persona Inventada',
		pronouns: 'elle',
		email: 'persona.inventada@example.com',
		dni: '30111222',
		accept: 'on',
		holder_name_0: 'Persona Inventada',
		holder_pronouns_0: 'elle'
	}))
		body.set(k, v);
	/** @type {Promise<unknown>[]} */
	const later = [];
	/** @type {any} */
	const event = {
		params: { event: 'fiesta-rara' },
		// El mail y los avisos salen en segundo plano: quien compra no los espera.
		platform: {
			env: { DB: counted.db },
			ctx: { waitUntil: (/** @type {Promise<unknown>} */ p) => later.push(p) }
		},
		request: new Request(`${ORIGIN}/x`, { method: 'POST', body }),
		url: new URL(`${ORIGIN}/calendario/fiesta-rara/entradas`),
		fetch: async () => new Response('{}', { status: 503 }),
		cookies,
		getClientAddress: () => '203.0.113.7'
	};
	/** @type {any} */
	let r;
	try {
		r = await buyAction(event);
	} catch (e) {
		r = e;
	}
	const waves = counted.waves;
	await Promise.allSettled(later);
	return { r, waves };
}

describe('comprar, en pocas idas y vueltas a la base', () => {
	it('con Mercado Pago', async () => {
		const { r, waves } = await buy('mercadopago');
		expect(r).toMatchObject({ status: 303 });
		expect(r.location).toContain('mercadopago.com.ar');
		// Antes: 12.
		expect(waves).toBeLessThanOrEqual(6);
		// El recargo sale de los ajustes leídos al principio.
		const order = await t.db.prepare('SELECT surcharge_amount FROM orders').first();
		expect(Number(order?.surcharge_amount)).toBeGreaterThan(0);
	});

	it('por transferencia', async () => {
		const { r, waves } = await buy('transferencia');
		expect(r).toMatchObject({ status: 303 });
		expect(r.location).toContain('/entradas/');
		// Antes: 15.
		expect(waves).toBeLessThanOrEqual(8);
	});

	it('la cookie de «mis compras» junta las dos, y una firma cambiada no entra', async () => {
		const cookies = cookieJar();
		await buy('transferencia', cookies);
		await buy('mercadopago', cookies);
		const { results } = await t.db.prepare('SELECT id FROM orders').all();
		const ids = results.map((o) => String(o.id));
		expect(ids).toHaveLength(2);
		expect((await rememberedOrders(t.db, cookies)).sort()).toEqual(ids.sort());
		const [first, second] = String(cookies.get(ORDERS_COOKIE)).split('~');
		cookies.set(ORDERS_COOKIE, `${first.slice(0, -1)}${first.endsWith('A') ? 'B' : 'A'}~${second}`);
		expect(await rememberedOrders(t.db, cookies)).toEqual([second.split('.')[0]]);
	});
});
