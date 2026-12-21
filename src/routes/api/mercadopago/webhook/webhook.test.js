/**
 * El webhook de Mercado Pago (/api/mercadopago/webhook), con la firma, el gateway, el cobro y los
 * avisos simulados: lo que ignora (IPN viejo, otros tipos), id de pago inválido, sin secreto o sin
 * base, firma que no vale, pago que no se pudo pedir a la API, propinas (y su error) y el cobro que
 * sale bien o tira (5xx para que MP reintente, con el aviso de falla y la orden si se puede leer).
 * Lo de la firma en sí está en tickets/mercadopago.test.js.
 */
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const mocks = vi.hoisted(() => {
	/** @returns {import('vitest').Mock} */
	const fn = () => /** @type {any} */ (null);
	return {
		/** @type {string | null} */
		secret: 'secreto-inventado',
		/** @type {any} */
		gateway: null,
		verify: fn(),
		processPayment: fn(),
		applyTipPayment: fn(),
		applyChargePayment: fn(),
		getOrder: fn(),
		reportPurchaseFailure: fn(),
		logDBError: fn()
	};
});

vi.mock('$lib/server/db', () => ({
	getDB: (/** @type {any} */ platform) => platform?.env?.DB ?? null,
	logDBError: (/** @type {unknown[]} */ ...a) => mocks.logDBError(...a)
}));
vi.mock('$lib/server/tickets/index.js', () => ({
	getGateway: async () => mocks.gateway,
	processPayment: (/** @type {unknown[]} */ ...a) => mocks.processPayment(...a),
	siteOrigin: (/** @type {URL} */ url) => url.origin,
	webhookSecret: () => mocks.secret
}));
vi.mock('$lib/server/tickets/mercadopago.js', () => ({
	verifyWebhookSignature: (/** @type {unknown[]} */ ...a) => mocks.verify(...a)
}));
vi.mock('$lib/server/tickets/orders.js', () => ({
	getOrder: (/** @type {unknown[]} */ ...a) => mocks.getOrder(...a)
}));
vi.mock('$lib/server/propinas/index.js', () => ({
	isTipReference: (/** @type {unknown} */ ref) =>
		typeof ref === 'string' && ref.startsWith('propina:'),
	applyTipPayment: (/** @type {unknown[]} */ ...a) => mocks.applyTipPayment(...a)
}));
vi.mock('$lib/server/tickets/charges.js', () => ({
	isChargeReference: (/** @type {unknown} */ ref) =>
		typeof ref === 'string' && ref.startsWith('diferencia:'),
	applyChargePayment: (/** @type {unknown[]} */ ...a) => mocks.applyChargePayment(...a)
}));
vi.mock('$lib/server/telegram/purchaseAlerts.js', () => ({
	reportPurchaseFailure: (/** @type {unknown[]} */ ...a) => mocks.reportPurchaseFailure(...a)
}));

const { POST } = await import('./+server.js');

const DB = { fake: 'db' };
const ORIGIN = 'https://kinkyvibe.test';

/**
 * @param {string} query
 * @param {{ body?: string, headers?: Record<string, string>, platform?: any }} [opts]
 */
function call(query, { body, headers, platform = { env: { DB } } } = {}) {
	const url = new URL(`${ORIGIN}/api/mercadopago/webhook${query}`);
	const request = new Request(url, {
		method: 'POST',
		body,
		headers: { 'x-signature': 'ts=1,v1=abc', 'x-request-id': 'req-1', ...headers }
	});
	return POST(/** @type {any} */ ({ request, url, platform, fetch: vi.fn() }));
}

const PAYMENT = { id: 123, external_reference: 'orden-inventada', status: 'approved' };

beforeEach(() => {
	mocks.secret = 'secreto-inventado';
	mocks.gateway = { getPayment: vi.fn(async () => PAYMENT) };
	mocks.verify = vi.fn(async () => ({ ok: true }));
	mocks.processPayment = vi.fn(async () => ({ outcome: 'paid' }));
	mocks.applyTipPayment = vi.fn(async () => ({ outcome: 'paid' }));
	mocks.getOrder = vi.fn(async () => ({ id: 'orden-inventada' }));
	mocks.reportPurchaseFailure = vi.fn(async () => {});
	mocks.logDBError = vi.fn();
	for (const level of /** @type {const} */ (['warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

const PAY = '?type=payment&data.id=123';

describe('lo que no procesa', () => {
	it('más de 64 KB: 413', async () => {
		const res = await call(PAY, { body: JSON.stringify({ pad: 'x'.repeat(65 * 1024) }) });
		expect(res.status).toBe(413);
		expect(mocks.verify).not.toHaveBeenCalled();
	});

	it('IPN viejo (?topic=payment&id=…, sin firma): 200 ignorado', async () => {
		const res = await call('?topic=payment&id=123');
		expect(res.status).toBe(200);
		expect(await res.text()).toBe('ignored');
		expect(mocks.verify).not.toHaveBeenCalled();
	});

	it('otro tipo de aviso: 200 ignorado', async () => {
		const res = await call('?type=merchant_order&data.id=123');
		expect(await res.text()).toBe('ignored');
		expect(mocks.gateway.getPayment).not.toHaveBeenCalled();
	});

	it('el tipo puede venir en el cuerpo', async () => {
		const res = await call('?data.id=123', { body: JSON.stringify({ type: 'payment' }) });
		expect(res.status).toBe(200);
		expect(mocks.processPayment).toHaveBeenCalledOnce();
	});

	it.each([
		['sin data.id', '?type=payment'],
		['data.id con letras', '?type=payment&data.id=12a'],
		['data.id con inyección', '?type=payment&data.id=1%20OR%201'],
		['data.id de más de 30 dígitos', `?type=payment&data.id=${'9'.repeat(31)}`]
	])('%s: 400 sin verificar', async (_name, query) => {
		expect((await call(query)).status).toBe(400);
		expect(mocks.verify).not.toHaveBeenCalled();
	});
});

describe('firma y configuración', () => {
	it('sin MP_WEBHOOK_SECRET: 503, no verifica', async () => {
		mocks.secret = null;
		expect((await call(PAY)).status).toBe(503);
		expect(mocks.verify).not.toHaveBeenCalled();
	});

	it('firma que no vale: 401, no pide el pago ni cobra', async () => {
		mocks.verify.mockResolvedValue({ ok: false, reason: 'mismatch' });
		expect((await call(PAY)).status).toBe(401);
		expect(mocks.gateway.getPayment).not.toHaveBeenCalled();
		expect(mocks.processPayment).not.toHaveBeenCalled();
	});

	it('verifica con las cabeceras y el id del pago', async () => {
		await call(PAY);
		expect(mocks.verify).toHaveBeenCalledWith({
			signature: 'ts=1,v1=abc',
			requestId: 'req-1',
			dataId: '123',
			secret: 'secreto-inventado'
		});
	});

	it('firma buena pero sin base o sin gateway: 503', async () => {
		expect((await call(PAY, { platform: { env: {} } })).status).toBe(503);
		mocks.gateway = null;
		expect((await call(PAY)).status).toBe(503);
		expect(mocks.processPayment).not.toHaveBeenCalled();
	});
});

describe('el pago', () => {
	it('no se pudo pedir a MP: 502 y aviso de falla sin orden', async () => {
		mocks.gateway.getPayment.mockRejectedValue(new Error('timeout'));
		expect((await call(PAY)).status).toBe(502);
		expect(mocks.reportPurchaseFailure).toHaveBeenCalledWith(
			expect.objectContaining({ db: DB, code: 'mp_pago' })
		);
		expect(mocks.reportPurchaseFailure.mock.calls[0][0].order).toBeUndefined();
		expect(mocks.processPayment).not.toHaveBeenCalled();
	});

	it('cobra con el pago que devolvió la API (no con el cuerpo)', async () => {
		const res = await call(PAY, {
			body: JSON.stringify({ type: 'payment', data: { id: '123' }, status: 'approved', amount: 1 })
		});
		expect(await res.json()).toEqual({ ok: true, outcome: 'paid' });
		expect(mocks.gateway.getPayment).toHaveBeenCalledWith('123');
		expect(mocks.processPayment).toHaveBeenCalledWith(
			expect.objectContaining({ db: DB, payment: PAYMENT, origin: ORIGIN })
		);
	});

	it('el cobro tira: 500, registra el error y avisa con la orden', async () => {
		const error = new Error('D1 caída');
		mocks.processPayment.mockRejectedValue(error);
		expect((await call(PAY)).status).toBe(500);
		expect(mocks.logDBError).toHaveBeenCalledWith('webhook apply payment', error);
		expect(mocks.getOrder).toHaveBeenCalledWith(DB, 'orden-inventada');
		expect(mocks.reportPurchaseFailure).toHaveBeenCalledWith(
			expect.objectContaining({ code: 'pago', order: { id: 'orden-inventada' } })
		);
	});

	it('el cobro tira y la orden tampoco se puede leer: avisa igual, sin orden', async () => {
		mocks.processPayment.mockRejectedValue(new Error('D1 caída'));
		mocks.getOrder.mockRejectedValue(new Error('D1 caída'));
		expect((await call(PAY)).status).toBe(500);
		expect(mocks.reportPurchaseFailure.mock.calls[0][0].order).toBeNull();
	});

	it('pago sin external_reference: busca la orden con un texto vacío, no con «null»', async () => {
		mocks.gateway.getPayment.mockResolvedValue({ id: 123, status: 'approved' });
		mocks.processPayment.mockRejectedValue(new Error('x'));
		await call(PAY);
		expect(mocks.getOrder).toHaveBeenCalledWith(DB, '');
	});
});

describe('propinas', () => {
	beforeEach(() => {
		mocks.gateway.getPayment.mockResolvedValue({ id: 5, external_reference: 'propina:abc' });
	});

	it('una referencia propina:… va a la propina, no a las entradas', async () => {
		const res = await call(PAY);
		expect(await res.json()).toEqual({ ok: true, outcome: 'paid' });
		expect(mocks.applyTipPayment).toHaveBeenCalledWith(DB, {
			id: 5,
			external_reference: 'propina:abc'
		});
		expect(mocks.processPayment).not.toHaveBeenCalled();
	});

	it('propina desconocida: 200 con el resultado (no reintenta)', async () => {
		mocks.applyTipPayment.mockResolvedValue({ outcome: 'unknown-tip' });
		const res = await call(PAY);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true, outcome: 'unknown-tip' });
	});

	it('la propina tira: 500 para que MP reintente, sin aviso de compra', async () => {
		mocks.applyTipPayment.mockRejectedValue(new Error('D1 caída'));
		expect((await call(PAY)).status).toBe(500);
		expect(mocks.logDBError).toHaveBeenCalledWith('webhook apply tip payment', expect.any(Error));
		expect(mocks.reportPurchaseFailure).not.toHaveBeenCalled();
	});
});

describe('la diferencia de un pase', () => {
	it.each([
		['de más: avisa con la orden', true, 1],
		['normal: no avisa', false, 0]
	])('un pago %s', async (_name, extra, notices) => {
		mocks.gateway.getPayment.mockResolvedValue({ id: 123, external_reference: 'diferencia:x' });
		mocks.applyChargePayment = vi.fn(async () => ({
			outcome: 'flagged',
			charge: { order_id: 'orden-inventada', amount: 3000 },
			newlyApproved: false,
			extra
		}));
		expect((await call(PAY)).status).toBe(200);
		expect(mocks.processPayment).not.toHaveBeenCalled();
		expect(mocks.reportPurchaseFailure).toHaveBeenCalledTimes(notices);
		if (extra) {
			expect(mocks.reportPurchaseFailure.mock.calls[0][0]).toMatchObject({
				code: 'diferencia_de_mas',
				order: { id: 'orden-inventada' }
			});
		}
	});
});
