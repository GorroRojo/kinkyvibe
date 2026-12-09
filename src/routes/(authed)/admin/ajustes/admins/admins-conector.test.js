/**
 * Ajustes → Admins: las acciones del conector de Claude (llaves para rutinas y cerrar conexiones).
 * Solo admins; la llave se muestra una sola vez y en el registro no queda; cada admin revoca solo
 * las suyas (la de otre admin da 404 y sigue valiendo); «Cerrar mis conexiones» revoca solo las
 * mías y «Cerrar las de todes», las de todes. D1 de miniflare.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth';
import { fakeRequestEvent, thrown } from '$lib/server/series/fixtures.js';
import { LLAVES_MAX, createLlave, listLlaves, llaveAdmin } from '$lib/server/mcp/llaves.js';
import { actions, load } from './+page.server.js';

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
	for (const level of /** @type {const} */ (['warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

const yo = { id: ADMINS[0].id, login: ADMINS[0].login };
const otre = { id: ADMINS[1].id, login: ADMINS[1].login };
const nadie = { id: 1, login: 'alguien-de-prueba' };

/**
 * @param {keyof typeof actions} action
 * @param {any} user
 * @param {Record<string, string>} [form]
 * @param {any} [platform]
 */
const post = (action, user, form = {}, platform = t.platform) =>
	actions[action](
		fakeRequestEvent({ platform, path: `/admin/ajustes/admins?/${action}`, user, form })
	);

/** @param {{ id: number, login: string }} who @param {string} [name] */
async function llave(who, name = 'Rutina de prueba') {
	const r = await createLlave(t.db, who, name);
	if (!r.ok) throw new Error(r.message);
	return r;
}

async function audit() {
	const { results } = await t.db
		.prepare('SELECT action, actor_login, summary, detail FROM admin_audit ORDER BY id')
		.all();
	return results;
}

const ACTIONS = /** @type {const} */ ([
	'cerrarClaude',
	'cerrarClaudeTodes',
	'crearLlave',
	'revocarLlave',
	'revocarLlaves'
]);

describe('quién puede', () => {
	it.each(ACTIONS)('%s: sin sesión al login, sin ser admin 403', async (action) => {
		expect(await thrown(() => post(action, null, { nombre: 'x', id: '1' }))).toMatchObject({
			status: 303
		});
		expect(await thrown(() => post(action, nadie, { nombre: 'x', id: '1' }))).toMatchObject({
			status: 403
		});
		expect(await audit()).toEqual([]);
	});

	it.each(ACTIONS)('%s sin base: 503', async (action) => {
		const res = /** @type {any} */ (await post(action, yo, { nombre: 'x', id: '1' }, {}));
		expect(res.status).toBe(503);
	});
});

describe('crearLlave', () => {
	it('devuelve la llave una vez, guarda solo su huella y el registro no la tiene', async () => {
		const res = /** @type {any} */ (await post('crearLlave', yo, { nombre: 'Mi compu' }));
		expect(res.llaveNombre).toBe('Mi compu');
		expect(res.llaveNueva).toMatch(/^kvc1_/);
		expect(await llaveAdmin(t.db, res.llaveNueva)).toMatchObject({ id: yo.id });
		const { results } = await t.db.prepare('SELECT * FROM mcp_keys').all();
		expect(JSON.stringify(results)).not.toContain(res.llaveNueva);
		const rows = await audit();
		expect(rows.map((r) => r.action)).toEqual(['conector.llave_crear']);
		expect(JSON.stringify(rows)).not.toContain(res.llaveNueva);
	});

	it('sin nombre: 400 y no crea nada', async () => {
		const res = /** @type {any} */ (await post('crearLlave', yo, { nombre: '   ' }));
		expect(res.status).toBe(400);
		expect(await listLlaves(t.db, yo.id)).toEqual([]);
	});

	it(`con ${LLAVES_MAX} vigentes no crea otra: 400`, async () => {
		for (let i = 0; i < LLAVES_MAX; i++) await llave(yo, `Rutina ${i}`);
		const res = /** @type {any} */ (await post('crearLlave', yo, { nombre: 'Una más' }));
		expect(res.status).toBe(400);
		expect(await listLlaves(t.db, yo.id)).toHaveLength(LLAVES_MAX);
	});

	it('el load muestra solo las llaves de quien entra', async () => {
		await llave(yo, 'Mía');
		await llave(otre, 'De otre');
		const data = /** @type {any} */ (
			await load(
				fakeRequestEvent({ platform: t.platform, path: '/admin/ajustes/admins', user: yo })
			)
		);
		expect(data.claude.llaves.map((/** @type {any} */ l) => l.name)).toEqual(['Mía']);
		expect(data.claude.llaves[0].live).toBe(true);
		expect(JSON.stringify(data)).not.toMatch(/token_hash|kvc1_/);
	});
});

describe('revocar', () => {
	it('revocarLlave: la mía deja de valer y queda en el registro', async () => {
		const mine = await llave(yo);
		const res = /** @type {any} */ (await post('revocarLlave', yo, { id: String(mine.llave.id) }));
		expect(res.llaveMessage).toBeTruthy();
		expect(await llaveAdmin(t.db, mine.token)).toBeNull();
		expect((await audit()).map((r) => r.action)).toEqual(['conector.llave_revocar']);
	});

	it('revocarLlave de otre admin: 404 y la suya sigue valiendo', async () => {
		const theirs = await llave(otre);
		const res = /** @type {any} */ (
			await post('revocarLlave', yo, { id: String(theirs.llave.id) })
		);
		expect(res.status).toBe(404);
		expect(await llaveAdmin(t.db, theirs.token)).toMatchObject({ id: otre.id });
		expect(await audit()).toEqual([]);
	});

	it.each(['', 'abc', '-1', '0', '1.5'])('revocarLlave con id «%s»: 404', async (id) => {
		await llave(yo);
		expect(/** @type {any} */ (await post('revocarLlave', yo, { id })).status).toBe(404);
	});

	it('revocarLlave dos veces: la segunda da 404', async () => {
		const mine = await llave(yo);
		await post('revocarLlave', yo, { id: String(mine.llave.id) });
		const again = /** @type {any} */ (
			await post('revocarLlave', yo, { id: String(mine.llave.id) })
		);
		expect(again.status).toBe(404);
	});

	it('revocarLlaves: todas las mías, ninguna de otre', async () => {
		const a = await llave(yo, 'A');
		const b = await llave(yo, 'B');
		const theirs = await llave(otre);
		await post('revocarLlaves', yo);
		expect(await llaveAdmin(t.db, a.token)).toBeNull();
		expect(await llaveAdmin(t.db, b.token)).toBeNull();
		expect(await llaveAdmin(t.db, theirs.token)).toMatchObject({ id: otre.id });
		const [row] = await audit();
		expect(row.summary).toMatch(/\(2\)/);
	});
});

describe('cerrar conexiones', () => {
	it('cerrarClaude: mis llaves dejan de valer, las de otre no', async () => {
		const mine = await llave(yo);
		const theirs = await llave(otre);
		const res = /** @type {any} */ (await post('cerrarClaude', yo));
		expect(res.claudeMessage).toBeTruthy();
		expect(await llaveAdmin(t.db, mine.token)).toBeNull();
		expect(await llaveAdmin(t.db, theirs.token)).toMatchObject({ id: otre.id });
		expect((await audit()).map((r) => r.action)).toEqual(['conector.cerrar']);
	});

	it('cerrarClaudeTodes: ninguna llave de nadie vale más', async () => {
		const mine = await llave(yo);
		const theirs = await llave(otre);
		await post('cerrarClaudeTodes', yo);
		expect(await llaveAdmin(t.db, mine.token)).toBeNull();
		expect(await llaveAdmin(t.db, theirs.token)).toBeNull();
		expect((await audit()).map((r) => r.action)).toEqual(['conector.cerrar_todes']);
	});
});
