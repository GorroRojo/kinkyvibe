/**
 * Página de estado de una compra (+page.server.js): qué ve quien no tiene la cookie de la compra
 * (mail enmascarado, sin entradas) y quien sí; y el re-chequeo del pago al volver de Mercado Pago o
 * PayPal: la URL solo dice qué pago consultar (el estado sale de la API), un pago de otra orden no
 * se aplica, tope de re-chequeos por minuto, y si la API falla se muestra lo que hay. Los gateways
 * son simulados; el pago se aplica de verdad (applyPayment) en D1 de miniflare. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { insertOrder, insertTicket } from '$lib/server/admin/testRows.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const mocks = vi.hoisted(() => ({
	/** @type {any} */
	mp: null,
	/** @type {any} */
	paypal: null,
	settle: /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (null))
}));

vi.mock('$lib/server/tickets/index.js', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	getGateway: async () => mocks.mp
}));
vi.mock('$lib/server/paypal/gateway.js', () => ({ getPaypalGateway: async () => mocks.paypal }));
vi.mock('$lib/server/paypal/process.js', () => ({
	settleAndProcess: (/** @type {unknown[]} */ ...a) => mocks.settle(...a)
}));
vi.mock('$lib/server/tickets/events.js', async () => {
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	const meta = {
		title: 'Evento de prueba',
		start: '2099-12-01T20:00-03:00',
		status: 'abierto',
		location: 'Un lugar inventado 123',
		payment_methods: ['mercadopago'],
		tickets: [{ id: 'general', name: 'General', price: 10000, capacity: 50 }]
	};
	return {
		isValidEventSlug: () => true,
		isTestEventSlug: () => false,
		getEventTickets: async (/** @type {string} */ _slug, /** @type {any} */ opts) =>
			parseTicketConfig(meta, opts),
		getEventMeta: async () => meta,
		getEventInfo: async () => ({ title: 'Evento de prueba', start: null, tags: [] }),
		listTicketedEvents: async () => []
	};
});

const { load } = await import('./+page.server.js');
const { signedOrderEntry } = await import('$lib/server/tickets/checkout.js');
const { getOrder } = await import('$lib/server/tickets/orders.js');

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});

const EMAIL = 'persona@example.com';

beforeEach(async () => {
	await resetDB(t.db);
	mocks.mp = {
		getPayment: vi.fn(async (/** @type {string} */ id) => payment(id, ORDER)),
		findPaymentByOrder: vi.fn(async (/** @type {string} */ ref) => payment('555', ref))
	};
	mocks.paypal = { mock: true };
	mocks.settle = vi.fn(async () => ({ kind: 'order', outcome: 'paid' }));
	for (const level of /** @type {const} */ (['log', 'warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

const ORDER = '00000001-0000-4000-8000-000000000000';
const OTHER = '00000002-0000-4000-8000-000000000000';

/**
 * Un pago aprobado de MP, por el total de la orden.
 * @param {string} id
 * @param {string} ref
 * @param {string} [status]
 */
function payment(id, ref, status = 'approved') {
	return {
		id: Number(id),
		status,
		external_reference: ref,
		transaction_amount: 10000,
		currency_id: 'ARS',
		payment_type_id: 'credit_card'
	};
}

/**
 * @param {{ id?: string, status?: string, method?: string, preference?: string | null,
 *   paypalOrderId?: string | null }} [o]
 */
async function order({
	id = ORDER,
	status = 'pending',
	method = 'mercadopago',
	preference = 'pref-1',
	paypalOrderId = null
} = {}) {
	await insertOrder(t.db, {
		id,
		status,
		method,
		email: EMAIL,
		created: Date.now(),
		emailSentAt: null
	});
	await t.db
		.prepare('UPDATE orders SET mp_preference_id = ?2, paypal_order_id = ?3 WHERE id = ?1')
		.bind(id, preference, paypalOrderId)
		.run();
	return id;
}

/**
 * @param {string} id
 * @param {{ query?: string, cookie?: string, platform?: any }} [o]
 */
function page(id, { query = '', cookie, platform = t.platform } = {}) {
	return /** @type {Promise<any>} */ (
		load(
			/** @type {any} */ ({
				params: { order: id },
				platform,
				url: new URL(`https://kinkyvibe.test/entradas/${id}/estado${query}`),
				fetch: vi.fn(),
				cookies: { get: () => cookie },
				depends: () => {}
			})
		)
	);
}

describe('qué compra', () => {
	it('id inválido o que no existe: 404; sin base: 503', async () => {
		await expect(page('no-es-un-id')).rejects.toMatchObject({ status: 404 });
		await expect(page(ORDER)).rejects.toMatchObject({ status: 404 });
		await order();
		await expect(page(ORDER, { platform: { env: {} } })).rejects.toMatchObject({ status: 503 });
	});
});

describe('privacidad', () => {
	beforeEach(async () => {
		await order({ status: 'approved' });
		await insertTicket(t.db, { orderId: ORDER });
	});

	it('sin la cookie de la compra: mail enmascarado y sin entradas', async () => {
		const data = await page(ORDER);
		expect(data.order.email).toBe('p***@example.com');
		expect(data.tickets).toEqual([]);
	});

	it('con la cookie firmada de esta compra: mail completo y las entradas', async () => {
		const data = await page(ORDER, { cookie: await signedOrderEntry(t.db, ORDER) });
		expect(data.order.email).toBe(EMAIL);
		expect(data.tickets).toHaveLength(1);
		expect(data.tickets[0].token).toBeTruthy();
	});

	it('con una cookie de esta compra con la firma cambiada: como sin cookie', async () => {
		const good = await signedOrderEntry(t.db, ORDER);
		const forged = `${ORDER}.${'A'.repeat(good.split('.')[1].length)}`;
		const data = await page(ORDER, { cookie: forged });
		expect(data.order.email).toBe('p***@example.com');
		expect(data.tickets).toEqual([]);
	});

	it('la cookie de otra compra no muestra esta', async () => {
		await order({ id: OTHER, status: 'approved' });
		const data = await page(ORDER, { cookie: await signedOrderEntry(t.db, OTHER) });
		expect(data.order.email).toBe('p***@example.com');
		expect(data.tickets).toEqual([]);
	});

	it('una compra no aprobada no muestra entradas ni con la cookie', async () => {
		await order({ id: OTHER, status: 'pending', preference: null });
		await insertTicket(t.db, { orderId: OTHER });
		const data = await page(OTHER, { cookie: await signedOrderEntry(t.db, OTHER) });
		expect(data.order.email).toBe(EMAIL);
		expect(data.tickets).toEqual([]);
	});
});

describe('re-chequeo con Mercado Pago', () => {
	it('con ?payment_id consulta ese pago a la API y lo aplica', async () => {
		await order();
		const data = await page(ORDER, { query: '?payment_id=123&status=approved' });
		expect(mocks.mp.getPayment).toHaveBeenCalledWith('123');
		expect(data.order.status).toBe('approved');
		expect((await getOrder(t.db, ORDER))?.status).toBe('approved');
	});

	it('también con ?collection_id', async () => {
		await order();
		await page(ORDER, { query: '?collection_id=456' });
		expect(mocks.mp.getPayment).toHaveBeenCalledWith('456');
	});

	it('un payment_id que no es un número no se consulta: busca el pago por la orden', async () => {
		await order();
		await page(ORDER, { query: '?payment_id=1%20OR%201' });
		expect(mocks.mp.getPayment).not.toHaveBeenCalled();
		expect(mocks.mp.findPaymentByOrder).toHaveBeenCalledWith(ORDER);
	});

	it('el estado sale de la API, no de la URL', async () => {
		await order();
		mocks.mp.getPayment.mockResolvedValue(payment('123', ORDER, 'in_process'));
		const data = await page(ORDER, {
			query: '?payment_id=123&status=approved&collection_status=approved'
		});
		expect(data.order.status).not.toBe('approved');
		expect((await getOrder(t.db, ORDER))?.status).not.toBe('approved');
	});

	it('un pago de otra orden (payment_id ajeno en la URL) no se aplica', async () => {
		await order();
		await order({ id: OTHER });
		mocks.mp.getPayment.mockResolvedValue(payment('123', OTHER));
		const data = await page(ORDER, { query: '?payment_id=123' });
		expect(data.order.status).toBe('pending');
		expect((await getOrder(t.db, OTHER))?.status).toBe('pending');
	});

	it('si MP falla muestra el estado guardado', async () => {
		await order();
		mocks.mp.getPayment.mockRejectedValue(new Error('timeout'));
		const data = await page(ORDER, { query: '?payment_id=123' });
		expect(data.order.status).toBe('pending');
	});

	it('no consulta una orden ya aprobada, reembolsada o sin preferencia', async () => {
		await order({ status: 'approved' });
		await order({ id: OTHER, preference: null });
		await page(ORDER, { query: '?payment_id=123' });
		await page(OTHER, { query: '?payment_id=123' });
		expect(mocks.mp.getPayment).not.toHaveBeenCalled();
		expect(mocks.mp.findPaymentByOrder).not.toHaveBeenCalled();
	});

	it('como mucho 10 re-chequeos por minuto por orden', async () => {
		await order();
		mocks.mp.findPaymentByOrder.mockResolvedValue(null);
		for (let i = 0; i < 12; i++) await page(ORDER);
		expect(mocks.mp.findPaymentByOrder).toHaveBeenCalledTimes(10);
	});
});

describe('re-chequeo con PayPal', () => {
	it('una orden de PayPal sin aprobar se cobra con su orden de PayPal', async () => {
		await order({ method: 'paypal', preference: null, paypalOrderId: 'PAYPAL1' });
		await page(ORDER);
		expect(mocks.settle).toHaveBeenCalledWith(
			expect.objectContaining({ paypalOrderId: 'PAYPAL1', gateway: mocks.paypal })
		);
		expect(mocks.mp.findPaymentByOrder).not.toHaveBeenCalled();
	});

	it('si PayPal falla muestra el estado guardado', async () => {
		await order({ method: 'paypal', preference: null, paypalOrderId: 'PAYPAL1' });
		mocks.settle.mockRejectedValue(new Error('PayPal caído'));
		expect((await page(ORDER)).order.status).toBe('pending');
	});

	it('aprobada o sin orden de PayPal: no consulta', async () => {
		await order({ method: 'paypal', status: 'approved', preference: null, paypalOrderId: 'P' });
		await order({ id: OTHER, method: 'paypal', preference: null });
		await page(ORDER);
		await page(OTHER);
		expect(mocks.settle).not.toHaveBeenCalled();
	});
});
