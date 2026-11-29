/**
 * «Anotar en la serie» (docs/formularios.md): una casilla de un formulario de un evento de una serie
 * anota a quien la marca en «Avisame si se repite» con el mecanismo de siempre: con cuenta, en el
 * acto; sin cuenta, con el mail de confirmar (nunca un mail sin confirmar); en la entrada 2 de un
 * link personal sin sesión, no (el único mail es el de quien compró). La respuesta a la casilla no
 * se guarda (una respuesta anónima sigue sin nada que la una con quien se anotó). Y el «Guardar» del
 * editor solo la deja donde se sabe el mail y el evento es de una serie.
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
/** Los mails que salieron (de mentira). */
const mails = vi.hoisted(() => /** @type {{ to: string, subject: string }[]} */ ([]));
vi.mock('$lib/server/series/web.js', async (importOriginal) => {
	const actual = /** @type {any} */ (await importOriginal());
	return {
		...actual,
		seriesSender:
			() => async (/** @type {string} */ to, /** @type {{ subject: string }} */ message) => {
				mails.push({ to, subject: message.subject });
				return 'simulated';
			}
	};
});
const env = vi.hoisted(() => ({ value: /** @type {Record<string, string>} */ ({}) }));
vi.mock('$env/dynamic/private', () => ({ env: env.value }));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { clearFlagCache } from '$lib/server/flags.js';
import { upsertVerifiedAccount } from '$lib/server/cuentas/accounts.js';
import { checkFormSave } from '$lib/server/formularios/admin.js';
import { seriesNamesByEvent } from '$lib/server/formularios/serie.js';
import { createForm, getForm, saveForm, setFormOpen } from '$lib/server/formularios/store.js';
import { inviteToken } from '$lib/server/formularios/invite.js';
import { applyPayment, reserveOrder } from '$lib/server/tickets/orders.js';
import { SERIES_LINK_PROBLEMS } from '$lib/utils/formularios.js';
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
	mails.length = 0;
	env.value.FORMULARIOS_ENABLED = '1';
	clearFlagCache();
});

const QUESTIONS = [
	{ id: 'p1', kind: 'text', label: 'Contanos', required: false, options: [] },
	{
		id: 'p2',
		kind: 'checkbox',
		label: 'Avisame cuando haya otra edición',
		required: false,
		options: [],
		series: true
	}
];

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
		fetch: () => {
			throw new Error('no se usa: el envío es de mentira');
		},
		request: new Request(url, {
			method: 'POST',
			body,
			headers: { 'cf-connecting-ip': '203.0.113.9' }
		})
	};
	return event;
}

/** Un formulario abierto con la casilla «Anotar en la serie». @param {Record<string, any>} over */
async function openForm(over = {}) {
	const id = await createForm(t.db, { title: 'Formulario de prueba' }, { by: 'x' });
	const form = /** @type {any} */ (await getForm(t.db, id));
	await saveForm(
		t.db,
		id,
		{ ...form, questions: QUESTIONS, privacy: 'named', access: 'link', eventSlug: SLUG, ...over },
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

describe('anotar en la serie al responder', () => {
	it('encuesta anónima, entrada 1: mail de confirmar a la compra y la respuesta sin la casilla', async () => {
		const form = await openForm({ access: 'ticket', privacy: 'anonymous' });
		const orderId = await approvedOrder(form.id);
		const clave = await inviteToken(t.db, form.id, orderId);
		const r = await submit(form, { clave, p_p1: 'Muy linda', p_p2: 'on' });
		expect(r).toMatchObject({ sent: true, series: { state: 'pending' } });
		expect(r.series.series).toEqual([{ name: 'Picantearla', href: '/wiki/Picantearla' }]);
		// Sin confirmar: no cuenta como suscripte hasta el link del mail.
		expect(await subscriptions()).toMatchObject([
			{ series_tag: 'Picantearla', email: 'compra@example.com', confirmed_at: null }
		]);
		expect(mails).toHaveLength(1);
		expect(mails[0].to).toBe('compra@example.com');
		// La respuesta sigue anónima y no dice si marcó la casilla.
		const [saved] = await responses();
		expect(saved).toMatchObject({ anonymous: 1, email: null, order_id: null, account_id: null });
		expect(JSON.parse(String(saved.answers))).toEqual([
			{ id: 'p1', label: 'Contanos', value: 'Muy linda' }
		]);
	});

	it('la entrada 2 sin sesión no anota el mail de quien compró: dice dónde anotarse', async () => {
		const form = await openForm({ access: 'ticket', privacy: 'anonymous' });
		const orderId = await approvedOrder(form.id);
		const clave = await inviteToken(t.db, form.id, orderId, 2);
		const r = await submit(form, { clave, p_p2: 'on' });
		expect(r).toMatchObject({ sent: true, series: { state: 'none' } });
		expect(await subscriptions()).toEqual([]);
		expect(mails).toEqual([]);
		// Solo la casilla: igual cuenta como respondido (una respuesta sin nada guardado).
		expect(await responses()).toMatchObject([{ anonymous: 1, answers: '[]' }]);
	});

	it('con cuenta: anota la cuenta en el acto, sin mail', async () => {
		const form = await openForm({ access: 'account', privacy: 'anonymous' });
		const account = await upsertVerifiedAccount(t.db, 'socia@example.com');
		const r = await submit(form, { p_p2: 'on' }, { id: account.id, email: 'socia@example.com' });
		expect(r).toMatchObject({ sent: true, series: { state: 'confirmed' } });
		const [sub] = await subscriptions();
		expect(sub).toMatchObject({ account_id: account.id, email: null });
		expect(sub.confirmed_at).not.toBeNull();
		expect(mails).toEqual([]);
		expect(await responses()).toMatchObject([{ anonymous: 1, account_id: null }]);
	});

	it('con el link y con nombre: el mail escrito, con confirmación', async () => {
		const form = await openForm();
		const r = await submit(form, {
			p_p2: 'on',
			nombre: 'Persona Demo',
			mail: 'demo@example.com'
		});
		expect(r).toMatchObject({ sent: true, series: { state: 'pending' } });
		expect(await subscriptions()).toMatchObject([
			{ email: 'demo@example.com', confirmed_at: null }
		]);
		expect(mails.map((m) => m.to)).toEqual(['demo@example.com']);
	});

	it('sin marcar la casilla, nada', async () => {
		const form = await openForm();
		const r = await submit(form, {
			p_p1: 'Hola',
			nombre: 'Persona Demo',
			mail: 'demo@example.com'
		});
		expect(r).toEqual({ sent: true });
		expect(await subscriptions()).toEqual([]);
		expect(mails).toEqual([]);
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
		eventSlug: SLUG
	};
	const form = /** @type {const} */ ({ kind: 'form' });

	it('la deja donde se sabe el mail y el evento es de una serie', async () => {
		expect((await checkFormSave(form, settings, QUESTIONS)).ok).toBe(true);
		expect(
			(await checkFormSave(form, { ...settings, access: 'link', privacy: 'named' }, QUESTIONS)).ok
		).toBe(true);
		const anon = /** @type {any} */ (
			await checkFormSave(form, { ...settings, access: 'link' }, QUESTIONS)
		);
		expect(anon.ok).toBe(false);
		expect(anon.questionErrors).toEqual({ 1: { series: SERIES_LINK_PROBLEMS.needsMail } });
		const loose = /** @type {any} */ (
			await checkFormSave(form, { ...settings, eventSlug: OTHER }, QUESTIONS)
		);
		expect(loose.questionErrors).toEqual({ 1: { series: SERIES_LINK_PROBLEMS.noSeries } });
	});

	it('sabe las series de cada evento', async () => {
		expect(await seriesNamesByEvent([SLUG, OTHER])).toEqual({ [SLUG]: ['Picantearla'] });
	});
});
