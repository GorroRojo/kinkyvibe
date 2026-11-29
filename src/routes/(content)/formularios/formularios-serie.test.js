/**
 * «Avisame cuando haya otra edición» (docs/formularios.md): un ajuste de un formulario de un evento
 * de una serie que pone una casilla fija al final. Marcada, anota a quien responde en «Avisame si
 * se repite» sin mail de confirmar, solo con un mail que sabemos que es suyo: el de la compra
 * respondiendo con el link de la entrada 1, o su cuenta. En la entrada 2 sin sesión, no (dice dónde
 * anotarse). La respuesta se guarda como cualquier otra, con la privacidad del formulario, y la
 * suscripción no dice de qué formulario vino. El «Guardar» solo lo deja con entrada o con cuenta y
 * un evento de una serie, y el editor lo guarda y lo saca.
 * D1 de miniflare; datos inventados (example.com). «Picantearla» es una serie de la semilla.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const SLUG = 'fiesta-de-serie';
const OTHER = 'fiesta-suelta';
const base = {
	start: '2099-12-01T20:00-03:00',
	end: '2099-12-02T02:00-03:00',
	status: 'abierto',
	location: 'Lugar de prueba',
	payment_methods: ['transferencia'],
	tickets: [{ id: 'general', name: 'General', price: 8000, capacity: 10 }]
};
/** @type {Record<string, Record<string, any>>} */
const metas = {
	[SLUG]: { ...base, title: 'Fiesta de serie', tags: ['Picantearla'] },
	[OTHER]: { ...base, title: 'Fiesta suelta', tags: ['taller'] }
};

vi.mock('$lib/server/tickets/events.js', async (importOriginal) => {
	const actual = /** @type {any} */ (await importOriginal());
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	return {
		...actual,
		isValidEventSlug: () => true,
		getEventMeta: async (/** @type {string} */ slug) => metas[slug] ?? null,
		getEventTickets: async (/** @type {string} */ slug, /** @type {any} */ opts) =>
			metas[slug] ? parseTicketConfig(metas[slug], opts) : null,
		listTicketedEvents: async () =>
			Object.entries(metas).map(([slug, meta]) => ({ slug, config: parseTicketConfig(meta, {}) })),
		listEventMetas: async () => Object.entries(metas).map(([slug, meta]) => ({ slug, meta }))
	};
});
const env = vi.hoisted(() => ({ value: /** @type {Record<string, string>} */ ({}) }));
vi.mock('$env/dynamic/private', () => ({ env: env.value }));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { clearFlagCache } from '$lib/server/flags.js';
import { upsertVerifiedAccount } from '$lib/server/cuentas/accounts.js';
import { checkFormSave } from '$lib/server/formularios/admin.js';
import { seriesNamesByEvent } from '$lib/server/formularios/serie.js';
import { responsesView } from '$lib/server/formularios/responses.js';
import { createForm, getForm, saveForm, setFormOpen } from '$lib/server/formularios/store.js';
import { inviteToken } from '$lib/server/formularios/invite.js';
import { applyPayment, reserveOrder } from '$lib/server/tickets/orders.js';
import {
	SERIES_ASK_PROBLEMS,
	SERIES_QUESTION_ID,
	asksSeries,
	seriesQuestion
} from '$lib/utils/formularios.js';
import * as page from './[slug]/+page.server.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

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
	env.value.FORMULARIOS_ENABLED = '1';
	clearFlagCache();
});

/** @type {import('$lib/utils/formularios.js').Question[]} */
const OWN = [{ id: 'p1', kind: 'text', label: 'Contanos', required: false, options: [] }];
const QUESTIONS = [...OWN, seriesQuestion(['Picantearla'])];
const ASK = `p_${SERIES_QUESTION_ID}`;

/**
 * @param {{ slug: string, form?: Record<string, string>, member?: any }} o
 */
function fakeEvent({ slug, form, member }) {
	const url = new URL(`/formularios/${slug}`, 'https://kinkyvibe.ar');
	const body = new FormData();
	for (const [k, v] of Object.entries(form ?? {})) body.append(k, v);
	/** @type {any} */
	const event = {
		url,
		params: { slug },
		platform: t.platform,
		locals: { user: undefined, user_token: '', member },
		setHeaders: () => {},
		cookies: { get: () => undefined, set: () => {}, delete: () => {} },
		getClientAddress: () => '203.0.113.9',
		request: new Request(url, {
			method: 'POST',
			body,
			headers: { 'cf-connecting-ip': '203.0.113.9' }
		})
	};
	return event;
}

/** Un formulario abierto que pregunta si avisar. @param {Record<string, any>} over */
async function openForm(over = {}) {
	const id = await createForm(t.db, { title: 'Formulario de prueba' }, { by: 'x' });
	const form = /** @type {any} */ (await getForm(t.db, id));
	await saveForm(
		t.db,
		id,
		{
			...form,
			questions: QUESTIONS,
			privacy: 'anonymous',
			access: 'ticket',
			eventSlug: SLUG,
			...over
		},
		{ by: 'x' }
	);
	await setFormOpen(t.db, id, true, { by: 'x' });
	return /** @type {any} */ (await getForm(t.db, id));
}

/** @param {any} form @param {Record<string, string>} values @param {any} [member] */
const submit = async (form, values, member) =>
	/** @type {any} */ (
		await page.actions.send(fakeEvent({ slug: form.slug, form: values, member }))
	);

const subscriptions = async () =>
	(
		await t.db
			.prepare(
				'SELECT series_tag, email, account_id, confirmed_at, confirm_hash FROM series_subscriptions'
			)
			.all()
	).results;
const responses = async () =>
	(
		await t.db
			.prepare('SELECT anonymous, email, order_id, account_id, answers FROM form_responses')
			.all()
	).results;

let payment = 1;
/** Una compra aprobada de dos entradas, con el link ya mandado. @param {number} formId */
async function approvedOrder(formId) {
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug: SLUG,
			type: { id: 'general', price: 8000, capacity: 10 },
			quantity: 2,
			holders: [
				{ name: 'Titular Uno', pronouns: 'elle' },
				{ name: 'Titular Dos', pronouns: 'ella' }
			],
			buyer: { name: 'Titular Uno', pronouns: 'elle', email: 'compra@example.com', dni: '30111222' }
		})
	);
	await applyPayment(t.db, {
		id: payment++,
		status: 'approved',
		external_reference: r.order.id,
		transaction_amount: 16000,
		currency_id: 'ARS'
	});
	await t.db
		.prepare(
			"INSERT INTO form_sends (order_id, form_id, sent_at, status, attempts) VALUES (?1, ?2, 1, 'sent', 1)"
		)
		.bind(r.order.id, formId)
		.run();
	return /** @type {string} */ (r.order.id);
}

describe('al responder', () => {
	it('entrada 1: anota el mail de la compra, confirmado y sin mail; la respuesta, como cualquiera', async () => {
		const form = await openForm();
		const orderId = await approvedOrder(form.id);
		const clave = await inviteToken(t.db, form.id, orderId);
		const r = await submit(form, { clave, p_p1: 'Muy linda', [ASK]: 'on' });
		expect(r).toMatchObject({ sent: true, series: { state: 'confirmed' } });
		const [sub] = await subscriptions();
		expect(sub).toMatchObject({
			series_tag: 'Picantearla',
			email: 'compra@example.com',
			confirm_hash: null
		});
		expect(sub.confirmed_at).not.toBeNull();
		// La respuesta guarda la casilla como cualquier otra y sigue anónima.
		const [saved] = await responses();
		expect(saved).toMatchObject({ anonymous: 1, email: null, order_id: null, account_id: null });
		expect(JSON.parse(String(saved.answers))).toEqual([
			{ id: 'p1', label: 'Contanos', value: 'Muy linda' },
			{ id: SERIES_QUESTION_ID, label: QUESTIONS[1].label, value: 'Sí' }
		]);
		// En el resumen, con su cuenta.
		const view = await responsesView(t.db, form);
		expect(view.summary.find((s) => s.id === SERIES_QUESTION_ID)?.counts).toEqual([
			{ option: 'Sí', count: 1 }
		]);
	});

	it('un pedido que esperaba confirmar queda confirmado', async () => {
		const form = await openForm();
		const orderId = await approvedOrder(form.id);
		await t.db
			.prepare(
				`INSERT INTO series_subscriptions (id, series_tag, email, subscriber_key, confirm_hash,
					confirm_expires_at, created_at)
				SELECT ?1, 'Picantearla', 'compra@example.com', ?2, ?3, 9999999999999, 1`
			)
			.bind(
				crypto.randomUUID(),
				`e:${await (await import('$lib/server/cuentas/accounts.js')).emailHash('compra@example.com')}`,
				'a'.repeat(64)
			)
			.run();
		await submit(form, { clave: await inviteToken(t.db, form.id, orderId), [ASK]: 'on' });
		const subs = await subscriptions();
		expect(subs).toHaveLength(1);
		expect(subs[0]).toMatchObject({ confirm_hash: null });
		expect(subs[0].confirmed_at).not.toBeNull();
	});

	it('la entrada 2 sin sesión no anota el mail de quien compró: dice dónde anotarse', async () => {
		const form = await openForm();
		const orderId = await approvedOrder(form.id);
		const clave = await inviteToken(t.db, form.id, orderId, 2);
		const r = await submit(form, { clave, [ASK]: 'on' });
		expect(r).toMatchObject({
			sent: true,
			series: { state: 'none', series: [{ name: 'Picantearla', href: '/wiki/Picantearla' }] }
		});
		expect(await subscriptions()).toEqual([]);
		expect(await responses()).toHaveLength(1);
	});

	it('con cuenta: anota la cuenta en el acto', async () => {
		const form = await openForm({ access: 'account' });
		const account = await upsertVerifiedAccount(t.db, 'socia@example.com');
		const r = await submit(form, { [ASK]: 'on' }, { id: account.id, email: 'socia@example.com' });
		expect(r).toMatchObject({ sent: true, series: { state: 'confirmed' } });
		const [sub] = await subscriptions();
		expect(sub).toMatchObject({ account_id: account.id, email: null });
		expect(sub.confirmed_at).not.toBeNull();
	});

	it('sin marcar la casilla, nada', async () => {
		const form = await openForm({ access: 'account' });
		const account = await upsertVerifiedAccount(t.db, 'socia@example.com');
		const r = await submit(form, { p_p1: 'Hola' }, { id: account.id, email: 'socia@example.com' });
		expect(r).toEqual({ sent: true });
		expect(await subscriptions()).toEqual([]);
	});
});

describe('el editor', () => {
	const settings = {
		title: 'Formulario de prueba',
		intro: '',
		slug: 'formulario-de-prueba',
		access: 'ticket',
		privacy: 'anonymous',
		audience: 'organizers',
		eventSlug: SLUG,
		seriesAsk: 'on'
	};
	const form = /** @type {const} */ ({ kind: 'form' });

	it('prendido, pone la casilla fija al final; apagado, la saca', async () => {
		const on = /** @type {any} */ (await checkFormSave(form, settings, OWN));
		expect(on.ok).toBe(true);
		expect(on.questions).toEqual(QUESTIONS);
		expect(asksSeries(on.questions)).toBe(true);
		const off = /** @type {any} */ (
			await checkFormSave(form, { ...settings, seriesAsk: undefined }, OWN)
		);
		expect(off.questions).toEqual(OWN);
		// Una pregunta propia no puede tomar el id de la casilla fija.
		const sneaky = /** @type {any} */ (
			await checkFormSave(form, { ...settings, seriesAsk: undefined }, [
				{ ...OWN[0], id: SERIES_QUESTION_ID, kind: 'checkbox' }
			])
		);
		expect(sneaky.questions[0].id).not.toBe(SERIES_QUESTION_ID);
		expect(asksSeries(sneaky.questions)).toBe(false);
	});

	it('solo con entrada o con cuenta, y con un evento de una serie', async () => {
		expect((await checkFormSave(form, { ...settings, access: 'account' }, OWN)).ok).toBe(true);
		const link = /** @type {any} */ (
			await checkFormSave(form, { ...settings, access: 'link', privacy: 'named' }, OWN)
		);
		expect(link.errors).toEqual({ seriesAsk: SERIES_ASK_PROBLEMS.noMail });
		const loose = /** @type {any} */ (
			await checkFormSave(form, { ...settings, eventSlug: OTHER }, OWN)
		);
		expect(loose.errors).toEqual({ seriesAsk: SERIES_ASK_PROBLEMS.noSeries });
	});

	it('sabe las series de cada evento', async () => {
		expect(await seriesNamesByEvent([SLUG, OTHER])).toEqual({ [SLUG]: ['Picantearla'] });
	});
});
