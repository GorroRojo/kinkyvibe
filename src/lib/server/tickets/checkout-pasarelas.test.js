/**
 * Comprar con Mercado Pago o PayPal (checkout.js): crear la preferencia de MP (la guarda y manda a
 * su link; si MP falla, 502, la orden se cancela y se libera el lugar) y `startPaypalOrder` (los
 * dólares que se cobran, el `custom_id`, la clave de idempotencia y las URLs de vuelta; si PayPal
 * falla o devuelve un link que no es de PayPal, `null` sin guardar la orden de PayPal). Gateways
 * simulados, D1 de miniflare. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { insertOrder } from '$lib/server/admin/testRows.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const mocks = vi.hoisted(() => ({
	/** @type {any} */
	mp: null,
	reportPurchaseFailure: /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (null))
}));

vi.mock('./index.js', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	getGateway: async () => mocks.mp
}));
vi.mock('$lib/server/telegram/purchaseAlerts.js', () => ({
	reportPurchaseFailure: (/** @type {unknown[]} */ ...a) => mocks.reportPurchaseFailure(...a)
}));
vi.mock('./events.js', async () => {
	const { parseTicketConfig } = await import('./config.js');
	const meta = {
		title: 'Evento de prueba',
		start: '2099-12-01T20:00-03:00',
		status: 'abierto',
		payment_methods: ['mercadopago'],
		tickets: [{ id: 'general', name: 'General', price: 10000, capacity: 1 }]
	};
	return {
		isValidEventSlug: () => true,
		isTestEventSlug: () => false,
		getEventTickets: async (/** @type {string} */ _slug, /** @type {any} */ opts) =>
			parseTicketConfig(meta, opts),
		listTicketedEvents: async () => []
	};
});

const { buyAction, startPaypalOrder } = await import('./checkout.js');
const { getOrder } = await import('./orders.js');

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});

const ORIGIN = 'http://localhost';

beforeEach(async () => {
	await resetDB(t.db);
	mocks.mp = {
		createPreference: vi.fn(async () => ({
			id: 'pref-inventada',
			init_point: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-inventada'
		}))
	};
	mocks.reportPurchaseFailure = vi.fn(async () => {});
	for (const level of /** @type {const} */ (['log', 'warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

async function buy() {
	const body = new FormData();
	for (const [k, v] of Object.entries({
		type: 'general',
		method: 'mercadopago',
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
	/** @type {any} */
	const event = {
		params: { event: 'fiesta-rara' },
		platform: { env: { DB: t.db } },
		request: new Request(`${ORIGIN}/x`, { method: 'POST', body }),
		url: new URL(`${ORIGIN}/calendario/fiesta-rara/entradas`),
		fetch: async () => new Response('{}', { status: 503 }),
		cookies: { get: () => undefined, set: () => {}, delete: () => {} },
		getClientAddress: () => '203.0.113.7'
	};
	try {
		return /** @type {any} */ (await buyAction(event));
	} catch (e) {
		const r = /** @type {any} */ (e);
		if (r?.status === 303) return { redirect: r.location };
		throw e;
	}
}

async function orders() {
	const { results } = await t.db
		.prepare('SELECT id, status, mp_preference_id FROM orders ORDER BY created_at')
		.all();
	return results;
}

describe('Mercado Pago: la preferencia', () => {
	it('crea la preferencia con el id de la orden, la guarda y manda a su link', async () => {
		const r = await buy();
		expect(r.redirect).toBe(
			'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-inventada'
		);
		const [row] = await orders();
		expect(row).toMatchObject({ status: 'pending', mp_preference_id: 'pref-inventada' });
		const [preference, key] = mocks.mp.createPreference.mock.calls[0];
		expect(key).toBe(row.id);
		expect(preference.external_reference).toBe(row.id);
	});

	it('si MP falla: 502, la orden queda cancelada y avisa', async () => {
		mocks.mp.createPreference.mockRejectedValue(new Error('MP caído'));
		const r = await buy();
		expect(r.status).toBe(502);
		const [row] = await orders();
		expect(row).toMatchObject({ status: 'cancelled', mp_preference_id: null });
		expect(mocks.reportPurchaseFailure).toHaveBeenCalledWith(
			expect.objectContaining({ code: 'mp_preferencia' })
		);
	});

	it('el lugar que liberó la falla se puede volver a comprar (cupo 1)', async () => {
		mocks.mp.createPreference.mockRejectedValueOnce(new Error('MP caído'));
		expect((await buy()).status).toBe(502);
		expect((await buy()).redirect).toMatch(/^https:\/\/www\.mercadopago\.com\.ar\//);
	});

	it('sin MP configurado no reserva nada', async () => {
		mocks.mp = null;
		const r = await buy();
		expect(r.status).toBeGreaterThanOrEqual(400);
		expect(await orders()).toEqual([]);
	});
});

describe('startPaypalOrder', () => {
	const ID = '00000001-0000-4000-8000-000000000000';
	const quote = { base: 1000, adjustmentPct: 0 };

	beforeEach(async () => {
		await insertOrder(t.db, {
			id: ID,
			method: 'paypal',
			status: 'pending',
			unitPrice: 10000,
			quantity: 2,
			emailSentAt: null
		});
	});

	/** @param {any} gateway */
	async function startWith(gateway) {
		const order = await getOrder(t.db, ID);
		return startPaypalOrder({
			db: t.db,
			order: /** @type {any} */ (order),
			gateway,
			quote,
			eventTitle: 'Evento de prueba',
			typeName: 'General',
			origin: ORIGIN
		});
	}
	/** @param {string} href */
	const paypal = (href) => ({
		createOrder: vi.fn(async () => ({ id: 'PPORDER1', links: [{ rel: 'payer-action', href }] }))
	});

	it('cobra los dólares del total, con su custom_id, y guarda la orden de PayPal', async () => {
		const gw = paypal('https://www.paypal.com/checkoutnow?token=PPORDER1');
		expect(await startWith(gw)).toBe('https://www.paypal.com/checkoutnow?token=PPORDER1');
		const [body, key] = /** @type {any[]} */ (gw.createOrder.mock.calls[0]);
		expect(key).toBe(`order-${ID}`);
		const unit = body.purchase_units[0];
		expect(unit.custom_id).toBe(`kv-entrada:${ID}`);
		expect(unit.amount).toEqual({ currency_code: 'USD', value: '20.00' });
		expect(unit.description).toBe('2 × Entrada General · Evento de prueba');
		const order = /** @type {any} */ (await getOrder(t.db, ID));
		expect(order).toMatchObject({
			paypal_order_id: 'PPORDER1',
			usd_amount_cents: 2000,
			rate_base: 1000
		});
		expect(JSON.stringify(body)).toContain(`${ORIGIN}/paypal/vuelta`);
		expect(JSON.stringify(body)).toContain(`${ORIGIN}/paypal/vuelta?cancelado=1`);
	});

	it.each([
		['de otra web', 'https://paypal.com.example.net/checkoutnow'],
		['sin https', 'http://www.paypal.com/checkoutnow'],
		['con usuario', 'https://alguien@www.paypal.com/checkoutnow'],
		['javascript:', 'javascript:alert(1)']
	])('un link de pago %s: null y no guarda la orden de PayPal', async (_name, href) => {
		expect(await startWith(paypal(href))).toBeNull();
		expect(/** @type {any} */ (await getOrder(t.db, ID)).paypal_order_id).toBeNull();
	});

	it('sin link de pago o sin id: null', async () => {
		expect(
			await startWith({ createOrder: vi.fn(async () => ({ id: 'X', links: [] })) })
		).toBeNull();
		expect(
			await startWith({
				createOrder: vi.fn(async () => ({
					links: [{ rel: 'approve', href: 'https://www.paypal.com/checkoutnow' }]
				}))
			})
		).toBeNull();
	});

	it('si PayPal tira: null', async () => {
		const gw = { createOrder: vi.fn(async () => Promise.reject(new Error('PayPal caído'))) };
		expect(await startWith(gw)).toBeNull();
		expect(/** @type {any} */ (await getOrder(t.db, ID)).paypal_order_id).toBeNull();
	});

	it('una cotización inválida no llega a pedirle nada a PayPal', async () => {
		const gw = paypal('https://www.paypal.com/checkoutnow');
		const order = await getOrder(t.db, ID);
		const r = await startPaypalOrder({
			db: t.db,
			order: /** @type {any} */ (order),
			gateway: /** @type {any} */ (gw),
			quote: { base: 0, adjustmentPct: 0 },
			eventTitle: 'Evento de prueba',
			typeName: 'General',
			origin: ORIGIN
		});
		expect(r).toBeNull();
		expect(gw.createOrder).not.toHaveBeenCalled();
	});
});
