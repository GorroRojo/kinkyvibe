/**
 * Lo que queda por devolver de una orden en «Reembolsar todas» (refunds.js): lo que se pagó
 * entero, entradas **y extras** (`orderPaid`), menos el reembolso parcial ya hecho en MP. MP
 * devuelve el pago completo (entradas y extras), así que el resumen tiene que decir eso, y lo que
 * se devuelve a mano también. D1 de miniflare; órdenes inventadas.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDB, resetDB } from '../db/testing.js';
import { insertOrder } from './testRows.js';
import { refundAllBatch, refundAllPreview } from './refunds.js';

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

const SLUG = 'evento-de-prueba';

/**
 * Le pone extras pagados (y, si hace falta, un código que deja las entradas en $ 0, la mezcla de
 * «código 100 % + extras» que sigue cobrándose), el canal, el número de pago y el reembolso parcial.
 * @param {string} id
 * @param {{ extras?: number, freeTickets?: boolean, channel?: string, paymentId?: string | null,
 *   refunded?: number | null, method?: string }} o
 */
async function setMoney(
	id,
	{ extras = 0, freeTickets = false, channel, paymentId, refunded, method }
) {
	await t.db
		.prepare(
			`UPDATE orders SET extras_amount = ?2,
				discount_code = CASE WHEN ?3 THEN 'GRATIS' ELSE discount_code END,
				discount_amount = CASE WHEN ?3 THEN subtotal ELSE discount_amount END,
				total = CASE WHEN ?3 THEN surcharge_amount ELSE total END,
				channel = COALESCE(?4, channel), mp_payment_id = ?5, refunded_amount = ?6,
				payment_method = COALESCE(?7, payment_method)
			WHERE id = ?1`
		)
		.bind(
			id,
			extras,
			freeTickets ? 1 : 0,
			channel ?? null,
			paymentId ?? null,
			refunded ?? null,
			method ?? null
		)
		.run();
}

describe('lo que queda por devolver incluye los extras', () => {
	it('el resumen de «Reembolsar todas» suma los extras de MP y de lo que va a mano', async () => {
		const mp = await insertOrder(t.db, { slug: SLUG, method: 'mercadopago', unitPrice: 10000 });
		await setMoney(mp, { extras: 4000, paymentId: '111' });
		// Reembolso parcial de $ 1.000 hecho en MP: quedan 10.000 + 4.000 − 1.000.
		const partial = await insertOrder(t.db, {
			slug: SLUG,
			method: 'mercadopago',
			unitPrice: 10000
		});
		await setMoney(partial, { extras: 4000, paymentId: '222', refunded: 1000 });
		const door = await insertOrder(t.db, { slug: SLUG, method: 'transferencia', unitPrice: 8000 });
		await setMoney(door, { extras: 3000, channel: 'puerta', method: 'efectivo' });

		const preview = await refundAllPreview(t.db, SLUG);
		expect(preview.mp).toEqual({ count: 2, total: 14000 + 13000 });
		expect(preview.manual.map((m) => m.total)).toEqual([11000]);
		expect(preview.free).toBe(0);
	});

	it('con una diferencia cobrada aparte, el resumen suma los extras y la diferencia', async () => {
		const mp = await insertOrder(t.db, { slug: SLUG, method: 'mercadopago', unitPrice: 10000 });
		await setMoney(mp, { extras: 4000, paymentId: '444', refunded: 1000 });
		const manual = await insertOrder(t.db, {
			slug: SLUG,
			method: 'transferencia',
			unitPrice: 8000
		});
		await setMoney(manual, { extras: 3000 });
		for (const [id, amount] of [
			[mp, 2000],
			[manual, 1500]
		]) {
			await t.db
				.prepare('UPDATE orders SET charged_amount = ?2 WHERE id = ?1')
				.bind(id, amount)
				.run();
		}

		const preview = await refundAllPreview(t.db, SLUG);
		expect(preview.mp).toEqual({ count: 1, total: 10000 + 4000 - 1000 + 2000 });
		expect(preview.manual.map((m) => [m.id, m.total, m.charged])).toEqual([[manual, 11000, 1500]]);
	});

	it('una compra con las entradas en $ 0 y extras pagados se devuelve, no es «sin cargo»', async () => {
		const mp = await insertOrder(t.db, { slug: SLUG, method: 'mercadopago' });
		await setMoney(mp, { extras: 5000, freeTickets: true, paymentId: '333' });
		const manual = await insertOrder(t.db, { slug: SLUG, method: 'transferencia' });
		await setMoney(manual, {
			extras: 2000,
			freeTickets: true,
			channel: 'manual',
			method: 'efectivo'
		});

		const preview = await refundAllPreview(t.db, SLUG);
		expect(preview.mp).toEqual({ count: 1, total: 5000 });
		expect(preview.manual.map((m) => [m.id, m.total])).toEqual([[manual, 2000]]);
		expect(preview.free).toBe(0);

		/** @type {string[]} */
		const asked = [];
		const gw = /** @type {any} */ ({
			refundPayment: async (/** @type {string} */ paymentId) => {
				asked.push(paymentId);
				return { id: 'r', status: 'approved' };
			}
		});
		const batch = await refundAllBatch({
			db: t.db,
			eventSlug: SLUG,
			by: 'admin-inventade',
			gateway: async () => gw
		});
		expect(asked).toEqual(['333']);
		expect(batch.results.map((r) => [r.id, r.total, r.result])).toEqual([[mp, 5000, 'refunded']]);
	});
});
