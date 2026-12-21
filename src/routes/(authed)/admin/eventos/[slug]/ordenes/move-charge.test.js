/**
 * «Pasar a otro evento…» con «Cobrar la diferencia» (decisión 0062; orderMove.js y charges.js): la
 * compra pasa al evento más caro, queda un cobro pendiente con un link de pago de Mercado Pago por
 * exactamente la diferencia, le sale el mail con el link y, si se paga (webhook), queda cobrado en
 * el historial sin tocar la orden. Mercado Pago simulado y datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
	prefs: /** @type {{ key: string, pref: any }[]} */ ([]),
	failPref: false,
	chargeMails:
		/** @type {{ order: string, charge: string, url: string | null, resend?: number }[]} */ ([]),
	mails: /** @type {string[]} */ ([]),
	refunds: /** @type {{ payment: string, key: string }[]} */ ([]),
	failRefund: false
}));

vi.mock('$lib/server/tickets/events.js', async (importOriginal) => {
	/** @param {string} title @param {number} price */
	const event = (title, price) => ({
		title,
		types: [{ id: 'general', name: 'General', price, fondo: 0, capacity: null }],
		extras: []
	});
	return {
		.../** @type {any} */ (await importOriginal()),
		getEventTickets: async (/** @type {string} */ slug) =>
			({
				'fiesta-a': event('Fiesta A', 8000),
				'fiesta-b': event('Fiesta B', 5000),
				'fiesta-d': event('Fiesta D', 9500),
				'fiesta-e': event('Fiesta E', 11000)
			})[slug] ?? null
	};
});
vi.mock('$lib/server/tickets/waitlistEngine.js', async (importOriginal) => ({
	.../** @type {any} */ (await importOriginal()),
	queueWaitlistAdvance: () => Promise.resolve('off')
}));
vi.mock('$lib/server/tickets/index.js', async (importOriginal) => {
	/** @type {any} */
	const gateway = {
		mock: true,
		createPreference: async (/** @type {any} */ pref, /** @type {string} */ key) => {
			if (fake.failPref) throw new Error('Mercado Pago POST /checkout/preferences → 500');
			fake.prefs.push({ key, pref });
			return {
				id: `pref-${fake.prefs.length}`,
				init_point: `https://mp.example/pagar/${fake.prefs.length}`
			};
		},
		getPayment: async () => null,
		refundPayment: async (/** @type {string} */ payment, /** @type {string} */ key) => {
			if (fake.failRefund) throw new Error('Mercado Pago POST /v1/payments/x/refunds → 400');
			fake.refunds.push({ payment, key });
			return { id: 'x' };
		}
	};
	return {
		.../** @type {any} */ (await importOriginal()),
		getGateway: async () => gateway,
		sendOrderEmailResult: async (/** @type {{ order: { event_slug: string } }} */ input) => {
			fake.mails.push(input.order.event_slug);
			return 'sent';
		},
		sendDifferenceChargeEmail: async (/** @type {any} */ input) => {
			fake.chargeMails.push({
				order: input.order.id,
				charge: input.charge.id,
				url: input.charge.pay_url,
				resend: input.resend
			});
			return true;
		}
	};
});

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth.js';
import { listAudit } from '$lib/server/admin/audit.js';
import { editsByOrder } from '$lib/server/admin/orderEdits.js';
import {
	applyPayment,
	getOrder,
	issueTicketsStatements,
	reserveOrder
} from '$lib/server/tickets/orders.js';
import {
	applyChargePayment,
	buildChargePreference,
	chargeIdFromReference,
	chargesByOrder,
	ensureChargeLink,
	getCharge
} from '$lib/server/tickets/charges.js';
import { actions } from './+page.server.js';
import { REVENUE_SQL, MP_FEE_SQL } from '$lib/utils/salesGoal.js';
import { eventIncome } from '$lib/admin/reparto.js';
import { listOrders } from '$lib/server/tickets/orders.js';
import {
	countUninvoicedOrders,
	listInvoicedInMonth,
	listUninvoicedOrders,
	setChargeInvoiced
} from '$lib/server/admin/invoiced.js';
import { refundAllPreview } from '$lib/server/admin/refunds.js';
import { formatARS } from '$lib/utils/money.js';
import { chargeReviewDetail } from '$lib/utils/chargeReview.js';
import { eventOrderRows } from '$lib/server/admin/eventOrders.js';
import { orderForClaude } from '$lib/server/mcp/tools.js';
import * as ordersCsv from '../ordenes.csv/+server.js';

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
	fake.prefs = [];
	fake.failPref = false;
	fake.chargeMails = [];
	fake.mails = [];
	fake.refunds = [];
	fake.failRefund = false;
});

const admin = { user: { id: ADMINS[0].id, login: ADMINS[0].login }, user_token: 'prueba' };

/** Una compra aprobada de 2 entradas de Fiesta A ($ 8.000 c/u), por transferencia. */
async function approvedOrder() {
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug: 'fiesta-a',
			type: { id: 'general', price: 8000, capacity: null },
			quantity: 2,
			holders: [
				{ name: 'Persona 1', pronouns: 'elle' },
				{ name: 'Persona 2', pronouns: 'elle' }
			],
			buyer: { name: 'Persona 1', email: 'persona@example.com', dni: '30111222' },
			method: 'transferencia'
		})
	);
	await t.db.prepare("UPDATE orders SET status = 'approved' WHERE id = ?1").bind(r.order.id).run();
	await t.db.batch(issueTicketsStatements(t.db, r.order));
	return /** @type {import('$lib/server/tickets/orders.js').Order} */ (
		await getOrder(t.db, r.order.id)
	);
}

/**
 * @param {'move' | 'undoEdit' | 'chargeLink' | 'refund'} name
 * @param {Record<string, string>} fields
 * @param {string} [slug]
 */
async function act(name, fields, slug = 'fiesta-a') {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	/** @type {any} */
	const event = {
		params: { slug },
		locals: admin,
		platform: t.platform,
		request: new Request('http://localhost/x', { method: 'POST', body }),
		url: new URL(`http://localhost/admin/eventos/${slug}/ordenes`),
		fetch: async () => new Response('{}', { status: 503 })
	};
	return /** @type {any} */ (await actions[name](event));
}

/** @param {string} order @param {string} to @param {'charge' | 'none'} difference */
const move = (order, to, difference) =>
	act('move', { order, to, type: 'general', tier: '', confirm: '1', difference });

/** @param {string} orderId */
async function chargesOf(orderId) {
	const { results } = await t.db
		.prepare('SELECT * FROM order_charges WHERE order_id = ?1')
		.bind(orderId)
		.all();
	return /** @type {any[]} */ (results);
}

/** Un pago de MP (simulado) de un cobro. @param {string} id @param {number} amount */
const payment = (id, amount, status = 'approved', paymentId = 777) => ({
	id: paymentId,
	status,
	external_reference: `diferencia:${id}`,
	transaction_amount: amount,
	currency_id: 'ARS'
});

describe('cobrar la diferencia', () => {
	it('más caro: muestra la diferencia, pasa la compra, deja el cobro pendiente y manda el link', async () => {
		const order = await approvedOrder();
		const r = await act('move', { order: order.id, to: 'fiesta-d', type: 'general', tier: '' });
		expect(r.orderMove.preview).toMatchObject({ diff: 3000, charge: 3000, refund: 0 });

		const done = await move(order.id, 'fiesta-d', 'charge');
		expect(done.orderMove.ok).toBe(true);
		expect(done.orderMove.message).toContain('Le mandamos el link para pagar la diferencia');
		// La orden pasa con la plata como se pagó.
		expect(await getOrder(t.db, order.id)).toMatchObject({
			event_slug: 'fiesta-d',
			total: order.total,
			status: 'approved'
		});
		const [charge] = await chargesOf(order.id);
		expect(charge).toMatchObject({
			amount: 3000,
			status: 'pending',
			pay_url: 'https://mp.example/pagar/1',
			created_by: ADMINS[0].login
		});
		const [edit] = (await editsByOrder(t.db, 'fiesta-d')).get(order.id) ?? [];
		expect(charge.edit_id).toBe(edit.id);
		expect(edit.changes.find((c) => c.key === 'move.charge')?.after).toContain('$');
		// La preferencia: un ítem por exactamente la diferencia, atado al cobro.
		expect(fake.prefs).toHaveLength(1);
		expect(fake.prefs[0].pref).toMatchObject({
			external_reference: `diferencia:${charge.id}`,
			items: [{ quantity: 1, unit_price: 3000, currency_id: 'ARS' }]
		});
		expect(fake.prefs[0].key).toBe(`charge-${charge.id}-${charge.expires_at}`);
		expect(fake.chargeMails).toEqual([
			{ order: order.id, charge: charge.id, url: charge.pay_url, resend: undefined }
		]);
		expect(fake.mails).toEqual(['fiesta-d']);
		const audit = await listAudit(t.db);
		expect(JSON.stringify(audit[0])).toContain('chargedDifference');

		// No se deshace.
		const undo = await act('undoEdit', { order: order.id, edit: String(edit.id) }, 'fiesta-d');
		expect(undo.status).toBe(409);
		expect(undo.data.orderEdit.message).toContain('se cobra una diferencia');
		// La tarjeta lo muestra pendiente.
		expect((await chargesByOrder(t.db, 'fiesta-d')).get(order.id)?.[0].status).toBe('pending');
	});

	it('más barato: no hay nada para cobrar', async () => {
		const order = await approvedOrder();
		const r = await move(order.id, 'fiesta-b', 'charge');
		expect(r.status).toBe(400);
		expect(r.data.orderMove.message).toContain('No hay diferencia para cobrar');
		expect((await getOrder(t.db, order.id))?.event_slug).toBe('fiesta-a');
		expect(await chargesOf(order.id)).toEqual([]);
	});

	it('«Pasar igual, sin cobrar la diferencia»: sin cobro y se puede deshacer', async () => {
		const order = await approvedOrder();
		expect((await move(order.id, 'fiesta-d', 'none')).orderMove.ok).toBe(true);
		expect(await chargesOf(order.id)).toEqual([]);
		const [edit] = (await editsByOrder(t.db, 'fiesta-d')).get(order.id) ?? [];
		const undo = await act('undoEdit', { order: order.id, edit: String(edit.id) }, 'fiesta-d');
		expect(undo.orderEdit.ok).toBe(true);
	});

	it('si no se pudo crear el link, queda pendiente y «Reenviar link» lo crea y lo manda', async () => {
		const order = await approvedOrder();
		fake.failPref = true;
		const done = await move(order.id, 'fiesta-d', 'charge');
		expect(done.orderMove.ok).toBe(true);
		expect(done.orderMove.message).toContain('«Reenviar link»');
		const [charge] = await chargesOf(order.id);
		expect(charge).toMatchObject({ status: 'pending', pay_url: null });
		expect(fake.chargeMails).toEqual([]);

		fake.failPref = false;
		const again = await act('chargeLink', { order: order.id, charge: charge.id }, 'fiesta-d');
		expect(again.chargeLink.ok).toBe(true);
		expect((await getCharge(t.db, charge.id))?.pay_url).toBe('https://mp.example/pagar/1');
		expect(fake.chargeMails).toHaveLength(1);
		expect((await listAudit(t.db)).map((e) => e.action)).toContain('order.charge_link');
	});

	it('el pago aprobado la marca cobrada (una vez) y deja historial; de la orden solo suma lo cobrado', async () => {
		const order = await approvedOrder();
		await move(order.id, 'fiesta-d', 'charge');
		const [charge] = await chargesOf(order.id);
		const before = await getOrder(t.db, order.id);

		const wrong = await applyChargePayment(t.db, /** @type {any} */ (payment(charge.id, 2999)));
		expect(wrong.outcome).toBe('mismatch');
		expect((await getCharge(t.db, charge.id))?.status).toBe('pending');

		const paid = await applyChargePayment(t.db, /** @type {any} */ (payment(charge.id, 3000)));
		expect(paid).toMatchObject({ outcome: 'updated', newlyApproved: true });
		expect(await getCharge(t.db, charge.id)).toMatchObject({
			status: 'approved',
			mp_payment_id: '777'
		});
		const again = await applyChargePayment(t.db, /** @type {any} */ (payment(charge.id, 3000)));
		expect(again.outcome).toBe('unchanged');
		const history = (await editsByOrder(t.db, 'fiesta-d')).get(order.id) ?? [];
		expect(history.filter((e) => e.changes[0].key === 'move.charge_paid')).toHaveLength(1);
		// La compra no cambia: solo queda sumado lo cobrado aparte (y su comisión de MP, que este
		// pago de prueba no informa), para las cuentas (decisión 0062).
		expect(await getOrder(t.db, order.id)).toEqual({
			...before,
			charged_amount: 3000,
			charged_fee_amount: 0
		});
		// La fila de «cobrada» tampoco se deshace.
		const row = history.find((e) => e.changes[0].key === 'move.charge_paid');
		const undo = await act('undoEdit', { order: order.id, edit: String(row?.id) }, 'fiesta-d');
		expect(undo.status).toBe(409);
		// Ya cobrada, «Reenviar link» no manda nada.
		const resend = await act('chargeLink', { order: order.id, charge: charge.id }, 'fiesta-d');
		expect(resend.status).toBe(409);
	});

	it('un pago rechazado no la cobra; uno de otra referencia no se aplica', async () => {
		const order = await approvedOrder();
		await move(order.id, 'fiesta-d', 'charge');
		const [charge] = await chargesOf(order.id);
		const rejected = await applyChargePayment(
			t.db,
			/** @type {any} */ (payment(charge.id, 3000, 'rejected'))
		);
		expect(rejected.charge?.status).toBe('rejected');
		const unknown = await applyChargePayment(
			t.db,
			/** @type {any} */ (payment('00000000-0000-4000-8000-000000000000', 3000))
		);
		expect(unknown.outcome).toBe('unknown-charge');
		expect(chargeIdFromReference(order.id)).toBeNull();
		// Después se puede pagar igual.
		const paid = await applyChargePayment(
			t.db,
			/** @type {any} */ (payment(charge.id, 3000, 'approved', 778))
		);
		expect(paid.charge?.status).toBe('approved');
	});

	it('un link vencido se renueva con otro plazo y otra preferencia', async () => {
		const order = await approvedOrder();
		await move(order.id, 'fiesta-d', 'charge');
		const [charge] = await chargesOf(order.id);
		const later = charge.expires_at + 1;
		const renewed = await ensureChargeLink({
			db: t.db,
			charge,
			order: /** @type {any} */ (await getOrder(t.db, order.id)),
			eventTitle: 'Fiesta D',
			origin: 'http://localhost',
			gateway: /** @type {any} */ ({
				createPreference: async (/** @type {any} */ _p, /** @type {string} */ key) => {
					fake.prefs.push({ key, pref: _p });
					return { id: 'pref-nueva', init_point: 'https://mp.example/pagar/nuevo' };
				}
			}),
			now: later
		});
		expect(renewed).toMatchObject({ pay_url: 'https://mp.example/pagar/nuevo' });
		expect(renewed?.expires_at).toBeGreaterThan(later);
		expect(fake.prefs.at(-1)?.key).not.toBe(fake.prefs[0].key);
	});

	it('la preferencia vuelve a la página de la compra y vence con el cobro', () => {
		const pref = buildChargePreference({
			charge: { id: 'c1', amount: 1500, created_at: 0, expires_at: 1000 },
			order: { id: 'o1', buyer_email: 'persona@example.com', buyer_name: 'Persona' },
			eventTitle: 'Fiesta D',
			origin: 'https://kinkyvibe.example'
		});
		expect(pref.back_urls.success).toBe('https://kinkyvibe.example/entradas/o1/estado');
		expect(pref.items[0]).toMatchObject({ unit_price: 1500, quantity: 1 });
		expect(pref.expires).toBe(true);
	});
});

/**
 * Un pago aprobado con comisión y reembolso parcial (campos de `GET /v1/payments/{id}`).
 * @param {string} id @param {number} amount @param {{ fee?: number, refunded?: number, status?: string }} [o]
 */
const paidWith = (id, amount, { fee = 0, refunded = 0, status = 'approved' } = {}) => ({
	...payment(id, amount, status),
	fee_details: [{ type: 'mercadopago_fee', fee_payer: 'collector', amount: fee }],
	transaction_amount_refunded: refunded
});

/** Lo recaudado y la comisión de un evento, con las mismas expresiones que el panel. @param {string} slug */
async function totals(slug) {
	return /** @type {{ revenue: number, fee: number }} */ (
		await t.db
			.prepare(
				`SELECT COALESCE(SUM(${REVENUE_SQL}), 0) AS revenue, COALESCE(SUM(${MP_FEE_SQL}), 0) AS fee
				FROM orders WHERE status = 'approved' AND event_slug = ?1`
			)
			.bind(slug)
			.first()
	);
}

/** Una compra pasada a Fiesta D con la diferencia ($ 3.000) cobrada y pagada. */
async function paidCharge({ fee = 120, refunded = 0 } = {}) {
	const order = await approvedOrder();
	await move(order.id, 'fiesta-d', 'charge');
	const [charge] = await chargesOf(order.id);
	await applyChargePayment(t.db, /** @type {any} */ (paidWith(charge.id, 3000, { fee, refunded })));
	return { order, charge };
}

describe('las cuentas de una diferencia cobrada (decisión 0062)', () => {
	it('lo cobrado suma en «Recaudado», la comisión y Gastos y reparto del evento nuevo', async () => {
		const { order } = await paidCharge({ fee: 120 });
		const fresh = await getOrder(t.db, order.id);
		expect(fresh).toMatchObject({ charged_amount: 3000, charged_fee_amount: 120 });
		// La compra se pagó por transferencia ($ 16.000) y la diferencia por MP.
		expect(await totals('fiesta-d')).toEqual({ revenue: 16000 + 3000, fee: 120 });
		const income = eventIncome(await listOrders(t.db, 'fiesta-d'));
		expect(income.charged).toEqual({ orders: 1, amount: 3000 });
		expect(income.presale).toBe(16000 + 3000 - 120);
		expect(income.rows.find((r) => r.key === 'diferencia')).toMatchObject({
			amount: 3000,
			mpFee: 120
		});
		// El evento de antes no tiene nada de esa compra.
		expect(await totals('fiesta-a')).toEqual({ revenue: 0, fee: 0 });
	});

	it('un reembolso parcial en MP resta; el total o un contracargo lo sacan de las cuentas', async () => {
		const { order, charge } = await paidCharge({ fee: 120 });
		// Mismo pago, sigue aprobado, con $ 1.000 devueltos desde MP.
		const partial = await applyChargePayment(
			t.db,
			/** @type {any} */ (paidWith(charge.id, 3000, { fee: 120, refunded: 1000 }))
		);
		expect(partial.outcome).toBe('updated');
		expect(await getOrder(t.db, order.id)).toMatchObject({ charged_amount: 2000 });
		expect((await totals('fiesta-d')).revenue).toBe(16000 + 2000);
		// Otra vez lo mismo: no cambia nada.
		const again = await applyChargePayment(
			t.db,
			/** @type {any} */ (paidWith(charge.id, 3000, { fee: 120, refunded: 1000 }))
		);
		expect(again.outcome).toBe('unchanged');
		// Contracargo: deja de sumar (y su comisión también).
		await applyChargePayment(
			t.db,
			/** @type {any} */ (paidWith(charge.id, 3000, { fee: 120, status: 'charged_back' }))
		);
		expect((await getCharge(t.db, charge.id))?.status).toBe('refunded');
		expect(await getOrder(t.db, order.id)).toMatchObject({
			charged_amount: 0,
			charged_fee_amount: 0
		});
		expect(await totals('fiesta-d')).toEqual({ revenue: 16000, fee: 0 });
	});

	it('«Reembolsar…» también devuelve por MP la diferencia cobrada aparte', async () => {
		const { order, charge } = await paidCharge();
		const r = await act('refund', { order: order.id }, 'fiesta-d');
		expect(r.refund.ok).toBe(true);
		expect(r.refund.message).toContain(
			`También le devolvimos por Mercado Pago la diferencia que pagó aparte (${formatARS(3000)}).`
		);
		// La compra era por transferencia: solo el pago de la diferencia va a MP, con su clave.
		expect(fake.refunds).toEqual([{ payment: '777', key: `refund-charge-${charge.id}` }]);
		expect((await getCharge(t.db, charge.id))?.status).toBe('refunded');
		expect(await getOrder(t.db, order.id)).toMatchObject({ status: 'refunded', charged_amount: 0 });
	});

	it('si MP no devuelve la diferencia, lo dice y queda cobrada para hacerla a mano', async () => {
		const { order, charge } = await paidCharge();
		fake.failRefund = true;
		const r = await act('refund', { order: order.id }, 'fiesta-d');
		expect(r.refund.ok).toBe(false);
		expect(r.refund.message).toContain(
			`Mercado Pago no devolvió la diferencia que pagó aparte (${formatARS(3000)}): revisala en Mercado Pago y, si hace falta, devolvela a mano.`
		);
		expect((await getCharge(t.db, charge.id))?.status).toBe('approved');
	});

	it('reembolsar una compra con la diferencia sin pagar la anula', async () => {
		const order = await approvedOrder();
		await move(order.id, 'fiesta-d', 'charge');
		const [charge] = await chargesOf(order.id);
		const r = await act('refund', { order: order.id }, 'fiesta-d');
		expect(r.refund.message).toContain('La diferencia que faltaba pagar quedó anulada.');
		expect(fake.refunds).toEqual([]);
		expect((await getCharge(t.db, charge.id))?.status).toBe('cancelled');
		const resend = await act('chargeLink', { order: order.id, charge: charge.id }, 'fiesta-d');
		expect(resend.status).toBe(409);
	});

	it('«Reembolsar todas» muestra lo cobrado aparte de las que se devuelven a mano', async () => {
		const { order } = await paidCharge();
		const preview = await refundAllPreview(t.db, 'fiesta-d');
		expect(preview.manual).toEqual([
			expect.objectContaining({ id: order.id, total: 16000, charged: 3000 })
		]);
	});

	it('pasarla de nuevo con la diferencia sin pagar: la anula (la reemplaza la del pase nuevo)', async () => {
		const order = await approvedOrder();
		await move(order.id, 'fiesta-d', 'charge');
		const [charge] = await chargesOf(order.id);
		// De vuelta a Fiesta A: cuesta lo que pagó, y el link de los $ 3.000 ya no tiene que servir.
		const back = await act(
			'move',
			{ order: order.id, to: 'fiesta-a', type: 'general', tier: '' },
			'fiesta-d'
		);
		expect(back.orderMove.preview).toMatchObject({ paid: 16000, owed: 3000, diff: 0, refund: 0 });
		const done = await act(
			'move',
			{ order: order.id, to: 'fiesta-a', type: 'general', tier: '', confirm: '1' },
			'fiesta-d'
		);
		expect(done.orderMove.ok).toBe(true);
		expect((await getCharge(t.db, charge.id))?.status).toBe('cancelled');
		const history = (await editsByOrder(t.db, 'fiesta-a')).get(order.id) ?? [];
		const row = history.find((e) => e.changes.some((c) => c.key === 'move.charge_cancelled'));
		expect(row).toBeTruthy();
		const undo = await act('undoEdit', { order: order.id, edit: String(row?.id) }, 'fiesta-a');
		expect(undo.status).toBe(409);
		// A Fiesta B ($ 5.000 c/u) desde Fiesta D con el cobro pendiente: − $ 6.000 (contra lo pagado).
		const order2 = await approvedOrder();
		await move(order2.id, 'fiesta-d', 'charge');
		const cheaper = await act(
			'move',
			{ order: order2.id, to: 'fiesta-b', type: 'general', tier: '' },
			'fiesta-d'
		);
		expect(cheaper.orderMove.preview).toMatchObject({ owed: 3000, diff: -6000, refund: 6000 });
	});

	it('pasarla de nuevo con la diferencia ya pagada: lo pagado la incluye', async () => {
		const { order } = await paidCharge();
		const back = await act(
			'move',
			{ order: order.id, to: 'fiesta-a', type: 'general', tier: '' },
			'fiesta-d'
		);
		expect(back.orderMove.preview).toMatchObject({
			paid: 19000,
			owed: 0,
			diff: -3000,
			refund: 3000
		});
		// Y a uno más caro todavía ($ 11.000 c/u): se cobra solo lo que falta.
		const more = await act(
			'move',
			{ order: order.id, to: 'fiesta-e', type: 'general', tier: '' },
			'fiesta-d'
		);
		expect(more.orderMove.preview).toMatchObject({ paid: 19000, diff: 3000, charge: 3000 });
	});

	it('Compras para facturar: la diferencia es otra fila, con su propia casilla', async () => {
		const { order, charge } = await paidCharge();
		await t.db.prepare('UPDATE orders SET invoiced_at = 1 WHERE id = ?1').bind(order.id).run();
		const pending = await listUninvoicedOrders(t.db);
		expect(pending).toEqual([
			expect.objectContaining({ id: order.id, chargeId: charge.id, total: 3000 })
		]);
		expect(await countUninvoicedOrders(t.db)).toBe(1);
		const r = await setChargeInvoiced(t.db, charge.id, true, 'admin');
		expect(r.result).toBe('done');
		expect(await countUninvoicedOrders(t.db)).toBe(0);
		const month = pending[0].month;
		expect((await listInvoicedInMonth(t.db, month)).map((o) => o.key)).toContain(
			`diferencia-${charge.id}`
		);
		expect((await setChargeInvoiced(t.db, charge.id, true, 'admin')).result).toBe('already');
		// Una pendiente no es para facturar.
		const other = await approvedOrder();
		await move(other.id, 'fiesta-d', 'charge');
		const [unpaid] = await chargesOf(other.id);
		expect((await setChargeInvoiced(t.db, unpaid.id, true, 'admin')).result).toBe('not_eligible');
	});

	it('el CSV de órdenes y el conector muestran lo cobrado aparte', async () => {
		const { order } = await paidCharge({ fee: 120 });
		/** @type {any} */
		const event = {
			params: { slug: 'fiesta-d' },
			locals: admin,
			platform: t.platform,
			url: new URL('http://localhost/admin/eventos/fiesta-d/ordenes.csv')
		};
		const csv = await (await ordersCsv.GET(event)).text();
		const [head, first] = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
		const cols = head.split(/[,;]/);
		const cells = first.split(/[,;]/);
		expect(cells[cols.indexOf('diferencia_cobrada')]).toBe('3000');
		expect(cells[cols.indexOf('comision_mp_diferencia')]).toBe('120');
		const { rows } = await eventOrderRows(
			t.db,
			'fiesta-d',
			/** @type {any} */ ({ title: 'Fiesta D', types: [{ id: 'general', name: 'General' }] }),
			Date.now()
		);
		const row = rows.find((r) => r.id === order.id);
		expect(row && orderForClaude(row).diferencia_cobrada).toBe(3000);
	});
});

describe('pagos de más de una diferencia: no se devuelven solos, quedan para revisar', () => {
	/** @param {string} id @param {number} paymentId @param {string} [status] */
	const pay = (id, paymentId, status = 'approved') =>
		applyChargePayment(t.db, /** @type {any} */ (payment(id, 3000, status, paymentId)));

	it('el link de un cobro anulado se paga igual: se cuenta una vez y se marca', async () => {
		const order = await approvedOrder();
		await move(order.id, 'fiesta-d', 'charge');
		const [old] = await chargesOf(order.id);
		await act(
			'move',
			{
				order: order.id,
				to: 'fiesta-e',
				type: 'general',
				tier: '',
				confirm: '1',
				difference: 'charge'
			},
			'fiesta-d'
		);
		expect((await getCharge(t.db, old.id))?.status).toBe('cancelled');

		expect(await pay(old.id, 777)).toMatchObject({ outcome: 'updated', extra: true });
		expect(await getOrder(t.db, order.id)).toMatchObject({
			charged_amount: 3000,
			needs_review: 'duplicate_payment',
			review_detail: chargeReviewDetail(3000, '777')
		});
		// El mismo aviso otra vez no cambia ni avisa nada; devuelto en MP, deja de sumar.
		expect(await pay(old.id, 777)).toMatchObject({ outcome: 'unchanged', extra: false });
		expect(fake.refunds).toEqual([]);
		await pay(old.id, 777, 'refunded');
		expect((await getOrder(t.db, order.id))?.charged_amount).toBe(0);
	});

	it('el mismo link pagado dos veces: el segundo pago no suma y se marca', async () => {
		const { order, charge } = await paidCharge();
		expect(await pay(charge.id, 778)).toMatchObject({ outcome: 'flagged', extra: true });
		expect(await getOrder(t.db, order.id)).toMatchObject({
			charged_amount: 3000,
			needs_review: 'duplicate_payment',
			review_detail: chargeReviewDetail(3000, '778')
		});
		expect(await pay(charge.id, 778)).toMatchObject({ outcome: 'unchanged', extra: false });
		expect((await getCharge(t.db, charge.id))?.mp_payment_id).toBe('777');
	});

	it('la compra reembolsada desde MP: el webhook anula el cobro pendiente y, si se paga igual, se marca', async () => {
		const order = await approvedOrder();
		await t.db
			.prepare(
				"UPDATE orders SET payment_method = 'mercadopago', mp_payment_id = '555' WHERE id = ?1"
			)
			.bind(order.id)
			.run();
		await move(order.id, 'fiesta-d', 'charge');
		const [charge] = await chargesOf(order.id);
		await applyPayment(
			t.db,
			/** @type {any} */ ({
				id: 555,
				status: 'refunded',
				external_reference: order.id,
				transaction_amount: order.total,
				currency_id: 'ARS'
			})
		);
		expect((await getCharge(t.db, charge.id))?.status).toBe('cancelled');
		const resend = await act('chargeLink', { order: order.id, charge: charge.id }, 'fiesta-d');
		expect(resend.status).toBe(409);

		expect((await pay(charge.id, 777)).extra).toBe(true);
		expect((await getOrder(t.db, order.id))?.needs_review).toBe('duplicate_payment');
	});
});
