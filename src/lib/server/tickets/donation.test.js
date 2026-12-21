/**
 * «Donar al Fondo» (decisión 0071): la plata sale del evento y entra al Fondo una sola vez (sin la
 * comisión de MP), las entradas quedan anuladas, y desde la página de la entrada solo puede quien
 * compró. Personas y eventos inventados; D1 de miniflare.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { refundFromPanel } from '$lib/server/admin/refunds.js';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { computeAccount, emptyAccount, eventIncome } from '$lib/admin/reparto.js';
import { groupPeople, loadPeopleOrders } from '$lib/server/admin/people.js';
import { chargeStatement, getCharge } from './charges.js';
import { buyerDonation } from './donation.js';
import {
	applyPayment,
	checkIn,
	donateOrder,
	getOrder,
	getCounts,
	getTicketByToken,
	listOrders,
	reserveOrder
} from './orders.js';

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

const EVENT = 'fiesta-inventada';
const TYPE = { id: 'general', price: 10000, capacity: 2 };
const buyer = { name: 'Persona Inventada', pronouns: 'elle', email: 'p@example.com', dni: '' };
const FEE = 700;

/** Una compra pagada con MP, con la comisión que informó MP. @param {number} quantity */
async function paidOrder(quantity = 1) {
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug: EVENT,
			type: TYPE,
			quantity,
			buyer,
			holders: Array.from({ length: quantity }, (_, i) => ({ name: `Persona ${i}`, pronouns: '' }))
		})
	);
	const res = await applyPayment(t.db, {
		id: 777,
		status: 'approved',
		external_reference: r.order.id,
		transaction_amount: r.order.total,
		currency_id: 'ARS'
	});
	await t.db
		.prepare('UPDATE orders SET mp_fee_amount = ?2 WHERE id = ?1')
		.bind(r.order.id, FEE)
		.run();
	return { order: /** @type {any} */ (res.order), tickets: res.tickets };
}

describe('donar una compra al Fondo', () => {
	it('sale del evento, entra al Fondo sin la comisión y no cambia la ganancia', async () => {
		const { order, tickets } = await paidOrder(2);
		// Con una diferencia cobrada aparte (decisión 0062), que también se dona sin su comisión.
		await t.db
			.prepare('UPDATE orders SET charged_amount = 3000, charged_fee_amount = 100 WHERE id = ?1')
			.bind(order.id)
			.run();
		const paid = Number(order.total) + 3000;
		const fees = FEE + 100;
		const r = await donateOrder(t.db, {
			orderId: order.id,
			eventSlug: EVENT,
			by: 'admin',
			now: 77
		});
		expect(r.result).toBe('donated');
		expect(r.order).toMatchObject({
			status: 'refunded',
			donated_at: 77,
			donated_by: 'admin',
			donated_amount: paid - fees,
			refunded_at: null
		});
		// El QR ya no entra y el cupo vuelve.
		expect(
			(await checkIn(t.db, { token: tickets[0].token, eventSlug: EVENT, by: 'x' })).result
		).toBe('void');
		expect((await getCounts(t.db, EVENT)).get('general')).toMatchObject({
			sold: 0,
			revenue: 0,
			mpFee: 0,
			contribution: paid - fees
		});

		// Gastos y reparto: nada de ingresos; lo donado es del Fondo y quien cobró se lo pasa.
		const income = eventIncome(await listOrders(t.db, EVENT));
		expect(income).toMatchObject({
			presale: 0,
			tickets: 0,
			mpFee: fees,
			fondoContributed: paid - fees,
			donated: { orders: 1, amount: paid - fees },
			refunded: { orders: 0, amount: 0 }
		});
		const account = computeAccount(income, emptyAccount());
		expect(account.profit).toBe(computeAccount(eventIncome([]), emptyAccount()).profit);
		const fondo = account.parties.find((p) => p.id === 'fondo');
		expect(fondo?.balance).toBe(paid - fees);
		const holders = account.parties.filter((p) => p.held > 0 && p.id !== 'fondo');
		expect(holders.reduce((s, p) => s + p.held, 0)).toBe(paid - fees);

		// Personas: lo pagado cuenta en «Gastado»; no es una reembolsada.
		const [person] = groupPeople(await loadPeopleOrders(t.db), new Map());
		expect(person).toMatchObject({ spent: paid, refunded: 0 });

		// Un aviso repetido de MP no la vuelve a aprobar; donar otra vez no hace nada.
		await applyPayment(t.db, {
			id: 777,
			status: 'approved',
			external_reference: order.id,
			transaction_amount: Number(order.total),
			currency_id: 'ARS'
		});
		const again = await donateOrder(t.db, { orderId: order.id, eventSlug: EVENT, by: 'admin' });
		expect(again.result).toBe('already');
		expect(again.order).toMatchObject({ status: 'refunded', donated_amount: paid - fees });
	});

	it('anula en la misma tanda una diferencia sin pagar, como al reembolsar', async () => {
		const { order } = await paidOrder(1);
		const pending = '11111111-1111-4111-8111-111111111111';
		await chargeStatement(t.db, {
			id: pending,
			orderId: order.id,
			slug: EVENT,
			amount: 2000,
			by: 'admin',
			now: 50,
			when: '1 = 1'
		}).run();
		const r = await donateOrder(t.db, {
			orderId: order.id,
			eventSlug: EVENT,
			by: 'admin',
			now: 77
		});
		expect(r.result).toBe('donated');
		expect(await getCharge(t.db, pending)).toMatchObject({ status: 'cancelled', pay_url: null });
		// Lo pagado y donado no cambia: la diferencia sin pagar no suma.
		expect(r.order).toMatchObject({ donated_amount: Number(order.total) - FEE });
	});

	it('desde la entrada: solo quien compró, con el evento sin empezar y nadie adentro', async () => {
		const { tickets } = await paidOrder(1);
		const config = { start: '2099-01-02T20:00-03:00' };
		const now = Date.parse('2098-12-01T12:00:00Z');
		const ticket = /** @type {any} */ (await getTicketByToken(t.db, tickets[0].token));
		expect(buyerDonation(ticket, config, now)).toEqual({
			amount: ticket.order_total - FEE,
			quantity: 1,
			needsCookie: false
		});
		// Pasada a otra persona: es de quien la recibió.
		expect(buyerDonation({ ...ticket, holder_email: 'otra@example.com' }, config, now)).toBeNull();
		expect(buyerDonation({ ...ticket, order_passed: 1 }, config, now)).toBeNull();
		// Ya empezó, o alguien de la compra ya ingresó, o ya no está aprobada.
		expect(buyerDonation(ticket, config, Date.parse('2099-01-03T00:00:00Z'))).toBeNull();
		expect(buyerDonation({ ...ticket, order_checked_in: 1 }, config, now)).toBeNull();
		expect(buyerDonation({ ...ticket, order_status: 'refunded' }, config, now)).toBeNull();
		// Sin cargo: no hay nada que donar.
		expect(
			buyerDonation({ ...ticket, order_total: 0, order_payment_method: 'gratis' }, config, now)
		).toBeNull();
		// Varias entradas: además, la cookie de la compra (el link de una no alcanza).
		expect(buyerDonation({ ...ticket, order_quantity: 2 }, config, now)?.needsCookie).toBe(true);
	});

	it('quien compró no anula una entrada que ya le pasó a otra persona; une admin sí puede', async () => {
		const { order, tickets } = await paidOrder(2);
		await t.db
			.prepare('UPDATE tickets SET holder_email = ?2 WHERE id = ?1')
			.bind(tickets[1].id, 'otra@example.com')
			.run();
		const mine = /** @type {any} */ (await getTicketByToken(t.db, tickets[0].token));
		expect(mine.order_passed).toBe(1);
		const input = { orderId: order.id, eventSlug: EVENT };
		expect((await donateOrder(t.db, { ...input, by: null })).result).toBe('not-approved');
		expect((await getOrder(t.db, order.id))?.status).toBe('approved');
		expect((await donateOrder(t.db, { ...input, by: 'admin' })).result).toBe('donated');
	});

	it('«Reembolsar» sobre una donada no devuelve nada (ni la diferencia) y lo dice', async () => {
		const { order } = await paidOrder(1);
		await donateOrder(t.db, { orderId: order.id, eventSlug: EVENT, by: null });
		const donated = /** @type {any} */ (await getOrder(t.db, order.id));
		const gateway = async () => {
			throw new Error('no se le pide nada a MP');
		};
		const r = await refundFromPanel({ db: t.db, order: donated, by: 'admin', gateway });
		expect(r).toEqual({ result: 'donated', order: donated });
	});
});
