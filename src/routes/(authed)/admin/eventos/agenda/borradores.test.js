/**
 * Borradores desde la agenda: la carga rápida (action `crearBorrador`: duplicar un evento en un
 * día o empezar de cero, sin salir de la agenda) y «Confirmar» (action `confirmar` de la agenda y
 * de la ficha). Mismo repo falso que reschedule.test.js; datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const DIR = 'src/lib/posts/calendario';
const SOURCE = `${DIR}/fiesta-de-prueba-2099-11.md`;
const RAW = `---
title: 'Fiesta de prueba (4ª Edición)'
summary: 'Una fiesta inventada.'
tags:
  - español
  - pago
  - AMBA
category: calendario
authors:
  - KinkyVibe
featured: 1
status: abierto
start: 2099-11-14T21:00-03:00
end: 2099-11-15T02:00-03:00
location_name: Lugar de prueba
link: https://example.com/inscripcion
---
Texto de la fiesta.
`;
const DRAFT = `${DIR}/borrador-de-prueba.md`;
const DRAFT_RAW = `---
title: 'Borrador de prueba'
tags:
  - español
  - AMBA
category: calendario
status: anunciado
force_unlisted: true
borrador: true
start: 2099-12-20T20:00-03:00
---
`;
/** Un evento no listado a propósito (privado): sin la marca de borrador. */
const PRIVATE = `${DIR}/evento-privado-de-prueba.md`;
const PRIVATE_RAW = DRAFT_RAW.replace('borrador: true\n', '').replace(
	'Borrador de prueba',
	'Evento privado de prueba'
);

/** Repo falso: archivos, imágenes y los commits que se hicieron. */
const repo = {
	/** @type {Record<string, string>} */
	files: {},
	/** @type {Record<string, string>} ruta → sha */
	media: {},
	/** @type {any[]} */
	commits: []
};

vi.mock('$lib/server/eventos', async (importOriginal) => {
	const actual = /** @type {any} */ (await importOriginal());
	return {
		...actual,
		getRepoClient: async () => ({
			getFile: async (/** @type {string} */ _t, /** @type {string} */ path) =>
				repo.files[path] ?? null,
			listTree: async (
				/** @type {string} */ _t,
				/** @type {string} */ path,
				/** @type {any} */ opts = {}
			) => {
				if (path === DIR)
					return Object.keys(repo.files)
						.filter((p) => p.startsWith(DIR + '/') && !p.slice(DIR.length + 1).includes('/'))
						.map((p) => ({ path: p.slice(DIR.length + 1), sha: 'x', type: 'blob' }));
				const media = Object.entries(repo.media).map(([p, sha]) => ({
					path: p.slice(path.length + 1),
					sha,
					type: 'blob'
				}));
				if (opts.recursive) return media;
				return [...new Set(media.map((m) => m.path.split('/')[0]))].map((p) => ({
					path: p,
					sha: 'd',
					type: 'tree'
				}));
			},
			commitFiles: async (/** @type {string} */ _t, /** @type {any} */ opts) => {
				repo.commits.push(opts);
				for (const f of opts.files) if (f.content) repo.files[f.path] = f.content;
				return { sha: 'abc', url: 'https://example.com/commit/abc' };
			}
		})
	};
});

/** Para probar que, si copiar las preguntas falla, el borrador queda igual. */
const copyFails = { fields: false };
vi.mock('$lib/server/tickets/signupFields.js', async (importOriginal) => {
	const actual = /** @type {any} */ (await importOriginal());
	return {
		...actual,
		copyEventSignupFields: (/** @type {any[]} */ ...args) => {
			if (copyFails.fields) throw new Error('falla inventada');
			return actual.copyEventSignupFields(...args);
		}
	};
});

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import {
	chosenGeneralIds,
	createField,
	listOwnFields,
	setChosenGeneral
} from '$lib/server/tickets/signupFields.js';
import { ensureEventSurvey, getEventSurvey } from '$lib/server/formularios/store.js';
import { ADMINS } from '$lib/server/auth.js';
import { listAudit } from '$lib/server/admin/audit.js';
import { actions } from './+page.server.js';
import { actions as fichaActions } from '../[slug]/+page.server.js';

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
	repo.files = { [SOURCE]: RAW, [DRAFT]: DRAFT_RAW, [PRIVATE]: PRIVATE_RAW };
	repo.media = { [`${DIR}/media/fiesta-de-prueba-2099-11/1.jpg`]: 'sha-de-la-imagen' };
	repo.commits = [];
	copyFails.fields = false;
});

const admin = { user: { id: ADMINS[0].id, login: ADMINS[0].login }, user_token: 'prueba' };
const notAdmin = { user: { id: 1, login: 'persona-de-prueba' }, user_token: 'prueba' };

/**
 * Llama a una action como SvelteKit; si tira (redirect / error), devuelve `{ thrown }`.
 * @param {(event: any) => any} action
 * @param {any} locals
 * @param {Record<string, string>} fields
 * @param {Record<string, string>} [params]
 */
async function call(action, locals, fields, params = {}) {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	/** @type {any} */
	const event = {
		platform: t.platform,
		locals,
		params,
		request: new Request('http://localhost/admin/eventos/agenda', { method: 'POST', body }),
		url: new URL('http://localhost/admin/eventos/agenda'),
		setHeaders: () => {}
	};
	try {
		return /** @type {any} */ (await action(event));
	} catch (e) {
		return { thrown: /** @type {any} */ (e).status };
	}
}

describe('carga rápida (action crearBorrador)', () => {
	it('duplica un evento en el día elegido: borrador no listado y anunciado', async () => {
		const r = await call(actions.crearBorrador, admin, {
			source: 'fiesta-de-prueba-2099-11',
			date: '2099-12-12'
		});
		expect(r.draft).toMatchObject({
			ok: true,
			slug: 'fiesta-de-prueba-2099-12',
			title: 'Fiesta de prueba (5ª Edición)'
		});
		expect(repo.commits).toHaveLength(1);
		const made = repo.files[`${DIR}/fiesta-de-prueba-2099-12.md`];
		expect(made).toContain('force_unlisted: true');
		expect(made).toContain('borrador: true');
		expect(made).toContain('status: anunciado');
		expect(made).toContain('start: 2099-12-12T21:00-03:00');
		expect(made).toContain('end: 2099-12-13T02:00-03:00');
		expect(made).toContain('location_name: Lugar de prueba');
		expect(made).toContain('Texto de la fiesta.');
		// la imagen vieja numerada del original sin copia en la biblioteca: sin imagen, con el aviso
		// de Duplicar (eventos/duplicar.js); nada se copia a carpetas del repo
		expect(made).not.toContain('featured');
		expect(repo.commits[0].files).toHaveLength(1);
		expect(r.draft.notes).toContain(
			'No encontramos la imagen del evento original, así que el evento quedó sin imagen.'
		);
		// la fila para el calendario, con lo que le falta (anunciado: el link no se muestra)
		expect(r.draft.row).toMatchObject({
			slug: 'fiesta-de-prueba-2099-12',
			date: '2099-12-12',
			state: 'no-listado',
			draft: true
		});
		expect(r.draft.row.missing.map((/** @type {any} */ m) => m.id)).toEqual([
			'imagen',
			'inscripcion'
		]);
		const audit = (await listAudit(t.db)).filter((e) => e.action === 'event.draft');
		expect(audit).toHaveLength(1);
		expect(audit[0].targetId).toBe('fiesta-de-prueba-2099-12');
	});

	it('si la dirección está ocupada, elige otra', async () => {
		repo.files[`${DIR}/fiesta-de-prueba-2099-12.md`] = RAW;
		const r = await call(actions.crearBorrador, admin, {
			source: 'fiesta-de-prueba-2099-11',
			date: '2099-12-12'
		});
		expect(r.draft.slug).toBe('fiesta-de-prueba-2099-12-2');
	});

	it('de cero: con el título, desde la plantilla', async () => {
		const r = await call(actions.crearBorrador, admin, {
			title: 'Charla inventada',
			date: '2099-12-12',
			startTime: '19:00'
		});
		expect(r.draft).toMatchObject({ ok: true, slug: 'charla-inventada-2099-12' });
		const made = repo.files[`${DIR}/charla-inventada-2099-12.md`];
		expect(made).toContain('force_unlisted: true');
		expect(made).toContain('borrador: true');
		expect(made).toContain('start: 2099-12-12T19:00-03:00');
	});

	it('de cero sin título, o sin día: 400 y no toca el repo', async () => {
		const a = await call(actions.crearBorrador, admin, { date: '2099-12-12' });
		expect(a.status).toBe(400);
		const b = await call(actions.crearBorrador, admin, { source: 'fiesta-de-prueba-2099-11' });
		expect(b.status).toBe(400);
		expect(repo.commits).toHaveLength(0);
	});

	it('un evento que no existe: 404', async () => {
		const r = await call(actions.crearBorrador, admin, { source: 'no-existe', date: '2099-12-12' });
		expect(r.status).toBe(404);
		expect(repo.commits).toHaveLength(0);
	});

	it('sin sesión va al login; si no es admin, 403; ninguno toca el repo', async () => {
		const fields = { source: 'fiesta-de-prueba-2099-11', date: '2099-12-12' };
		expect(await call(actions.crearBorrador, {}, fields)).toEqual({ thrown: 303 });
		expect(await call(actions.crearBorrador, notAdmin, fields)).toEqual({ thrown: 403 });
		expect(repo.commits).toHaveLength(0);
	});
});

describe('carga rápida duplicando: preguntas y encuesta, como Duplicar', () => {
	const FROM = 'fiesta-de-prueba-2099-11';
	const NEW = 'fiesta-de-prueba-2099-12';
	const BY = { by: 'admin-de-prueba' };
	/** @param {string} label @param {object} [o] */
	const def = (label, o = {}) => ({
		label,
		kind: /** @type {const} */ ('text'),
		required: false,
		options: [],
		...o
	});

	/** El original con dos preguntas propias, una general elegida y la encuesta. */
	async function seedSource() {
		const general = await createField(
			t.db,
			null,
			def('¿Cómo te enteraste?', { kind: 'choice', options: ['Una amistad', 'Otra'] }),
			BY
		);
		const a = await createField(t.db, FROM, def('¿Qué rol querés tener?', { required: true }), BY);
		const b = await createField(t.db, FROM, def('¿Algo que debamos saber?'), BY);
		if (!general.ok || !a.ok || !b.ok) throw new Error('no se pudo sembrar');
		await setChosenGeneral(t.db, FROM, [general.id]);
		const survey = await ensureEventSurvey(t.db, FROM, BY);
		if (!survey) throw new Error('sin plantilla de encuesta');
		return { general: general.id, survey };
	}

	it('copia las preguntas propias (en orden), las generales elegidas y la encuesta', async () => {
		const { general, survey } = await seedSource();
		const r = await call(actions.crearBorrador, admin, { source: FROM, date: '2099-12-12' });
		expect(r.draft).toMatchObject({ ok: true, slug: NEW });
		expect(r.draft.message).toBe('Borrador cargado: Fiesta de prueba (5ª Edición).');
		expect((await listOwnFields(t.db, NEW)).map((f) => f.label)).toEqual([
			'¿Qué rol querés tener?',
			'¿Algo que debamos saber?'
		]);
		expect(await chosenGeneralIds(t.db, NEW)).toEqual([general]);
		const copy = /** @type {any} */ (await getEventSurvey(t.db, NEW));
		expect(copy).toMatchObject({ kind: 'survey', eventSlug: NEW });
		expect(copy.id).not.toBe(survey.id);
		expect(copy.questions).toEqual(survey.questions);
		// el original, intacto
		expect(await listOwnFields(t.db, FROM)).toHaveLength(2);
		const audit = await listAudit(t.db);
		const extras = audit.filter((e) => e.action === 'event.duplicate_extras');
		expect(extras).toHaveLength(1);
		expect(extras[0]).toMatchObject({
			targetId: NEW,
			summary: `Copió de ${FROM} 2 preguntas y la encuesta`
		});
		expect(audit.filter((e) => e.action === 'event.draft')).toHaveLength(1);
	});

	it('de un evento sin preguntas ni encuesta: el borrador se carga igual, sin nada de más', async () => {
		const r = await call(actions.crearBorrador, admin, { source: FROM, date: '2099-12-12' });
		expect(r.draft).toMatchObject({ ok: true, slug: NEW });
		expect(r.draft.message).toBe('Borrador cargado: Fiesta de prueba (5ª Edición).');
		expect(await listOwnFields(t.db, NEW)).toEqual([]);
		expect(await chosenGeneralIds(t.db, NEW)).toEqual([]);
		expect(await getEventSurvey(t.db, NEW)).toBeNull();
		const audit = await listAudit(t.db);
		expect(audit.filter((e) => e.action === 'event.duplicate_extras')).toHaveLength(0);
		expect(audit.filter((e) => e.action === 'event.draft')).toHaveLength(1);
	});

	it('si no se pueden copiar las preguntas, el borrador queda y avisa (la encuesta sí se copia)', async () => {
		await seedSource();
		copyFails.fields = true;
		const r = await call(actions.crearBorrador, admin, { source: FROM, date: '2099-12-12' });
		expect(r.draft).toMatchObject({ ok: true, slug: NEW });
		const warning =
			'El evento se guardó, pero no se pudieron copiar sus preguntas de inscripción: cargalas en su pestaña Preguntas.';
		expect(r.draft.message).toBe(`Borrador cargado: Fiesta de prueba (5ª Edición). ${warning}`);
		expect(r.draft.notes).toContain(warning);
		expect(repo.files[`${DIR}/${NEW}.md`]).toContain('borrador: true');
		expect(await listOwnFields(t.db, NEW)).toEqual([]);
		expect(await getEventSurvey(t.db, NEW)).not.toBeNull();
		const extras = (await listAudit(t.db)).filter((e) => e.action === 'event.duplicate_extras');
		expect(extras.map((e) => e.summary)).toEqual([`Copió de ${FROM} la encuesta`]);
	});
});

/** Lo que ve la agenda del borrador. */
const SEEN = {
	date: '2099-12-20',
	startTime: '20:00',
	endTime: '',
	title: 'Borrador de prueba',
	locationName: '',
	place: 'AMBA',
	state: 'no-listado'
};

describe('Confirmar un borrador', () => {
	it('desde la agenda: pasa a publicado, pierde la marca (el estado no cambia) y queda en Actividad', async () => {
		const r = await call(actions.confirmar, admin, {
			slug: 'borrador-de-prueba',
			before: JSON.stringify(SEEN)
		});
		expect(r.confirm).toMatchObject({ ok: true, slug: 'borrador-de-prueba' });
		expect(r.confirm.message).toMatch(/^Confirmado/);
		expect(repo.files[DRAFT]).not.toContain('force_unlisted');
		expect(repo.files[DRAFT]).not.toContain('borrador');
		expect(repo.files[DRAFT]).toContain('status: anunciado');
		const audit = (await listAudit(t.db)).filter((e) => e.action === 'event.confirm');
		expect(audit).toHaveLength(1);
		expect(audit[0].targetId).toBe('borrador-de-prueba');
	});

	it('desde la ficha: lee el archivo y hace lo mismo', async () => {
		const r = await call(fichaActions.confirmar, admin, {}, { slug: 'borrador-de-prueba' });
		expect(r.confirm).toMatchObject({ ok: true });
		expect(repo.files[DRAFT]).not.toContain('force_unlisted');
		expect(repo.files[DRAFT]).not.toContain('borrador');
	});

	it('un no listado a propósito (sin la marca) no se confirma, ni desde la agenda ni desde la ficha', async () => {
		const seen = { ...SEEN, title: 'Evento privado de prueba' };
		const a = await call(actions.confirmar, admin, {
			slug: 'evento-privado-de-prueba',
			before: JSON.stringify(seen)
		});
		expect(a.status).toBe(409);
		const b = await call(fichaActions.confirmar, admin, {}, { slug: 'evento-privado-de-prueba' });
		expect(b.status).toBe(409);
		expect(repo.files[PRIVATE]).toBe(PRIVATE_RAW);
		expect(repo.commits).toHaveLength(0);
		expect((await listAudit(t.db)).filter((e) => e.action === 'event.confirm')).toHaveLength(0);
	});

	it('uno que ya está publicado: 409 y no toca el repo', async () => {
		const r = await call(fichaActions.confirmar, admin, {}, { slug: 'fiesta-de-prueba-2099-11' });
		expect(r.status).toBe(409);
		expect(repo.commits).toHaveLength(0);
	});

	it('si alguien ya lo publicó mientras tanto: solo le saca la marca', async () => {
		repo.files[DRAFT] = DRAFT_RAW.replace('force_unlisted: true\n', '');
		const r = await call(actions.confirmar, admin, {
			slug: 'borrador-de-prueba',
			before: JSON.stringify(SEEN)
		});
		expect(r.confirm).toMatchObject({ ok: true });
		expect(repo.commits).toHaveLength(1);
		expect(repo.files[DRAFT]).not.toContain('borrador');
	});

	it('si alguien lo canceló mientras tanto: conflicto (409) con lo último', async () => {
		repo.files[DRAFT] = DRAFT_RAW.replace('status: anunciado', 'status: cancelado');
		const r = await call(actions.confirmar, admin, {
			slug: 'borrador-de-prueba',
			before: JSON.stringify(SEEN)
		});
		expect(r.status).toBe(409);
		expect(r.data.confirm.current).toMatchObject({ state: 'cancelado' });
		expect(repo.commits).toHaveLength(0);
	});

	it('sin sesión va al login; si no es admin, 403; ninguno toca el repo', async () => {
		const fields = { slug: 'borrador-de-prueba', before: JSON.stringify(SEEN) };
		expect(await call(actions.confirmar, {}, fields)).toEqual({ thrown: 303 });
		expect(await call(actions.confirmar, notAdmin, fields)).toEqual({ thrown: 403 });
		expect(
			await call(fichaActions.confirmar, notAdmin, {}, { slug: 'borrador-de-prueba' })
		).toEqual({ thrown: 403 });
		expect(repo.commits).toHaveLength(0);
	});
});
