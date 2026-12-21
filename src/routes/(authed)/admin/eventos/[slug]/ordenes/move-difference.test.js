/**
 * «Pasar a otro evento…» con la diferencia (decisión 0062, orderMove.js): lo pagado contra lo que
 * costaría en el evento nuevo, «Devolver la diferencia» (reembolso parcial por Mercado Pago con
 * clave de idempotencia, o anotado para devolver a mano) o «No devolver», y los extras (los que el
 * evento nuevo tiene pasan; los demás entran en la diferencia). Mercado Pago simulado y datos
 * inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
	/** Lo reembolsado en el pago simulado y los pedidos de reembolso (clave → monto). */
	refunded: 0,
	refunds: /** @type {{ id: string, key: string, amount: number | undefined }[]} */ ([]),
	byKey: /** @type {Map<string, number>} */ (new Map()),
	failRefund: /** @type {'no' | 'reject' | 'lost'} */ ('no'),
	/** Algo que pasa entre el reembolso y la tanda (otra compra que ocupa el lugar). */
	onRefund: /** @type {null | (() => Promise<void>)} */ (null),
	capacityB: /** @type {number | null} */ (null),
	diffMails: /** @type {{ order: string, amount: number, key: string }[]} */ ([]),
	mails: /** @type {string[]} */ ([])
}));

vi.mock('$lib/server/tickets/events.js', async (importOriginal) => {
	/** @param {string} title @param {number} price @param {any[]} extras @param {number | null} [capacity] */
	const event = (title, price, extras, capacity = null) => ({
		title,
		types: [{ id: 'general', name: 'General', price, fondo: 0, capacity }],
		extras
	});
	const trago = { id: 'trago', name: 'Trago', price: 1000, capacity: null, perOrder: null };
	const remera = { id: 'remera', name: 'Remera', price: 5000, capacity: null, perOrder: null };
	return {
		.../** @type {any} */ (await importOriginal()),
		getEventTickets: async (/** @type {string} */ slug) =>
			({
				'fiesta-a': event('Fiesta A', 8000, [trago, remera]),
				'fiesta-b': event('Fiesta B', 5000, [trago], fake.capacityB),
				'fiesta-c': event('Fiesta C', 8000, []),
				'fiesta-d': event('Fiesta D', 9000, []),
				'fiesta-e': event('Fiesta E', 5000, [trago])
			})[slug] ?? null
	};
});
vi.mock('$lib/server/tickets/waitlistEngine.js', async (importOriginal) => ({
	.../** @type {any} */ (await importOriginal()),
	queueWaitlistAdvance: () => Promise.resolve('off')
}));
vi.mock('$lib/server/tickets/index.js', async (importOriginal) => ({
	.../** @type {any} */ (await importOriginal()),
	sendOrderEmailResult: async (/** @type {{ order: { event_slug: string } }} */ input) => {
		fake.mails.push(input.order.event_slug);
		return 'sent';
	},
	sendDifferenceRefundEmail: async (
		/** @type {{ order: { id: string }, amount: number, key: string }} */ input
	) => {
		fake.diffMails.push({ order: input.order.id, amount: input.amount, key: input.key });
		return true;
	},
	getGateway: async () => ({
		mock: true,
		getPayment: async () => ({
			id: 123,
			status: 'approved',
			transaction_amount_refunded: fake.refunded
		}),
		refundPayment: async (
			/** @type {string} */ id,
			/** @type {string} */ key,
			/** @type {number | undefined} */ amount
		) => {
			fake.refunds.push({ id, key, amount });
			if (fake.failRefund === 'reject') throw new Error('Mercado Pago POST → 400');
			// Como MP: la misma clave da el mismo reembolso, sin devolver de nuevo.
			if (!fake.byKey.has(key)) {
				fake.byKey.set(key, Number(amount));
				fake.refunded += Number(amount);
			}
			if (fake.onRefund) await fake.onRefund();
			if (fake.failRefund === 'lost') throw new Error('timeout');
			return { id: `r-${key}`, status: 'approved' };
		}
	})
}));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth.js';
import { listAudit } from '$lib/server/admin/audit.js';
import { editsByOrder } from '$lib/server/admin/orderEdits.js';
import {
	getOrder,
	issueTicketsStatements,
	listOrders,
	recordPaymentAmounts,
	reserveOrder
} from '$lib/server/tickets/orders.js';
import { extrasByOrder } from '$lib/server/tickets/extras.js';
import { eventIncome } from '$lib/admin/reparto.js';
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
	fake.refunded = 0;
	fake.refunds = [];
	fake.byKey = new Map();
	fake.failRefund = 'no';
	fake.onRefund = null;
	fake.capacityB = null;
	fake.diffMails = [];
	fake.mails = [];
});

const admin = { user: { id: ADMINS[0].id, login: ADMINS[0].login }, user_token: 'prueba' };

/**
 * Una compra aprobada de 2 entradas de Fiesta A ($ 8.000 c/u, $ 16.000), con sus entradas.
 * @param {{ method?: 'mercadopago' | 'transferencia', email?: string,
 *   extras?: { id: string, name: string, price: number, quantity: number, delivered?: number }[] }} [input]
 */
async function approvedOrder({
	method = 'mercadopago',
	email = 'persona@example.com',
	extras = []
} = {}) {
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug: 'fiesta-a',
			type: { id: 'general', price: 8000, capacity: null },
			quantity: 2,
			holders: [
				{ name: 'Persona 1', pronouns: 'elle' },
				{ name: 'Persona 2', pronouns: 'elle' }
			],
			buyer: { name: 'Persona 1', email, dni: '30111222' },
			method
		})
	);
	const id = r.order.id;
	await t.db
		.prepare(
			`UPDATE orders SET status = 'approved', mp_payment_id = ?2,
				extras_amount = ?3 WHERE id = ?1`
		)
		.bind(
			id,
			method === 'mercadopago' ? '123' : null,
			extras.reduce((s, e) => s + e.price * e.quantity, 0)
		)
		.run();
	for (const e of extras) {
		await t.db
			.prepare(
				`INSERT INTO order_extras (order_id, event_slug, extra_id, name, unit_price, quantity,
					delivered, created_at) VALUES (?1, 'fiesta-a', ?2, ?3, ?4, ?5, ?6, 1)`
			)
			.bind(id, e.id, e.name, e.price, e.quantity, e.delivered ?? 0)
			.run();
	}
	await t.db.batch(issueTicketsStatements(t.db, r.order));
	return /** @type {import('$lib/server/tickets/orders.js').Order} */ (await getOrder(t.db, id));
}

/**
 * @param {'move' | 'undoEdit'} name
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

/** @param {string} order @param {string} to @param {string} [from] */
const review = (order, to, from) => act('move', { order, to, type: 'general', tier: '' }, from);
/** @param {string} order @param {string} to @param {'refund' | 'none'} difference @param {string} [from] */
const move = (order, to, difference, from) =>
	act('move', { order, to, type: 'general', tier: '', confirm: '1', difference }, from);

/** @param {string} id */
const row = async (id) => /** @type {any} */ (await getOrder(t.db, id));

describe('pasar una compra con la diferencia', () => {
	it('más barato con Mercado Pago: muestra lo pagado y la diferencia, devuelve por la API, anota, avisa y no se deshace', async () => {
		const order = await approvedOrder();
		const r = await review(order.id, 'fiesta-b');
		expect(r.orderMove.preview).toMatchObject({
			paid: 16000,
			refunded: 0,
			before: 16000,
			after: 10000,
			diff: -6000,
			refund: 6000,
			refundVia: 'mercadopago',
			method: 'mercadopago'
		});
		expect(fake.refunds).toEqual([]);

		const done = await move(order.id, 'fiesta-b', 'refund');
		expect(done.orderMove.ok).toBe(true);
		expect(done.orderMove.message).toContain('Mercado Pago le devuelve $');
		expect(fake.refunds).toEqual([{ id: '123', key: `move-diff-${order.id}-0`, amount: 6000 }]);
		const moved = await row(order.id);
		expect(moved).toMatchObject({ event_slug: 'fiesta-b', total: 16000, refunded_amount: 6000 });
		expect(fake.diffMails).toEqual([
			{ order: order.id, amount: 6000, key: `move-diff-${order.id}-0` }
		]);
		expect(fake.mails).toEqual(['fiesta-b']);

		const [edit] = (await editsByOrder(t.db, 'fiesta-b')).get(order.id) ?? [];
		expect(edit.changes.find((c) => c.key === 'move.refund')).toMatchObject({
			label: 'Diferencia devuelta',
			after: expect.stringContaining('por Mercado Pago')
		});
		const audit = await listAudit(t.db);
		expect(audit[0].action).toBe('order.move');
		expect(JSON.stringify(audit[0])).toContain('refundedDifference');

		// No se deshace: la plata ya salió.
		const undo = await act('undoEdit', { order: order.id, edit: String(edit.id) }, 'fiesta-b');
		expect(undo.status).toBe(409);
		expect(undo.data.orderEdit.message).toContain('no se puede deshacer');
		expect((await row(order.id)).event_slug).toBe('fiesta-b');
	});

	it('más barato y «No devolver»: la plata queda como se pagó y se puede deshacer', async () => {
		const order = await approvedOrder();
		const done = await move(order.id, 'fiesta-b', 'none');
		expect(done.orderMove.ok).toBe(true);
		expect(fake.refunds).toEqual([]);
		expect(fake.diffMails).toEqual([]);
		expect((await row(order.id)).refunded_amount ?? 0).toBe(0);
		const [edit] = (await editsByOrder(t.db, 'fiesta-b')).get(order.id) ?? [];
		expect(edit.changes.some((c) => c.key === 'move.refund')).toBe(false);
		const undo = await act('undoEdit', { order: order.id, edit: String(edit.id) }, 'fiesta-b');
		expect(undo.orderEdit.ok).toBe(true);
		expect((await row(order.id)).event_slug).toBe('fiesta-a');
	});

	it('mismo precio o más caro: no hay nada para devolver', async () => {
		const order = await approvedOrder();
		expect((await review(order.id, 'fiesta-c')).orderMove.preview).toMatchObject({
			diff: 0,
			refund: 0,
			refundVia: null
		});
		expect((await review(order.id, 'fiesta-d')).orderMove.preview).toMatchObject({
			diff: 2000,
			refund: 0
		});
		const refused = await move(order.id, 'fiesta-d', 'refund');
		expect(refused.status).toBe(400);
		expect(refused.data.orderMove.message).toContain('No hay diferencia');
		expect((await row(order.id)).event_slug).toBe('fiesta-a');
		const same = await move(order.id, 'fiesta-c', 'refund');
		expect(same.status).toBe(400);
		// Más caro, «Pasar igual»: lo de siempre, sin cobrar nada.
		const dearer = await move(order.id, 'fiesta-d', 'none');
		expect(dearer.orderMove.ok).toBe(true);
		expect(await row(order.id)).toMatchObject({ event_slug: 'fiesta-d', total: 16000 });
		expect(fake.refunds).toEqual([]);
	});

	it('transferencia: no llama a Mercado Pago, anota lo que hay que devolver a mano', async () => {
		const order = await approvedOrder({ method: 'transferencia' });
		expect((await review(order.id, 'fiesta-b')).orderMove.preview).toMatchObject({
			refund: 6000,
			refundVia: 'manual',
			method: 'transferencia'
		});
		const done = await move(order.id, 'fiesta-b', 'refund');
		expect(done.orderMove.message).toContain('a mano');
		expect(fake.refunds).toEqual([]);
		expect(fake.diffMails).toEqual([]);
		expect((await row(order.id)).refunded_amount).toBe(6000);
		const [edit] = (await editsByOrder(t.db, 'fiesta-b')).get(order.id) ?? [];
		// A mano queda como algo que se debe, no como ya devuelto.
		expect(edit.changes.find((c) => c.key === 'move.refund')).toMatchObject({
			label: 'Diferencia para devolver a mano',
			after: expect.stringContaining('(transferencia)')
		});
	});

	it('si Mercado Pago no acepta, la compra no cambia', async () => {
		const order = await approvedOrder();
		fake.failRefund = 'reject';
		const r = await move(order.id, 'fiesta-b', 'refund');
		expect(r.status).toBe(502);
		expect(r.data.orderMove.message).toContain('no se cambió nada');
		const same = await row(order.id);
		expect(same).toMatchObject({ event_slug: 'fiesta-a', status: 'approved' });
		expect(same.refunded_amount ?? 0).toBe(0);
		expect((await editsByOrder(t.db, 'fiesta-a')).get(order.id) ?? []).toEqual([]);
		expect(fake.mails).toEqual([]);
		expect(await listAudit(t.db)).toEqual([]);
	});

	it('si la respuesta de MP se pierde pero el pago figura reembolsado, cuenta como hecho', async () => {
		const order = await approvedOrder();
		fake.failRefund = 'lost';
		const r = await move(order.id, 'fiesta-b', 'refund');
		expect(r.orderMove.ok).toBe(true);
		expect((await row(order.id)).refunded_amount).toBe(6000);
	});

	it('si el pase no sale después de devolver, queda anotado una vez y reintentar no devuelve de nuevo', async () => {
		const order = await approvedOrder();
		fake.capacityB = 2;
		// Entre el reembolso y la tanda, otra compra ocupa el cupo de Fiesta B.
		fake.onRefund = async () => {
			fake.onRefund = null;
			await t.db
				.prepare(
					`INSERT INTO orders (id, event_slug, ticket_type, quantity, unit_price, subtotal, total,
						payment_method, buyer_name, buyer_email, status, created_at, updated_at, expires_at)
					VALUES ('KV-OTRA', 'fiesta-b', 'general', 1, 5000, 5000, 5000, 'transferencia', 'Otra',
						'otra@example.com', 'approved', 1, 1, 1)`
				)
				.run();
		};
		const first = await move(order.id, 'fiesta-b', 'refund');
		expect(first.status).toBe(409);
		expect(first.data.orderMove.message).toContain('ya se devolvió por Mercado Pago');
		expect(await row(order.id)).toMatchObject({ event_slug: 'fiesta-a', refunded_amount: 6000 });
		const history = (await editsByOrder(t.db, 'fiesta-a')).get(order.id) ?? [];
		expect(history.map((e) => e.changes[0].key)).toEqual(['move.refund_only']);
		expect((await listAudit(t.db)).map((e) => e.action)).toEqual(['order.move_refund']);
		// Esa fila tampoco se deshace.
		const undo = await act('undoEdit', { order: order.id, edit: String(history[0].id) });
		expect(undo.status).toBe(409);

		// Se libera el lugar y se reintenta: no se pide de nuevo a MP ni se suma otra vez.
		await t.db.prepare("DELETE FROM orders WHERE id = 'KV-OTRA'").run();
		const again = await review(order.id, 'fiesta-b');
		expect(again.orderMove.preview).toMatchObject({
			refunded: 6000,
			refund: 6000,
			refundPending: 6000
		});
		const retry = await move(order.id, 'fiesta-b', 'refund');
		expect(retry.orderMove.ok).toBe(true);
		// Ya anotada: no se le vuelve a pedir a MP.
		expect(fake.refunds.map((x) => x.key)).toEqual([`move-diff-${order.id}-0`]);
		expect(fake.refunded).toBe(6000);
		expect(await row(order.id)).toMatchObject({ event_slug: 'fiesta-b', refunded_amount: 6000 });
		// Un pase nuevo usa otra clave.
		const { results } = await t.db
			.prepare('SELECT COUNT(*) AS n FROM order_edits WHERE order_id = ?1')
			.bind(order.id)
			.all();
		expect(results[0].n).toBe(2);
	});

	it('dos «Devolver» seguidos (doble click): el segundo no devuelve ni anota de nuevo', async () => {
		const order = await approvedOrder();
		expect((await move(order.id, 'fiesta-b', 'refund')).orderMove.ok).toBe(true);
		const second = await move(order.id, 'fiesta-b', 'refund');
		expect(second.status).toBe(400);
		expect(fake.refunds).toHaveLength(1);
		expect((await row(order.id)).refunded_amount).toBe(6000);
	});

	it('extras: el que el evento nuevo tiene pasa; el otro se queda y lo no entregado entra en la diferencia', async () => {
		const order = await approvedOrder({
			extras: [
				{ id: 'trago', name: 'Trago', price: 1000, quantity: 2, delivered: 1 },
				{ id: 'remera', name: 'Remera', price: 5000, quantity: 2, delivered: 1 }
			]
		});
		const r = await review(order.id, 'fiesta-b');
		expect(r.orderMove.preview).toMatchObject({
			paid: 28000,
			extras: [
				{ id: 'trago', quantity: 2, delivered: 1, travels: true },
				{ id: 'remera', quantity: 2, delivered: 1, travels: false }
			],
			extrasBack: 5000,
			diff: -11000,
			refund: 11000
		});
		const done = await move(order.id, 'fiesta-b', 'refund');
		expect(done.orderMove.ok).toBe(true);
		expect(done.orderMove.message).toContain('Un extra no pasó');
		expect(fake.refunds[0].amount).toBe(11000);
		const { results } = await t.db
			.prepare(
				'SELECT extra_id, event_slug, delivered FROM order_extras WHERE order_id = ?1 ORDER BY extra_id'
			)
			.bind(order.id)
			.all();
		expect(results).toEqual([
			{ extra_id: 'remera', event_slug: 'fiesta-a', delivered: 1 },
			{ extra_id: 'trago', event_slug: 'fiesta-b', delivered: 1 }
		]);
	});

	it('extras con «No devolver»: Deshacer vuelve los que pasaron', async () => {
		const order = await approvedOrder({
			extras: [{ id: 'trago', name: 'Trago', price: 1000, quantity: 1 }]
		});
		await move(order.id, 'fiesta-b', 'none');
		const [edit] = (await editsByOrder(t.db, 'fiesta-b')).get(order.id) ?? [];
		expect(edit.changes.find((c) => c.key === 'move.extra.trago')?.after).toBe('Fiesta B');
		const undo = await act('undoEdit', { order: order.id, edit: String(edit.id) }, 'fiesta-b');
		expect(undo.orderEdit.ok).toBe(true);
		const back = await t.db
			.prepare('SELECT event_slug FROM order_extras WHERE order_id = ?1')
			.bind(order.id)
			.first();
		expect(back?.event_slug).toBe('fiesta-a');
	});

	it('nunca devuelve más de lo que queda de la compra', async () => {
		const order = await approvedOrder();
		await t.db
			.prepare('UPDATE orders SET refunded_amount = 13000 WHERE id = ?1')
			.bind(order.id)
			.run();
		const r = await review(order.id, 'fiesta-b');
		expect(r.orderMove.preview).toMatchObject({
			paid: 16000,
			refunded: 13000,
			diff: -6000,
			refund: 3000
		});
		await move(order.id, 'fiesta-b', 'refund');
		expect(fake.refunds[0].amount).toBe(3000);
		expect((await row(order.id)).refunded_amount).toBe(16000);
	});

	it('con un código grande, nunca devuelve más de lo que se pagó por las entradas', async () => {
		const order = await approvedOrder();
		// $ 16.000 de lista con un código de $ 12.000: se pagaron $ 4.000. La diferencia de lista
		// con Fiesta B es $ 6.000, pero se devuelve lo pagado por las entradas, no más.
		await t.db
			.prepare(
				`UPDATE orders SET discount_code = 'PRUEBA', discount_amount = 12000, total = 4000
				WHERE id = ?1`
			)
			.bind(order.id)
			.run();
		const r = await review(order.id, 'fiesta-b');
		expect(r.orderMove.preview).toMatchObject({ paid: 4000, diff: -4000, refund: 4000 });
		await move(order.id, 'fiesta-b', 'refund');
		expect(fake.refunds[0].amount).toBe(4000);
		expect((await row(order.id)).refunded_amount).toBe(4000);
	});

	it('el aporte al Fondo y el recargo no se devuelven con la diferencia', async () => {
		const order = await approvedOrder();
		// Solidaria con código: lista $ 16.000 + aporte $ 1.600 − código $ 14.000 + recargo $ 100.
		await t.db
			.prepare(
				`UPDATE orders SET fondo_option = 'solidaria', fondo_contribution = 1600, subtotal = 17600,
					discount_code = 'PRUEBA', discount_amount = 14000, surcharge_amount = 100, total = 3700
				WHERE id = ?1`
			)
			.bind(order.id)
			.run();
		const r = await review(order.id, 'fiesta-b');
		// Por las entradas se pagaron $ 3.700 − $ 100 − $ 1.600 = $ 2.000.
		expect(r.orderMove.preview).toMatchObject({ diff: -2000, refund: 2000 });
	});

	it('si el aviso de MP del reembolso parcial llega antes que la tanda, no se cuenta dos veces', async () => {
		const order = await approvedOrder();
		// El webhook anota lo que MP tiene reembolsado mientras el pase todavía no se guardó.
		fake.onRefund = async () => {
			fake.onRefund = null;
			await recordPaymentAmounts(
				t.db,
				order.id,
				/** @type {any} */ ({
					id: '123',
					status: 'approved',
					transaction_amount_refunded: fake.refunded
				})
			);
		};
		const done = await move(order.id, 'fiesta-b', 'refund');
		expect(done.orderMove.ok).toBe(true);
		expect(await row(order.id)).toMatchObject({ event_slug: 'fiesta-b', refunded_amount: 6000 });
		// Y otro aviso después tampoco cambia nada.
		await recordPaymentAmounts(
			t.db,
			order.id,
			/** @type {any} */ ({
				id: '123',
				status: 'approved',
				transaction_amount_refunded: 6000
			})
		);
		expect((await row(order.id)).refunded_amount).toBe(6000);
	});

	it('si el aviso de MP llega antes y el pase no sale, lo devuelto se anota una sola vez', async () => {
		const order = await approvedOrder();
		fake.capacityB = 2;
		fake.onRefund = async () => {
			fake.onRefund = null;
			await recordPaymentAmounts(
				t.db,
				order.id,
				/** @type {any} */ ({
					id: '123',
					status: 'approved',
					transaction_amount_refunded: fake.refunded
				})
			);
			await t.db
				.prepare(
					`INSERT INTO orders (id, event_slug, ticket_type, quantity, unit_price, subtotal, total,
						payment_method, buyer_name, buyer_email, status, created_at, updated_at, expires_at)
					VALUES ('KV-OTRA', 'fiesta-b', 'general', 1, 5000, 5000, 5000, 'transferencia', 'Otra',
						'otra@example.com', 'approved', 1, 1, 1)`
				)
				.run();
		};
		const first = await move(order.id, 'fiesta-b', 'refund');
		expect(first.status).toBe(409);
		expect(await row(order.id)).toMatchObject({ event_slug: 'fiesta-a', refunded_amount: 6000 });
	});

	it('las cuentas: la plata (menos lo devuelto y con los extras que se quedan) va al evento nuevo', async () => {
		const order = await approvedOrder({
			method: 'transferencia',
			extras: [
				{ id: 'trago', name: 'Trago', price: 1000, quantity: 2, delivered: 1 },
				{ id: 'remera', name: 'Remera', price: 5000, quantity: 2, delivered: 1 }
			]
		});
		expect((await move(order.id, 'fiesta-b', 'refund')).orderMove.ok).toBe(true);
		const income = async (/** @type {string} */ slug) =>
			eventIncome(await listOrders(t.db, slug), await extrasByOrder(t.db, slug));
		const b = await income('fiesta-b');
		// $ 16.000 de entradas − $ 11.000 devueltos; $ 12.000 de extras (los dos, con la orden).
		expect(b).toMatchObject({ gross: 5000, presale: 5000, extras: 12000 });
		expect(b.partial).toEqual({ orders: 1, amount: 11000 });
		expect(b.extrasLines.map((x) => x.id).sort()).toEqual(['remera', 'trago']);
		const a = await income('fiesta-a');
		expect(a).toMatchObject({ gross: 0, extras: 0, extrasLines: [] });
	});

	it.each([
		['sin descuento', 0, 6000],
		// $ 16.000 de lista con un código de $ 12.000: se pagaron (y se devuelven) $ 4.000.
		['con un código', 12000, 4000]
	])(
		'pasarla de nuevo (%s): no devuelve otra vez y, si vuelve, cobra lo devuelto',
		async (_, code, back) => {
			const order = await approvedOrder();
			await t.db
				.prepare('UPDATE orders SET discount_amount = ?2, total = total - ?2 WHERE id = ?1')
				.bind(order.id, code)
				.run();
			expect((await move(order.id, 'fiesta-b', 'refund')).orderMove.ok).toBe(true);
			expect((await row(order.id)).refunded_amount).toBe(back);

			// Fiesta E cuesta lo mismo que Fiesta B: esa diferencia ya se devolvió.
			expect((await review(order.id, 'fiesta-e', 'fiesta-b')).orderMove.preview).toMatchObject({
				diff: 0,
				refund: 0,
				returned: back
			});
			expect((await move(order.id, 'fiesta-e', 'refund', 'fiesta-b')).status).toBe(400);
			expect((await move(order.id, 'fiesta-e', 'none', 'fiesta-b')).orderMove.ok).toBe(true);
			expect(fake.refunds).toHaveLength(1);
			// De vuelta en Fiesta A: falta justo lo que se le devolvió.
			expect((await review(order.id, 'fiesta-a', 'fiesta-e')).orderMove.preview).toMatchObject({
				diff: back,
				charge: back
			});
		}
	);

	it('un reembolso parcial hecho a mano en MP no cuenta como diferencia devuelta', async () => {
		const order = await approvedOrder();
		const byHand = (/** @type {number} */ amount) =>
			t.db
				.prepare('UPDATE orders SET refunded_amount = ?2 WHERE id = ?1')
				.bind(order.id, amount)
				.run();
		await byHand(1000);
		await move(order.id, 'fiesta-b', 'refund');
		expect((await row(order.id)).refunded_amount).toBe(7000);
		await byHand(9000);
		expect((await review(order.id, 'fiesta-a', 'fiesta-b')).orderMove.preview).toMatchObject({
			refunded: 9000,
			returned: 6000,
			charge: 6000
		});
	});

	it('un extra ya devuelto no se devuelve otra vez, salvo que se haya cobrado al volver', async () => {
		const order = await approvedOrder({
			extras: [{ id: 'remera', name: 'Remera', price: 5000, quantity: 1 }]
		});
		await move(order.id, 'fiesta-c', 'refund');
		expect(fake.refunds[0].amount).toBe(5000);
		// De vuelta en Fiesta A la remera se puede canjear: se ofrece cobrarla.
		expect((await review(order.id, 'fiesta-a', 'fiesta-c')).orderMove.preview.charge).toBe(5000);
		await move(order.id, 'fiesta-a', 'none', 'fiesta-c');
		// No se cobró: otra vez a Fiesta C, nada que devolver.
		expect((await review(order.id, 'fiesta-c')).orderMove.preview).toMatchObject({ diff: 0 });
		// Si se pagó esa diferencia (cobro aprobado), sí.
		await t.db
			.prepare('UPDATE orders SET charged_amount = 5000 WHERE id = ?1')
			.bind(order.id)
			.run();
		expect((await review(order.id, 'fiesta-c')).orderMove.preview).toMatchObject({
			diff: -5000,
			refund: 5000
		});
	});

	it('lo devuelto en un pase que no salió se cobra si después no pasa a uno más barato', async () => {
		const order = await approvedOrder();
		// Entre el reembolso y la tanda cambia el tramo: el pase no sale.
		fake.onRefund = async () => {
			await t.db.prepare("UPDATE orders SET ticket_tier = 'x' WHERE id = ?1").bind(order.id).run();
		};
		expect((await move(order.id, 'fiesta-b', 'refund')).status).toBe(409);
		expect((await row(order.id)).refunded_amount).toBe(6000);
		// Mismo precio y más caro: además, lo que ya se le devolvió.
		expect((await review(order.id, 'fiesta-c')).orderMove.preview.charge).toBe(6000);
		expect((await review(order.id, 'fiesta-d')).orderMove.preview.charge).toBe(8000);
		// Pasada sin cobrar, sigue contando para el pase siguiente.
		await move(order.id, 'fiesta-c', 'none');
		expect((await review(order.id, 'fiesta-b', 'fiesta-c')).orderMove.preview.diff).toBe(0);
	});
});
