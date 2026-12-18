/**
 * «También copiar» al duplicar un evento (duplicar.js; gorrite, Mesa 29/11): qué casillas se
 * ofrecen (solo lo que tiene el original), qué se copia según lo tildado, el formulario que es la
 * encuesta (solo con la encuesta y los formularios) y que nunca se copian respuestas ni envíos.
 * D1 de miniflare; eventos y datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import {
	chosenGeneral,
	createField,
	setChosenGeneral,
	listOwnFields
} from '$lib/server/tickets/signupFields.js';
import {
	ensureEventSurvey,
	getEventSurvey,
	getForm,
	listResponses,
	setFormOpen
} from '$lib/server/formularios/store.js';
import {
	getSurveyReplacement,
	setSurveyReplacement
} from '$lib/server/formularios/surveyReplacement.js';
import {
	listEventTemplateOverrides,
	saveEventTemplateOverride
} from '$lib/server/tickets/templates.js';
import {
	COPY_CHOSEN_FIELD,
	copyFromSource,
	copyOptions,
	copySummary,
	readCopyChoice,
	setUpNewEvent
} from './duplicar.js';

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
});

const by = { by: 'admin-de-prueba' };
const QUESTIONS = JSON.stringify([
	{ id: 'q1', kind: 'text', label: '¿Qué tal?', required: false, options: [] }
]);

/**
 * Un formulario propio del evento, abierto, con una respuesta y un envío (datos inventados).
 * @param {string} title @param {string} [eventSlug]
 */
async function ownForm(title, eventSlug = 'original') {
	const row = await t.db
		.prepare(
			`INSERT INTO forms (slug, kind, title, questions, access, privacy, audience, event_slug, open,
				send_at, created_at, updated_at, updated_by, mail_subject)
			VALUES (?1, 'form', ?2, ?3, 'ticket', 'named', 'admins', ?4, 1, 5, 1, 1, 'x', 'Asunto propio')
			RETURNING id`
		)
		.bind(`f-${title.toLowerCase().replace(/\W+/g, '-')}`, title, QUESTIONS, eventSlug)
		.first();
	const id = Number(row?.id);
	await t.db.batch([
		t.db
			.prepare(
				`INSERT INTO form_responses (form_id, answers, day, anonymous, name, email)
				VALUES (?1, '[]', '2099-01-01', 0, 'Persona Demo', 'demo@example.com')`
			)
			.bind(id),
		t.db
			.prepare(
				"INSERT INTO form_sends (order_id, form_id, sent_at, status) VALUES ('o-1', ?1, 1, 'sent')"
			)
			.bind(id)
	]);
	return id;
}

/** @param {string} slug */
const formsOf = async (slug) =>
	(
		await t.db
			.prepare(
				"SELECT id, title, open, send_at FROM forms WHERE kind = 'form' AND event_slug = ?1 ORDER BY id"
			)
			.bind(slug)
			.all()
	).results;

/** @param {Record<string, string | string[]> | null} fields */
function formData(fields) {
	const fd = new FormData();
	if (!fields) return fd;
	fd.set(COPY_CHOSEN_FIELD, '1');
	for (const [k, v] of Object.entries(fields))
		for (const one of Array.isArray(v) ? v : [v]) fd.append(k, one);
	return fd;
}

describe('readCopyChoice', () => {
	it('sin la elección (un pedido de antes), lo de siempre: preguntas y encuesta', () => {
		expect([...readCopyChoice(formData(null))]).toEqual(['preguntas', 'encuesta']);
	});
	it('con la elección, solo lo tildado y conocido (nada tildado: nada)', () => {
		expect([...readCopyChoice(formData({ copiar: ['mails', 'formularios', 'otra'] }))]).toEqual([
			'formularios',
			'mails'
		]);
		expect([...readCopyChoice(formData({}))]).toEqual([]);
	});
});

describe('copySummary', () => {
	it('arma la frase para Actividad', () => {
		const none = { preguntas: 0, encuesta: false, formularios: 0, mails: 0, replacement: false };
		expect(copySummary('original', none)).toBe('');
		expect(copySummary('original', { ...none, preguntas: 2, encuesta: true })).toBe(
			'Copió de original 2 preguntas y la encuesta'
		);
		expect(copySummary('original', { ...none, preguntas: 1, formularios: 1, mails: 2 })).toBe(
			'Copió de original 1 pregunta, 1 formulario y 2 mails con texto propio'
		);
	});
});

describe('copyOptions', () => {
	it('sin nada atado, ninguna casilla', async () => {
		expect(await copyOptions(t.db, 'original')).toEqual([]);
		expect(await copyOptions(null, 'original')).toEqual([]);
	});

	it('solo lo que tiene el original; preguntas y encuesta tildadas, lo nuevo no', async () => {
		await createField(
			t.db,
			'original',
			{
				label: 'Talle',
				kind: 'text',
				required: false,
				options: [],
				perTicket: false,
				ticketTypes: []
			},
			by
		);
		await ensureEventSurvey(t.db, 'original', by);
		await ownForm('Propuestas');
		await saveEventTemplateOverride(t.db, 'original', 'tickets', { subject: 'Tu entrada' }, by);
		const options = await copyOptions(t.db, 'original');
		expect(options.map((o) => [o.kind, o.checked])).toEqual([
			['preguntas', true],
			['encuesta', true],
			['formularios', false],
			['mails', false]
		]);
		expect(options[0].label).toBe('Preguntas de inscripción (1)');
		expect(options[1].label).toBe('Encuesta (prendida)');
		expect(options[2].label).toBe('Formularios (1)');
		expect(options[3].label).toBe('Mails con texto propio (1)');
	});

	it('con un formulario como la encuesta, la casilla de la encuesta lo nombra', async () => {
		const id = await ownForm('Cómo la pasaste');
		expect(await setSurveyReplacement(t.db, /** @type {any} */ (await getForm(t.db, id)), by)).toBe(
			'ok'
		);
		const options = await copyOptions(t.db, 'original');
		expect(options.find((o) => o.kind === 'encuesta')?.label).toBe(
			'Encuesta (el formulario «Cómo la pasaste»)'
		);
	});
});

describe('copyFromSource', () => {
	it('lo de siempre: preguntas y encuesta, y no los formularios ni los mails', async () => {
		const general = await createField(
			t.db,
			null,
			{
				label: '¿Cómo te enteraste?',
				kind: 'text',
				required: false,
				options: [],
				perTicket: false,
				ticketTypes: []
			},
			by
		);
		await setChosenGeneral(t.db, 'original', [/** @type {any} */ (general).id], {});
		await createField(
			t.db,
			'original',
			{
				label: 'Talle',
				kind: 'text',
				required: false,
				options: [],
				perTicket: false,
				ticketTypes: []
			},
			by
		);
		await ensureEventSurvey(t.db, 'original', by);
		await ownForm('Propuestas');
		await saveEventTemplateOverride(t.db, 'original', 'tickets', { subject: 'Tu entrada' }, by);
		const { copied, warnings } = await copyFromSource(t.db, null, {
			source: 'original',
			slug: 'copia',
			by: 'admin-de-prueba',
			kinds: readCopyChoice(formData(null))
		});
		expect(warnings).toEqual([]);
		expect(copied).toMatchObject({ preguntas: 1, encuesta: true, formularios: 0, mails: 0 });
		expect((await listOwnFields(t.db, 'copia')).map((f) => f.label)).toEqual(['Talle']);
		expect(await getEventSurvey(t.db, 'copia')).not.toBeNull();
		expect(await formsOf('copia')).toEqual([]);
		expect((await listEventTemplateOverrides(t.db, 'copia')).size).toBe(0);
	});

	it('nada tildado: no copia nada (ni la encuesta)', async () => {
		await ensureEventSurvey(t.db, 'original', by);
		const { copied } = await copyFromSource(t.db, null, {
			source: 'original',
			slug: 'copia',
			by: 'admin-de-prueba',
			kinds: new Set()
		});
		expect(copied).toMatchObject({ preguntas: 0, encuesta: false, formularios: 0, mails: 0 });
		expect(await getEventSurvey(t.db, 'copia')).toBeNull();
	});

	it('formularios: cerrados, del evento nuevo, con sus preguntas y ajustes, sin respuestas ni envíos', async () => {
		const id = await ownForm('Propuestas');
		await ownForm('De otro evento', 'otro');
		const { copied } = await copyFromSource(t.db, null, {
			source: 'original',
			slug: 'copia',
			by: 'admin-de-prueba',
			kinds: new Set(['formularios'])
		});
		expect(copied.formularios).toBe(1);
		const [row] = await formsOf('copia');
		expect(row).toMatchObject({ title: 'Propuestas', open: 0, send_at: null });
		const copy = /** @type {any} */ (await getForm(t.db, Number(row.id)));
		const source = /** @type {any} */ (await getForm(t.db, id));
		expect(copy).toMatchObject({
			access: 'ticket',
			privacy: 'named',
			audience: 'admins',
			eventSlug: 'copia',
			mailSubject: 'Asunto propio'
		});
		expect(copy.questions).toEqual(source.questions);
		expect(copy.slug).not.toBe(source.slug);
		expect(await listResponses(t.db, copy.id)).toEqual([]);
		const sends = await t.db
			.prepare('SELECT COUNT(*) AS n FROM form_sends WHERE form_id = ?1')
			.bind(copy.id)
			.first();
		expect(Number(sends?.n)).toBe(0);
		// El original no se toca.
		expect(source.open).toBe(true);
		expect(await listResponses(t.db, id)).toHaveLength(1);
	});

	it('el formulario que es la encuesta: en la copia también, solo con encuesta y formularios', async () => {
		const id = await ownForm('Cómo la pasaste');
		await setSurveyReplacement(t.db, /** @type {any} */ (await getForm(t.db, id)), by);

		// Solo los formularios: se copia, pero no es la encuesta de la copia.
		await copyFromSource(t.db, null, {
			source: 'original',
			slug: 'copia-a',
			by: 'admin-de-prueba',
			kinds: new Set(['formularios'])
		});
		expect(await formsOf('copia-a')).toHaveLength(1);
		expect(await getSurveyReplacement(t.db, 'copia-a')).toBeNull();

		// Solo la encuesta: sin el formulario, nada a qué apuntar.
		await copyFromSource(t.db, null, {
			source: 'original',
			slug: 'copia-b',
			by: 'admin-de-prueba',
			kinds: new Set(['encuesta'])
		});
		expect(await getSurveyReplacement(t.db, 'copia-b')).toBeNull();

		// Las dos: la copia del formulario es la encuesta de la copia (abierta, como el original).
		const { copied, warnings } = await copyFromSource(t.db, null, {
			source: 'original',
			slug: 'copia-c',
			by: 'admin-de-prueba',
			kinds: new Set(['encuesta', 'formularios'])
		});
		expect(warnings).toEqual([]);
		expect(copied.replacement).toBe(true);
		const [row] = await formsOf('copia-c');
		const replacement = await getSurveyReplacement(t.db, 'copia-c');
		expect(replacement?.id).toBe(Number(row.id));
		expect(replacement?.open).toBe(true);
		// El del original sigue siendo la encuesta del original.
		expect((await getSurveyReplacement(t.db, 'original'))?.id).toBe(id);
	});

	it('un formulario-encuesta cerrado en el original queda cerrado en la copia', async () => {
		const id = await ownForm('Cómo la pasaste');
		await setSurveyReplacement(t.db, /** @type {any} */ (await getForm(t.db, id)), by);
		await setFormOpen(t.db, id, false, by);
		await copyFromSource(t.db, null, {
			source: 'original',
			slug: 'copia',
			by: 'admin-de-prueba',
			kinds: new Set(['encuesta', 'formularios'])
		});
		expect((await getSurveyReplacement(t.db, 'copia'))?.open).toBe(false);
	});

	it('mails: los textos propios, sin pisar los que ya tenga el nuevo', async () => {
		await saveEventTemplateOverride(t.db, 'original', 'tickets', { subject: 'Tu entrada' }, by);
		await saveEventTemplateOverride(t.db, 'original', 'reminder', { heading: 'Mañana' }, by);
		const { copied } = await copyFromSource(t.db, null, {
			source: 'original',
			slug: 'copia',
			by: 'admin-de-prueba',
			kinds: new Set(['mails'])
		});
		expect(copied.mails).toBe(2);
		const mails = await listEventTemplateOverrides(t.db, 'copia');
		expect(mails.get('tickets')?.subject).toBe('Tu entrada');
		expect(mails.get('reminder')?.heading).toBe('Mañana');
		const again = await copyFromSource(t.db, null, {
			source: 'original',
			slug: 'copia',
			by: 'admin-de-prueba',
			kinds: new Set(['mails'])
		});
		expect(again.copied.mails).toBe(0);
	});
});

describe('setUpNewEvent: las generales «Usar en los eventos nuevos»', () => {
	/** @param {string} label @param {boolean} onNewEvents */
	const general = async (label, onNewEvents) =>
		/** @type {{ id: number }} */ (
			await createField(
				t.db,
				null,
				{ label, kind: 'text', required: false, options: [], onNewEvents },
				by
			)
		).id;

	it('un evento nuevo las elige solas, para todas las entradas; al duplicar, suma las que falten', async () => {
		const enteraste = await general('¿Cómo te enteraste?', true);
		const talle = await general('Talle', false);
		const pronombres = await general('Pronombres', true);
		// Sin original: solo las marcadas.
		await setUpNewEvent(t.db, null, { source: null, slug: 'nuevo', ...by, kinds: new Set() });
		expect(await chosenGeneral(t.db, 'nuevo')).toEqual([
			{ id: enteraste, ticketTypes: [] },
			{ id: pronombres, ticketTypes: [] }
		]);
		// Duplicando: la elección del original como estaba, más las marcadas que no tenía.
		await setChosenGeneral(t.db, 'original', [talle, enteraste], { [enteraste]: ['general'] });
		await setUpNewEvent(t.db, null, {
			source: 'original',
			slug: 'copia',
			...by,
			kinds: readCopyChoice(formData(null))
		});
		expect(await chosenGeneral(t.db, 'copia')).toEqual([
			{ id: talle, ticketTypes: [] },
			{ id: enteraste, ticketTypes: ['general'] },
			{ id: pronombres, ticketTypes: [] }
		]);
	});
});
