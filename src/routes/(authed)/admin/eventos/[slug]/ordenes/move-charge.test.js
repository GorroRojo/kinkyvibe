/**
 * «Pasar a otro evento…» con «Cobrar la diferencia» (decisión 0061; orderMove.js y charges.js): la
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
	mails: /** @type {string[]} */ ([])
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
				'fiesta-d': event('Fiesta D', 9500)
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
		refundPayment: async () => ({ id: 'x' })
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
import { getOrder, issueTicketsStatements, reserveOrder } from '$lib/server/tickets/orders.js';
import {
	applyChargePayment,
	buildChargePreference,
	chargeIdFromReference,
	chargesByOrder,
	ensureChargeLink,
	getCharge
} from '$lib/server/tickets/charges.js';
import { actions } from './+page.server.js';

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
 * @param {'move' | 'undoEdit' | 'chargeLink'} name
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

	it('el pago aprobado la marca cobrada (una vez) y deja historial; nunca toca la orden', async () => {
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
		expect(await getOrder(t.db, order.id)).toEqual(before);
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
