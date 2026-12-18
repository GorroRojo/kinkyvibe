/**
 * `/entradas/t/<token>/preguntas`: las preguntas de inscripción de una entrada que se pasó a otra
 * persona (src/lib/server/tickets/pass.js). Solo una entrada pasada (si no, 404); solo las
 * preguntas de esa entrada (y las de la compra, si es de una sola entrada), validadas como en la
 * compra; las demás respuestas de la compra no se tocan. D1 de miniflare; datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

vi.mock('$lib/server/tickets/events.js', async (importOriginal) => {
	const actual = /** @type {any} */ (await importOriginal());
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	const meta = {
		title: 'Evento de prueba',
		start: '2099-11-14T22:00:00-03:00',
		status: 'abierto',
		payment_methods: ['mercadopago'],
		tickets: [{ id: 'general', name: 'General', price: 10000, capacity: 50 }]
	};
	return {
		...actual,
		getEventMeta: async () => meta,
		getEventTickets: async (/** @type {string} */ _slug, /** @type {any} */ opts) =>
			parseTicketConfig(meta, opts)
	};
});

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import {
	applyPayment,
	getOrder,
	getOrderTickets,
	reserveOrder
} from '$lib/server/tickets/orders.js';
import { passTicket } from '$lib/server/tickets/pass.js';
import { answersByOrder, createField, fieldsForEvent } from '$lib/server/tickets/signupFields.js';
import { actions, load } from './+page.server.js';

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});

const SLUG = 'evento-de-prueba';
let TEXT = 0;
let CHOICE = 0;

beforeEach(async () => {
	await resetDB(t.db);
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
		perTicket: true,
		required: true
	});
});

/** Una compra aprobada de `quantity` entradas, con respuestas; con `passed`, pasa la última. */
async function order(quantity = 2, passed = true) {
	const holders = [
		{ name: 'Persona Demo', pronouns: 'elle' },
		{ name: 'Otra Persone', pronouns: 'ella' }
	].slice(0, quantity);
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug: SLUG,
			type: { id: 'general', price: 10000, capacity: 50 },
			quantity,
			holders,
			buyer: { name: 'Persona Demo', pronouns: 'elle', email: 'persona@ejemplo.com', dni: '' },
			answers: [
				{ id: TEXT, label: '¿Alguna alergia?', value: 'Maní' },
				...holders.map((_, i) => ({
					id: CHOICE,
					label: '¿Qué comida?',
					value: 'Vegana',
					ticket: i + 1
				}))
			]
		})
	);
	await applyPayment(t.db, {
		id: 123,
		status: 'approved',
		external_reference: r.order.id,
		transaction_amount: 10000 * quantity,
		currency_id: 'ARS'
	});
	const o = /** @type {import('$lib/server/tickets/orders.js').Order} */ (
		await getOrder(t.db, r.order.id)
	);
	if (passed) {
		const p = await passTicket(t.db, {
			order: o,
			index: quantity - 1,
			values: { name: 'Persona Nueva', pronouns: 'elle', email: 'nueva@ejemplo.com' },
			fields: await fieldsForEvent(t.db, SLUG),
			by: 'prueba'
		});
		if (!p.ok) throw new Error(p.message);
	}
	return { o, tickets: await getOrderTickets(t.db, o.id) };
}

/** @param {string} token */
const loadPage = async (token) => {
	try {
		return /** @type {any} */ (
			await load(/** @type {any} */ ({ params: { token }, platform: t.platform }))
		);
	} catch (e) {
		return { thrown: /** @type {any} */ (e).status };
	}
};

/** @param {string} token @param {Record<string, string>} fields */
const save = async (token, fields) => {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	return /** @type {any} */ (
		await actions.default(
			/** @type {any} */ ({
				params: { token },
				platform: t.platform,
				request: new Request('http://localhost/x', { method: 'POST', body })
			})
		)
	);
};

describe('preguntas de una entrada pasada', () => {
	it('404 si la entrada no se pasó', async () => {
		const { tickets } = await order(2, false);
		expect(await loadPage(tickets[1].token)).toEqual({ thrown: 404 });
		expect(await loadPage('no-es-un-token')).toEqual({ thrown: 404 });
	});

	it('muestra solo las de esa entrada y guarda sin tocar las demás', async () => {
		const { o, tickets } = await order(2);
		const page = await loadPage(tickets[1].token);
		expect(page.holder).toBe('Persona Nueva');
		expect(page.orderFields).toEqual([]);
		expect(page.ticketFields.map((/** @type {any} */ f) => f.id)).toEqual([CHOICE]);
		expect(page.values).toEqual({ [`campo_${CHOICE}_1`]: '' });

		// Obligatoria: sin respuesta, error y nada guardado.
		const empty = await save(tickets[1].token, {});
		expect(empty.status).toBe(400);
		expect(Object.keys(empty.data.errors)).toEqual([`campo_${CHOICE}_1`]);

		// Solo cuenta su campo: lo que mande para la entrada 1 o la compra no se guarda.
		expect(
			await save(tickets[1].token, {
				[`campo_${CHOICE}_1`]: 'Carnívora',
				[`campo_${CHOICE}_0`]: 'Carnívora',
				[`campo_${TEXT}`]: 'Otra cosa'
			})
		).toEqual({ ok: true });
		expect((await answersByOrder(t.db, SLUG)).get(o.id)).toEqual([
			{ id: TEXT, label: '¿Alguna alergia?', value: 'Maní' },
			{ id: CHOICE, label: '¿Qué comida?', value: 'Vegana', ticket: 1 },
			{ id: CHOICE, label: '¿Qué comida?', value: 'Carnívora', ticket: 2 }
		]);
		expect((await loadPage(tickets[1].token)).values).toEqual({
			[`campo_${CHOICE}_1`]: 'Carnívora'
		});
		// La entrada que no se pasó no tiene esta página.
		expect(await loadPage(tickets[0].token)).toEqual({ thrown: 404 });
	});

	it('en una compra de una sola entrada, también las de la compra', async () => {
		const { o, tickets } = await order(1);
		const page = await loadPage(tickets[0].token);
		expect(page.orderFields.map((/** @type {any} */ f) => f.id)).toEqual([TEXT]);
		expect(page.ticketFields.map((/** @type {any} */ f) => f.id)).toEqual([CHOICE]);
		// Las de la persona de antes se borraron al pasarla.
		expect(page.values).toEqual({ [`campo_${TEXT}`]: '', [`campo_${CHOICE}_0`]: '' });
		expect(
			await save(tickets[0].token, { [`campo_${TEXT}`]: 'Nada', [`campo_${CHOICE}_0`]: 'Vegana' })
		).toEqual({ ok: true });
		expect((await answersByOrder(t.db, SLUG)).get(o.id)).toEqual([
			{ id: TEXT, label: '¿Alguna alergia?', value: 'Nada' },
			{ id: CHOICE, label: '¿Qué comida?', value: 'Vegana', ticket: 1 }
		]);
	});
});
