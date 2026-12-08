/**
 * `respuestas` del conector de Claude (./respuestas.js), de punta a punta con un D1 de miniflare.
 * Datos inventados (example.com):
 *
 * - solo con el interruptor `formularios`: apagado, ni aparece;
 * - con nombre: nombre, pronombres y mail, como la página Respuestas del panel;
 * - anónimo: nunca nombre ni mail (aunque estén guardados); «que elija»: solo quien eligió nombre,
 *   y mezcladas;
 * - solo el día, nunca la hora; `desde` filtra por día;
 * - una foto va como su dirección del panel, nunca la clave;
 * - queda en Actividad sin las respuestas.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/eventos/index.js', () => ({ listEvents: async () => [] }));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth';
import { clearFlagCache } from '$lib/server/flags.js';
import { createForm, getForm, saveForm, saveResponse } from '$lib/server/formularios/store.js';
import { handleMessage } from './rpc.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const [admin] = ADMINS;

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});

/** @param {string} key @param {boolean} on */
const setFlag = async (key, on) => {
	await t.db
		.prepare(
			`INSERT INTO feature_flags (key, enabled, updated_at, updated_by) VALUES (?1, ?2, 0, 'test')
			ON CONFLICT (key) DO UPDATE SET enabled = excluded.enabled`
		)
		.bind(key, on ? 1 : 0)
		.run();
	clearFlagCache();
};

beforeEach(async () => {
	await resetDB(t.db);
	await setFlag('conector_claude', true);
	await setFlag('formularios', true);
});

let n = 0;
/** @param {string} method @param {Record<string, unknown>} params */
const rpc = async (method, params) =>
	/** @type {any} */ (
		await handleMessage(
			{ jsonrpc: '2.0', id: ++n, method, params },
			/** @type {any} */ ({
				db: t.db,
				user: { id: admin.id, login: admin.login },
				canEdit: false,
				fetch: globalThis.fetch,
				now: Date.now(),
				origin: 'https://ejemplo.test'
			})
		)
	).result;

/** @param {Record<string, unknown>} args */
const call = async (args) =>
	/** @type {{ isError: boolean, structuredContent?: any, content: { text: string }[] }} */ (
		await rpc('tools/call', { name: 'respuestas', arguments: args })
	);

const QUESTIONS = /** @type {import('$lib/utils/formularios.js').Question[]} */ ([
	{ id: 'p1', kind: 'rating', label: '¿Cómo la pasaste?', required: false, options: [] },
	{ id: 'p2', kind: 'text', label: 'Contanos', required: false, options: [] },
	{ id: 'p3', kind: 'photo', label: 'Una foto', required: false, options: [] }
]);

/**
 * Un formulario inventado con esas preguntas.
 * @param {'named' | 'anonymous' | 'choose'} privacy
 * @param {string} title
 */
async function makeForm(privacy, title = 'Encuesta inventada') {
	const id = await createForm(t.db, { title }, { by: 'test' });
	const f = /** @type {any} */ (await getForm(t.db, id));
	await saveForm(
		t.db,
		id,
		{
			title,
			intro: '',
			slug: f.slug,
			access: 'link',
			privacy,
			audience: 'admins',
			eventSlug: null,
			questions: QUESTIONS
		},
		{ by: 'test' }
	);
	return /** @type {any} */ (await getForm(t.db, id));
}

/** @param {string} p1 @param {string} p2 */
const answers = (p1, p2) => [
	{ id: 'p1', label: '¿Cómo la pasaste?', value: p1 },
	{ id: 'p2', label: 'Contanos', value: p2 }
];

const DAY = 24 * 60 * 60 * 1000;

describe('respuestas', () => {
	it('no aparece con los formularios apagados', async () => {
		await setFlag('formularios', false);
		const list = await rpc('tools/list', {});
		expect(list.tools.map((/** @type {any} */ x) => x.name)).not.toContain('respuestas');
		const r = await call({ formulario: 'x' });
		expect(r.isError).toBe(true);
	});

	it('aparece con los formularios prendidos, de solo lectura', async () => {
		const list = await rpc('tools/list', {});
		const tool = list.tools.find((/** @type {any} */ x) => x.name === 'respuestas');
		expect(tool?.annotations?.readOnlyHint).toBe(true);
	});

	it('con nombre: quién, el día y lo respondido, y queda en Actividad sin las respuestas', async () => {
		const form = await makeForm('named');
		await saveResponse(t.db, {
			formId: form.id,
			answers: answers('5', 'Texto inventado uno'),
			identity: { name: 'Persona Uno', email: 'uno@example.com', pronouns: 'elle' }
		});
		await saveResponse(t.db, {
			formId: form.id,
			answers: answers('3', 'Texto inventado dos'),
			identity: { name: 'Persona Dos', email: 'dos@example.com' }
		});
		const r = await call({ formulario: form.slug });
		expect(r.isError, r.content[0].text).toBe(false);
		const out = r.structuredContent;
		expect(out).toMatchObject({
			formulario: { slug: form.slug, privacidad: 'con_nombre', quien_ve: 'admins' },
			total: 2,
			mostradas: 2,
			mezcladas: false
		});
		expect(out.respuestas.map((/** @type {any} */ x) => x.nombre).sort()).toEqual([
			'Persona Dos',
			'Persona Uno'
		]);
		const uno = out.respuestas.find((/** @type {any} */ x) => x.nombre === 'Persona Uno');
		expect(uno).toMatchObject({ pronombres: 'elle', mail: 'uno@example.com' });
		expect(uno.dia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(uno.respuestas).toEqual([
			{ id: 'p1', pregunta: '¿Cómo la pasaste?', valor: '5' },
			{ id: 'p2', pregunta: 'Contanos', valor: 'Texto inventado uno' }
		]);
		const rating = out.resumen.find((/** @type {any} */ s) => s.id === 'p1');
		expect(rating).toMatchObject({ tipo: 'puntaje', respondieron: 2, promedio: 4 });
		// Nada de horas.
		expect(JSON.stringify(out)).not.toMatch(/T\d{2}:\d{2}/);

		const audit = /** @type {any} */ (
			await t.db
				.prepare("SELECT summary, detail FROM admin_audit WHERE action = 'conector.respuestas'")
				.first()
		);
		expect(audit.summary).toContain('Encuesta inventada');
		expect(JSON.stringify(audit)).not.toContain('Texto inventado');
		expect(JSON.stringify(audit)).not.toContain('example.com');
	});

	it('anónimo: nunca quién, aunque esté guardado', async () => {
		const form = await makeForm('named');
		await saveResponse(t.db, {
			formId: form.id,
			answers: answers('4', 'Texto inventado'),
			identity: { name: 'Persona Escondida', email: 'escondida@example.com' }
		});
		// Pasa a anónimo: lo que llegó con nombre deja de mostrarse (como en el panel).
		await saveForm(
			t.db,
			form.id,
			{ ...form, privacy: 'anonymous', questions: QUESTIONS },
			{ by: 'test' }
		);
		const r = await call({ formulario: form.slug });
		expect(r.isError, r.content[0].text).toBe(false);
		const text = JSON.stringify(r.structuredContent);
		expect(text).not.toContain('Persona Escondida');
		expect(text).not.toContain('escondida@example.com');
		expect(r.structuredContent.respuestas[0].nombre).toBeUndefined();
		expect(r.structuredContent.respuestas[0].respuestas[1].valor).toBe('Texto inventado');
	});

	it('que elija: solo quien eligió nombre, y mezcladas', async () => {
		const form = await makeForm('choose');
		await saveResponse(t.db, {
			formId: form.id,
			answers: answers('5', 'Con nombre'),
			identity: { name: 'Persona Visible', email: 'visible@example.com' }
		});
		await saveResponse(t.db, {
			formId: form.id,
			answers: answers('2', 'Sin nombre'),
			identity: null
		});
		const out = (await call({ formulario: form.slug })).structuredContent;
		expect(out.mezcladas).toBe(true);
		const named = out.respuestas.find((/** @type {any} */ x) => x.nombre);
		const anon = out.respuestas.find((/** @type {any} */ x) => !x.nombre);
		expect(named).toMatchObject({ nombre: 'Persona Visible', mail: 'visible@example.com' });
		expect(anon).toMatchObject({ quien: 'anónima' });
		expect(anon.mail).toBeUndefined();
	});

	it('`desde` deja solo las de ese día en adelante, y el resumen es del rango', async () => {
		const form = await makeForm('named');
		const now = Date.now();
		await saveResponse(t.db, {
			formId: form.id,
			answers: answers('1', 'Vieja'),
			identity: { name: 'Persona Vieja', email: 'vieja@example.com' },
			now: now - 10 * DAY
		});
		await saveResponse(t.db, {
			formId: form.id,
			answers: answers('5', 'Nueva'),
			identity: { name: 'Persona Nueva', email: 'nueva@example.com' },
			now
		});
		const { argDate } = await import('$lib/utils/dates.js');
		const desde = argDate(new Date(now - 2 * DAY));
		const out = (await call({ formulario: form.slug, desde })).structuredContent;
		expect(out).toMatchObject({ total: 2, en_el_rango: 1, mostradas: 1, desde });
		expect(out.respuestas[0].nombre).toBe('Persona Nueva');
		expect(out.resumen.find((/** @type {any} */ s) => s.id === 'p1').promedio).toBe(5);

		const bad = await call({ formulario: form.slug, desde: 'ayer' });
		expect(bad.isError).toBe(true);
	});

	it('una foto va como su dirección del panel, nunca la clave', async () => {
		const form = await makeForm('named');
		const key = `formularios/${form.id}/${'a'.repeat(64)}.jpg`;
		await saveResponse(t.db, {
			formId: form.id,
			answers: [{ id: 'p3', label: 'Una foto', value: key }],
			identity: { name: 'Persona Foto', email: 'foto@example.com' }
		});
		const out = (await call({ formulario: form.slug })).structuredContent;
		expect(out.respuestas[0].respuestas).toEqual([
			{
				id: 'p3',
				pregunta: 'Una foto',
				foto: `/admin/comunidad/formularios/${form.id}/respuestas/fotos/${'a'.repeat(64)}.jpg`
			}
		]);
		expect(JSON.stringify(out)).not.toContain(key);
	});
});
