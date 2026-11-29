/**
 * «Usar como la encuesta del evento» (surveyReplacement.js, docs/formularios.md): el formulario
 * sale a la hora de la encuesta, una vez por compra (con un link por entrada), y la encuesta de
 * siempre no; deshacerlo vuelve la encuesta; uno solo por evento; no se ofrece si la encuesta ya
 * salió y no se deshace si el formulario ya salió como la encuesta.
 * D1 de miniflare; eventos y personas inventados.
 */
import { surveyOverlap } from './store.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { clearFlagCache } from '$lib/server/flags.js';
import { applyPayment, reserveOrder } from '$lib/server/tickets/orders.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

const HOUR = 60 * 60 * 1000;
/** Fin del evento de prueba (hora argentina, 03:00 del 15/11/2099); la encuesta, un día después. */
const END = Date.parse('2099-11-15T03:00:00-03:00');
// Cuándo toca la encuesta con lo de siempre: termina de madrugada, así que ese mismo día a las 10:00
// (encuesta-hora, gorrite 29/11).
const DUE = Date.parse('2099-11-15T10:00:00-03:00');

vi.mock('$lib/server/tickets/events.js', async () => {
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	const common = {
		start: '2099-11-14T22:00:00-03:00',
		end: '2099-11-15T03:00:00-03:00',
		status: 'abierto',
		payment_methods: ['mercadopago'],
		location: 'Calle Falsa 123',
		tickets: [{ id: 'general', name: 'General', price: 8000, capacity: 10 }]
	};
	/** @type {Record<string, Record<string, any>>} */
	const metas = {
		'evento-de-prueba': { ...common, title: 'Fiesta de prueba' },
		'otro-evento': { ...common, title: 'Otra fiesta' }
	};
	return {
		isValidEventSlug: () => true,
		isTestEventSlug: () => false,
		getEventMeta: async (/** @type {string} */ slug) => metas[slug] ?? null,
		getEventTickets: async (/** @type {string} */ slug, /** @type {any} */ opts) =>
			metas[slug]?.tickets ? parseTicketConfig(metas[slug], opts) : null,
		listTicketedEvents: async () =>
			Object.entries(metas).map(([slug, meta]) => ({ slug, config: parseTicketConfig(meta, {}) }))
	};
});
const env = vi.hoisted(() => ({
	/** @type {Record<string, string>} */ value: { RESEND_API_KEY: 're_inventada' }
}));
vi.mock('$env/dynamic/private', () => ({ env: env.value }));

const { runFormsCron } = await import('./send.js');
const { checkInviteToken } = await import('./invite.js');
const { createForm, deleteForm, getEventSurvey, getForm, saveForm, setFormOpen } =
	await import('./store.js');
const {
	clearSurveyReplacement,
	getSurveyReplacement,
	setSurveyReplacement,
	surveyReplacementState
} = await import('./surveyReplacement.js');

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

let payment = 1;
/**
 * @param {string} eventSlug @param {string} email
 * @param {{ name: string, pronouns: string }[]} [holders] una por entrada
 */
async function order(eventSlug, email, holders = [{ name: 'Persona Demo', pronouns: 'elle' }]) {
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug,
			type: { id: 'general', price: 8000, capacity: 10 },
			quantity: holders.length,
			holders,
			buyer: { name: 'Persona Demo', pronouns: 'elle', email, dni: '30111222' }
		})
	);
	await applyPayment(t.db, {
		id: payment++,
		status: 'approved',
		external_reference: r.order.id,
		transaction_amount: 8000 * holders.length,
		currency_id: 'ARS'
	});
	return /** @type {string} */ (r.order.id);
}

/**
 * Un formulario cerrado, con una pregunta, atado a un evento.
 * @param {string} title
 * @param {{ eventSlug?: string, access?: 'ticket' | 'link' }} [opts]
 */
async function ownForm(title, { eventSlug = 'evento-de-prueba', access = 'ticket' } = {}) {
	const id = await createForm(t.db, { title }, { by: 'x' });
	const form = /** @type {any} */ (await getForm(t.db, id));
	await saveForm(
		t.db,
		id,
		{
			...form,
			access,
			eventSlug,
			questions: [{ id: 'q1', kind: 'text', label: '¿Qué tal?', required: false, options: [] }]
		},
		{ by: 'x' }
	);
	return /** @type {import('./store.js').Form} */ (await getForm(t.db, id));
}

function captureFetch() {
	/** @type {any[]} */
	const sent = [];
	const fetch = /** @type {any} */ (
		async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
			sent.push(JSON.parse(String(init.body)));
			return new Response('{"id":"x"}', { status: 200 });
		}
	);
	return { sent, fetch };
}

const platform = () => /** @type {any} */ ({ env: { DB: t.db } });
const ORIGIN = 'https://kinkyvibe.example';

/** @param {typeof fetch} fetch @param {number} now */
const cron = (fetch, now) =>
	runFormsCron({ db: t.db, platform: platform(), origin: ORIGIN, fetch, now });

describe('un formulario como la encuesta del evento', () => {
	it('con el reemplazo, no hay aviso de dos mails (#697)', async () => {
		const form = await ownForm('Contanos de la fiesta');
		const before = await surveyOverlap(t.db, 'evento-de-prueba', { surveyAuto: true });
		expect(before.surveyOn).toBe(true);
		expect(await setSurveyReplacement(t.db, form, { by: 'x' })).toBe('ok');
		const after = await surveyOverlap(t.db, 'evento-de-prueba', { surveyAuto: true });
		expect(after.surveyOn).toBe(false);
	});

	it('sale a la hora de la encuesta, una vez por compra, y la encuesta de siempre no', async () => {
		const a = await order('evento-de-prueba', 'a@example.com');
		const b = await order('evento-de-prueba', 'b@example.com', [
			{ name: 'Persona Uno', pronouns: 'elle' },
			{ name: 'Persona Dos', pronouns: 'ella' }
		]);
		const form = await ownForm('Contanos de la fiesta');
		expect(form.open).toBe(false);
		expect(await setSurveyReplacement(t.db, form, { by: 'x' })).toBe('ok');
		// Queda abierto (si no, no saldría).
		expect((await getForm(t.db, form.id))?.open).toBe(true);
		expect((await getSurveyReplacement(t.db, 'evento-de-prueba'))?.id).toBe(form.id);

		const { sent, fetch } = captureFetch();
		// Antes de la hora de la encuesta, nada.
		expect(await cron(fetch, END + HOUR)).toMatchObject({ sent: 0 });
		expect(await cron(fetch, DUE - 1000)).toMatchObject({ sent: 0 });
		expect(await cron(fetch, DUE + 1000)).toMatchObject({ sent: 2, failed: 0 });
		expect(
			sent
				.map((m) => m.to)
				.flat()
				.sort()
		).toEqual(['a@example.com', 'b@example.com']);
		// El link es el del formulario, no el de la encuesta.
		const mailA = sent.find((m) => [m.to].flat().includes('a@example.com'));
		const link = new URL(String(mailA.text).match(/https:\/\/\S+#\S+/)?.[0] ?? '');
		expect(link.pathname).toBe('/formularios/contanos-de-la-fiesta');
		expect(await checkInviteToken(t.db, form.id, link.hash.slice(1))).toEqual({
			orderId: a,
			ticket: 1
		});
		// Un link por entrada en la compra de dos.
		const mailB = String(sent.find((m) => [m.to].flat().includes('b@example.com')).text);
		const two = mailB.match(/Entrada 2: Persona Dos\n(\S+)/)?.[1] ?? '';
		expect(await checkInviteToken(t.db, form.id, new URL(two).hash.slice(1))).toEqual({
			orderId: b,
			ticket: 2
		});
		// La encuesta de siempre ni se creó.
		expect(await getEventSurvey(t.db, 'evento-de-prueba')).toBeNull();
		// Una sola vez.
		expect(await cron(fetch, DUE + 2 * HOUR)).toMatchObject({ sent: 0 });
		expect(sent).toHaveLength(2);
	});

	it('reemplaza también una encuesta que el evento tenía prendida', async () => {
		const { ensureEventSurvey } = await import('./store.js');
		await order('evento-de-prueba', 'a@example.com');
		const survey = /** @type {any} */ (
			await ensureEventSurvey(t.db, 'evento-de-prueba', { by: 'x', open: true })
		);
		const form = await ownForm('Contanos de la fiesta');
		expect(await setSurveyReplacement(t.db, form, { by: 'x' })).toBe('ok');
		const { sent, fetch } = captureFetch();
		await cron(fetch, END);
		expect(await cron(fetch, DUE + 1000)).toMatchObject({ sent: 1 });
		expect(String(sent[0].text)).toContain('/formularios/contanos-de-la-fiesta#');
		const { results } = await t.db
			.prepare('SELECT 1 FROM form_sends WHERE form_id = ?1')
			.bind(survey.id)
			.all();
		expect(results).toHaveLength(0);
	});

	it('cerrado, no sale (y tampoco la encuesta de siempre)', async () => {
		await order('evento-de-prueba', 'a@example.com');
		const form = await ownForm('Contanos de la fiesta');
		await setSurveyReplacement(t.db, form, { by: 'x' });
		await setFormOpen(t.db, form.id, false, { by: 'x' });
		const { sent, fetch } = captureFetch();
		await cron(fetch, END);
		await cron(fetch, DUE + 1000);
		expect(sent).toHaveLength(0);
	});

	it('deshacerlo vuelve la encuesta de siempre', async () => {
		await order('evento-de-prueba', 'a@example.com');
		const form = await ownForm('Contanos de la fiesta');
		await setSurveyReplacement(t.db, form, { by: 'x' });
		expect(await clearSurveyReplacement(t.db, form, { due: DUE, now: END })).toBe('ok');
		expect(await getSurveyReplacement(t.db, 'evento-de-prueba')).toBeNull();
		expect(await clearSurveyReplacement(t.db, form, { due: DUE, now: END })).toBe('missing');
		const { sent, fetch } = captureFetch();
		await cron(fetch, END);
		expect(await cron(fetch, DUE + 1000)).toMatchObject({ sent: 1 });
		expect(String(sent[0].text)).toContain('/calendario/evento-de-prueba/encuesta#');
		expect(await getEventSurvey(t.db, 'evento-de-prueba')).not.toBeNull();
	});

	it('no se deshace si ya salió como la encuesta', async () => {
		await order('evento-de-prueba', 'a@example.com');
		const form = await ownForm('Contanos de la fiesta');
		await setSurveyReplacement(t.db, form, { by: 'x' });
		const { fetch } = captureFetch();
		await cron(fetch, END);
		await cron(fetch, DUE + 1000);
		const now = DUE + 2000;
		expect(await surveyReplacementState(t.db, form, { due: DUE, now })).toMatchObject({
			current: true,
			locked: true
		});
		expect(await clearSurveyReplacement(t.db, form, { due: DUE, now })).toBe('locked');
		expect((await getSurveyReplacement(t.db, 'evento-de-prueba'))?.id).toBe(form.id);
	});

	it('uno solo por evento, y solo «quienes tenían entrada» de ese evento', async () => {
		const first = await ownForm('Primero');
		const second = await ownForm('Segundo');
		expect(await setSurveyReplacement(t.db, first, { by: 'x' })).toBe('ok');
		expect(await setSurveyReplacement(t.db, second, { by: 'x' })).toBe('taken');
		expect(await setSurveyReplacement(t.db, first, { by: 'x' })).toBe('ok');
		expect(await surveyReplacementState(t.db, second, { due: DUE, now: END })).toMatchObject({
			current: false,
			other: { id: first.id, title: 'Primero' }
		});
		// Otro evento tiene el suyo aparte.
		const other = await ownForm('Del otro', { eventSlug: 'otro-evento' });
		expect(await setSurveyReplacement(t.db, other, { by: 'x' })).toBe('ok');
		// Con el link (sin entrada) no puede.
		const open = await ownForm('Abierto', { access: 'link' });
		expect(await setSurveyReplacement(t.db, open, { by: 'x' })).toBe('invalid');
		expect(await surveyReplacementState(t.db, open, { due: DUE, now: END })).toBeNull();
		// Si el primero se borra, deja de valer y el segundo puede.
		await deleteForm(t.db, first, { by: 'x' });
		expect(await getSurveyReplacement(t.db, 'evento-de-prueba')).toBeNull();
		expect(await setSurveyReplacement(t.db, second, { by: 'x' })).toBe('ok');
		expect((await getSurveyReplacement(t.db, 'evento-de-prueba'))?.id).toBe(second.id);
	});

	it('si se cambia de evento, deja de valer para el anterior', async () => {
		const form = await ownForm('Contanos de la fiesta');
		await setSurveyReplacement(t.db, form, { by: 'x' });
		await saveForm(t.db, form.id, { ...form, eventSlug: 'otro-evento' }, { by: 'x' });
		expect(await getSurveyReplacement(t.db, 'evento-de-prueba')).toBeNull();
		expect(await getSurveyReplacement(t.db, 'otro-evento')).toBeNull();
	});

	it('no se ofrece si la encuesta de siempre ya salió', async () => {
		await order('evento-de-prueba', 'a@example.com');
		const { fetch } = captureFetch();
		await cron(fetch, END);
		expect(await cron(fetch, DUE + 1000)).toMatchObject({ sent: 1 });
		const form = await ownForm('Contanos de la fiesta');
		expect(await surveyReplacementState(t.db, form, { due: DUE, now: DUE + 2000 })).toMatchObject({
			current: false,
			surveySent: true
		});
		expect(await setSurveyReplacement(t.db, form, { by: 'x' })).toBe('sent');
		expect(await getSurveyReplacement(t.db, 'evento-de-prueba')).toBeNull();
	});
});
