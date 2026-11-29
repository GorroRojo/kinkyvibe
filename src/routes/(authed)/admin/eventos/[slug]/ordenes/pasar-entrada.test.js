/**
 * Órdenes → «Pasar la entrada» (acción `pass` de eventActions.js, $lib/server/tickets/pass.js):
 * solo admins; la entrada queda a nombre de la persona nueva con token y código nuevos (el QR de
 * antes deja de andar), se borran las respuestas de esa entrada, el link del formulario de antes
 * deja de andar y el nuevo sí, le sale el mail en el momento (con el link a las preguntas y al
 * formulario), queda en el historial sin «Deshacer» y en Actividad sin el nombre ni el mail, y
 * quien compró deja de recibir esa entrada en sus mails. D1 de miniflare; datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

vi.mock('$lib/server/tickets/events.js', async (importOriginal) => {
	const actual = /** @type {any} */ (await importOriginal());
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	const meta = {
		title: 'Evento de prueba',
		start: '2099-11-14T22:00:00-03:00',
		status: 'abierto',
		location: 'Calle Falsa 123',
		payment_methods: ['mercadopago'],
		tickets: [{ id: 'general', name: 'General', price: 10000, capacity: 50 }]
	};
	return {
		...actual,
		isValidEventSlug: () => true,
		isTestEventSlug: () => false,
		getEventMeta: async () => meta,
		getEventTickets: async (/** @type {string} */ _slug, /** @type {any} */ opts) =>
			parseTicketConfig(meta, opts)
	};
});
const env = vi.hoisted(() => ({
	/** @type {Record<string, string>} */ value: { RESEND_API_KEY: 're_inventada' }
}));
vi.mock('$env/dynamic/private', () => ({ env: env.value }));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth.js';
import { listAudit } from '$lib/server/admin/audit.js';
import { editsByOrder } from '$lib/server/admin/orderEdits.js';
import { clearFlagCache } from '$lib/server/flags.js';
import { checkInvite } from '$lib/server/formularios/public.js';
import { inviteToken } from '$lib/server/formularios/invite.js';
import { getForm } from '$lib/server/formularios/store.js';
import { sendOrderEmailResult } from '$lib/server/tickets/index.js';
import {
	applyPayment,
	getOrder,
	getOrderTickets,
	getTicketByToken,
	reserveOrder
} from '$lib/server/tickets/orders.js';
import { answersByOrder, createField } from '$lib/server/tickets/signupFields.js';
import { actions } from './+page.server.js';

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});

const SLUG = 'evento-de-prueba';
const admin = { user: { id: ADMINS[0].id, login: ADMINS[0].login }, user_token: 'prueba' };
const notAdmin = { user: { id: 1, login: 'persona-de-prueba' }, user_token: 'prueba' };
const NEW = { name: 'Persona Nueva', pronouns: 'elle', email: 'nueva@ejemplo.com' };

let TEXT = 0;
let CHOICE = 0;
/** Lo que se le manda a Resend (el cuerpo de cada pedido). */
/** @type {any[]} */
let sent = [];
const fetch = /** @type {any} */ (
	async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
		sent.push(JSON.parse(String(init.body)));
		return new Response('{"id":"x"}');
	}
);

beforeEach(async () => {
	await resetDB(t.db);
	sent = [];
	delete env.value.FORMULARIOS_ENABLED;
	clearFlagCache();
	for (const level of /** @type {const} */ (['log', 'warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
	const by = { by: 'prueba' };
	/** @param {any} f */
	const make = async (f) => {
		const r = await createField(t.db, SLUG, { required: false, options: [], ...f }, by);
		if (!r.ok) throw new Error(r.message);
		return r.id;
	};
	TEXT = await make({ label: '¿Alguna alergia?', kind: 'text' });
	CHOICE = await make({
		label: '¿Qué comida?',
		kind: 'choice',
		options: ['Vegana', 'Carnívora'],
		perTicket: true
	});
});

/** Una compra aprobada de 2 entradas, con respuestas. */
async function order() {
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug: SLUG,
			type: { id: 'general', price: 10000, capacity: 50 },
			quantity: 2,
			holders: [
				{ name: 'Persona Demo', pronouns: 'elle' },
				{ name: 'Otra Persone', pronouns: 'ella' }
			],
			buyer: {
				name: 'Persona Demo',
				pronouns: 'elle',
				email: 'persona@ejemplo.com',
				dni: '30111222'
			},
			answers: [
				{ id: TEXT, label: '¿Alguna alergia?', value: 'Maní' },
				{ id: CHOICE, label: '¿Qué comida?', value: 'Vegana', ticket: 1 },
				{ id: CHOICE, label: '¿Qué comida?', value: 'Carnívora', ticket: 2 }
			]
		})
	);
	await applyPayment(t.db, {
		id: 123,
		status: 'approved',
		external_reference: r.order.id,
		transaction_amount: 20000,
		currency_id: 'ARS'
	});
	return /** @type {import('$lib/server/tickets/orders.js').Order} */ (
		await getOrder(t.db, r.order.id)
	);
}

/**
 * Llama a la acción como SvelteKit; si tira (redirect / error), devuelve `{ thrown }`.
 * @param {string} name
 * @param {Record<string, string>} fields
 * @param {{ locals?: any }} [o]
 */
async function act(name, fields, { locals = admin } = {}) {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	/** @type {any} */
	const event = {
		params: { slug: SLUG },
		platform: t.platform,
		locals,
		request: new Request('http://localhost/x', { method: 'POST', body }),
		url: new URL(`https://kinkyvibe.example/admin/eventos/${SLUG}/ordenes`),
		fetch
	};
	try {
		return /** @type {any} */ (await actions[name](event));
	} catch (e) {
		return { thrown: /** @type {any} */ (e).status };
	}
}

/** @param {string} orderId @param {number} ticket @param {Record<string, string>} [data] */
const pass = (orderId, ticket, data = NEW) =>
	act('pass', { order: orderId, ticket: String(ticket), ...data });

/** Un formulario «quienes tenían entrada» del evento, abierto, cuyo link ya le salió a la orden. */
async function ticketForm(/** @type {string} */ orderId) {
	const now = Date.now();
	const row = await t.db
		.prepare(
			`INSERT INTO forms (slug, kind, title, questions, access, privacy, audience, event_slug, open,
				send_at, created_at, updated_at)
			VALUES ('ficha-de-prueba', 'form', 'Ficha de prueba', ?1, 'ticket', 'named', 'admins', ?2, 1,
				?3, ?3, ?3) RETURNING id`
		)
		.bind(
			JSON.stringify([{ id: 'q1', kind: 'text', label: '¿Algo para contarnos?', required: false }]),
			SLUG,
			now
		)
		.first();
	const id = Number(row?.id);
	await t.db
		.prepare(
			`INSERT INTO form_sends (order_id, form_id, sent_at, status, used) VALUES (?1, ?2, ?3, 'sent', 0)`
		)
		.bind(orderId, id, now)
		.run();
	return id;
}

describe('Pasar la entrada', () => {
	it('solo admins', async () => {
		const o = await order();
		expect(await act('pass', { order: o.id, ticket: '1', ...NEW }, { locals: notAdmin })).toEqual({
			thrown: 403
		});
		expect((await getOrderTickets(t.db, o.id))[1].holder_name).toBe('Otra Persone');
	});

	it('cambia la entrada, le da QR y código nuevos, borra sus respuestas y le manda el mail', async () => {
		const o = await order();
		const [first, before] = await getOrderTickets(t.db, o.id);
		const res = await pass(o.id, 1);
		expect(res.pass).toMatchObject({ ok: true, order: o.id, ticket: 1 });
		expect(res.pass.message).toContain('nueva@ejemplo.com');

		const [same, after] = await getOrderTickets(t.db, o.id);
		expect(same).toEqual(first);
		expect(after).toMatchObject({
			id: before.id,
			holder_name: 'Persona Nueva',
			holder_pronouns: 'elle',
			holder_email: 'nueva@ejemplo.com',
			link_version: 1,
			checked_in_at: null
		});
		expect(after.token).not.toBe(before.token);
		expect(after.code).toMatch(/^[0-9A-Z]{6}$/);
		expect(after.code).not.toBe(before.code);
		// El QR de antes ya no es una entrada (ni en su página ni en la puerta).
		expect(await getTicketByToken(t.db, before.token)).toBeNull();
		expect(await getTicketByToken(t.db, after.token)).toMatchObject({ id: before.id });

		// Solo se borra la respuesta de esa entrada (la de la compra es de quien compró).
		expect((await answersByOrder(t.db, SLUG)).get(o.id)).toEqual([
			{ id: TEXT, label: '¿Alguna alergia?', value: 'Maní' },
			{ id: CHOICE, label: '¿Qué comida?', value: 'Vegana', ticket: 1 }
		]);

		// Un solo mail, a la persona nueva, con su entrada y el link a sus preguntas; sin el precio.
		expect(sent).toHaveLength(1);
		expect(sent[0].to).toEqual(['nueva@ejemplo.com']);
		expect(sent[0].subject).toBe('Tu entrada para Evento de prueba');
		expect(sent[0].text).toContain('Hola Persona Nueva');
		expect(sent[0].text).toContain(`/entradas/t/${after.token}`);
		expect(sent[0].text).toContain(
			`Respondé las preguntas de inscripción: https://kinkyvibe.example/entradas/t/${after.token}/preguntas`
		);
		expect(sent[0].text).not.toContain(before.token);
		expect(sent[0].text).not.toContain('$');

		// El historial: los datos de antes y después y la marca; no se deshace.
		const [edit] = /** @type {any[]} */ ((await editsByOrder(t.db, SLUG)).get(o.id));
		expect(edit).toMatchObject({ by: admin.user.login, passed: true, undone: false });
		expect(edit.changes.map((/** @type {any} */ c) => [c.key, c.before, c.after])).toEqual([
			['holder.1.name', 'Otra Persone', 'Persona Nueva'],
			['holder.1.pronouns', 'ella', 'elle'],
			['holder.1.email', '', 'nueva@ejemplo.com'],
			[`answer.${CHOICE}.2`, 'Carnívora', ''],
			['pass.1', '', '']
		]);
		const undo = await act('undoEdit', { order: o.id, edit: String(edit.id) });
		expect(undo.status).toBe(409);
		expect(undo.data.orderEdit.message).toContain('no se deshace');
		expect((await getOrderTickets(t.db, o.id))[1].holder_name).toBe('Persona Nueva');

		// Actividad: qué pasó, sin el nombre ni el mail.
		const [log] = await listAudit(t.db, { targetType: 'order', targetId: o.id });
		expect(log).toMatchObject({ action: 'ticket.pass' });
		const logged = JSON.stringify(log);
		expect(logged).not.toContain('Persona Nueva');
		expect(logged).not.toContain('nueva@ejemplo.com');
	});

	it('quien compró deja de recibir esa entrada en sus mails', async () => {
		const o = await order();
		await pass(o.id, 1);
		const [kept, passed] = await getOrderTickets(t.db, o.id);
		sent = [];
		expect(
			await sendOrderEmailResult({
				db: t.db,
				order: o,
				origin: 'https://kinkyvibe.example',
				fetch,
				idempotent: false
			})
		).toBe('sent');
		expect(sent[0].to).toEqual(['persona@ejemplo.com']);
		expect(sent[0].text).toContain(kept.token);
		expect(sent[0].text).not.toContain(passed.token);
	});

	it('el link del formulario de antes deja de andar y el nuevo sí (y puede responder)', async () => {
		env.value.FORMULARIOS_ENABLED = '1';
		clearFlagCache();
		const o = await order();
		const formId = await ticketForm(o.id);
		const form = /** @type {any} */ (await getForm(t.db, formId));
		const old = await inviteToken(t.db, formId, o.id, 2);
		expect((await checkInvite(t.db, form, old)).state).toBe('ok');
		// La persona de antes ya había respondido.
		await t.db
			.prepare('INSERT INTO form_ticket_uses (form_id, order_id, ticket) VALUES (?1, ?2, 2)')
			.bind(formId, o.id)
			.run();
		expect((await checkInvite(t.db, form, old)).state).toBe('used');

		await pass(o.id, 1);
		const fresh = await inviteToken(t.db, formId, o.id, 2, 1);
		expect(fresh.split('.')).toHaveLength(4);
		expect((await checkInvite(t.db, form, old)).state).toBe('invalid');
		expect(await checkInvite(t.db, form, fresh)).toMatchObject({ state: 'ok', number: 2 });
		// El mail lleva el link nuevo del formulario.
		expect(sent).toHaveLength(1);
		expect(sent[0].text).toContain(
			`Ficha de prueba: https://kinkyvibe.example/formularios/ficha-de-prueba#${fresh}`
		);
		// La entrada 1 sigue con su link de siempre.
		expect((await checkInvite(t.db, form, await inviteToken(t.db, formId, o.id))).state).toBe('ok');
	});

	it('con los formularios apagados, no van links de formularios', async () => {
		const o = await order();
		await ticketForm(o.id);
		await pass(o.id, 1);
		expect(sent).toHaveLength(1);
		expect(sent[0].text).not.toContain('Ficha de prueba');
	});

	it('valida los datos y no cambia nada si están mal', async () => {
		const o = await order();
		const before = await getOrderTickets(t.db, o.id);
		const res = await pass(o.id, 1, { name: 'X', pronouns: '', email: 'no-es-un-mail' });
		expect(res.status).toBe(400);
		expect(Object.keys(res.data.pass.errors).sort()).toEqual(['email', 'name', 'pronouns']);
		expect(await getOrderTickets(t.db, o.id)).toEqual(before);
		expect(sent).toEqual([]);
	});

	it('no pasa una entrada que ya ingresó ni una de otra compra o que no existe', async () => {
		const o = await order();
		await t.db.prepare('UPDATE tickets SET checked_in_at = 1 WHERE order_id = ?1').bind(o.id).run();
		const used = await pass(o.id, 0);
		expect(used.status).toBe(409);
		expect((await pass(o.id, 5)).status).toBe(404);
		expect((await pass('no-existe', 0)).status).toBe(400);
		expect(sent).toEqual([]);
	});
});
