/**
 * Comunidad › Formularios por las rutas del panel (docs/formularios.md): solo admins y solo con el
 * interruptor (si no, 404); crear y copiar una plantilla; guardar (dirección única, preguntas en
 * su orden, evento que exista); pasar un formulario con nombre a anónimo esconde los nombres de lo
 * que ya llegó (página y CSV); todo queda en Actividad; la encuesta de un evento se apaga desde su
 * ficha; un formulario «quienes tenían entrada» se usa como la encuesta del evento (y se deshace);
 * los links por entrada de un formulario «quienes tenían entrada». D1 de miniflare; datos
 * inventados (example.com).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const meta = {
	title: 'Fiesta de prueba',
	start: '2099-12-01T20:00-03:00',
	status: 'abierto',
	location: 'Lugar de prueba',
	payment_methods: ['transferencia'],
	tickets: [{ id: 'general', name: 'General', price: 8000, capacity: 10 }]
};
const SLUG = 'fiesta-de-prueba';

vi.mock('$lib/server/tickets/events.js', async (importOriginal) => {
	const actual = /** @type {any} */ (await importOriginal());
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	return {
		...actual,
		isValidEventSlug: () => true,
		getEventMeta: async (/** @type {string} */ slug) => (slug === SLUG ? meta : null),
		getEventTickets: async (/** @type {string} */ slug, /** @type {any} */ opts) =>
			slug === SLUG ? parseTicketConfig(meta, opts) : null,
		listTicketedEvents: async () => [{ slug: SLUG, config: parseTicketConfig(meta, {}) }]
	};
});
const env = vi.hoisted(() => ({ value: /** @type {Record<string, string>} */ ({}) }));
vi.mock('$env/dynamic/private', () => ({ env: env.value }));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth.js';
import { clearFlagCache } from '$lib/server/flags.js';
import { getForm, listForms, saveResponse } from '$lib/server/formularios/store.js';
import * as list from './+page.server.js';
import * as editor from './[id]/+page.server.js';
import * as respuestas from './[id]/respuestas/+page.server.js';
import * as csv from './[id]/respuestas/respuestas.csv/+server.js';
import * as encuesta from '../../eventos/[slug]/encuesta/+page.server.js';
import * as porDefecto from './por-defecto/+page.server.js';
import { getFormDefaults } from '$lib/server/formularios/defaults.js';
import { checkInviteToken } from '$lib/server/formularios/invite.js';
import { applyPayment, reserveOrder } from '$lib/server/tickets/orders.js';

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

const admin = { id: ADMINS[0].id, login: ADMINS[0].login };

/**
 * @param {{ path?: string, params?: Record<string, string>, form?: Record<string, string>,
 *   user?: any }} [o]
 */
function fakeEvent({
	path = '/admin/comunidad/formularios',
	params = {},
	form,
	user = admin
} = {}) {
	const url = new URL(path, 'https://kinkyvibe.ar');
	const body = new FormData();
	for (const [k, v] of Object.entries(form ?? {})) body.append(k, v);
	/** @type {any} */
	const event = {
		url,
		params,
		platform: t.platform,
		locals: { user, user_token: user ? 'token-de-prueba' : null },
		setHeaders: () => {},
		cookies: { get: () => undefined, set: () => {}, delete: () => {} },
		getClientAddress: () => '203.0.113.9',
		request: new Request(url, { method: form ? 'POST' : 'GET', body: form ? body : undefined })
	};
	return event;
}

/** @param {() => unknown} fn @returns {Promise<any>} */
async function thrown(fn) {
	try {
		await fn();
		return null;
	} catch (e) {
		return e;
	}
}

/** Crea un formulario por la acción y devuelve su id. @param {string} title */
async function create(title) {
	const r = await thrown(() => list.actions.create(fakeEvent({ form: { title } })));
	expect(r?.status).toBe(303);
	return Number(String(r.location).split('/').pop());
}

/** @param {number} id @param {Record<string, string>} values */
function save(id, values) {
	return editor.actions.save(
		fakeEvent({
			params: { id: String(id) },
			form: {
				title: 'Pedido de beca',
				slug: 'beca',
				intro: '',
				access: 'link',
				privacy: 'named',
				audience: 'admins',
				eventSlug: '',
				questions: JSON.stringify([
					{ id: 'p1', kind: 'text', label: '¿Para qué evento?', required: true, options: [] },
					{ kind: 'rating', label: '¿Cuánto te sirve?', required: false, options: [] }
				]),
				...values
			}
		})
	);
}

describe('permisos', () => {
	it('sin interruptor, 404 (también en las acciones y el CSV)', async () => {
		env.value.FORMULARIOS_ENABLED = '0';
		clearFlagCache();
		expect((await thrown(() => list.load(fakeEvent())))?.status).toBe(404);
		expect(
			(await thrown(() => list.actions.create(fakeEvent({ form: { title: 'x' } }))))?.status
		).toBe(404);
		expect((await thrown(() => csv.GET(fakeEvent({ params: { id: '1' } }))))?.status).toBe(404);
		expect((await thrown(() => encuesta.load(fakeEvent({ params: { slug: SLUG } }))))?.status).toBe(
			404
		);
		expect((await thrown(() => porDefecto.load(fakeEvent())))?.status).toBe(404);
		expect((await thrown(() => porDefecto.actions.save(fakeEvent({ form: {} }))))?.status).toBe(
			404
		);
	});

	it('solo admins', async () => {
		const notAdmin = { id: 1, login: 'no-admin' };
		expect((await thrown(() => list.load(fakeEvent({ user: notAdmin }))))?.status).toBe(403);
		expect(
			(
				await thrown(() =>
					editor.actions.save(fakeEvent({ params: { id: '1' }, form: {}, user: notAdmin }))
				)
			)?.status
		).toBe(403);
		expect((await thrown(() => list.load(fakeEvent({ user: null }))))?.status).toBe(303);
		expect(
			(await thrown(() => porDefecto.actions.save(fakeEvent({ form: {}, user: notAdmin }))))?.status
		).toBe(403);
		expect(
			(
				await thrown(() =>
					encuesta.actions.saveMail(fakeEvent({ params: { slug: SLUG }, form: {}, user: notAdmin }))
				)
			)?.status
		).toBe(403);
	});
});

describe('lista, crear y copiar', () => {
	it('la lista trae las plantillas; «Usar esta plantilla» hace una copia cerrada', async () => {
		const data = /** @type {any} */ (await list.load(fakeEvent()));
		expect(data.templates.map((/** @type {any} */ f) => f.title)).toEqual(
			expect.arrayContaining(['Pedido de beca', 'Proponé un taller o una colaboración'])
		);
		const beca = data.templates.find((/** @type {any} */ f) => f.title === 'Pedido de beca');
		const r = await thrown(() => list.actions.copy(fakeEvent({ form: { id: String(beca.id) } })));
		expect(r?.status).toBe(303);
		const id = Number(String(r.location).split('/').pop());
		expect(await getForm(t.db, id)).toMatchObject({
			kind: 'form',
			open: false,
			slug: 'pedido-de-beca'
		});
	});
});

describe('guardar', () => {
	it('guarda lo general y las preguntas en su orden; la dirección no se repite', async () => {
		const a = await create('Uno');
		const b = await create('Dos');
		expect(await save(a, {})).toMatchObject({ save: { ok: true } });
		const form = await getForm(t.db, a);
		expect(form).toMatchObject({ slug: 'beca', title: 'Pedido de beca', privacy: 'named' });
		expect(form?.questions.map((q) => q.label)).toEqual(['¿Para qué evento?', '¿Cuánto te sirve?']);
		expect(form?.questions[1]).toMatchObject({ kind: 'rating', low: 'Mal', high: 'Re bien' });
		const dup = /** @type {any} */ (await save(b, {}));
		expect(dup.status).toBe(400);
		expect(dup.data.save.errors.slug).toMatch(/ya la usa otro/);
	});

	it('«quienes tenían entrada» pide un evento que venda entradas', async () => {
		const a = await create('Uno');
		const r = /** @type {any} */ (await save(a, { access: 'ticket', eventSlug: 'no-existe' }));
		expect(r.data.save.errors.eventSlug).toBeTruthy();
		expect(await save(a, { access: 'ticket', eventSlug: SLUG })).toMatchObject({
			save: { ok: true }
		});
	});

	it('queda en Actividad, con el cambio de privacidad', async () => {
		const a = await create('Uno');
		await save(a, {});
		await save(a, { privacy: 'anonymous' });
		const { results } = await t.db
			.prepare("SELECT action, summary FROM admin_audit WHERE action LIKE 'form.%' ORDER BY id")
			.all();
		expect(results.map((r) => r.action)).toEqual(['form.create', 'form.save', 'form.save']);
		expect(results[2].summary).toMatch(/Con nombre → Anónimo/);
	});
});

describe('pasar a anónimo esconde los nombres de lo que ya llegó', () => {
	it('en la página y en el CSV; volver a «Con nombre» los muestra', async () => {
		const id = await create('Uno');
		await save(id, {});
		for (const name of ['Persona Uno', 'Persona Dos']) {
			await saveResponse(t.db, {
				formId: id,
				answers: [
					{ id: 'p1', label: '¿Para qué evento?', value: `Respuesta ${name.length}${name.at(-1)}` }
				],
				identity: { name, email: `${name.split(' ')[1].toLowerCase()}@example.com` }
			});
		}
		const named = /** @type {any} */ (
			await respuestas.load(fakeEvent({ params: { id: String(id) } }))
		);
		expect(named.responses.map((/** @type {any} */ r) => r.name).sort()).toEqual([
			'Persona Dos',
			'Persona Uno'
		]);
		await save(id, { privacy: 'anonymous' });
		const anon = /** @type {any} */ (
			await respuestas.load(fakeEvent({ params: { id: String(id) } }))
		);
		expect(anon.total).toBe(2);
		expect(anon.shuffled).toBe(true);
		expect(
			anon.responses.every((/** @type {any} */ r) => r.name === null && r.email === null)
		).toBe(true);
		const text = await (await csv.GET(fakeEvent({ params: { id: String(id) } }))).text();
		expect(text).not.toContain('Persona');
		expect(text).not.toContain('example.com');
		expect(text).toContain('Respuesta 11o');
		await save(id, { privacy: 'named' });
		const again = /** @type {any} */ (
			await respuestas.load(fakeEvent({ params: { id: String(id) } }))
		);
		expect(again.responses.some((/** @type {any} */ r) => r.name === 'Persona Uno')).toBe(true);
	});
});

describe('encuesta del evento (ficha › Mails › Encuesta)', () => {
	it('el load no crea nada; apagarla la crea cerrada y el cron ya no la manda', async () => {
		const data = /** @type {any} */ (await encuesta.load(fakeEvent({ params: { slug: SLUG } })));
		expect(data.survey).toBeNull();
		expect(data.on).toBe(true);
		expect(data.mail.subject).toBe('¿Cómo la pasaste? Contanos en un minuto');
		expect((await listForms(t.db)).filter((f) => f.kind === 'survey')).toHaveLength(0);
		await encuesta.actions.setOpen(fakeEvent({ params: { slug: SLUG }, form: { other: '1' } }));
		const surveys = (await listForms(t.db)).filter((f) => f.kind === 'survey');
		expect(surveys).toHaveLength(1);
		expect(surveys[0]).toMatchObject({ open: false, eventSlug: SLUG, privacy: 'anonymous' });
		await encuesta.actions.setOpen(fakeEvent({ params: { slug: SLUG }, form: { open: 'on' } }));
		expect((await getForm(t.db, surveys[0].id))?.open).toBe(true);
	});
});

describe('usar un formulario como la encuesta del evento', () => {
	it('se elige desde su editor, la ficha del evento lo muestra y se deshace', async () => {
		const id = await create('Contanos de la fiesta');
		await save(id, { slug: 'contanos', access: 'ticket', eventSlug: SLUG });
		const params = { id: String(id) };
		let data = /** @type {any} */ (await editor.load(fakeEvent({ params })));
		expect(data.asSurvey).toMatchObject({ current: false, other: null, surveySent: false });
		expect(await editor.actions.useAsSurvey(fakeEvent({ params, form: {} }))).toEqual({
			asSurvey: { ok: true }
		});
		data = /** @type {any} */ (await editor.load(fakeEvent({ params })));
		expect(data.asSurvey).toMatchObject({ current: true, locked: false });
		expect(data.form.open).toBe(true);
		const ficha = /** @type {any} */ (await encuesta.load(fakeEvent({ params: { slug: SLUG } })));
		expect(ficha.replacement).toEqual({ id, title: 'Pedido de beca', open: true });
		// Otro formulario del mismo evento no puede.
		const other = await create('Otro');
		await save(other, { slug: 'otro', access: 'ticket', eventSlug: SLUG });
		const taken = /** @type {any} */ (
			await editor.actions.useAsSurvey(fakeEvent({ params: { id: String(other) }, form: {} }))
		);
		expect(taken.status).toBe(409);
		expect(await editor.actions.stopAsSurvey(fakeEvent({ params, form: {} }))).toEqual({
			asSurvey: { ok: true }
		});
		const after = /** @type {any} */ (await encuesta.load(fakeEvent({ params: { slug: SLUG } })));
		expect(after.replacement).toBeNull();
		const { results } = await t.db
			.prepare("SELECT action FROM admin_audit WHERE action LIKE 'form.as_survey%' ORDER BY id")
			.all();
		expect(results.map((r) => r.action)).toEqual(['form.as_survey', 'form.as_survey_undo']);
	});
});

describe('links por entrada', () => {
	it('el load trae un link por entrada de cada compra, con si respondió y si ya recibió el mail', async () => {
		const id = await create('Para quienes tienen entrada');
		expect(await save(id, { access: 'ticket', eventSlug: SLUG, slug: 'con-entrada' })).toEqual({
			save: { ok: true, message: 'Guardado.' }
		});
		/** @param {string[]} names */
		const approved = async (names, n = 1) => {
			const r = /** @type {any} */ (
				await reserveOrder(t.db, {
					eventSlug: SLUG,
					type: { id: 'general', price: 8000, capacity: 10 },
					quantity: names.length,
					holders: names.map((name) => ({ name, pronouns: 'elle' })),
					buyer: { name: names[0], pronouns: 'elle', email: 'compra@example.com', dni: '1' }
				})
			);
			await applyPayment(t.db, {
				id: n,
				status: 'approved',
				external_reference: r.order.id,
				transaction_amount: 8000 * names.length,
				currency_id: 'ARS'
			});
			return /** @type {string} */ (r.order.id);
		};
		const two = await approved(['Titular Uno', 'Titular Dos'], 1);
		// Una orden sin el mail todavía: aparece después, «pending» (para «Mandar ahora» o copiar).
		const unsent = await approved(['Sin Mail'], 2);
		await t.db
			.prepare(
				"INSERT INTO form_sends (order_id, form_id, sent_at, status, attempts) VALUES (?1, ?2, 1, 'sent', 1)"
			)
			.bind(two, id)
			.run();
		await saveResponse(t.db, {
			formId: id,
			answers: [],
			identity: null,
			invite: { orderId: two, ticket: 2 }
		});
		const data = /** @type {any} */ (
			await editor.load(
				fakeEvent({ path: `/admin/comunidad/formularios/${id}`, params: { id: String(id) } })
			)
		);
		expect(
			data.ticketLinks.map((/** @type {any} */ l) => [l.holderName, l.ticket, l.used, l.state])
		).toEqual([
			['Titular Uno', 1, false, 'sent'],
			['Titular Dos', 2, true, 'sent'],
			['Sin Mail', 1, false, 'pending']
		]);
		for (const l of data.ticketLinks) {
			const url = new URL(l.url);
			expect(url.origin).toBe('https://kinkyvibe.ar');
			expect(url.pathname).toBe('/formularios/con-entrada');
			expect(await checkInviteToken(t.db, id, url.hash.slice(1))).toEqual({
				orderId: l.state === 'sent' ? two : unsent,
				ticket: l.ticket
			});
		}
		expect(data.stats.used).toBe(1);
		// Un formulario abierto a cualquiera no tiene links.
		const other = await create('Abierto');
		await save(other, { slug: 'abierto' });
		const plain = /** @type {any} */ (
			await editor.load(fakeEvent({ params: { id: String(other) } }))
		);
		expect(plain.ticketLinks).toBeNull();
	});
});

describe('Cómo salen por defecto', () => {
	const valid = {
		surveyAuto: 'on',
		surveyDelayDays: '2',
		surveyPrivacy: 'choose',
		surveyAudience: 'admins',
		formAccess: 'account',
		formPrivacy: 'anonymous',
		surveyMailSubject: 'Contanos de {{evento}}',
		surveyMailBody: '',
		formMailSubject: '',
		formMailBody: ''
	};

	it('sin guardar, lo de siempre; guardado, vale para lo nuevo y queda en Actividad', async () => {
		const before = /** @type {any} */ (await porDefecto.load(fakeEvent()));
		expect(before.defaults).toMatchObject({ surveyAuto: true, surveyDelayDays: 1 });
		expect(before.surveyTemplateId).toEqual(expect.any(Number));
		const bad = /** @type {any} */ (
			await porDefecto.actions.save(fakeEvent({ form: { ...valid, surveyDelayDays: '99' } }))
		);
		expect(bad.status).toBe(400);
		expect(bad.data.save.errors.surveyDelayDays).toBeTruthy();
		const r = /** @type {any} */ (await porDefecto.actions.save(fakeEvent({ form: valid })));
		expect(r.save.ok).toBe(true);
		expect(await getFormDefaults(t.db)).toMatchObject({
			surveyDelayDays: 2,
			surveyPrivacy: 'choose',
			surveyMailSubject: 'Contanos de {{evento}}'
		});
		// Un formulario nuevo sale con lo elegido.
		const id = await create('Nuevo');
		expect(await getForm(t.db, id)).toMatchObject({ access: 'account', privacy: 'anonymous' });
		// La encuesta del evento, también.
		const data = /** @type {any} */ (await encuesta.load(fakeEvent({ params: { slug: SLUG } })));
		expect(data.mail.subject).toBe('Contanos de Fiesta de prueba');
		expect(data.privacy).toBe('choose');
		const audit = await t.db
			.prepare("SELECT summary FROM admin_audit WHERE action = 'form.defaults'")
			.first();
		expect(audit?.summary).toBe('Cambió cómo salen por defecto los formularios');
	});

	it('«Ver cómo queda» muestra el mail sin guardar nada', async () => {
		const r = /** @type {any} */ (
			await porDefecto.actions.previewMail(fakeEvent({ form: { ...valid, previewKind: 'survey' } }))
		);
		expect(r.preview.mail.subject).toBe('Contanos de Fiesta de ejemplo');
		expect((await getFormDefaults(t.db)).surveyMailSubject).toBe('');
	});
});

describe('el mail y borrar la encuesta (ficha › Mails › Encuesta)', () => {
	it('la vista previa no crea la encuesta; guardar el mail sí, y vale para ese evento', async () => {
		const params = { slug: SLUG };
		const preview = /** @type {any} */ (
			await encuesta.actions.previewMail(
				fakeEvent({ params, form: { mailSubject: 'Hola {{evento}}', mailBody: '' } })
			)
		);
		expect(preview.mail.preview.subject).toBe('Hola Fiesta de prueba');
		expect((await listForms(t.db)).filter((f) => f.kind === 'survey')).toHaveLength(0);
		const bad = /** @type {any} */ (
			await encuesta.actions.saveMail(
				fakeEvent({ params, form: { mailSubject: '', mailBody: '<b>no</b>' } })
			)
		);
		expect(bad.status).toBe(400);
		await encuesta.actions.saveMail(
			fakeEvent({ params, form: { mailSubject: 'Hola {{evento}}', mailBody: '' } })
		);
		const data = /** @type {any} */ (await encuesta.load(fakeEvent({ params })));
		expect(data.survey.mailSubject).toBe('Hola {{evento}}');
		expect(data.mail.subject).toBe('Hola Fiesta de prueba');
	});

	it('borrarla la apaga para el evento; se recupera desde Actividad', async () => {
		const params = { slug: SLUG };
		await encuesta.actions.setOpen(fakeEvent({ params, form: { open: 'on' } }));
		const r = /** @type {any} */ (await encuesta.actions.delete(fakeEvent({ params, form: {} })));
		expect(r.remove.ok).toBe(true);
		const data = /** @type {any} */ (await encuesta.load(fakeEvent({ params })));
		expect(data).toMatchObject({ survey: null, deleted: true, on: false });
		expect(
			(await thrown(() => encuesta.actions.setOpen(fakeEvent({ params, form: { open: 'on' } }))))
				?.status
		).toBe(409);
	});

	it('borrar un formulario desde su editor lleva a la lista', async () => {
		const id = await create('Para borrar');
		const r = await thrown(() =>
			editor.actions.delete(fakeEvent({ params: { id: String(id) }, form: {} }))
		);
		expect(r?.status).toBe(303);
		expect(await getForm(t.db, id)).toBeNull();
		const data = /** @type {any} */ (
			await list.load(fakeEvent({ path: '/admin/comunidad/formularios?borrado=1' }))
		);
		expect(data.deleted).toBe(true);
	});
});
