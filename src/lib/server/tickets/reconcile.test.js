/**
 * Conciliación con Mercado Pago (reconcile.js): qué órdenes mira (medio, preferencia, estado,
 * edad), que cada una se mire una vez por ventana (hora o 6 horas según la edad), que solo aplique
 * un pago cuya referencia es la orden, qué cuenta como aprobada o actualizada, que una consulta que
 * falla devuelva su marca, el corte después de 3 fallas seguidas y el tope por corrida. El gateway
 * de MP y `processPayment` son simulados (el camino del pago tiene sus propias pruebas); la base y
 * las marcas en `rate_limits` son de verdad (D1 de miniflare). Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { insertOrder } from '$lib/server/admin/testRows.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const mocks = vi.hoisted(() => ({
	/** @type {any} */
	gateway: null,
	processPayment: /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (null))
}));
vi.mock('$lib/server/tickets/index.js', () => ({
	getGateway: async () => mocks.gateway,
	processPayment: (/** @type {unknown[]} */ ...a) => mocks.processPayment(...a)
}));

const {
	MAX_AGE_MS,
	MAX_CONSECUTIVE_FAILURES,
	MIN_AGE_MS,
	OLD_WINDOW_SECONDS,
	YOUNG_MS,
	YOUNG_WINDOW_SECONDS,
	reconcilePendingPayments
} = await import('./reconcile.js');

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});

const NOW = Date.parse('2099-06-01T12:00:00Z');
const HOUR = 60 * 60 * 1000;

beforeEach(async () => {
	await resetDB(t.db);
	mocks.gateway = {
		findPaymentByOrder: vi.fn(async (/** @type {string} */ id) => ({
			id: `pago-${id}`,
			external_reference: id,
			status: 'approved'
		}))
	};
	mocks.processPayment = vi.fn(async () => ({ outcome: 'approved', newlyApproved: true }));
	for (const level of /** @type {const} */ (['log', 'warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

/**
 * Una orden de MP con preferencia, creada hace `age` ms.
 *
 * @param {string} id
 * @param {{ age?: number, status?: string, method?: string, preference?: string | null,
 *   paymentId?: string | null }} [o]
 */
async function order(
	id,
	{ age = HOUR, status = 'pending', method, preference = 'pref', paymentId = null } = {}
) {
	await insertOrder(t.db, { id, status, method, created: NOW - age, emailSentAt: null });
	await t.db
		.prepare('UPDATE orders SET mp_preference_id = ?2, mp_payment_id = ?3 WHERE id = ?1')
		.bind(id, preference, paymentId)
		.run();
}

/** @param {{ now?: number, limit?: number, gateway?: any }} [o] */
const run = ({ now = NOW, limit, gateway } = {}) =>
	reconcilePendingPayments({
		db: t.db,
		origin: 'https://kinkyvibe.test',
		fetch: vi.fn(),
		now,
		...(limit === undefined ? {} : { limit }),
		...(gateway === undefined ? {} : { gateway })
	});

const asked = () => mocks.gateway.findPaymentByOrder.mock.calls.map((/** @type {any} */ c) => c[0]);

describe('qué órdenes mira', () => {
	it('sin Mercado Pago no hace nada', async () => {
		await order('o-1');
		mocks.gateway = null;
		expect(await run()).toEqual({ skipped: 'sin-mp' });
	});

	it('pendientes, vencidas, rechazadas y canceladas sin pago; ninguna otra', async () => {
		await order('pendiente');
		await order('vencida', { status: 'expired' });
		await order('rechazada', { status: 'rejected' });
		await order('cancelada-sin-pago', { status: 'cancelled' });
		await order('cancelada-con-pago', { status: 'cancelled', paymentId: '999' });
		await order('aprobada', { status: 'approved' });
		await order('reembolsada', { status: 'refunded' });
		await order('transferencia', { method: 'transferencia' });
		await order('sin-preferencia', { preference: null });
		const res = await run();
		expect(asked().sort()).toEqual(['cancelada-sin-pago', 'pendiente', 'rechazada', 'vencida']);
		expect(res).toEqual({ checked: 4, approved: 4, updated: 0, failed: 0 });
	});

	it('ni las que todavía tienen la reserva en curso ni las de más de 72 horas', async () => {
		await order('muy-nueva', { age: MIN_AGE_MS - 1000 });
		await order('justo-min', { age: MIN_AGE_MS });
		await order('justo-max', { age: MAX_AGE_MS });
		await order('muy-vieja', { age: MAX_AGE_MS + 1000 });
		await run();
		expect(asked().sort()).toEqual(['justo-max', 'justo-min']);
	});

	it('respeta el tope por corrida, las más nuevas primero', async () => {
		await order('hace-3h', { age: 3 * HOUR });
		await order('hace-1h', { age: HOUR });
		await order('hace-2h', { age: 2 * HOUR });
		const res = await run({ limit: 2 });
		expect(asked()).toEqual(['hace-1h', 'hace-2h']);
		expect(res).toMatchObject({ checked: 2 });
	});

	it('con muchas, la próxima corrida empieza por las que nunca miró', async () => {
		await order('a', { age: HOUR });
		await order('b', { age: 2 * HOUR });
		await order('c', { age: 3 * HOUR });
		mocks.gateway.findPaymentByOrder.mockResolvedValue(null);
		await run({ limit: 2 });
		mocks.gateway.findPaymentByOrder.mockClear();
		await run({ now: NOW + YOUNG_WINDOW_SECONDS * 1000 + 1000, limit: 2 });
		expect(asked()[0]).toBe('c');
	});
});

describe('una vez por ventana', () => {
	it('una corrida enseguida de otra no vuelve a preguntar', async () => {
		await order('o-1');
		mocks.gateway.findPaymentByOrder.mockResolvedValue(null);
		await run();
		const again = await run({ now: NOW + 15 * 60 * 1000 });
		expect(again).toEqual({ checked: 0, approved: 0, updated: 0, failed: 0 });
		expect(asked()).toEqual(['o-1']);
	});

	it('una orden joven se vuelve a mirar pasada la hora', async () => {
		await order('joven', { age: HOUR });
		mocks.gateway.findPaymentByOrder.mockResolvedValue(null);
		await run();
		await run({ now: NOW + YOUNG_WINDOW_SECONDS * 1000 + 1000 });
		expect(asked()).toEqual(['joven', 'joven']);
	});

	it('una orden de más de 6 horas no se mira cada hora sino cada 6', async () => {
		await order('vieja', { age: YOUNG_MS + HOUR });
		mocks.gateway.findPaymentByOrder.mockResolvedValue(null);
		await run();
		await run({ now: NOW + YOUNG_WINDOW_SECONDS * 1000 + 1000 });
		expect(asked()).toEqual(['vieja']);
		await run({ now: NOW + OLD_WINDOW_SECONDS * 1000 + 1000 });
		expect(asked()).toEqual(['vieja', 'vieja']);
	});
});

describe('qué aplica', () => {
	it('aplica el pago que devolvió MP con processPayment', async () => {
		await order('o-1');
		await run();
		expect(mocks.processPayment).toHaveBeenCalledOnce();
		expect(mocks.processPayment.mock.calls[0][0]).toMatchObject({
			db: t.db,
			payment: { id: 'pago-o-1', external_reference: 'o-1' },
			origin: 'https://kinkyvibe.test'
		});
	});

	it('sin pago en MP no aplica nada (pero cuenta como mirada)', async () => {
		await order('o-1');
		mocks.gateway.findPaymentByOrder.mockResolvedValue(null);
		expect(await run()).toEqual({ checked: 1, approved: 0, updated: 0, failed: 0 });
		expect(mocks.processPayment).not.toHaveBeenCalled();
	});

	it('un pago con la referencia de otra orden no se aplica', async () => {
		await order('o-1');
		mocks.gateway.findPaymentByOrder.mockResolvedValue({
			id: 'pago-x',
			external_reference: 'otra-orden',
			status: 'approved'
		});
		await run();
		expect(mocks.processPayment).not.toHaveBeenCalled();
	});

	it('cuenta aparte lo actualizado y lo marcado para revisar; lo que no cambió, no', async () => {
		await order('aprobada', { age: HOUR });
		await order('actualizada', { age: 2 * HOUR });
		await order('revisar', { age: 3 * HOUR });
		await order('igual', { age: 4 * HOUR });
		/** @type {Record<string, any>} */
		const results = {
			aprobada: { outcome: 'approved', newlyApproved: true },
			actualizada: { outcome: 'updated', order: { status: 'rejected' } },
			revisar: { outcome: 'flagged', order: { status: 'approved' } },
			igual: { outcome: 'unchanged' }
		};
		mocks.processPayment.mockImplementation(
			async ({ payment }) => results[payment.external_reference]
		);
		expect(await run()).toEqual({ checked: 4, approved: 1, updated: 2, failed: 0 });
	});
});

describe('fallas', () => {
	it('una consulta que falla devuelve su marca: la próxima corrida la vuelve a mirar', async () => {
		await order('o-1');
		mocks.gateway.findPaymentByOrder.mockRejectedValueOnce(new Error('MP caído'));
		expect(await run()).toEqual({ checked: 1, approved: 0, updated: 0, failed: 1 });
		const again = await run({ now: NOW + 15 * 60 * 1000 });
		expect(again).toEqual({ checked: 1, approved: 1, updated: 0, failed: 0 });
	});

	it('processPayment que tira cuenta como falla y sigue con la próxima', async () => {
		await order('a', { age: HOUR });
		await order('b', { age: 2 * HOUR });
		mocks.processPayment.mockRejectedValueOnce(new Error('D1'));
		expect(await run()).toEqual({ checked: 2, approved: 1, updated: 0, failed: 1 });
	});

	it(`después de ${MAX_CONSECUTIVE_FAILURES} fallas seguidas corta la corrida`, async () => {
		for (let i = 1; i <= 5; i++) await order(`o-${i}`, { age: i * HOUR });
		mocks.gateway.findPaymentByOrder.mockRejectedValue(new Error('MP caído'));
		const res = await run();
		expect(res).toEqual({
			checked: MAX_CONSECUTIVE_FAILURES,
			approved: 0,
			updated: 0,
			failed: MAX_CONSECUTIVE_FAILURES,
			stopped: true
		});
		expect(asked()).toHaveLength(MAX_CONSECUTIVE_FAILURES);
	});

	it('una consulta que sale bien reinicia la cuenta de fallas seguidas', async () => {
		for (let i = 1; i <= 5; i++) await order(`o-${i}`, { age: i * HOUR });
		const outcomes = [false, false, true, false, false];
		let n = 0;
		mocks.gateway.findPaymentByOrder.mockImplementation(async () => {
			if (!outcomes[n++]) throw new Error('MP caído');
			return null;
		});
		const res = await run();
		expect(res).toEqual({ checked: 5, approved: 0, updated: 0, failed: 4 });
	});
});
