/**
 * Ajustes → Admins (+page.server.js). Un solo archivo para la página: una sola base y una sola
 * importación de la página por archivo (cada archivo de pruebas paga su worker, su workerd y sus
 * importaciones). D1 de miniflare; usuario del bot inventado.
 *
 * - «Vincular Telegram» y «Desvincular» (la puerta por Telegram). Solo admins; el link lleva
 *   `?start=adm_<código>` del bot, la base guarda solo el hash y desvincular deja registro.
 * - Las acciones del conector de Claude (llaves para rutinas y cerrar conexiones). Solo admins; la
 *   llave se muestra una sola vez y en el registro no queda; cada admin revoca solo las suyas (la
 *   de otre admin da 404 y sigue valiendo); «Cerrar mis conexiones» revoca solo las mías y «Cerrar
 *   las de todes», las de todes.
 */
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	onTestFinished,
	vi
} from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth';
import { fakeRequestEvent, thrown } from '$lib/server/series/fixtures.js';
import { setFlag } from '$lib/server/flags.js';
import { sha256Hex } from '$lib/server/hash.js';
import { consumeAdminLinkCode } from '$lib/server/telegram/adminLink.js';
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
});
afterEach(() => {
	vi.doUnmock('$env/dynamic/private');
	vi.resetModules();
});

const BOT = 'bot_inventado_de_prueba';

async function page({ bot = BOT } = {}) {
	vi.resetModules();
	vi.doMock('$env/dynamic/private', () => ({ env: { TELEGRAM_BOT_USERNAME: bot } }));
	return import('./+page.server.js');
}

const admin = { id: ADMINS[0].id, login: ADMINS[0].login };
/** @param {any} user */
const ev = (user) =>
	fakeRequestEvent({ platform: t.platform, path: '/admin/ajustes/admins', user });
/** @param {string} action @param {any} user */
const post = (action, user) =>
	fakeRequestEvent({
		platform: t.platform,
		path: `/admin/ajustes/admins?/${action}`,
		user,
		form: {}
	});

describe('/admin/ajustes/admins: Telegram para la puerta', () => {
	it('sin sesión: al login; sin permiso: 403 (también las acciones)', async () => {
		const { load, actions } = await page();
		const nobody = { id: 1, login: 'alguien-de-prueba' };
		expect(await thrown(() => load(ev(null)))).toMatchObject({ status: 303 });
		expect(await thrown(() => load(ev(nobody)))).toMatchObject({ status: 403 });
		expect(
			await thrown(() => actions.vincularTelegram(post('vincularTelegram', nobody)))
		).toMatchObject({ status: 403 });
		expect(
			await thrown(() => actions.desvincularTelegram(post('desvincularTelegram', nobody)))
		).toMatchObject({ status: 403 });
	});

	it('con el bot apagado no se puede vincular y lo dice', async () => {
		const { load, actions } = await page();
		const data = /** @type {any} */ (await load(ev(admin)));
		expect(data.telegram).toEqual({ linkedAt: null, blocked: expect.stringContaining('apagado') });
		const r = /** @type {any} */ (await actions.vincularTelegram(post('vincularTelegram', admin)));
		expect(r.status).toBe(503);
		const { results } = await t.db.prepare('SELECT * FROM telegram_admin_link_codes').all();
		expect(results).toEqual([]);
	});

	it('con el bot prendido pero la puerta apagada no se puede vincular y lo dice', async () => {
		await setFlag(t.db, 'telegram_bot', true, { by: 'prueba' });
		const { load, actions } = await page();
		const data = /** @type {any} */ (await load(ev(admin)));
		expect(data.telegram).toEqual({
			linkedAt: null,
			blocked: expect.stringContaining('puerta por Telegram está apagada')
		});
		const r = /** @type {any} */ (await actions.vincularTelegram(post('vincularTelegram', admin)));
		expect(r.status).toBe(503);
		const { results } = await t.db.prepare('SELECT * FROM telegram_admin_link_codes').all();
		expect(results).toEqual([]);
	});

	it('vincular: link t.me con adm_<código> y QR; el bot lo usa; la lista lo marca; desvincular', async () => {
		await setFlag(t.db, 'telegram_bot', true, { by: 'prueba' });
		await setFlag(t.db, 'telegram_puerta', true, { by: 'prueba' });
		const { load, actions } = await page();
		const r = /** @type {any} */ (await actions.vincularTelegram(post('vincularTelegram', admin)));
		const m = /^https:\/\/t\.me\/bot_inventado_de_prueba\?start=adm_([2-9A-HJ-NP-Z]{8})$/.exec(
			r.telegramLink
		);
		expect(m).not.toBeNull();
		const code = /** @type {RegExpExecArray} */ (m)[1];
		expect(r.telegramQr).toContain('<svg');
		expect(r.telegramExpiresAt).toBeGreaterThan(Date.now());
		const row = await t.db.prepare('SELECT code_hash FROM telegram_admin_link_codes').first();
		expect(row?.code_hash).toBe(await sha256Hex(code));

		expect((await consumeAdminLinkCode(t.db, `adm_${code}`, 7001)).ok).toBe(true);
		const data = /** @type {any} */ (await load(ev(admin)));
		expect(data.telegram.linkedAt).toEqual(expect.any(Number));
		expect(data.telegram.blocked).toBeNull();
		expect(data.admins.find((/** @type {any} */ a) => a.id === admin.id).telegram).toBe(true);
		expect(data.admins.filter((/** @type {any} */ a) => a.telegram)).toHaveLength(1);

		const out = /** @type {any} */ (
			await actions.desvincularTelegram(post('desvincularTelegram', admin))
		);
		expect(out.telegramMessage).toContain('desvinculado');
		expect(/** @type {any} */ (await load(ev(admin))).telegram.linkedAt).toBeNull();
		const { results } = await t.db
			.prepare('SELECT action, actor_login FROM admin_audit ORDER BY id')
			.all();
		expect(results).toEqual([
			{ action: 'telegram.admin_link', actor_login: admin.login },
			{ action: 'telegram.admin_unlink', actor_login: admin.login }
		]);
	});

	it('con la puerta apagada pero «Telegram para admins» prendido, se puede vincular (0041)', async () => {
		await setFlag(t.db, 'telegram_bot', true, { by: 'prueba' });
		await setFlag(t.db, 'telegram_admin', true, { by: 'prueba' });
		const { load, actions } = await page();
		expect(/** @type {any} */ (await load(ev(admin))).telegram.blocked).toBeNull();
		const r = /** @type {any} */ (await actions.vincularTelegram(post('vincularTelegram', admin)));
		expect(r.telegramLink).toMatch(/\?start=adm_[2-9A-HJ-NP-Z]{8}$/);
	});

	it('sin TELEGRAM_BOT_USERNAME no hay link', async () => {
		await setFlag(t.db, 'telegram_bot', true, { by: 'prueba' });
		await setFlag(t.db, 'telegram_puerta', true, { by: 'prueba' });
		const { actions } = await page({ bot: '' });
		const r = /** @type {any} */ (await actions.vincularTelegram(post('vincularTelegram', admin)));
		expect(r.status).toBe(503);
		expect(r.data.telegramError).toContain('TELEGRAM_BOT_USERNAME');
	});
});

describe('/admin/ajustes/admins: conector de Claude', () => {
	beforeEach(async () => {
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
			const res = /** @type {any} */ (
				await post('revocarLlave', yo, { id: String(mine.llave.id) })
			);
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
});
