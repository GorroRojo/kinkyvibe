/**
 * Plan `lanzamiento-cupo-carga`: la última entrada vendida a la vez desde el sitio y la puerta, qué
 * queda en «Para revisar» y muchos intentos de compra seguidos, contra un D1 de verdad (miniflare).
 * La prueba de carga contra `npm run dev:tickets` es `scripts/carga-compras.js`
 * (docs/pruebas-y-ci.md).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { reviewOrders } from '$lib/server/admin/inicio.js';
import { applyQueuedSales, sellAtDoor } from './door.js';
import { HOLD_MS, applyPayment, getCounts, reserveOrder } from './orders.js';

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

// Datos inventados.
const EVENT = 'fiesta-de-prueba';
const NOW = Date.parse('2026-10-01T23:00:00Z');
/** @param {number} capacity */
const general = (capacity) => ({
	id: 'general',
	name: 'General',
	price: 8000,
	fondo: 0,
	capacity,
	gorra: null
});
const locals = /** @type {App.Locals} */ (
	/** @type {unknown} */ ({ user: { id: 1, login: 'admin-de-prueba' } })
);
/** Lo que cobra MP por una entrada de 8000 sin recargo (la orden no tiene comisión cargada). */
const PAID = 8000;

/**
 * Una compra desde el sitio (Mercado Pago).
 * @param {{ capacity: number, i: number, quantity?: number, now?: number }} o
 */
function online({ capacity, i, quantity = 1, now = NOW }) {
	return reserveOrder(t.db, {
		eventSlug: EVENT,
		type: general(capacity),
		quantity,
		holders: Array.from({ length: quantity }, (_, k) => ({
			name: `Online ${i}.${k}`,
			pronouns: ''
		})),
		buyer: { name: `Online ${i}`, email: `online${i}@example.com`, dni: '30000000' },
		clientHash: `cliente-${i}`,
		now
	});
}

/**
 * Una venta en la puerta (con conexión).
 * @param {{ capacity: number, i: number, quantity?: number, now?: number }} o
 */
function door({ capacity, i, quantity = 1, now = NOW }) {
	return sellAtDoor(t.db, {
		eventSlug: EVENT,
		type: general(capacity),
		quantity,
		holders: Array.from({ length: quantity }, (_, k) => ({
			name: `Puerta ${i}.${k}`,
			pronouns: ''
		})),
		buyer: { name: `Puerta ${i}`, email: '', dni: '' },
		method: 'efectivo',
		door: { on: true },
		by: 'admin-de-prueba',
		now
	});
}

/** @param {string} orderId @param {number} id @param {number} [amount] */
const approved = (orderId, id, amount = PAID) => ({
	id,
	status: 'approved',
	external_reference: orderId,
	transaction_amount: amount,
	currency_id: 'ARS'
});

/** Entradas emitidas y lugares tomados (aprobadas + reservas vigentes) del tipo. */
async function taken(now = NOW) {
	const c = (await getCounts(t.db, EVENT, now)).get('general');
	const row = await t.db.prepare('SELECT COUNT(*) AS n FROM tickets').first();
	return { sold: c?.sold ?? 0, held: c?.held ?? 0, tickets: Number(row?.n ?? 0) };
}

describe('la última entrada, a la vez desde el sitio y la puerta', () => {
	it('gana una sola: nunca se venden 2 lugares de 1 (20 rondas)', async () => {
		for (let round = 0; round < 20; round++) {
			await resetDB(t.db);
			// El sitio y la puerta en distinto orden según la ronda.
			const [a, b] =
				round % 2
					? await Promise.all([online({ capacity: 1, i: round }), door({ capacity: 1, i: round })])
					: await Promise.all([door({ capacity: 1, i: round }), online({ capacity: 1, i: round })]);
			expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
			const loser = a.ok ? b : a;
			expect(loser).toMatchObject({ ok: false, reason: 'soldout' });
			const n = await taken();
			expect(n.sold + n.held).toBe(1);
		}
	});

	it('con la reserva del sitio vigente, la puerta no la puede vender', async () => {
		const r = await online({ capacity: 1, i: 1 });
		expect(r.ok).toBe(true);
		expect(await door({ capacity: 1, i: 1 })).toMatchObject({ ok: false, reason: 'soldout' });
		// El pago llega a tiempo: una entrada, nada para revisar.
		if (!r.ok) return;
		const res = await applyPayment(t.db, approved(r.order.id, 501), {
			now: NOW + 60_000,
			capacityOf: async () => 1
		});
		expect(res).toMatchObject({ outcome: 'updated', newlyApproved: true });
		expect(await reviewOrders(t.db)).toEqual([]);
		expect(await taken(NOW + 60_000)).toMatchObject({ sold: 1, held: 0, tickets: 1 });
	});

	it('reserva vencida + la puerta vende el lugar + el pago llega tarde: se acepta y queda en «Para revisar» (late_payment)', async () => {
		const r = await online({ capacity: 1, i: 1 });
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		const later = NOW + HOLD_MS + 1;
		// Vencida la reserva, el lugar queda libre y lo vende la puerta.
		expect((await door({ capacity: 1, i: 2, now: later })).ok).toBe(true);
		// Después llega el pago aprobado de MP: la plata entró, se aprueba igual.
		const res = await applyPayment(t.db, approved(r.order.id, 502), {
			now: later + 1000,
			capacityOf: async () => 1
		});
		expect(res).toMatchObject({ outcome: 'updated', newlyApproved: true });
		expect(res.order).toMatchObject({ status: 'approved', needs_review: 'late_payment' });
		expect(await taken(later + 1000)).toMatchObject({ sold: 2, tickets: 2 });
		expect(await reviewOrders(t.db)).toEqual([
			expect.objectContaining({
				id: r.order.id,
				slug: EVENT,
				reason: 'late_payment',
				detail: '502'
			})
		]);
	});

	it('reserva vencida pero todavía hay lugar: el pago tarde no queda para revisar', async () => {
		const r = await online({ capacity: 2, i: 1 });
		if (!r.ok) throw new Error('sin cupo');
		const later = NOW + HOLD_MS + 1;
		expect((await door({ capacity: 2, i: 2, now: later })).ok).toBe(true);
		const res = await applyPayment(t.db, approved(r.order.id, 503), {
			now: later + 1000,
			capacityOf: async () => 2
		});
		expect(res.order).toMatchObject({ status: 'approved', needs_review: null });
		expect(await reviewOrders(t.db)).toEqual([]);
	});

	it('venta de la puerta sin conexión cuando el sitio ya vendió la última: se guarda y queda en «Para revisar» (door_offline)', async () => {
		const r = await online({ capacity: 1, i: 1 });
		if (!r.ok) throw new Error('sin cupo');
		await applyPayment(t.db, approved(r.order.id, 504), {
			now: NOW + 1000,
			capacityOf: async () => 1
		});
		const [synced] = await applyQueuedSales(t.db, locals, {
			eventSlug: EVENT,
			config: /** @type {any} */ ({ types: [general(1)], door: { on: true }, status: '' }),
			by: 'admin-de-prueba',
			items: [
				{
					id: 'venta-sin-conexion-1',
					at: NOW - 60_000,
					fields: {
						type: 'general',
						quantity: '1',
						method: 'efectivo',
						name: 'Puerta Inventada',
						email: ''
					}
				}
			],
			now: NOW + 2000
		});
		expect(synced.result).toBe('ok');
		expect(synced.review?.length).toBeGreaterThan(0);
		expect(await reviewOrders(t.db)).toEqual([
			expect.objectContaining({ reason: 'door_offline', buyerName: 'Puerta Inventada' })
		]);
	});

	it('un segundo pago aprobado para la misma orden: queda en «Para revisar» (duplicate_payment), sin entradas de más', async () => {
		const r = await online({ capacity: 1, i: 1 });
		if (!r.ok) throw new Error('sin cupo');
		const opts = { now: NOW + 1000, capacityOf: async () => 1 };
		await applyPayment(t.db, approved(r.order.id, 505), opts);
		const second = await applyPayment(t.db, approved(r.order.id, 506), opts);
		expect(second.outcome).toBe('flagged');
		expect(await taken(NOW + 1000)).toMatchObject({ sold: 1, tickets: 1 });
		expect(await reviewOrders(t.db)).toEqual([
			expect.objectContaining({ id: r.order.id, reason: 'duplicate_payment', detail: '506' })
		]);
	});
});

describe('muchos intentos de compra en poco tiempo', () => {
	it('100 intentos a la vez (sitio y puerta, de 1 a 3 entradas) con cupo 20: nunca se pasa', async () => {
		const capacity = 20;
		const attempts = Array.from({ length: 100 }, (_, i) => {
			const quantity = 1 + (i % 3);
			return i % 5 === 0 ? door({ capacity, i, quantity }) : online({ capacity, i, quantity });
		});
		const results = await Promise.all(attempts);
		const ok = results.filter((r) => r.ok);
		const rejected = results.filter((r) => !r.ok);
		// Lo que no entró es «agotado», no un error.
		for (const r of rejected) expect(r).toMatchObject({ ok: false, reason: 'soldout' });
		const placed = ok.reduce((s, r) => s + /** @type {any} */ (r).order.quantity, 0);
		expect(placed).toBeLessThanOrEqual(capacity);
		// Con pedidos de 1 a 3, el cupo queda casi lleno.
		expect(placed).toBeGreaterThanOrEqual(capacity - 2);

		// Todos los pagos del sitio llegan a la vez (y cada uno, dos veces: MP reintenta).
		const pending = ok
			.map((r) => /** @type {any} */ (r).order)
			.filter((o) => o.status === 'pending');
		const paid = await Promise.all(
			pending.flatMap((o, k) =>
				[0, 1].map(() =>
					applyPayment(t.db, approved(o.id, 7000 + k, o.total), {
						now: NOW + 5000,
						capacityOf: async () => capacity
					})
				)
			)
		);
		// Cada orden se aprueba una sola vez (un solo mail de entradas).
		expect(paid.filter((p) => p.newlyApproved)).toHaveLength(pending.length);
		const n = await taken(NOW + 5000);
		expect(n).toMatchObject({ sold: placed, held: 0, tickets: placed });
		expect(await reviewOrders(t.db)).toEqual([]);
		const dupes = await t.db
			.prepare(
				'SELECT COUNT(*) AS n FROM (SELECT code FROM tickets GROUP BY code HAVING COUNT(*) > 1)'
			)
			.first();
		expect(dupes?.n).toBe(0);
	});
});
