/**
 * Mandar el link de un formulario desde el conector de Claude (./mandarFormulario.js), de punta a
 * punta con un D1 de miniflare y las acciones de verdad del panel (Comunidad › Formularios). Lo
 * que se le manda a Resend se captura. Datos inventados (example.com):
 *
 * - la vista previa no manda nada (ni anota el pedido) y dice a cuántas compras les llega;
 * - `aplicar` manda una vez: repetido no vuelve a mandar, y una compra que ya lo tiene no lo recibe
 *   de nuevo;
 * - programar y cancelar, con las reglas del panel (hasta 60 días, no en el pasado);
 * - las reglas: solo un formulario «quienes tenían entrada» con evento y preguntas;
 * - Actividad: lo del panel (`form.send`) y lo del conector, sin mails de nadie;
 * - `leer` y `mails` muestran a cuántas les llegó, nunca a quién;
 * - solo con los formularios prendidos.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const meta = {
	title: 'Fiesta Inventada',
	start: '2099-12-01T20:00-03:00',
	status: 'abierto',
	location: 'Lugar de prueba',
	payment_methods: ['mercadopago'],
	tickets: [{ id: 'general', name: 'General', price: 8000, capacity: 10 }]
};
const EVENT = 'fiesta-inventada-2099';

vi.mock('$lib/server/tickets/events.js', async (importOriginal) => {
	const actual = /** @type {any} */ (await importOriginal());
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	return {
		...actual,
		isTestEventSlug: () => false,
		getEventMeta: async (/** @type {string} */ slug) => (slug === EVENT ? meta : null),
		getEventTickets: async (/** @type {string} */ slug, /** @type {any} */ opts) =>
			slug === EVENT ? parseTicketConfig(meta, opts) : null,
		listTicketedEvents: async () => [{ slug: EVENT, config: parseTicketConfig(meta, {}) }]
	};
});
vi.mock('$lib/server/eventos/index.js', () => ({
	listEvents: async () => [{ slug: EVENT, title: meta.title, start: meta.start }]
}));
const env = vi.hoisted(() => ({
	/** @type {Record<string, string | undefined>} */ value: { RESEND_API_KEY: 're_inventada' }
}));
vi.mock('$env/dynamic/private', () => ({ env: env.value }));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth';
import { clearFlagCache } from '$lib/server/flags.js';
import { getForm } from '$lib/server/formularios/store.js';
import { applyPayment, reserveOrder } from '$lib/server/tickets/orders.js';
import { handleMessage } from './rpc.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const [admin] = ADMINS;
const DAY = 24 * 60 * 60 * 1000;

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

/** Lo que salió para Resend (un mail por compra). @type {any[]} */
let sent = [];
const fakeFetch = /** @type {any} */ (
	async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
		sent.push(JSON.parse(String(init.body)));
		return new Response('{"id":"x"}', { status: 200 });
	}
);

beforeEach(async () => {
	await resetDB(t.db);
	sent = [];
	delete env.value.MAILS_PAUSED;
	await setFlag('conector_claude', true);
	await setFlag('conector_claude_edicion', true);
	await setFlag('formularios', true);
});

const ctx = () => ({
	db: t.db,
	user: { id: admin.id, login: admin.login },
	canEdit: true,
	fetch: fakeFetch,
	now: Date.now(),
	platform: /** @type {App.Platform} */ (/** @type {unknown} */ ({ env: { DB: t.db } })),
	origin: 'https://ejemplo.test'
});

let n = 0;
/** @param {string} method @param {Record<string, unknown>} params */
const rpc = async (method, params) =>
	/** @type {any} */ (
		await handleMessage({ jsonrpc: '2.0', id: ++n, method, params }, /** @type {any} */ (ctx()))
	).result;

/** @param {string} name @param {Record<string, unknown>} args */
const call = async (name, args) =>
	/** @type {{ isError: boolean, structuredContent?: any, content: { text: string }[] }} */ (
		await rpc('tools/call', { name, arguments: args })
	);

/** Vista previa y aplicar; devuelve las dos respuestas. @param {Record<string, unknown>} args */
const change = async (args) => {
	const preview = await call('vista_previa', args);
	expect(preview.isError, preview.content[0].text).toBe(false);
	const { hash, version } = preview.structuredContent;
	const applied = await call('aplicar', { ...args, hash, version, confirmado_por: 'Mel' });
	return { preview, applied, hash, version };
};

let payment = 1;
/** Una compra aprobada del evento. @param {string} email */
async function order(email) {
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug: EVENT,
			type: { id: 'general', price: 8000, capacity: 10 },
			quantity: 1,
			holders: [{ name: 'Persona Demo', pronouns: 'elle' }],
			buyer: { name: 'Persona Demo', pronouns: 'elle', email, dni: '30111222' }
		})
	);
	await applyPayment(t.db, {
		id: payment++,
		status: 'approved',
		external_reference: r.order.id,
		transaction_amount: 8000,
		currency_id: 'ARS'
	});
	return /** @type {string} */ (r.order.id);
}

const QUESTIONS = JSON.stringify([
	{ id: 'q1', kind: 'text', label: '¿Qué te gustaría para la próxima?', required: false }
]);

/**
 * Un formulario «quienes tenían entrada» del evento (cerrado, como nace).
 * @param {{ slug?: string, access?: string, kind?: string, questions?: string,
 *   event?: string | null, open?: number }} [o]
 */
async function makeForm({
	slug = 'devolucion-inventada',
	access = 'ticket',
	kind = 'form',
	questions = QUESTIONS,
	event = EVENT,
	open = 0
} = {}) {
	const r = await t.db
		.prepare(
			`INSERT INTO forms (slug, kind, title, intro, questions, access, privacy, audience,
				event_slug, open, created_at, updated_at, updated_by, mail_subject, mail_body)
			VALUES (?1, ?2, ?3, '', ?4, ?5, 'named', 'admins', ?6, ?7, ?8, ?8, 'test', '', '')`
		)
		.bind(slug, kind, `Devolución ${slug}`, questions, access, event, open, Date.now() - DAY)
		.run();
	return Number(r.meta.last_row_id);
}

/** Las filas de Actividad. */
const audit = async () =>
	/** @type {{ action: string, actor_login: string, summary: string, detail: string | null }[]} */ (
		(
			await t.db
				.prepare('SELECT action, actor_login, summary, detail FROM admin_audit ORDER BY id')
				.all()
		).results
	);

const formSends = async () =>
	Number(
		/** @type {any} */ (await t.db.prepare('SELECT COUNT(*) AS n FROM form_sends').first()).n
	);

/** Un momento como el `datetime-local` del panel (hora de Buenos Aires). @param {number} ms */
const local = (ms) => new Date(ms - 3 * 60 * 60 * 1000).toISOString().slice(0, 16);

describe('mandar_formulario', () => {
	it('la vista previa no manda nada y dice a cuántas compras les llega', async () => {
		await order('una@example.com');
		await order('otra@example.com');
		const id = await makeForm();
		const r = await call('vista_previa', {
			operacion: 'mandar_formulario',
			objeto: 'devolucion-inventada'
		});
		expect(r.isError, r.content[0].text).toBe(false);
		const out = r.structuredContent;
		expect(out.envio_formulario).toMatchObject({
			formulario: { slug: 'devolucion-inventada' },
			evento: { slug: EVENT, titulo: 'Fiesta Inventada' },
			accion: 'mandar ya',
			le_llegaria_ahora: 2,
			ya_lo_tienen: 0,
			abierto: false
		});
		expect(out.resumen).toContain('a 2 compras con entrada para «Fiesta Inventada»');
		// Mandarlo lo abre, como en el panel.
		expect(out.cambios.map((/** @type {any} */ c) => c.campo)).toContain('Recibe respuestas');
		expect(sent).toHaveLength(0);
		expect(await formSends()).toBe(0);
		const form = await getForm(t.db, id);
		expect(form?.sendAt).toBeNull();
		expect(form?.open).toBe(false);
		expect(JSON.stringify(out)).not.toContain('@example.com');
	});

	it('aplicar lo manda ya, una vez; repetido no vuelve a mandar', async () => {
		await order('una@example.com');
		await order('otra@example.com');
		const id = await makeForm();
		const args = { operacion: 'mandar_formulario', objeto: 'Devolución devolucion-inventada' };
		const { applied, hash, version } = await change(args);
		expect(applied.isError, applied.content[0].text).toBe(false);
		expect(applied.structuredContent).toMatchObject({
			aplicado: true,
			envio: { enviados_ahora: 2, enviados: 2, faltan: 0 },
			confirmado_por: 'Mel'
		});
		expect(applied.structuredContent.mensaje).toContain('Link enviado a 2 personas');
		expect(sent.flatMap((m) => m.to).sort()).toEqual(['otra@example.com', 'una@example.com']);
		const form = await getForm(t.db, id);
		expect(form?.open).toBe(true);
		expect(form?.sendAt).not.toBeNull();

		// El mismo `aplicar` otra vez: ya no hay a quién, no manda nada.
		const again = await call('aplicar', { ...args, hash, version });
		expect(again.isError).toBe(true);
		expect(again.content[0].text).toContain('No hay a quién mandarle ahora');
		expect(sent).toHaveLength(2);
		// Con una compra nueva tampoco: el formulario cambió (se pidió) desde esa vista previa.
		await order('nueva@example.com');
		const stale = await call('aplicar', { ...args, hash, version });
		expect(stale.isError).toBe(true);
		expect(stale.structuredContent.motivo).toBe('cambió');
		expect(sent).toHaveLength(2);
	});

	it('una compra que ya lo tiene no lo recibe de nuevo', async () => {
		await order('una@example.com');
		await makeForm();
		const args = { operacion: 'mandar_formulario', objeto: 'devolucion-inventada' };
		await change(args);
		expect(sent).toHaveLength(1);
		await order('nueva@example.com');
		const { preview, applied } = await change(args);
		expect(preview.structuredContent.envio_formulario).toMatchObject({
			le_llegaria_ahora: 1,
			ya_lo_tienen: 1
		});
		expect(preview.structuredContent.resumen).toContain('Ya lo tienen: 1 compra');
		expect(applied.structuredContent.envio).toMatchObject({ enviados_ahora: 1, enviados: 2 });
		expect(sent.flatMap((m) => m.to)).toEqual(['una@example.com', 'nueva@example.com']);
	});

	it('programar no manda nada; cancelar lo saca; `leer` y `mails` lo muestran', async () => {
		await order('una@example.com');
		const id = await makeForm({ open: 1 });
		const at = Date.now() + 2 * DAY;
		const cuando = local(at);
		const { preview, applied } = await change({
			operacion: 'mandar_formulario',
			objeto: 'devolucion-inventada',
			cuando
		});
		expect(preview.structuredContent.envio_formulario).toMatchObject({
			accion: 'programar',
			le_llegaria_ahora: 1
		});
		expect(preview.structuredContent.resumen).toContain('(hora de Buenos Aires)');
		expect(applied.structuredContent.aplicado, applied.content[0].text).toBe(true);
		expect(applied.structuredContent.mensaje).toContain('Programado');
		expect(sent).toHaveLength(0);
		const scheduledAt = Date.parse(`${cuando}:00-03:00`);
		expect((await getForm(t.db, id))?.sendAt).toBe(scheduledAt);

		const read = await call('leer', { nombre: 'devolucion-inventada', tipo: 'formulario' });
		expect(read.structuredContent.envio).toMatchObject({
			enviados: 0,
			programado_para: new Date(scheduledAt).toISOString()
		});
		const mails = await call('mails', { evento: EVENT });
		expect(mails.structuredContent.automaticos.formularios[0]).toMatchObject({
			formulario: { slug: 'devolucion-inventada' },
			enviados: 0,
			envio: { programado_para: new Date(scheduledAt).toISOString() }
		});

		const cancel = await change({
			operacion: 'cancelar_envio_formulario',
			objeto: 'devolucion-inventada'
		});
		expect(cancel.preview.structuredContent.resumen).toContain('Cancelar el envío programado');
		expect(cancel.applied.structuredContent.aplicado).toBe(true);
		expect(cancel.applied.structuredContent.mensaje).toContain('Cancelado');
		expect((await getForm(t.db, id))?.sendAt).toBeNull();
		const twice = await call('vista_previa', {
			operacion: 'cancelar_envio_formulario',
			objeto: 'devolucion-inventada'
		});
		expect(twice.isError).toBe(true);
		expect(twice.content[0].text).toContain('no tiene un envío programado');
		expect(sent).toHaveLength(0);
	});

	it('las reglas del panel: quién lo recibe, preguntas y cuándo', async () => {
		await order('una@example.com');
		await makeForm({ slug: 'con-link', access: 'link', event: null });
		await makeForm({ slug: 'sin-preguntas', questions: '[]' });
		await makeForm();
		/** @param {Record<string, unknown>} args */
		const error = async (args) => {
			const r = await call('vista_previa', { operacion: 'mandar_formulario', ...args });
			expect(r.isError).toBe(true);
			return r.content[0].text;
		};
		expect(await error({ objeto: 'con-link' })).toContain('no se manda por mail');
		expect(await error({ objeto: 'sin-preguntas' })).toContain('no tiene preguntas');
		const objeto = 'devolucion-inventada';
		expect(await error({ objeto, cuando: 'mañana a la noche' })).toContain('AAAA-MM-DDTHH:MM');
		expect(await error({ objeto, cuando: local(Date.now() - DAY) })).toContain(
			'todavía no pasó'
		);
		expect(await error({ objeto, cuando: local(Date.now() + 61 * DAY) })).toContain('60 días');
		expect(sent).toHaveLength(0);
		expect(await formSends()).toBe(0);
	});

	it('Actividad: lo del panel y lo del conector, sin mails de nadie', async () => {
		await order('una@example.com');
		const id = await makeForm();
		await change({ operacion: 'mandar_formulario', objeto: 'devolucion-inventada' });
		const rows = await audit();
		expect(rows.map((r) => r.action)).toEqual([
			'conector.vista_previa',
			'form.send',
			'conector.aplicar'
		]);
		expect(rows.every((r) => r.actor_login === admin.login)).toBe(true);
		const applied = rows.find((r) => r.action === 'conector.aplicar');
		expect(applied?.summary).toBe(
			'Claude, confirmado por Mel: mandó el link del formulario «Devolución devolucion-inventada» a quienes tienen entrada para «Fiesta Inventada» (salió a 1 compra)'
		);
		expect(rows.find((r) => r.action === 'form.send')?.summary).toContain('a 1 persona');
		expect(JSON.parse(String(applied?.detail))).toMatchObject({
			operacion: 'mandar_formulario',
			aplicado: true,
			enviados_ahora: 1
		});
		expect(JSON.stringify(rows)).not.toContain('@example.com');
		expect(JSON.stringify(rows)).not.toContain('Persona Demo');
		expect((await getForm(t.db, id))?.updatedBy).toBe(admin.login);
	});

	it('con los mails en pausa queda pedido y no sale nada', async () => {
		await order('una@example.com');
		const id = await makeForm();
		env.value.MAILS_PAUSED = '1';
		const { preview, applied } = await change({
			operacion: 'mandar_formulario',
			objeto: 'devolucion-inventada'
		});
		expect(preview.structuredContent.avisos.join(' ')).toContain('en pausa');
		expect(applied.structuredContent).toMatchObject({ aplicado: true, envio: { faltan: 1 } });
		expect(applied.structuredContent.mensaje).toContain('quedó pedido');
		expect(sent).toHaveLength(0);
		expect((await getForm(t.db, id))?.sendAt).not.toBeNull();
	});

	it('avisa si el evento también tiene la encuesta prendida (les llegan dos mails)', async () => {
		await order('una@example.com');
		await makeForm();
		const r = await call('vista_previa', {
			operacion: 'mandar_formulario',
			objeto: 'devolucion-inventada'
		});
		// La encuesta sale sola por defecto (`surveyAuto`).
		expect(r.structuredContent.avisos.join(' ')).toContain('les van a llegar los dos mails');
	});

	it('solo con los formularios prendidos', async () => {
		const list = async () => {
			const r = await rpc('tools/list', {});
			const tool = r.tools.find((/** @type {any} */ x) => x.name === 'vista_previa');
			return tool.inputSchema.properties;
		};
		expect((await list()).operacion.enum).toContain('mandar_formulario');
		expect((await list()).cuando).toBeDefined();
		await setFlag('formularios', false);
		expect((await list()).operacion.enum).not.toContain('mandar_formulario');
		expect((await list()).cuando).toBeUndefined();
		await makeForm();
		const r = await call('vista_previa', {
			operacion: 'mandar_formulario',
			objeto: 'devolucion-inventada'
		});
		expect(r.isError).toBe(true);
		expect(r.content[0].text).toContain('Los formularios están apagados');
	});
});
