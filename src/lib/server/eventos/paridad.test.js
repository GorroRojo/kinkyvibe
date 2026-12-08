/**
 * Paridad entre los caminos que arman un evento desde otro (gorrite: «make sure they're either the
 * same feature or they have feature-parity»): Duplicar, la carga rápida de la agenda (y el conector
 * de Claude, que usa su action) y la importación de la planilla. Todos copian lo del original que
 * vive en la base por ./duplicar.js (`sourceLinks` antes de guardar, `copyFromSource` después) y
 * ofrecen las mismas casillas (`copyOptions`, el componente CopyChoices). Si un camino se separa,
 * esto falla. D1 de miniflare; eventos, imagen, lugar y datos inventados.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth';
import { fakeRequestEvent } from '$lib/server/series/fixtures.js';
import { saveObject } from '$lib/server/objects/save.js';
import { clearDbPostCache, setContentDB } from '$lib/server/contenido/repo.js';
import { setEventVenue } from '$lib/server/amigues/venues.js';
import { venuePickerData } from '$lib/server/amigues/eventFormVenue.js';
import { storeImage } from '$lib/server/media/library.js';
import { solidPng } from '$lib/server/media/testing.js';
import { chosenGeneralIds, createField, listOwnFields } from '$lib/server/tickets/signupFields.js';
import { ensureEventSurvey, getEventSurvey } from '$lib/server/formularios/store.js';
import {
	listEventTemplateOverrides,
	saveEventTemplateOverride
} from '$lib/server/tickets/templates.js';
import { COPY_KINDS, copyOptions } from './duplicar.js';
import { createImportedDrafts, takenEventSlugs } from './importarBase.js';

vi.mock('$env/dynamic/private', () => ({ env: {} }));

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});

const SOURCE = 'fiesta-paridad-2099-10';
const admin = { id: ADMINS[0].id, login: ADMINS[0].login };
const by = { by: 'admin-de-prueba' };

/** @type {{ image: number, venue: number }} */
let ids;

beforeEach(async () => {
	await resetDB(t.db);
	setContentDB(t.db);
	clearDbPostCache();
	const venue = await saveObject(
		t.db,
		{ type: 'perfil', slug: 'sala-paridad', title: 'Sala Inventada', data: { kind: 'lugar' } },
		{ actor: 'prueba' }
	);
	const { image } = await storeImage(
		t.db,
		t.env.MEDIA,
		{ bytes: solidPng(8, 8), name: 'fiesta.png', alt: 'Cuadrado de prueba' },
		{ actor: 'prueba' }
	);
	await saveObject(
		t.db,
		{
			type: 'evento',
			slug: SOURCE,
			title: 'Fiesta Paridad (4ª Edición)',
			data: {
				summary: 'Una fiesta inventada.',
				status: 'abierto',
				start: '2099-10-02T22:00-03:00',
				tags: ['español', 'pago', 'AMBA'],
				location_name: 'Sala Inventada',
				body: 'Texto inventado.'
			},
			edges: { portada: [image.id] }
		},
		{ actor: 'prueba' }
	);
	expect(
		(await setEventVenue(t.db, { eventSlug: SOURCE, venueId: venue.id, privacy: null, by: 'x' })).ok
	).toBe(true);
	await createField(
		t.db,
		SOURCE,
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
	await ensureEventSurvey(t.db, SOURCE, by);
	await t.db
		.prepare(
			`INSERT INTO forms (slug, kind, title, questions, access, privacy, audience, event_slug, open,
				created_at, updated_at, updated_by)
			VALUES ('f-propuestas', 'form', 'Propuestas', '[]', 'ticket', 'named', 'admins', ?1, 1, 1, 1, 'x')`
		)
		.bind(SOURCE)
		.run();
	await saveEventTemplateOverride(t.db, SOURCE, 'tickets', { subject: 'Tu entrada' }, by);
	ids = { image: image.id, venue: venue.id };
	clearDbPostCache();
});

/**
 * Lo que el evento nuevo trae del original (lo que vive en la base).
 * @param {string} slug
 */
async function carried(slug) {
	const edges = /** @type {any[]} */ (
		(
			await t.db
				.prepare(
					`SELECT e.kind, e.to_id, json_extract(e.data, '$.privacy') AS privacy FROM edges e
					JOIN objects o ON o.id = e.from_id WHERE o.type = 'evento' AND o.slug = ?1
					AND e.kind IN ('portada', 'lugar') ORDER BY e.kind`
				)
				.bind(slug)
				.all()
		).results
	);
	const forms = /** @type {any} */ (
		await t.db
			.prepare("SELECT COUNT(*) AS n FROM forms WHERE kind = 'form' AND event_slug = ?1")
			.bind(slug)
			.first()
	);
	return {
		portada: edges.filter((e) => e.kind === 'portada').map((e) => e.to_id),
		lugar: edges.filter((e) => e.kind === 'lugar').map((e) => [e.to_id, e.privacy]),
		preguntas:
			(await listOwnFields(t.db, slug)).length + (await chosenGeneralIds(t.db, slug)).length,
		encuesta: (await getEventSurvey(t.db, slug)) != null,
		formularios: Number(forms.n),
		mails: (await listEventTemplateOverrides(t.db, slug)).size
	};
}

/** @param {string[] | null} copiar `null`: sin la elección (lo de siempre) */
const choice = (copiar) =>
	copiar ? [['copiarElegido', '1'], ...copiar.map((k) => ['copiar', k])] : [];

/**
 * La carga rápida de la agenda (action `crearBorrador`, la misma que usa el conector).
 * @param {string[] | null} copiar
 */
async function quickDraft(copiar) {
	const { actions } = await import('../../../routes/(authed)/admin/eventos/agenda/+page.server.js');
	const r = /** @type {any} */ (
		await actions.crearBorrador(
			fakeRequestEvent({
				platform: t.platform,
				path: '/admin/eventos/agenda?/crearBorrador',
				user: admin,
				form: /** @type {any} */ ([['source', SOURCE], ['date', '2099-11-06'], ...choice(copiar)])
			})
		)
	);
	expect(r.draft?.ok).toBe(true);
	clearDbPostCache();
	return r.draft;
}

/**
 * Duplicar (`/admin/eventos/nuevo?desde=…`, action `publicar`), con el «Lugar» como lo deja el
 * formulario (el del original) y la imagen del original.
 * @param {string[] | null} copiar
 */
async function duplicate(copiar) {
	const { actions } = await import('../../../routes/(authed)/admin/eventos/nuevo/+page.server.js');
	const picker = await venuePickerData(t.db, SOURCE);
	const slug = 'fiesta-paridad-2099-12';
	const content = [
		'---',
		'title: Fiesta Paridad (5ª Edición)',
		'tags:',
		'  - español',
		'  - pago',
		'  - AMBA',
		'category: calendario',
		'status: abierto',
		'start: 2099-12-04T22:00-03:00',
		'---',
		'Texto inventado.',
		''
	].join('\n');
	const r = /** @type {any} */ (
		await actions.publicar(
			fakeRequestEvent({
				platform: t.platform,
				path: '/admin/eventos/nuevo?/publicar',
				user: admin,
				form: /** @type {any} */ ([
					['slug', slug],
					['source', SOURCE],
					['featuredMode', 'keep'],
					['content', content],
					['lugar', String(picker?.current.venueId ?? '')],
					['lugarCambio', '1'],
					...choice(copiar)
				])
			})
		)
	);
	expect(r.success).toBe(true);
	clearDbPostCache();
	return slug;
}

describe('un solo camino', () => {
	/** @param {string} path */
	const src = (path) => readFileSync(path, 'utf8');
	const DUPLICAR = 'src/routes/(authed)/admin/eventos/nuevo/+page.server.js';
	const AGENDA = 'src/routes/(authed)/admin/eventos/agenda/+page.server.js';

	it('cada camino copia con copyFromSource y lleva la imagen y el lugar con sourceLinks', () => {
		for (const path of [DUPLICAR, AGENDA, 'src/lib/server/eventos/importarBase.js'])
			expect(src(path), path).toContain('copyFromSource(');
		for (const path of [
			DUPLICAR,
			'src/lib/server/eventos/drafts.js',
			'src/lib/server/eventos/importarBase.js'
		])
			expect(src(path), path).toContain('sourceLinks(');
		// Duplicar y la agenda leen la elección igual y ofrecen las mismas casillas.
		for (const path of [DUPLICAR, AGENDA]) {
			expect(src(path), path).toContain('kinds: readCopyChoice(data)');
			expect(src(path), path).toContain('copyOptionsOrNone(');
		}
		for (const path of [
			'src/routes/(authed)/admin/eventos/nuevo/+page.svelte',
			'src/lib/components/admin/agenda/QuickAdd.svelte'
		])
			expect(src(path), path).toContain('<CopyChoices');
	});

	it('nadie más copia preguntas, encuesta, formularios o mails de un evento a otro', () => {
		const copiers = /copyEventSignupFields|copyEventSurvey|copyEventTemplateOverrides|copyForm\(/;
		for (const path of [
			DUPLICAR,
			AGENDA,
			'src/lib/server/eventos/drafts.js',
			'src/lib/server/eventos/importarBase.js',
			'src/lib/server/mcp/borradores.js'
		])
			expect(src(path), path).not.toMatch(copiers);
	});
});

describe('copian lo mismo', () => {
	const IMAGE_AND_VENUE = () => ({ portada: [ids.image], lugar: [[ids.venue, null]] });

	it('la agenda ofrece las mismas casillas que Duplicar', async () => {
		const { actions } =
			await import('../../../routes/(authed)/admin/eventos/agenda/+page.server.js');
		const r = /** @type {any} */ (
			await actions.queCopiar(
				fakeRequestEvent({
					platform: t.platform,
					path: '/admin/eventos/agenda?/queCopiar',
					user: admin,
					form: { source: SOURCE }
				})
			)
		);
		expect(r.copy.options).toEqual(await copyOptions(t.db, SOURCE));
		expect(r.copy.options.map((/** @type {any} */ o) => [o.kind, o.checked])).toEqual([
			['preguntas', true],
			['encuesta', true],
			['formularios', false],
			['mails', false]
		]);
	});

	it('con lo tildado de entrada: imagen, lugar, preguntas y encuesta, en los tres caminos', async () => {
		const expected = {
			...IMAGE_AND_VENUE(),
			preguntas: 1,
			encuesta: true,
			formularios: 0,
			mails: 0
		};
		const defaults = (await copyOptions(t.db, SOURCE)).filter((o) => o.checked).map((o) => o.kind);
		const draft = await quickDraft(defaults);
		expect(await carried(draft.slug)).toEqual(expected);
		expect(await carried(await duplicate(defaults))).toEqual(expected);
		// Sin la elección (el conector sin `copiar`, la importación): lo mismo.
		const plain = await quickDraft(null);
		expect(await carried(plain.slug)).toEqual(expected);
		const imported = await createImportedDrafts(t.db, {
			rows: [
				{
					title: 'Fiesta Paridad (6ª Edición)',
					date: '2099-12-20',
					startTime: '22:00',
					endTime: '',
					place: '',
					link: '',
					price: '',
					source: SOURCE,
					slug: 'fiesta-paridad-importada'
				}
			],
			actor: 'admin-de-prueba',
			today: '2099-10-04',
			taken: await takenEventSlugs(t.db)
		});
		expect(imported.ok).toBe(true);
		clearDbPostCache();
		expect(await carried('fiesta-paridad-importada')).toEqual(expected);
	});

	it('con todo tildado, también los formularios y los mails, en la agenda y en Duplicar', async () => {
		const all = { ...IMAGE_AND_VENUE(), preguntas: 1, encuesta: true, formularios: 1, mails: 1 };
		const draft = await quickDraft([...COPY_KINDS]);
		expect(await carried(draft.slug)).toEqual(all);
		expect(await carried(await duplicate([...COPY_KINDS]))).toEqual(all);
	});

	it('nada tildado: solo la imagen y el lugar (no son casillas), en la agenda y en Duplicar', async () => {
		const none = { ...IMAGE_AND_VENUE(), preguntas: 0, encuesta: false, formularios: 0, mails: 0 };
		const draft = await quickDraft([]);
		expect(await carried(draft.slug)).toEqual(none);
		expect(await carried(await duplicate([]))).toEqual(none);
	});
});
