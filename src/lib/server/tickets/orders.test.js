import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { searchRows } from './checkin.js';
import { buildPreference } from './mercadopago.js';
import {
	HOLD_MS,
	TICKET_CODE_ALPHABET,
	applyPayment,
	clearReview,
	foldText,
	ordersNeedingReview,
	newTicketCode,
	normalizeTicketCode,
	tokenByCode,
	checkIn,
	getCounts,
	getOrder,
	getOrderTickets,
	isValidToken,
	listOrders,
	nextStatus,
	newToken,
	reserveOrder,
	searchTickets,
	undoCheckIn
} from './orders.js';

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;

beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});
const EVENT = 'fiesta-de-prueba';
const GENERAL = { id: 'general', price: 8000, capacity: 5 };
const NOW = Date.parse('2026-10-01T12:00:00Z');

beforeEach(async () => {
	await resetDB(t.db);
	// Las órdenes se crean con `now: NOW`; las llamadas que no pasan `now` usan el reloj. Lo fijamos
	// en NOW (solo Date, los timers siguen reales) para que el archivo no dependa de la hora en que
	// corre: desde las 12:00 UTC del 1/10 el primer pago de la prueba de cobro doble ya llegaba tarde.
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
});
afterEach(() => {
	vi.useRealTimers();
});

/** @param {number} n */
function people(n) {
	return Array.from({ length: n }, (_, i) => ({
		name: i === 0 ? 'Persona de Prueba' : `Acompañante ${i}`,
		pronouns: i === 0 ? 'elle' : ''
	}));
}

/** @param {Partial<Parameters<typeof reserveOrder>[1]>} [o] */
function reserve(o = {}) {
	const quantity = o.quantity ?? 1;
	return reserveOrder(t.db, {
		eventSlug: EVENT,
		type: GENERAL,
		quantity,
		holders: people(quantity),
		buyer: { name: 'Persona de Prueba', email: 'prueba@example.com', dni: '30000000' },
		now: NOW,
		...o
	});
}

/** @param {string} orderId @param {Partial<import('./orders.js').MPPayment>} [o] */
function payment(orderId, o = {}) {
	return {
		id: 111,
		status: 'approved',
		external_reference: orderId,
		transaction_amount: 8000,
		currency_id: 'ARS',
		...o
	};
}

describe('reserva de cupo', () => {
	it('crea una orden pending con total del servidor y reserva', async () => {
		const r = await reserve({ quantity: 2 });
		expect(r.ok).toBe(true);
		const order = /** @type {any} */ (r).order;
		expect(order).toMatchObject({
			status: 'pending',
			quantity: 2,
			unit_price: 8000,
			subtotal: 16000,
			discount_amount: 0,
			total: 16000,
			payment_method: 'mercadopago',
			buyer_name: 'Persona de Prueba',
			buyer_dni: '30000000',
			fondo_amount: 0,
			surcharge_amount: 0,
			expires_at: NOW + HOLD_MS
		});
		expect(JSON.parse(order.holders)).toEqual(people(2));
		expect(order.id).toMatch(/^[0-9a-f-]{36}$/);
	});

	it('un tipo sin cupo (capacity null) reserva sin límite', async () => {
		const libre = { ...GENERAL, id: 'libre', capacity: null };
		for (let i = 0; i < 4; i++) {
			const r = await reserve({
				type: libre,
				quantity: 5,
				buyer: { name: 'Persona', email: `persona${i}@example.com`, dni: '30000000' }
			});
			expect(r.ok).toBe(true);
		}
		const n = await t.db
			.prepare("SELECT SUM(quantity) AS n FROM orders WHERE ticket_type = 'libre'")
			.first();
		expect(n?.n).toBe(20);
		// Y el cupo de otro tipo del mismo evento sigue valiendo.
		expect((await reserve({ quantity: 5 })).ok).toBe(true);
		expect(await reserve({ quantity: 1 })).toEqual({ ok: false, reason: 'soldout', available: 0 });
	});

	it('no deja pasarse del cupo y libera las reservas vencidas', async () => {
		expect((await reserve({ quantity: 4 })).ok).toBe(true);
		const full = await reserve({ quantity: 2 });
		expect(full).toEqual({ ok: false, reason: 'soldout', available: 1 });
		expect((await reserve({ quantity: 1 })).ok).toBe(true);
		// 21 minutos después las reservas vencieron.
		const later = NOW + HOLD_MS + 60000;
		expect((await reserve({ quantity: 4, now: later })).ok).toBe(true);
		const { results } = await t.db
			.prepare('SELECT status, COUNT(*) AS n FROM orders GROUP BY status ORDER BY status')
			.all();
		expect(results).toEqual([
			{ status: 'expired', n: 2 },
			{ status: 'pending', n: 1 }
		]);
	});

	it('cuenta aprobadas siempre y los rechazos mientras dura la reserva', async () => {
		const a = /** @type {any} */ (await reserve({ quantity: 3 })).order;
		await applyPayment(t.db, payment(a.id, { transaction_amount: 24000 }), { now: NOW });
		const b = /** @type {any} */ (await reserve({ quantity: 2 })).order;
		await applyPayment(
			t.db,
			payment(b.id, { id: 222, status: 'rejected', transaction_amount: 16000 }),
			{ now: NOW }
		);
		expect((await reserve()).ok).toBe(false);
		const counts = await getCounts(t.db, EVENT, NOW);
		expect(counts.get('general')).toEqual({
			sold: 3,
			held: 2,
			revenue: 24000,
			fondo: 0,
			contribution: 0,
			surcharge: 0,
			mpFee: 0,
			mpFeeEstimated: 0
		});
		// Vencida la reserva del rechazo, vuelve a haber lugar; la aprobada nunca vence.
		expect((await reserve({ quantity: 2, now: NOW + HOLD_MS + 1 })).ok).toBe(true);
		expect((await reserve({ now: NOW + HOLD_MS + 1 })).ok).toBe(false);
	});

	it('fondo y recargo de Mercado Pago: el servidor calcula y guarda el desglose', async () => {
		const r = await reserve({
			quantity: 2,
			type: { id: 'con-fondo', price: 10000, fondo: 2000, capacity: 10 },
			feeBasisPoints: 773
		});
		const order = /** @type {any} */ (r).order;
		expect(order).toMatchObject({
			unit_price: 10000,
			fondo_amount: 4000,
			subtotal: 16000,
			discount_amount: 0,
			surcharge_amount: 1341, // 16000 / 0,9227 = 17340,4 → 17341
			total: 17341
		});
		// La preferencia cobra el total en un solo ítem, y el webhook compara contra ese total.
		const pref = buildPreference({
			order,
			eventTitle: 'Fiesta',
			typeName: 'Con fondo',
			origin: 'x'
		});
		expect(pref.items).toMatchObject([{ quantity: 1, unit_price: 17341 }]);
		const paid = await applyPayment(t.db, payment(order.id, { transaction_amount: 17341 }), {
			now: NOW
		});
		expect(paid.newlyApproved).toBe(true);
		expect((await getCounts(t.db, EVENT, NOW)).get('con-fondo')).toMatchObject({
			sold: 2,
			revenue: 17341,
			fondo: 4000,
			surcharge: 1341
		});
		// Por transferencia no hay recargo.
		const transfer = await reserve({
			type: { id: 'con-fondo', price: 10000, fondo: 2000, capacity: 10 },
			method: 'transferencia',
			feeBasisPoints: 773
		});
		expect(/** @type {any} */ (transfer).order).toMatchObject({ surcharge_amount: 0, total: 8000 });
	});

	it('opción del fondo: guarda la opción, el fondo usado y el aporte, y los suma aprobados', async () => {
		const type = { id: 'con-fondo', price: 10000, fondo: 2000, capacity: 50 };
		/** @type {Record<string, [number, number, number]>} opción → fondo, aporte, subtotal (× 2) */
		const expected = {
			fondo: [4000, 0, 16000],
			completo: [0, 0, 20000],
			solidaria: [0, 2000, 22000],
			'muy-solidaria': [0, 6000, 26000],
			sugar: [0, 10000, 30000]
		};
		let paymentId = 500;
		for (const [option, [fondo, contribution, subtotal]] of Object.entries(expected)) {
			const r = await reserve({
				quantity: 2,
				type,
				option: /** @type {any} */ (option)
			});
			const order = /** @type {any} */ (r).order;
			expect(order).toMatchObject({
				fondo_option: option,
				fondo_amount: fondo,
				fondo_contribution: contribution,
				subtotal,
				total: subtotal
			});
			await applyPayment(
				t.db,
				payment(order.id, { id: paymentId++, transaction_amount: subtotal }),
				{ now: NOW }
			);
		}
		// Sin opción: la de por defecto (con fondo si el tipo tiene fondo).
		const def = /** @type {any} */ (await reserve({ type })).order;
		expect(def).toMatchObject({ fondo_option: 'fondo', fondo_amount: 2000 });
		const plain = /** @type {any} */ (await reserve()).order;
		expect(plain).toMatchObject({ fondo_option: 'completo', fondo_amount: 0 });

		expect((await getCounts(t.db, EVENT, NOW)).get('con-fondo')).toMatchObject({
			sold: 10,
			fondo: 4000,
			contribution: 18000,
			revenue: 16000 + 20000 + 22000 + 26000 + 30000
		});
	});

	it('la base rechaza desgloses inconsistentes del fondo', async () => {
		const insert = (
			/** @type {string} */ option,
			/** @type {number} */ fondo,
			/** @type {number} */ contribution
		) =>
			t.db
				.prepare(
					`INSERT INTO orders (id, event_slug, ticket_type, quantity, unit_price, fondo_option,
						fondo_amount, fondo_contribution, subtotal, total, buyer_name, buyer_email,
						created_at, updated_at, expires_at)
					VALUES (?1, 'e', 'g', 1, 10000, ?2, ?3, ?4, 10000 - ?3 + ?4, 10000 - ?3 + ?4, 'P',
						'p@example.com', 1, 1, 2)`
				)
				.bind(crypto.randomUUID(), option, fondo, contribution)
				.run();
		await expect(insert('solidaria', 0, 1000)).resolves.toBeTruthy();
		await expect(insert('fondo', 2000, 1000)).rejects.toThrow(/CHECK/);
		await expect(insert('solidaria', 2000, 1000)).rejects.toThrow(/CHECK/);
		await expect(insert('completo', 0, 1000)).rejects.toThrow(/CHECK/);
		await expect(insert('mitad', 0, 0)).rejects.toThrow(/CHECK/);
	});

	it('cupos separados por tipo y por evento', async () => {
		/** @param {string} email */
		const buyer = (email) => ({ name: 'Persona de Prueba', email, dni: '30000000' });
		await reserve({ quantity: 4, buyer: buyer('a@example.com') });
		await reserve({ quantity: 1, buyer: buyer('b@example.com') });
		expect(
			(
				await reserve({
					type: { id: 'anticipada', price: 5000, capacity: 1 },
					buyer: buyer('c@example.com')
				})
			).ok
		).toBe(true);
		expect((await reserve({ eventSlug: 'otro-evento' })).ok).toBe(true);
	});

	it('carrera: muchas compras simultáneas nunca sobrevenden', async () => {
		const attempts = Array.from({ length: 30 }, (_, i) =>
			reserve({
				quantity: 1 + (i % 3),
				buyer: { name: 'P', email: `p${i}@example.com`, dni: '30000000' }
			})
		);
		const results = await Promise.all(attempts);
		const sold = results
			.filter((r) => r.ok)
			.reduce((s, r) => s + /** @type {any} */ (r).order.quantity, 0);
		expect(sold).toBeLessThanOrEqual(GENERAL.capacity);
		expect(sold).toBeGreaterThan(0);
		const counts = await getCounts(t.db, EVENT, NOW);
		expect(counts.get('general')?.held).toBe(sold);
		// Con cupo 5 y pedidos de 1 a 3, alguna combinación tiene que haber llenado casi todo.
		expect(sold).toBeGreaterThanOrEqual(GENERAL.capacity - 2);
	});
});

describe('nextStatus (máquina de estados)', () => {
	it.each([
		['pending', null, 'approved', 'p1', 'approved'],
		['pending', null, 'rejected', 'p1', 'rejected'],
		['rejected', 'p1', 'approved', 'p2', 'approved'],
		['expired', null, 'approved', 'p1', 'approved'],
		['cancelled', null, 'approved', 'p1', 'approved'],
		['approved', 'p1', 'approved', 'p1', null],
		['approved', 'p1', 'rejected', 'p2', null],
		['approved', 'p1', 'pending', 'p1', null],
		['approved', 'p1', 'cancelled', 'p1', null],
		['approved', 'p1', 'refunded', 'p2', null],
		['approved', 'p1', 'refunded', 'p1', 'refunded'],
		['refunded', 'p1', 'approved', 'p1', null],
		['rejected', 'p1', 'rejected', 'p1', null],
		['expired', null, 'rejected', 'p1', null],
		['pending', null, 'pending', 'p1', null]
	])('%s (%s) + %s (%s) → %s', (current, currentId, incoming, id, expected) => {
		expect(
			nextStatus(
				/** @type {any} */ (current),
				/** @type {string|null} */ (currentId),
				/** @type {any} */ (incoming),
				/** @type {string} */ (id)
			)
		).toBe(expected);
	});
});

describe('applyPayment', () => {
	it('aprobado emite una entrada por unidad, una sola vez aunque se repita', async () => {
		const o = /** @type {any} */ (await reserve({ quantity: 3 })).order;
		const p = payment(o.id, { transaction_amount: 24000 });
		const first = await applyPayment(t.db, p);
		expect(first).toMatchObject({ outcome: 'updated', newlyApproved: true });
		expect(first.tickets).toHaveLength(3);
		for (const tk of first.tickets) expect(isValidToken(tk.token)).toBe(true);
		expect(new Set(first.tickets.map((tk) => tk.token)).size).toBe(3);
		// Cada entrada con los datos de su persona, en orden; la orden ya no los guarda.
		expect(first.tickets.map((tk) => [tk.holder_name, tk.holder_pronouns])).toEqual([
			['Persona de Prueba', 'elle'],
			['Acompañante 1', null],
			['Acompañante 2', null]
		]);
		expect(first.order?.holders ?? (await getOrder(t.db, o.id))?.holders).toBeNull();

		const again = await applyPayment(t.db, p);
		expect(again).toMatchObject({ outcome: 'unchanged', newlyApproved: false });
		// Dos notificaciones iguales a la vez: tampoco duplica.
		await Promise.all([applyPayment(t.db, p), applyPayment(t.db, p)]);
		expect(await getOrderTickets(t.db, o.id)).toHaveLength(3);
		expect((await getOrder(t.db, o.id))?.status).toBe('approved');
	});

	it('webhooks concurrentes de aprobación: solo uno manda el mail', async () => {
		const o = /** @type {any} */ (await reserve({ quantity: 2 })).order;
		const p = payment(o.id, { transaction_amount: 16000 });
		const results = await Promise.all([
			applyPayment(t.db, p),
			applyPayment(t.db, p),
			applyPayment(t.db, p)
		]);
		expect(results.filter((r) => r.newlyApproved)).toHaveLength(1);
		expect(await getOrderTickets(t.db, o.id)).toHaveLength(2);
	});

	it('un rechazo que llega tarde no pisa una aprobación', async () => {
		const o = /** @type {any} */ (await reserve()).order;
		await applyPayment(t.db, payment(o.id));
		const late = await applyPayment(t.db, payment(o.id, { id: 999, status: 'rejected' }));
		expect(late.outcome).toBe('unchanged');
		expect((await getOrder(t.db, o.id))?.status).toBe('approved');
	});

	it('rechazo y después aprobación de otro intento', async () => {
		const o = /** @type {any} */ (await reserve()).order;
		expect(
			(await applyPayment(t.db, payment(o.id, { id: 1, status: 'rejected' }))).order?.status
		).toBe('rejected');
		const ok = await applyPayment(t.db, payment(o.id, { id: 2 }));
		expect(ok.newlyApproved).toBe(true);
		expect(ok.order).toMatchObject({ status: 'approved', mp_payment_id: '2' });
	});

	it('reembolso del pago aprobado anula las entradas en el check-in', async () => {
		const o = /** @type {any} */ (await reserve()).order;
		const { tickets } = await applyPayment(t.db, payment(o.id));
		await applyPayment(t.db, payment(o.id, { status: 'refunded' }));
		expect((await getOrder(t.db, o.id))?.status).toBe('refunded');
		const r = await checkIn(t.db, { token: tickets[0].token, eventSlug: EVENT, by: 'admin' });
		expect(r.result).toBe('void');
		// Y un "approved" viejo que llega después no la revive.
		expect((await applyPayment(t.db, payment(o.id))).outcome).toBe('unchanged');
	});

	it('ignora montos o monedas que no coinciden y órdenes desconocidas', async () => {
		const o = /** @type {any} */ (await reserve()).order;
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect((await applyPayment(t.db, payment(o.id, { transaction_amount: 1 }))).outcome).toBe(
			'mismatch'
		);
		expect((await applyPayment(t.db, payment(o.id, { currency_id: 'USD' }))).outcome).toBe(
			'mismatch'
		);
		spy.mockRestore();
		expect((await getOrder(t.db, o.id))?.status).toBe('pending');
		expect((await applyPayment(t.db, payment(crypto.randomUUID()))).outcome).toBe('unknown-order');
		expect((await applyPayment(t.db, payment('no-es-uuid'))).outcome).toBe('unknown-order');
	});

	it('aprobación con la reserva vencida: se respeta (la plata entró); con cupo libre no se marca', async () => {
		const o = /** @type {any} */ (await reserve()).order;
		await reserve({ now: NOW + HOLD_MS + 1 }); // marca la primera como expired
		expect((await getOrder(t.db, o.id))?.status).toBe('expired');
		const r = await applyPayment(t.db, payment(o.id), {
			now: NOW + HOLD_MS + 2,
			capacityOf: async () => GENERAL.capacity
		});
		expect(r.newlyApproved).toBe(true);
		expect(r.order).toMatchObject({ status: 'approved', needs_review: null });
	});

	it('aprobación con la reserva vencida y sin cupo: se aprueba pero queda para revisar', async () => {
		const tiny = { ...GENERAL, capacity: 1 };
		const o = /** @type {any} */ (await reserve({ type: tiny })).order;
		// Vence y otra persona toma el lugar (y paga).
		const other = /** @type {any} */ (
			await reserve({
				type: tiny,
				now: NOW + HOLD_MS + 1,
				buyer: { name: 'Otra Persona', email: 'otra@example.com', dni: '31000000' }
			})
		).order;
		await applyPayment(t.db, payment(other.id, { id: 222 }), { now: NOW + HOLD_MS + 2 });
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const r = await applyPayment(t.db, payment(o.id), {
			now: NOW + HOLD_MS + 3,
			capacityOf: async () => tiny.capacity
		});
		expect(err).toHaveBeenCalled();
		err.mockRestore();
		expect(r.newlyApproved).toBe(true);
		expect(r.order).toMatchObject({
			status: 'approved',
			needs_review: 'late_payment',
			review_detail: '111'
		});
		expect((await ordersNeedingReview(t.db, EVENT)).map((x) => x.id)).toEqual([o.id]);
		expect(await clearReview(t.db, o.id)).toBe(true);
		expect(await ordersNeedingReview(t.db)).toEqual([]);
	});

	it('aprobación tardía sin forma de saber el cupo: se marca para revisar', async () => {
		const o = /** @type {any} */ (await reserve()).order;
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const r = await applyPayment(t.db, payment(o.id), { now: NOW + HOLD_MS + 1 });
		err.mockRestore();
		expect(r.order?.needs_review).toBe('late_payment');
	});

	it('un segundo pago aprobado para una orden ya pagada queda marcado (posible cobro doble)', async () => {
		const o = /** @type {any} */ (await reserve()).order;
		expect((await applyPayment(t.db, payment(o.id))).newlyApproved).toBe(true);
		// El mismo pago repetido no cambia nada.
		expect((await applyPayment(t.db, payment(o.id))).outcome).toBe('unchanged');
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const r = await applyPayment(t.db, payment(o.id, { id: 999 }));
		expect(err).toHaveBeenCalled();
		err.mockRestore();
		expect(r).toMatchObject({ outcome: 'flagged', newlyApproved: false });
		expect(r.order).toMatchObject({
			status: 'approved',
			mp_payment_id: '111',
			needs_review: 'duplicate_payment',
			review_detail: '999'
		});
		expect((await getOrderTickets(t.db, o.id)).length).toBe(1);
	});

	/**
	 * La base de prueba, pero desde que se aprueba (el `batch`) toda lectura (SELECT) tira, como
	 * si D1 se cayera justo después de la transacción.
	 *
	 * @param {any} db
	 */
	function readsFailAfterApproval(db) {
		let approved = false;
		return /** @type {any} */ (
			new Proxy(db, {
				get(target, prop) {
					if (prop === 'batch') {
						return async (/** @type {any[]} */ statements) => {
							const r = await target.batch(statements);
							approved = true;
							return r;
						};
					}
					if (prop === 'prepare') {
						return (/** @type {string} */ sql) => {
							if (approved && /^\s*SELECT/i.test(sql)) throw new Error('D1 no responde');
							return target.prepare(sql);
						};
					}
					const value = target[prop];
					return typeof value === 'function' ? value.bind(target) : value;
				}
			})
		);
	}

	it('si una lectura falla después de aprobar, devuelve igual la aprobación (el webhook contesta 2xx)', async () => {
		const o = /** @type {any} */ (await reserve({ quantity: 2 })).order;
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const r = await applyPayment(
			readsFailAfterApproval(t.db),
			payment(o.id, { transaction_amount: 16000 })
		);
		expect(err).toHaveBeenCalled();
		err.mockRestore();
		expect(r).toMatchObject({ outcome: 'updated', newlyApproved: true, tickets: [] });
		expect(r.order).toMatchObject({ id: o.id, status: 'approved', mp_payment_id: '111' });
		// La aprobación y las entradas quedaron hechas, y el mismo pago otra vez no cambia nada.
		expect((await getOrder(t.db, o.id))?.status).toBe('approved');
		expect(await getOrderTickets(t.db, o.id)).toHaveLength(2);
		const again = await applyPayment(t.db, payment(o.id, { transaction_amount: 16000 }));
		expect(again).toMatchObject({ outcome: 'unchanged', newlyApproved: false });
	});

	it('pago tardío y el cupo no se puede leer: se aprueba igual y queda para revisar', async () => {
		const o = /** @type {any} */ (await reserve()).order;
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		const r = await applyPayment(readsFailAfterApproval(t.db), payment(o.id), {
			now: NOW + HOLD_MS + 1,
			capacityOf: async () => GENERAL.capacity
		});
		err.mockRestore();
		expect(r).toMatchObject({ outcome: 'updated', newlyApproved: true });
		expect(await getOrder(t.db, o.id)).toMatchObject({
			status: 'approved',
			needs_review: 'late_payment'
		});
	});
});

describe('check-in', () => {
	/** @param {number} [quantity] */
	async function approvedTickets(quantity = 2) {
		const o = /** @type {any} */ (await reserve({ quantity })).order;
		return (await applyPayment(t.db, payment(o.id, { transaction_amount: 8000 * quantity })))
			.tickets;
	}

	it('marca el ingreso una sola vez y dice quién y cuándo', async () => {
		const [a] = await approvedTickets();
		const first = await checkIn(t.db, {
			token: a.token,
			eventSlug: EVENT,
			by: 'puerta1',
			now: 1000
		});
		expect(first.result).toBe('ok');
		expect(first.ticket).toMatchObject({ checked_in_at: 1000, checked_in_by: 'puerta1' });
		const second = await checkIn(t.db, {
			token: a.token,
			eventSlug: EVENT,
			by: 'puerta2',
			now: 2000
		});
		expect(second.result).toBe('already');
		expect(second.ticket).toMatchObject({ checked_in_at: 1000, checked_in_by: 'puerta1' });
	});

	it('dos escaneos simultáneos: gana uno', async () => {
		const [a] = await approvedTickets(1);
		const results = await Promise.all(
			Array.from({ length: 5 }, (_, i) =>
				checkIn(t.db, { token: a.token, eventSlug: EVENT, by: `p${i}` })
			)
		);
		expect(results.filter((r) => r.result === 'ok')).toHaveLength(1);
	});

	it('distingue otro evento, token inválido y orden no aprobada', async () => {
		const [a] = await approvedTickets(1);
		expect(
			(await checkIn(t.db, { token: a.token, eventSlug: 'otro-evento', by: 'x' })).result
		).toBe('wrong-event');
		expect((await checkIn(t.db, { token: newToken(), eventSlug: EVENT, by: 'x' })).result).toBe(
			'invalid'
		);
		expect((await checkIn(t.db, { token: "' OR 1=1 --", eventSlug: EVENT, by: 'x' })).result).toBe(
			'invalid'
		);
	});

	it('se puede deshacer, y la búsqueda manual encuentra por nombre, email o token', async () => {
		const [a] = await approvedTickets(1);
		await checkIn(t.db, { token: a.token, eventSlug: EVENT, by: 'x' });
		expect(await undoCheckIn(t.db, { ticketId: a.id, eventSlug: EVENT })).toBe(true);
		expect((await checkIn(t.db, { token: a.token, eventSlug: EVENT, by: 'x' })).result).toBe('ok');
		expect(await searchTickets(t.db, EVENT, 'persona')).toHaveLength(1);
		expect(await searchTickets(t.db, EVENT, 'PRUEBA@example')).toHaveLength(1);
		expect(await searchTickets(t.db, EVENT, a.token.slice(0, 8))).toHaveLength(1);
		// Por DNI de quien compró (con o sin puntos, por comienzo).
		expect(await searchTickets(t.db, EVENT, '30.000.000')).toHaveLength(1);
		expect(await searchTickets(t.db, EVENT, '3000')).toHaveLength(1);
		expect(await searchTickets(t.db, EVENT, '4000')).toHaveLength(0);
		expect(await searchTickets(t.db, EVENT, '%')).toHaveLength(0);
		expect(await searchTickets(t.db, 'otro-evento', '')).toHaveLength(0);
		const orders = await listOrders(t.db, EVENT);
		expect(orders[0]).toMatchObject({ status: 'approved', checked_in: 1 });
	});
});

describe('código corto de cada entrada', () => {
	it('se genera con el alfabeto sin ambiguos, 6 caracteres', () => {
		for (let i = 0; i < 200; i++) {
			const code = newTicketCode();
			expect(code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
		}
		expect(TICKET_CODE_ALPHABET).not.toMatch(/[01ILO]/);
	});

	it.each([
		['7hq4xm', '7HQ4XM'],
		[' 7HQ 4XM ', '7HQ4XM'],
		['7HQ-4XM', '7HQ4XM'],
		['KV-7HQ4XM', '7HQ4XM'],
		['kv7hq4xm', '7HQ4XM'],
		// O → 0 e I/L → 1 (letras que no usan los códigos).
		['A0B1C2', 'A0B1C2'],
		['AOBICL', 'A0B1C1']
	])('normaliza %j → %s', (raw, code) => {
		expect(normalizeTicketCode(raw)).toBe(code);
	});

	it.each(['', '7HQ4X', '7HQ4XMM', '7HQ4X!', null, 123456])('rechaza %j', (raw) => {
		expect(normalizeTicketCode(raw)).toBeNull();
	});

	it('cada entrada emitida tiene un código único en el evento, y se encuentra por código', async () => {
		const o = /** @type {any} */ (await reserve({ quantity: 3 })).order;
		const { tickets } = await applyPayment(t.db, payment(o.id, { transaction_amount: 24000 }));
		expect(tickets).toHaveLength(3);
		const codes = tickets.map((x) => x.code);
		expect(new Set(codes).size).toBe(3);
		for (const tk of tickets) {
			expect(tk.code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
			expect(await tokenByCode(t.db, EVENT, /** @type {string} */ (tk.code))).toBe(tk.token);
			expect(await tokenByCode(t.db, 'otro-evento', /** @type {string} */ (tk.code))).toBeNull();
		}
		// El check-in por código usa el token de esa entrada.
		const token = await tokenByCode(t.db, EVENT, /** @type {string} */ (codes[1]));
		expect(
			(await checkIn(t.db, { token: String(token), eventSlug: EVENT, by: 'puerta' })).result
		).toBe('ok');
	});
});

describe('buscador del control de ingreso', () => {
	async function seed() {
		const o = /** @type {any} */ (
			await reserve({
				quantity: 2,
				buyer: {
					name: 'Martín Núñez',
					pronouns: 'él',
					email: 'martin.nunez@example.com',
					dni: '31222333'
				},
				holders: [
					{ name: 'Martín Núñez', pronouns: 'él' },
					{ name: 'Sofía Peña', pronouns: 'elle / ella' }
				]
			})
		).order;
		return (await applyPayment(t.db, payment(o.id, { transaction_amount: 16000 }))).tickets;
	}

	it('foldText: sin tildes ni mayúsculas', () => {
		expect(foldText('  Sofía   PEÑA ')).toBe('sofia pena');
	});

	it('sin distinguir tildes, y dice con qué campo coincidió', async () => {
		const tickets = await seed();
		const byName = await searchTickets(t.db, EVENT, 'sofia pena');
		expect(byName).toHaveLength(1);
		expect(byName[0].match).toEqual({ field: 'holder', value: 'Sofía Peña' });
		expect((await searchTickets(t.db, EVENT, 'NUÑEZ'))[0].match?.field).toBe('holder');
		const pronouns = await searchTickets(t.db, EVENT, 'elle / ella');
		expect(pronouns.map((r) => r.match)).toEqual([{ field: 'pronouns', value: 'elle / ella' }]);
		const email = await searchTickets(t.db, EVENT, 'nunez@exa');
		expect(email).toHaveLength(2);
		expect(email.every((r) => r.match?.field === 'email')).toBe(true);
		const dni = await searchTickets(t.db, EVENT, '31.222');
		expect(dni.map((r) => r.match?.field)).toEqual(['dni', 'dni']);
		const code = /** @type {string} */ (tickets[1].code);
		const byCode = await searchTickets(t.db, EVENT, code.toLowerCase());
		expect(byCode[0]).toMatchObject({ id: tickets[1].id, match: { field: 'code', value: code } });
		// Comienzo del código (3 o más).
		expect((await searchTickets(t.db, EVENT, code.slice(0, 3)))[0].match?.field).toBe('code');
	});

	it('sin `partialDni` (la puerta con un link), el DNI solo entero o por sus últimos 3', async () => {
		await seed();
		const count = async (/** @type {string} */ q) =>
			(await searchTickets(t.db, EVENT, q, { partialDni: false })).length;
		expect(await count('31.222.333')).toBe(2);
		expect(await count('333')).toBe(2);
		// Un tramo del medio, el comienzo o uno más que los últimos 3 no dicen nada.
		for (const q of ['222', '312', '2333', '1222333']) expect(await count(q)).toBe(0);
	});

	it('las sugerencias (searchRows) traen solo los últimos 3 del DNI, también buscando por el completo', async () => {
		const tickets = await seed();
		for (const q of ['31222333', '31.222.333', '31.222']) {
			const rows = searchRows(await searchTickets(t.db, EVENT, q), {});
			expect(rows.map((r) => r.id).sort()).toEqual(tickets.map((tk) => tk.id).sort());
			for (const r of rows) {
				expect(r.match).toEqual({ field: 'dni', label: 'DNI', value: '333' });
				expect(r).not.toHaveProperty('dni');
				// Ningún tramo de 4 dígitos seguidos del DNI en lo que viaja al celu. Sin `id` ni `token`:
				// son al azar (UUID y base64) y a veces traen esos dígitos de casualidad.
				const sent = JSON.stringify({ ...r, id: undefined, token: undefined });
				for (let i = 0; i + 4 <= 8; i++) expect(sent).not.toContain('31222333'.slice(i, i + 4));
			}
		}
	});

	it('pocos resultados con `limit`, y nada de órdenes no aprobadas', async () => {
		await seed();
		await reserve({ buyer: { name: 'Pendiente', email: 'pend@example.com', dni: '40111222' } });
		expect(await searchTickets(t.db, EVENT, 'pendiente')).toHaveLength(0);
		expect(await searchTickets(t.db, EVENT, 'example', { limit: 1 })).toHaveLength(1);
	});
});

describe('a la gorra y pronombres de quien compra', () => {
	const GORRA = {
		id: 'gorra',
		price: 5000,
		fondo: 0,
		capacity: 10,
		gorra: { min: 1000, suggested: 5000 }
	};
	const buyer = { name: 'Ale', pronouns: 'elle', email: 'ale@example.com', dni: '30111222' };

	it('guarda los pronombres de quien compra', async () => {
		const r = /** @type {any} */ (await reserve({ buyer }));
		expect(r.order.buyer_pronouns).toBe('elle');
	});

	it('el precio por entrada es el monto elegido; sin fondo, sin código; con recargo de MP', async () => {
		const r = /** @type {any} */ (
			await reserve({
				type: GORRA,
				option: 'gorra',
				unitPrice: 7000,
				quantity: 2,
				buyer,
				feeBasisPoints: 773,
				// Aunque llegue un código, a la gorra no se aplica.
				discount: { code: 'NADA', kind: 'percent', value: 50 }
			})
		);
		expect(r.ok).toBe(true);
		expect(r.order).toMatchObject({
			fondo_option: 'gorra',
			unit_price: 7000,
			subtotal: 14000,
			fondo_amount: 0,
			fondo_contribution: 0,
			discount_code: null,
			discount_amount: 0,
			surcharge_amount: 1173,
			total: 15173
		});
	});

	it('monto 0 → orden "gratis" (sin pago)', async () => {
		const free = { ...GORRA, gorra: { min: 0, suggested: 3000 } };
		const r = /** @type {any} */ (
			await reserve({ type: free, option: 'gorra', unitPrice: 0, method: 'gratis', buyer })
		);
		expect(r.order).toMatchObject({ unit_price: 0, total: 0, payment_method: 'gratis' });
		expect(
			(await reserve({ type: free, option: 'gorra', unitPrice: 0, method: 'mercadopago', buyer }))
				.ok
		).toBe(false);
	});

	it('el servidor rechaza montos por debajo del mínimo o la opción equivocada', async () => {
		await expect(reserve({ type: GORRA, option: 'gorra', unitPrice: 999, buyer })).rejects.toThrow(
			/Precio/
		);
		await expect(
			reserve({ type: GORRA, option: 'completo', unitPrice: 5000, buyer })
		).rejects.toThrow(/gorra/);
		await expect(reserve({ option: 'gorra', unitPrice: 1, buyer })).rejects.toThrow(/gorra/);
	});

	it('la base rechaza un unit_price 0 fuera de "gorra"', async () => {
		await expect(
			t.db
				.prepare(
					`INSERT INTO orders (id, event_slug, ticket_type, quantity, unit_price, subtotal, total,
						buyer_name, buyer_email, created_at, updated_at, expires_at, payment_method)
					VALUES ('x', 'e', 'g', 1, 0, 0, 0, 'A', 'a@example.com', 0, 0, 0, 'gratis')`
				)
				.run()
		).rejects.toThrow(/CHECK/);
	});
});

describe('porcentaje del Fondo en la orden', () => {
	it('guarda el porcentaje con el que se calculó (y NULL a la gorra)', async () => {
		const withFondo = { id: 'general', price: 10000, fondo: 2000, capacity: 5 };
		const r = /** @type {any} */ (await reserve({ type: withFondo, fondoPercent: 20 }));
		expect(r.order).toMatchObject({ fondo_percent: 20, fondo_amount: 2000, total: 8000 });
		const g = /** @type {any} */ (
			await reserve({
				type: { id: 'g', price: 1, fondo: 0, capacity: 5, gorra: { min: 0, suggested: 1 } },
				option: 'gorra',
				unitPrice: 500,
				fondoPercent: 20
			})
		);
		expect(g.order.fondo_percent).toBeNull();
	});
});
