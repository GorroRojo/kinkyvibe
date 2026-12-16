/**
 * Ficha del evento, pestaña Códigos (+page.server.js): quién entra (sin sesión o sin ser admin no),
 * que el alta sea siempre para el evento de la ficha aunque el formulario diga otro, duplicados,
 * que «prender/apagar» solo toque los códigos de este evento (no los globales ni los de otro), y
 * los combos (404 con el interruptor apagado, validación, guardar y prender/apagar). Cada cambio
 * queda en admin_audit. D1 de miniflare; eventos y datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const flags = vi.hoisted(() => ({ combo: false }));
vi.mock('$lib/server/flags.js', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	comboCodigosEnabled: async () => flags.combo
}));

vi.mock('$lib/server/tickets/events.js', async () => {
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	const common = {
		start: '2099-12-01T20:00-03:00',
		status: 'abierto',
		location: 'Un lugar inventado 123',
		payment_methods: ['mercadopago'],
		tickets: [{ id: 'general', name: 'General', price: 1000, capacity: 50 }]
	};
	/** @type {Record<string, Record<string, any>>} */
	const metas = {
		'evento-a': { ...common, title: 'Evento A' },
		'evento-b': { ...common, title: 'Evento B' },
		'evento-pasado': { ...common, title: 'Evento pasado', start: '2001-01-01T20:00-03:00' }
	};
	return {
		isValidEventSlug: () => true,
		isTestEventSlug: () => false,
		getEventTickets: async (/** @type {string} */ slug, /** @type {any} */ opts) =>
			metas[slug] ? parseTicketConfig(metas[slug], opts) : null,
		getEventMeta: async (/** @type {string} */ slug) => metas[slug] ?? null,
		listTicketedEvents: async () =>
			Object.entries(metas).map(([slug, meta]) => ({ slug, config: parseTicketConfig(meta) }))
	};
});

const { load, actions } = await import('./+page.server.js');
const { createDiscountCode, listDiscountCodes } = await import('$lib/server/tickets/discounts.js');
const { listCombos } = await import('$lib/server/tickets/combos.js');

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
	flags.combo = false;
	for (const level of /** @type {const} */ (['warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

const admin = { user: { id: ADMINS[0].id, login: ADMINS[0].login }, user_token: 'prueba' };
const notAdmin = { user: { id: 1, login: 'alguien-inventade' }, user_token: 'prueba' };

/**
 * @param {Record<string, string>} [fields]
 * @param {{ slug?: string, locals?: any, db?: boolean }} [o]
 */
function event(fields = {}, { slug = 'evento-a', locals = admin, db = true } = {}) {
	const url = new URL(`https://kinkyvibe.test/admin/eventos/${slug}/codigos`);
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	return /** @type {any} */ ({
		locals,
		url,
		params: { slug },
		platform: { env: db ? { DB: t.db } : {} },
		request: new Request(url, { method: 'POST', body }),
		setHeaders: () => {}
	});
}

async function audit() {
	const { results } = await t.db
		.prepare('SELECT action, target_id, actor_login FROM admin_audit ORDER BY id')
		.all();
	return results;
}

/** @param {string} code @param {string | null} event_slug */
const seedCode = (code, event_slug) =>
	createDiscountCode(
		t.db,
		{
			code,
			kind: 'percent',
			value: 10,
			event_slug,
			starts_at: null,
			ends_at: null,
			max_uses: null,
			max_tickets: null
		},
		{ by: 'semilla' }
	);

describe('quién entra', () => {
	const names = /** @type {const} */ (['create', 'toggle', 'comboSave', 'comboToggle']);

	it.each(names)('%s sin sesión: redirige al login, sin tocar la base', async (name) => {
		await expect(actions[name](event({ code: 'HOLA10' }, { locals: {} }))).rejects.toMatchObject({
			status: 303
		});
		expect(await listDiscountCodes(t.db)).toEqual([]);
	});

	it.each(names)('%s con una cuenta que no es admin: 403', async (name) => {
		await expect(
			actions[name](event({ code: 'HOLA10' }, { locals: notAdmin }))
		).rejects.toMatchObject({ status: 403 });
		expect(await audit()).toEqual([]);
	});

	it('load sin ser admin: 403', async () => {
		await expect(load(event({}, { locals: notAdmin }))).rejects.toMatchObject({ status: 403 });
	});

	it('load de un evento que no vende entradas: 404', async () => {
		await expect(load(event({}, { slug: 'no-existe' }))).rejects.toMatchObject({ status: 404 });
	});
});

describe('load', () => {
	it('separa los códigos de este evento de los globales y deja afuera los de otros', async () => {
		await seedCode('DEA', 'evento-a');
		await seedCode('DEB', 'evento-b');
		await seedCode('TODOS', null);
		const data = /** @type {any} */ (await load(event()));
		expect(data.codes.map((/** @type {any} */ c) => c.code)).toEqual(['DEA']);
		expect(data.global.map((/** @type {any} */ c) => c.code)).toEqual(['TODOS']);
		expect(data.combos).toBeNull();
		expect(data.dbAvailable).toBe(true);
	});

	it('sin base: listas vacías y dbAvailable falso', async () => {
		const data = /** @type {any} */ (await load(event({}, { db: false })));
		expect(data).toMatchObject({ codes: [], global: [], combos: null, dbAvailable: false });
	});

	it('con combos prendidos ofrece solo otros eventos con la venta abierta', async () => {
		flags.combo = true;
		const data = /** @type {any} */ (await load(event()));
		expect(data.combos).toEqual([]);
		expect(data.comboTargets).toEqual([{ slug: 'evento-b', title: 'Evento B' }]);
	});
});

describe('create', () => {
	const valid = { code: 'hola10', kind: 'percent', value: '10' };

	it('crea el código para el evento de la ficha y lo anota', async () => {
		const res = /** @type {any} */ (await actions.create(event(valid)));
		expect(res.create).toEqual({ ok: true, message: 'Código HOLA10 creado.' });
		const [row] = await listDiscountCodes(t.db);
		expect(row).toMatchObject({
			code: 'HOLA10',
			event_slug: 'evento-a',
			created_by: ADMINS[0].login
		});
		expect(await audit()).toEqual([
			{ action: 'discount.create', target_id: 'HOLA10', actor_login: ADMINS[0].login }
		]);
	});

	it('aunque el formulario diga otro evento (o ninguno), es para el de la ficha', async () => {
		await actions.create(event({ ...valid, event_slug: 'evento-b' }));
		await actions.create(event({ ...valid, code: 'GLOBAL1', event_slug: '' }));
		const rows = await listDiscountCodes(t.db);
		expect(rows.map((r) => r.event_slug)).toEqual(['evento-a', 'evento-a']);
	});

	it('datos inválidos: 400 con los errores y sin guardar nada', async () => {
		const res = /** @type {any} */ (
			await actions.create(event({ code: 'x', kind: 'percent', value: '150' }))
		);
		expect(res.status).toBe(400);
		expect(Object.keys(res.data.create.errors).sort()).toEqual(['code', 'value']);
		expect(await listDiscountCodes(t.db)).toEqual([]);
		expect(await audit()).toEqual([]);
	});

	it('un código que ya existe (de cualquier evento): 409, no lo pisa', async () => {
		await seedCode('HOLA10', 'evento-b');
		const res = /** @type {any} */ (await actions.create(event(valid)));
		expect(res.status).toBe(409);
		expect(res.data.create.errors.code).toMatch(/Ya existe/);
		const rows = await listDiscountCodes(t.db);
		expect(rows).toHaveLength(1);
		expect(rows[0].event_slug).toBe('evento-b');
	});

	it('evento que no vende entradas: 404', async () => {
		const res = /** @type {any} */ (await actions.create(event(valid, { slug: 'no-existe' })));
		expect(res.status).toBe(404);
		expect(await listDiscountCodes(t.db)).toEqual([]);
	});

	it('sin base: 503', async () => {
		expect(/** @type {any} */ (await actions.create(event(valid, { db: false }))).status).toBe(503);
	});

	it('los campos larguísimos se cortan antes de validar', async () => {
		const res = /** @type {any} */ (
			await actions.create(event({ ...valid, code: 'A'.repeat(500) }))
		);
		expect(res.status).toBe(400);
		expect(res.data.create.values.code).toHaveLength(100);
	});
});

describe('toggle', () => {
	it('apaga y prende un código de este evento (en minúsculas también)', async () => {
		await seedCode('DEA', 'evento-a');
		const off = /** @type {any} */ (await actions.toggle(event({ code: 'dea', active: '0' })));
		expect(off.toggle).toEqual({ ok: true, message: 'Código DEA apagado.' });
		expect((await listDiscountCodes(t.db))[0].active).toBeFalsy();
		await actions.toggle(event({ code: 'DEA', active: '1' }));
		expect((await listDiscountCodes(t.db))[0].active).toBeTruthy();
		expect((await audit()).map((r) => r.action)).toEqual([
			'discount.deactivate',
			'discount.activate'
		]);
	});

	it.each([
		['de otro evento', 'evento-b'],
		['global', null]
	])('un código %s no se toca desde esta ficha: 404', async (_name, slug) => {
		await seedCode('AJENO', slug);
		const res = /** @type {any} */ (await actions.toggle(event({ code: 'AJENO', active: '0' })));
		expect(res.status).toBe(404);
		expect((await listDiscountCodes(t.db))[0].active).toBeTruthy();
		expect(await audit()).toEqual([]);
	});

	it('un código que no existe: 404', async () => {
		const res = /** @type {any} */ (await actions.toggle(event({ code: 'NADA', active: '0' })));
		expect(res.status).toBe(404);
	});
});

describe('combos', () => {
	it('con el interruptor apagado, guardar y prender/apagar dan 404', async () => {
		await expect(actions.comboSave(event({ target_slug: 'evento-b' }))).rejects.toMatchObject({
			status: 404
		});
		await expect(actions.comboToggle(event({ target_slug: 'evento-b' }))).rejects.toMatchObject({
			status: 404
		});
	});

	it('guarda un combo con otro evento abierto y lo anota', async () => {
		flags.combo = true;
		const res = /** @type {any} */ (
			await actions.comboSave(event({ target_slug: 'evento-b', kind: 'fixed', value: '500' }))
		);
		expect(res.combo).toEqual({ ok: true, message: 'Combo con Evento B guardado.' });
		const [combo] = await listCombos(t.db, 'evento-a');
		expect(combo).toMatchObject({ target_slug: 'evento-b', kind: 'fixed', value: 500 });
		expect((await audit()).map((r) => r.action)).toEqual(['combo.save']);
	});

	it.each([
		['consigo mismo', 'evento-a'],
		['con un evento con la venta cerrada', 'evento-pasado'],
		['con un evento que no existe', 'no-existe']
	])('no guarda un combo %s: 400', async (_name, target) => {
		flags.combo = true;
		const res = /** @type {any} */ (
			await actions.comboSave(event({ target_slug: target, kind: 'percent', value: '10' }))
		);
		expect(res.status).toBe(400);
		expect(res.data.combo.errors.target_slug).toBeTruthy();
		expect(await listCombos(t.db, 'evento-a')).toEqual([]);
	});

	it('apagar un combo que no existe: 404; uno que existe: se apaga y se anota', async () => {
		flags.combo = true;
		const missing = /** @type {any} */ (
			await actions.comboToggle(event({ target_slug: 'evento-b', active: '0' }))
		);
		expect(missing.status).toBe(404);
		await actions.comboSave(event({ target_slug: 'evento-b', kind: 'percent', value: '10' }));
		const res = /** @type {any} */ (
			await actions.comboToggle(event({ target_slug: 'evento-b', active: '0' }))
		);
		expect(res.comboToggle).toEqual({ ok: true, message: 'Combo apagado.' });
		expect((await listCombos(t.db, 'evento-a'))[0].active).toBeFalsy();
		expect((await audit()).map((r) => r.action)).toEqual(['combo.save', 'combo.deactivate']);
	});
});
