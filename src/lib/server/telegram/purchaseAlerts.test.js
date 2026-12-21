import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { HOLD_MS, applyPayment, reserveOrder } from '$lib/server/tickets/orders.js';
import { sellAtDoor } from '$lib/server/tickets/door.js';
import {
	PURCHASE_FAILURES,
	doorReviewFailure,
	isPurchaseFailure,
	paymentReviewFailure,
	purchaseFailureText
} from './purchaseAlerts.js';

describe('paymentReviewFailure (cupo pasado y cobro doble)', () => {
	it('pago tardío aprobado y marcado late_payment: cupo_pasado', () => {
		expect(
			paymentReviewFailure({
				outcome: 'updated',
				newlyApproved: true,
				order: { needs_review: 'late_payment' }
			})
		).toBe('cupo_pasado');
	});

	it('otro pago aprobado para una orden ya pagada: cobro_doble', () => {
		expect(
			paymentReviewFailure({
				outcome: 'flagged',
				newlyApproved: false,
				order: { needs_review: 'duplicate_payment' }
			})
		).toBe('cobro_doble');
	});

	it('lo demás no avisa (aprobado normal, reintento del mismo pago, orden desconocida)', () => {
		expect(
			paymentReviewFailure({
				outcome: 'updated',
				newlyApproved: true,
				order: { needs_review: null }
			})
		).toBeNull();
		// La misma notificación otra vez: la orden sigue marcada, pero no es nueva.
		expect(
			paymentReviewFailure({
				outcome: 'unchanged',
				newlyApproved: false,
				order: { needs_review: 'late_payment' }
			})
		).toBeNull();
		expect(
			paymentReviewFailure({ outcome: 'unknown-order', newlyApproved: false, order: null })
		).toBeNull();
	});
});

describe('doorReviewFailure', () => {
	it('el cupo del tipo o el evento agotado: puerta_cupo', () => {
		expect(doorReviewFailure([{ kind: 'capacity' }])).toBe('puerta_cupo');
		expect(doorReviewFailure([{ kind: 'price' }, { kind: 'closed', reason: 'soldout' }])).toBe(
			'puerta_cupo'
		);
	});

	it('otros límites o ninguno: no avisa', () => {
		expect(doorReviewFailure([])).toBeNull();
		expect(doorReviewFailure(null)).toBeNull();
		expect(
			doorReviewFailure([
				{ kind: 'price' },
				{ kind: 'closed', reason: 'closed' },
				{ kind: 'no_door' }
			])
		).toBeNull();
	});
});

describe('textos de los avisos nuevos', () => {
	it.each(['cupo_pasado', 'cobro_doble', 'diferencia_de_mas', 'puerta_cupo', 'conciliacion'])(
		'%s es un código conocido y el aviso no lleva datos de quien compra',
		(code) => {
			expect(isPurchaseFailure(code)).toBe(true);
			const text = purchaseFailureText({
				code: /** @type {any} */ (code),
				reference: 'KV-1A2B3C4D',
				count: 2,
				since: Date.parse('2026-10-01T17:30:00Z')
			});
			expect(text).toContain(
				PURCHASE_FAILURES[/** @type {keyof typeof PURCHASE_FAILURES} */ (code)]
			);
			expect(text).toContain('KV-1A2B3C4D');
			expect(text).toContain(code);
			expect(text).toContain('14:30');
			expect(text).not.toMatch(/@|\$/);
		}
	);
});

describe('con la base: lo que devuelve applyPayment', () => {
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
	const TYPE = { id: 'general', name: 'General', price: 8000, fondo: 0, capacity: 1, gorra: null };
	const capacityOf = async () => 1;
	/** @param {string} orderId @param {number} id */
	const approved = (orderId, id) => ({
		id,
		status: 'approved',
		external_reference: orderId,
		transaction_amount: 8000,
		currency_id: 'ARS'
	});

	async function reserve() {
		const r = await reserveOrder(t.db, {
			eventSlug: EVENT,
			type: TYPE,
			quantity: 1,
			holders: [{ name: 'Persona Inventada', pronouns: '' }],
			buyer: { name: 'Persona Inventada', email: 'inventada@example.com', dni: '30000000' },
			now: NOW
		});
		if (!r.ok) throw new Error('sin cupo');
		return r.order;
	}

	it('reserva vencida, la puerta vendió el lugar y el pago llega tarde: cupo_pasado (una vez)', async () => {
		const order = await reserve();
		const later = NOW + HOLD_MS + 1;
		const sold = await sellAtDoor(t.db, {
			eventSlug: EVENT,
			type: TYPE,
			quantity: 1,
			holders: [{ name: 'Otra Persona', pronouns: '' }],
			buyer: { name: 'Otra Persona', email: '', dni: '' },
			method: 'efectivo',
			door: { on: true },
			by: 'admin-de-prueba',
			now: later
		});
		expect(sold.ok).toBe(true);
		const first = await applyPayment(t.db, approved(order.id, 601), { now: later + 1, capacityOf });
		expect(paymentReviewFailure(first)).toBe('cupo_pasado');
		// MP reintenta la misma notificación: no vuelve a avisar.
		const again = await applyPayment(t.db, approved(order.id, 601), { now: later + 2, capacityOf });
		expect(paymentReviewFailure(again)).toBeNull();
	});

	it('pago a tiempo: nada; segundo pago aprobado: cobro_doble', async () => {
		const order = await reserve();
		const first = await applyPayment(t.db, approved(order.id, 602), { now: NOW + 1, capacityOf });
		expect(paymentReviewFailure(first)).toBeNull();
		const second = await applyPayment(t.db, approved(order.id, 603), { now: NOW + 2, capacityOf });
		expect(paymentReviewFailure(second)).toBe('cobro_doble');
	});
});
