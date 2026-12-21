/**
 * Ventas › Órdenes, «Pasar a otro evento…» (orderMove.js, decisión 0060): una compra aprobada
 * pasa a otro evento sin tocar la plata, con el cupo controlado (o pasado con la clave), los
 * códigos regenerados solo si chocan, los ingresos borrados (y guardados en el historial), los
 * recordatorios limpios, la lista de espera del evento de antes empujada y «Deshacer» que vuelve.
 * Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
	capacity: /** @type {number | null} */ (10),
	waitlist: /** @type {string[]} */ ([]),
	mails: /** @type {string[]} */ ([])
}));

vi.mock('$lib/server/tickets/events.js', async (importOriginal) => ({
	.../** @type {any} */ (await importOriginal()),
	getEventTickets: async (/** @type {string} */ slug) => {
		if (slug === 'fiesta-a') {
			return {
				title: 'Fiesta A',
				types: [{ id: 'general', name: 'General', price: 5000, fondo: 0, capacity: 50 }]
			};
		}
		if (slug === 'fiesta-b') {
			return {
				title: 'Fiesta B',
				types: [
					{ id: 'general', name: 'General', price: 8000, fondo: 0, capacity: fake.capacity },
					{
						id: 'vip',
						name: 'VIP',
						price: 9000,
						fondo: 0,
						capacity: null,
						tiers: [
							{ id: 'pre1', name: 'Preventa 1', price: 3000, fondo: 0, quantity: 1, until: null },
							{ id: 'resto', name: 'Resto', price: 9000, fondo: 0, quantity: null, until: null }
						]
					}
				]
			};
		}
		return null;
	}
}));
vi.mock('$lib/server/tickets/waitlistEngine.js', async (importOriginal) => ({
	.../** @type {any} */ (await importOriginal()),
	queueWaitlistAdvance: (/** @type {{ eventSlug: string }} */ input) => {
		fake.waitlist.push(input.eventSlug);
		return Promise.resolve('off');
	}
}));
vi.mock('$lib/server/tickets/index.js', async (importOriginal) => ({
	.../** @type {any} */ (await importOriginal()),
	sendOrderEmailResult: async (/** @type {{ order: { event_slug: string } }} */ input) => {
		fake.mails.push(input.order.event_slug);
		return 'sent';
	}
}));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth.js';
import { listAudit } from '$lib/server/admin/audit.js';
import { editsByOrder } from '$lib/server/admin/orderEdits.js';
import {
	getOrder,
	getOrderTickets,
	issueTicketsStatements,
	reserveOrder
} from '$lib/server/tickets/orders.js';
import { passTicket } from '$lib/server/tickets/pass.js';
import { dateChangeRecipients } from '$lib/server/tickets/dateChange.js';
import { dueReminderOrders } from '$lib/server/tickets/reminders.js';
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
	fake.capacity = 10;
	fake.waitlist = [];
	fake.mails = [];
});

const admin = { user: { id: ADMINS[0].id, login: ADMINS[0].login }, user_token: 'prueba' };
const notAdmin = { user: { id: 1, login: 'persona-de-prueba' }, user_token: 'prueba' };

/**
 * Una compra aprobada con sus entradas emitidas.
 * @param {{ slug?: string, type?: string, quantity?: number, email?: string }} [input]
 */
async function approvedOrder({
	slug = 'fiesta-a',
	type = 'general',
	quantity = 2,
	email = 'persona@example.com'
} = {}) {
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug: slug,
			type: { id: type, price: 5000, capacity: null },
			quantity,
			holders: Array.from({ length: quantity }, (_, i) => ({
				name: `Persona ${i + 1}`,
				pronouns: 'elle'
			})),
			buyer: { name: 'Persona 1', email, dni: '30111222' },
			method: 'mercadopago'
		})
	);
	await t.db.prepare("UPDATE orders SET status = 'approved' WHERE id = ?1").bind(r.order.id).run();
	await t.db.batch(issueTicketsStatements(t.db, r.order));
	return /** @type {import('$lib/server/tickets/orders.js').Order} */ (
		await getOrder(t.db, r.order.id)
	);
}

/**
 * @param {'move' | 'undoEdit'} name
 * @param {Record<string, string>} fields
 * @param {any} [locals]
 * @param {string} [slug]
 */
async function act(name, fields, locals = admin, slug = 'fiesta-a') {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	/** @type {any} */
	const event = {
		params: { slug },
		locals,
		platform: t.platform,
		request: new Request('http://localhost/x', { method: 'POST', body }),
		url: new URL(`http://localhost/admin/eventos/${slug}/ordenes`),
		fetch: async () => new Response('{}', { status: 503 })
	};
	try {
		return /** @type {any} */ (await actions[name](event));
	} catch (e) {
		return { thrown: /** @type {any} */ (e).status };
	}
}

/** @param {string} order @param {Record<string, string>} [extra] */
const moveToB = (order, extra = {}) =>
	act('move', { order, to: 'fiesta-b', type: 'general', tier: '', confirm: '1', ...extra });

describe('pasar una compra a otro evento', () => {
	it('la confirmación muestra los dos precios, la diferencia y el cupo, sin cambiar nada', async () => {
		const order = await approvedOrder();
		const r = await act('move', { order: order.id, to: 'fiesta-b', type: 'general', tier: '' });
		expect(r.orderMove.ok).toBe(true);
		expect(r.orderMove.preview).toMatchObject({
			from: { title: 'Fiesta A', typeName: 'General', unit: 5000 },
			to: { title: 'Fiesta B', typeName: 'General', unit: 8000 },
			quantity: 2,
			paid: order.total,
			refunded: 0,
			extras: [],
			extrasBack: 0,
			refund: 0,
			refundVia: null,
			before: 10000,
			after: 16000,
			diff: 6000,
			capacity: { taken: 0, capacity: 10, tier: null },
			limits: [],
			key: ''
		});
		expect((await getOrder(t.db, order.id))?.event_slug).toBe('fiesta-a');
	});

	it('pasa la orden y sus entradas (mismo token), limpia recordatorios, deja historial, manda el mail y empuja la lista', async () => {
		const order = await approvedOrder();
		const [first, second] = await getOrderTickets(t.db, order.id);
		// Una entrada de Fiesta B ya usa el código de la primera: esa se cambia, la otra no.
		const other = await approvedOrder({ slug: 'fiesta-b', quantity: 1, email: 'otra@example.com' });
		const [otherTicket] = await getOrderTickets(t.db, other.id);
		await t.db
			.prepare('UPDATE tickets SET code = ?1 WHERE id = ?2')
			.bind(first.code, otherTicket.id)
			.run();
		await t.db
			.prepare("INSERT INTO reminder_sends (order_id, reminder_id, sent_at) VALUES (?1, 'h48', 1)")
			.bind(order.id)
			.run();
		await t.db
			.prepare('INSERT INTO date_change_sends (order_id, version, sent_at) VALUES (?1, 1, 1)')
			.bind(order.id)
			.run();

		const r = await moveToB(order.id);
		expect(r.orderMove).toMatchObject({ ok: true, order: order.id });
		expect(r.orderMove.href).toBe(`/admin/eventos/fiesta-b/ordenes#orden-${order.id}`);

		const moved = /** @type {any} */ (await getOrder(t.db, order.id));
		expect(moved).toMatchObject({
			event_slug: 'fiesta-b',
			ticket_type: 'general',
			ticket_tier: null,
			status: 'approved',
			total: order.total,
			unit_price: order.unit_price
		});
		const tickets = await getOrderTickets(t.db, order.id);
		expect(tickets.map((x) => x.event_slug)).toEqual(['fiesta-b', 'fiesta-b']);
		expect(tickets.map((x) => x.token)).toEqual([first.token, second.token]);
		expect(tickets[0].code).not.toBe(first.code);
		expect(tickets[0].code).toMatch(/^[A-Z0-9]{6}$/);
		expect(tickets[1].code).toBe(second.code);

		const left = await t.db
			.prepare(
				`SELECT (SELECT COUNT(*) FROM reminder_sends WHERE order_id = ?1) AS r,
				(SELECT COUNT(*) FROM date_change_sends WHERE order_id = ?1) AS d`
			)
			.bind(order.id)
			.first();
		expect(left).toEqual({ r: 0, d: 0 });

		const history = (await editsByOrder(t.db, 'fiesta-b')).get(order.id) ?? [];
		expect(history).toHaveLength(1);
		expect(history[0].changes.map((c) => [c.key, c.before, c.after])).toEqual([
			['move.event', 'Fiesta A', 'Fiesta B'],
			['move.type', 'General', 'General'],
			['move.code.1', first.code, tickets[0].code]
		]);
		expect(fake.mails).toEqual(['fiesta-b']);
		expect(fake.waitlist).toEqual(['fiesta-a']);
		const audit = await listAudit(t.db);
		expect(audit.map((e) => e.action)).toEqual(['order.move']);
		expect(audit[0].summary).toContain('de «Fiesta A» a «Fiesta B»');
	});

	it('una entrada que ya ingresó vuelve a poder entrar; el ingreso queda en el historial', async () => {
		const order = await approvedOrder({ quantity: 1 });
		const [ticket] = await getOrderTickets(t.db, order.id);
		await t.db
			.prepare(
				"UPDATE tickets SET checked_in_at = 1700000000000, checked_in_by = 'puerta' WHERE id = ?1"
			)
			.bind(ticket.id)
			.run();
		await t.db
			.prepare(
				`INSERT INTO ticket_part_checkins (ticket_id, part_slug, checked_in_at, checked_in_by)
				VALUES (?1, 'fiesta-a-parte-2', 1700000100000, 'puerta')`
			)
			.bind(ticket.id)
			.run();

		const r = await moveToB(order.id);
		expect(r.orderMove.ok).toBe(true);
		expect(r.orderMove.message).toContain('Se borraron 2 ingresos');
		const [after] = await getOrderTickets(t.db, order.id);
		expect(after.checked_in_at).toBeNull();
		expect(after.checked_in_by).toBeNull();
		const parts = await t.db
			.prepare('SELECT COUNT(*) AS n FROM ticket_part_checkins WHERE ticket_id = ?1')
			.bind(ticket.id)
			.first();
		expect(parts?.n).toBe(0);
		const [edit] = (await editsByOrder(t.db, 'fiesta-b')).get(order.id) ?? [];
		const keys = edit.changes.map((c) => c.key);
		expect(keys).toContain('move.checkin.1');
		expect(keys).toContain('move.part.1.fiesta-a-parte-2');
		expect(edit.changes.find((c) => c.key === 'move.checkin.1')?.before).toContain('puerta');

		// «Deshacer» la vuelve a Fiesta A con su ingreso y su ingreso a la parte.
		const undo = await act(
			'undoEdit',
			{ order: order.id, edit: String(edit.id) },
			admin,
			'fiesta-b'
		);
		expect(undo.orderEdit).toMatchObject({ ok: true, order: order.id });
		const [back] = await getOrderTickets(t.db, order.id);
		expect(back).toMatchObject({
			event_slug: 'fiesta-a',
			code: ticket.code,
			checked_in_at: 1700000000000,
			checked_in_by: 'puerta'
		});
		const partsBack = await t.db
			.prepare('SELECT part_slug FROM ticket_part_checkins WHERE ticket_id = ?1')
			.bind(ticket.id)
			.all();
		expect(partsBack.results.map((p) => p.part_slug)).toEqual(['fiesta-a-parte-2']);
		const history = (await editsByOrder(t.db, 'fiesta-a')).get(order.id) ?? [];
		expect(history).toHaveLength(2);
		expect(history[0].undoes).toBe(edit.id);
		expect(history[1].undone).toBe(true);
		// Un pase se deshace una sola vez.
		const again = await act('undoEdit', { order: order.id, edit: String(edit.id) });
		expect(again.status).toBe(409);
		expect(fake.waitlist).toEqual(['fiesta-a', 'fiesta-b']);
	});

	it('con una entrada pasada a otra persona: se mueve con su titular y deshacer no revive su código de antes', async () => {
		const NEW = { name: 'Persona Nueva', pronouns: 'elle', email: 'nueva@example.com' };
		/** @param {import('$lib/server/tickets/orders.js').Order} o */
		const pass = async (o) => {
			const r = await passTicket(t.db, {
				order: o,
				index: 0,
				values: NEW,
				fields: [],
				by: 'prueba'
			});
			if (!r.ok) throw new Error(r.message);
			return r.ticket;
		};

		// Pasada antes de mover: el mail, la versión y el token viajan con la entrada.
		const first = await approvedOrder({ quantity: 1 });
		const passed = await pass(first);
		expect((await moveToB(first.id)).orderMove.ok).toBe(true);
		const [moved] = await getOrderTickets(t.db, first.id);
		expect(moved).toMatchObject({
			event_slug: 'fiesta-b',
			token: passed.token,
			holder_email: 'nueva@example.com',
			link_version: 1
		});

		// Pasada después de mover: «Deshacer» vuelve a Fiesta A sin el código de la persona de antes.
		const second = await approvedOrder({ quantity: 1, email: 'otra@example.com' });
		const [before] = await getOrderTickets(t.db, second.id);
		expect((await moveToB(second.id)).orderMove.ok).toBe(true);
		const fresh = await pass(/** @type {any} */ (await getOrder(t.db, second.id)));
		expect(fresh.code).not.toBe(before.code);
		const [edit] = ((await editsByOrder(t.db, 'fiesta-b')).get(second.id) ?? []).filter(
			(e) => !e.passed
		);
		const undo = await act(
			'undoEdit',
			{ order: second.id, edit: String(edit.id) },
			admin,
			'fiesta-b'
		);
		expect(undo.orderEdit).toMatchObject({ ok: true });
		const [back] = await getOrderTickets(t.db, second.id);
		expect(back).toMatchObject({
			event_slug: 'fiesta-a',
			token: fresh.token,
			code: fresh.code,
			holder_email: 'nueva@example.com',
			link_version: 1
		});
		expect(back.code).not.toBe(before.code);
	});

	it('sin lugar en el tipo pide confirmar; con la clave pasa y queda anotado', async () => {
		fake.capacity = 2;
		await approvedOrder({ slug: 'fiesta-b', quantity: 1, email: 'otra@example.com' });
		const order = await approvedOrder();

		const first = await moveToB(order.id);
		expect(first.status).toBe(409);
		const preview = first.data.orderMove.preview;
		expect(preview.limits[0]).toMatchObject({ kind: 'capacity', capacity: 2, after: 3, over: 1 });
		expect((await getOrder(t.db, order.id))?.event_slug).toBe('fiesta-a');

		const ok = await moveToB(order.id, { override: preview.key });
		expect(ok.orderMove.ok).toBe(true);
		expect((await getOrder(t.db, order.id))?.event_slug).toBe('fiesta-b');
		const actions = (await listAudit(t.db)).map((e) => e.action).sort();
		expect(actions).toEqual(['order.move', 'tickets.override']);
	});

	it('con lugar en el tipo pero el tramo lleno, también pregunta', async () => {
		const order = await approvedOrder({ quantity: 2 });
		const r = await act('move', {
			order: order.id,
			to: 'fiesta-b',
			type: 'vip',
			tier: 'pre1',
			confirm: '1'
		});
		expect(r.status).toBe(409);
		expect(r.data.orderMove.preview.limits.map((/** @type {any} */ l) => l.kind)).toEqual(['tier']);
		const ok = await act('move', {
			order: order.id,
			to: 'fiesta-b',
			type: 'vip',
			tier: 'resto',
			confirm: '1'
		});
		expect(ok.orderMove.ok).toBe(true);
		expect(await getOrder(t.db, order.id)).toMatchObject({
			ticket_type: 'vip',
			ticket_tier: 'resto'
		});
	});

	it('no se puede con una cuenta cerrada, sin aprobar ni sin ser admin', async () => {
		// Con extras ahora sí se puede (decisión 0062): lo prueba move-difference.test.js.
		const closedCase = await approvedOrder({ email: 'cerrada@example.com' });
		await t.db
			.prepare(
				`INSERT INTO event_account_closings (event_slug, event_title, event_date, tickets, presale,
					door, fondo_net, other_income, income_total, venue, fees, other_expenses,
					expenses_total, caja, profit, snapshot, closed_at, closed_by)
				VALUES ('fiesta-b', 'Fiesta B', '2026-12-01', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '{}', 1, 'admin')`
			)
			.run();
		const closed = await moveToB(closedCase.id);
		expect(closed.status).toBe(409);
		expect(closed.data.orderMove.message).toContain('Gastos y reparto');
		expect((await getOrder(t.db, closedCase.id))?.event_slug).toBe('fiesta-a');

		const pending = /** @type {any} */ (
			await reserveOrder(t.db, {
				eventSlug: 'fiesta-a',
				type: { id: 'general', price: 5000, capacity: null },
				quantity: 1,
				holders: [{ name: 'Persona 1', pronouns: 'elle' }],
				buyer: { name: 'Persona 1', email: 'pendiente@example.com', dni: '30111222' },
				method: 'mercadopago'
			})
		).order;
		const notApproved = await moveToB(pending.id);
		expect(notApproved.status).toBe(409);
		expect(notApproved.data.orderMove.message).toContain('no está aprobada');

		const forbidden = await act(
			'move',
			{ order: closedCase.id, to: 'fiesta-b', type: 'general', tier: '', confirm: '1' },
			notAdmin
		);
		expect(forbidden).toEqual({ thrown: 403 });
		expect((await getOrder(t.db, closedCase.id))?.event_slug).toBe('fiesta-a');
		expect(fake.mails).toEqual([]);
	});

	it('al mismo evento o a un tipo que no existe, no', async () => {
		const order = await approvedOrder();
		const same = await act('move', {
			order: order.id,
			to: 'fiesta-a',
			type: 'general',
			confirm: '1'
		});
		expect(same.status).toBe(400);
		const noType = await act('move', {
			order: order.id,
			to: 'fiesta-b',
			type: 'nada',
			confirm: '1'
		});
		expect(noType.status).toBe(400);
		const noTier = await act('move', {
			order: order.id,
			to: 'fiesta-b',
			type: 'vip',
			confirm: '1'
		});
		expect(noTier.status).toBe(400);
	});

	it('para los mails del evento nuevo cuenta desde que se pasó, no desde que se compró', async () => {
		const order = await approvedOrder();
		const HOUR = 60 * 60 * 1000;
		const now = Date.now();
		await t.db
			.prepare('UPDATE orders SET created_at = ?2 WHERE id = ?1')
			.bind(order.id, now - 72 * HOUR)
			.run();
		expect((await moveToB(order.id)).orderMove.ok).toBe(true);
		/** A quiénes les toca lo que se cambió o venció a `at`. @param {number} at */
		const due = async (at) => ({
			change: (
				await dateChangeRecipients(t.db, { event_slug: 'fiesta-b', changed_at: at, version: 1 })
			).length,
			reminder: (
				await dueReminderOrders(t.db, {
					events: [{ slug: 'fiesta-b', start: at + 48 * HOUR, reminders: true, cancelled: false }],
					reminders: [{ kind: 'hours_before', hours: 48, enabled: true }],
					now: at + HOUR
				})
			).length
		});
		// De antes del pase: ya recibió las entradas con esa fecha. De después: como cualquiera.
		expect(await due(now - 24 * HOUR)).toEqual({ change: 0, reminder: 0 });
		expect(await due(now + 24 * HOUR)).toEqual({ change: 1, reminder: 1 });
	});
});
