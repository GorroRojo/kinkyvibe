/**
 * Comprar con Mercado Pago (checkout.js): solo se manda a quien compra al link de pago si es de
 * Mercado Pago (https) o de este sitio (el checkout simulado), como con PayPal y las propinas
 * (`isSafeCheckoutUrl`). Si MP devolviera otro link, la compra falla como si MP no respondiera:
 * 502, la orden se cancela y se libera el lugar. Gateway simulado, D1 de miniflare. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';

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

const { buyAction } = await import('./checkout.js');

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

describe('Mercado Pago: el link de pago', () => {
	it.each([
		['de Mercado Pago', 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=x'],
		['de este sitio (checkout simulado)', `${ORIGIN}/entradas/simulado?pref=x`]
	])('un link %s: manda ahí', async (_name, link) => {
		mocks.mp.createPreference.mockResolvedValue({ id: 'pref-inventada', init_point: link });
		expect((await buy()).redirect).toBe(link);
		expect((await orders())[0]).toMatchObject({ status: 'pending' });
	});

	it.each([
		['de otra web', 'https://mercadopago.com.ar.example.net/checkout'],
		['sin https', 'http://www.mercadopago.com.ar/checkout'],
		['con usuario', 'https://alguien@www.mercadopago.com.ar/checkout'],
		['javascript:', 'javascript:alert(1)'],
		['vacío', '']
	])('un link %s: 502, no manda ahí y cancela la orden', async (_name, link) => {
		mocks.mp.createPreference.mockResolvedValue({ id: 'pref-inventada', init_point: link });
		const r = await buy();
		expect(r.redirect).toBeUndefined();
		expect(r.status).toBe(502);
		expect((await orders())[0]).toMatchObject({ status: 'cancelled', mp_preference_id: null });
		expect(mocks.reportPurchaseFailure).toHaveBeenCalledWith(
			expect.objectContaining({ code: 'mp_preferencia' })
		);
	});

	it('sin id de preferencia: 502 y cancela la orden', async () => {
		mocks.mp.createPreference.mockResolvedValue({
			init_point: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=x'
		});
		expect((await buy()).status).toBe(502);
		expect((await orders())[0]).toMatchObject({ status: 'cancelled' });
	});
});
