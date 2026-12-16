/**
 * El webhook de PayPal (/api/paypal/webhook, docs/paypal.md), con el gateway, el cobro y los
 * avisos simulados: tope de tamaño y cuerpo roto, sin configurar, firma que no se pudo verificar
 * o que no vale, eventos que no son de órdenes, captura que hay que pedir a la API (y que falla),
 * y el cobro que sale bien o tira (5xx para que PayPal reintente, con el aviso de falla).
 */
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const vars = vi.hoisted(() => /** @type {Record<string, string | undefined>} */ ({}));
const mocks = vi.hoisted(() => ({
	/** @type {any} */
	gateway: null,
	settleAndProcess: /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (null)),
	reportPurchaseFailure: /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (null)),
	logDBError: /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (null))
}));

vi.mock('$env/dynamic/private', () => ({ env: vars }));
vi.mock('$lib/server/db', () => ({
	getDB: (/** @type {any} */ platform) => platform?.env?.DB ?? null,
	logDBError: (/** @type {unknown[]} */ ...args) => mocks.logDBError(...args)
}));
vi.mock('$lib/server/paypal/gateway.js', () => ({ getPaypalGateway: async () => mocks.gateway }));
vi.mock('$lib/server/paypal/process.js', () => ({
	settleAndProcess: (/** @type {unknown[]} */ ...args) => mocks.settleAndProcess(...args)
}));
vi.mock('$lib/server/tickets/index.js', () => ({
	siteOrigin: (/** @type {URL} */ url) => url.origin
}));
vi.mock('$lib/server/telegram/purchaseAlerts.js', () => ({
	reportPurchaseFailure: (/** @type {unknown[]} */ ...args) => mocks.reportPurchaseFailure(...args)
}));

const { POST } = await import('./+server.js');

const DB = { fake: 'db' };
const URL_ = new URL('https://kinkyvibe.test/api/paypal/webhook');

/** @param {string | undefined} body */
function call(body, platform = /** @type {any} */ ({ env: { DB } })) {
	const request = new Request(URL_, { method: 'POST', body });
	return POST(/** @type {any} */ ({ request, url: URL_, platform, fetch: vi.fn() }));
}

/** @param {unknown} event */
const send = (event) => call(JSON.stringify(event));

const APPROVED = { event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ORDER123' } };

beforeEach(() => {
	for (const key of Object.keys(vars)) delete vars[key];
	vars.PAYPAL_WEBHOOK_ID = 'WH-inventado';
	mocks.gateway = {
		mock: false,
		verifyWebhook: vi.fn(async () => true),
		getCapture: vi.fn(async () => ({
			supplementary_data: { related_ids: { order_id: 'ORDERFROMCAPTURE' } }
		}))
	};
	mocks.settleAndProcess = vi.fn(async () => ({ kind: 'order', outcome: 'paid' }));
	mocks.reportPurchaseFailure = vi.fn(async () => {});
	mocks.logDBError = vi.fn();
	for (const level of /** @type {const} */ (['warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

describe('cuerpo', () => {
	it('más de 64 KB: 413, sin verificar ni cobrar', async () => {
		const res = await call(JSON.stringify({ pad: 'x'.repeat(65 * 1024) }));
		expect(res.status).toBe(413);
		expect(mocks.gateway.verifyWebhook).not.toHaveBeenCalled();
	});

	it('JSON roto: 400', async () => {
		const res = await call('{no es json');
		expect(res.status).toBe(400);
		expect(mocks.gateway.verifyWebhook).not.toHaveBeenCalled();
	});
});

describe('configuración', () => {
	it('sin gateway: 503', async () => {
		mocks.gateway = null;
		expect((await send(APPROVED)).status).toBe(503);
	});

	it('sin base: 503', async () => {
		const res = await call(JSON.stringify(APPROVED), /** @type {any} */ ({ env: {} }));
		expect(res.status).toBe(503);
		expect(mocks.settleAndProcess).not.toHaveBeenCalled();
	});

	it('sin PAYPAL_WEBHOOK_ID con el gateway de verdad: 503, no verifica', async () => {
		delete vars.PAYPAL_WEBHOOK_ID;
		expect((await send(APPROVED)).status).toBe(503);
		expect(mocks.gateway.verifyWebhook).not.toHaveBeenCalled();
	});

	it('con el gateway simulado no hace falta PAYPAL_WEBHOOK_ID', async () => {
		delete vars.PAYPAL_WEBHOOK_ID;
		mocks.gateway.mock = true;
		expect((await send(APPROVED)).status).toBe(200);
		expect(mocks.settleAndProcess).toHaveBeenCalledOnce();
	});
});

describe('firma', () => {
	it('firma que no vale: 401 y no cobra nada', async () => {
		mocks.gateway.verifyWebhook.mockResolvedValue(false);
		const res = await send(APPROVED);
		expect(res.status).toBe(401);
		expect(mocks.settleAndProcess).not.toHaveBeenCalled();
		expect(mocks.gateway.getCapture).not.toHaveBeenCalled();
	});

	it('la verificación falla (API de PayPal): 502 para que reintente', async () => {
		mocks.gateway.verifyWebhook.mockRejectedValue(new Error('timeout'));
		const res = await send(APPROVED);
		expect(res.status).toBe(502);
		expect(mocks.settleAndProcess).not.toHaveBeenCalled();
	});

	it('verifica con las cabeceras y el evento recibidos', async () => {
		await send(APPROVED);
		const arg = mocks.gateway.verifyWebhook.mock.calls[0][0];
		expect(arg.event).toEqual(APPROVED);
		expect(arg.headers).toBeInstanceOf(Headers);
	});
});

describe('qué orden', () => {
	it('un evento que no es de órdenes ni capturas se ignora con 200', async () => {
		const res = await send({ event_type: 'BILLING.SUBSCRIPTION.CREATED', resource: { id: 'X' } });
		expect(res.status).toBe(200);
		expect(await res.text()).toBe('ignored');
		expect(mocks.settleAndProcess).not.toHaveBeenCalled();
	});

	it('orden aprobada: cobra esa orden y contesta el resultado', async () => {
		const res = await send(APPROVED);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true, kind: 'order', outcome: 'paid' });
		expect(mocks.settleAndProcess).toHaveBeenCalledWith(
			expect.objectContaining({
				db: DB,
				gateway: mocks.gateway,
				paypalOrderId: 'ORDER123',
				origin: 'https://kinkyvibe.test'
			})
		);
		expect(mocks.gateway.getCapture).not.toHaveBeenCalled();
	});

	it('captura sin la orden en el cuerpo: pide la captura a la API y usa su orden', async () => {
		const res = await send({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP9' } });
		expect(res.status).toBe(200);
		expect(mocks.gateway.getCapture).toHaveBeenCalledWith('CAP9');
		expect(mocks.settleAndProcess.mock.calls[0][0].paypalOrderId).toBe('ORDERFROMCAPTURE');
	});

	it('la captura no trae orden: se ignora con 200', async () => {
		mocks.gateway.getCapture.mockResolvedValue({});
		const res = await send({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP9' } });
		expect(res.status).toBe(200);
		expect(await res.text()).toBe('ignored');
		expect(mocks.settleAndProcess).not.toHaveBeenCalled();
	});

	it('no se pudo leer la captura: 502 y aviso de falla de compra', async () => {
		mocks.gateway.getCapture.mockRejectedValue(new Error('500 de PayPal'));
		const res = await send({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP9' } });
		expect(res.status).toBe(502);
		expect(mocks.reportPurchaseFailure).toHaveBeenCalledWith(
			expect.objectContaining({ db: DB, code: 'paypal_pago' })
		);
		expect(mocks.settleAndProcess).not.toHaveBeenCalled();
	});
});

describe('cobro', () => {
	it('el cobro tira: 500 (PayPal reintenta), registra el error y avisa', async () => {
		const error = new Error('D1 caída');
		mocks.settleAndProcess.mockRejectedValue(error);
		const res = await send(APPROVED);
		expect(res.status).toBe(500);
		expect(mocks.logDBError).toHaveBeenCalledWith('paypal webhook', error);
		expect(mocks.reportPurchaseFailure).toHaveBeenCalledWith(
			expect.objectContaining({ code: 'paypal_pago' })
		);
	});
});
