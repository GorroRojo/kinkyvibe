/**
 * Páginas de cuentas (/ingresar, /mi-rincon), el link del encabezado y `locals.member` (el
 * interruptor `cuentas` quedó prendido para siempre). D1 de miniflare; datos inventados.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { accountLink } from '$lib/utils/cuentas.js';

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
	// La primera importación de las páginas (y todo lo que arrastran: entradas, mails, cuentas,
	// y los posts de la wiki que lee el layout) tarda unos segundos en transformarse; con la
	// máquina cargada, la prueba que la pagaba se pasaba de los 5 s. Se paga acá, una vez, con un
	// tiempo propio: después `modules()` solo vuelve a evaluar módulos ya transformados.
	const warm = await modules();
	await warm.root.load(/** @type {any} */ (fakeEvent()));
}, 60_000);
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

const EMAIL = 'persona.prueba@example.com';

/** Los módulos, recién cargados (sin variables de entorno). */
async function modules() {
	vi.resetModules();
	vi.doMock('$env/dynamic/private', () => ({ env: {} }));
	return {
		ingresar: await import('../ingresar/+page.server.js'),
		rincon: await import('./+page.server.js'),
		root: await import('../../+layout.server.js'),
		web: await import('$lib/server/cuentas/web.js'),
		accounts: await import('$lib/server/cuentas/accounts.js'),
		session: await import('$lib/server/cuentas/session.js'),
		flags: await import('$lib/server/flags.js'),
		codes: await import('$lib/server/cuentas/codes.js')
	};
}

/**
 * Evento de SvelteKit de mentira.
 * @param {{ path?: string, cookies?: Record<string, string>, form?: Record<string, string>, member?: { id: string, email: string } }} [o]
 */
function fakeEvent({ path = '/', cookies = {}, form, member } = {}) {
	const url = new URL(path, 'https://kinkyvibe.ar');
	const jar = { ...cookies };
	/** @type {any} */
	const event = {
		url,
		platform: t.platform,
		locals: { user: undefined, user_token: '', member },
		setHeaders: () => {},
		getClientAddress: () => '203.0.113.7',
		fetch,
		request: new Request(url, {
			method: form ? 'POST' : 'GET',
			body: form ? new URLSearchParams(form) : undefined
		}),
		cookies: {
			get: (/** @type {string} */ k) => jar[k],
			set: (/** @type {string} */ k, /** @type {string} */ v) => {
				jar[k] = v;
			},
			delete: (/** @type {string} */ k) => {
				delete jar[k];
			}
		},
		jar
	};
	return event;
}

/**
 * Lo que tira (error o redirect de SvelteKit) una función, o `null` si no tira.
 * @param {() => unknown} fn
 * @returns {Promise<any>}
 */
async function thrown(fn) {
	try {
		await fn();
		return null;
	} catch (e) {
		return e;
	}
}

// Los casos «interruptor apagado» (404, sin link, sin `locals.member`) se fueron con el
// interruptor `cuentas`, que quedó prendido para siempre.
describe('cuentas', () => {
	it('/ingresar anda y el encabezado dice "Entrar"', async () => {
		const m = await modules();
		expect(await m.ingresar.load(fakeEvent({ path: '/ingresar' }))).toEqual({
			next: '/mi-rincon',
			codeTtlMs: 10 * 60 * 1000,
			deleted: false,
			loggedOutEverywhere: false
		});
		const data = /** @type {any} */ (await m.root.load(/** @type {any} */ (fakeEvent())));
		expect(accountLink(data)).toEqual({ href: '/ingresar', label: 'Entrar' });
	});

	it('?next= solo acepta rutas de este sitio', async () => {
		const m = await modules();
		for (const bad of [
			'//evil.example',
			'https://evil.example/x',
			'/\\evil.example',
			'javascript:alert(1)'
		]) {
			const r = /** @type {any} */ (
				await m.ingresar.load(fakeEvent({ path: `/ingresar?next=${encodeURIComponent(bad)}` }))
			);
			expect(r.next).toBe('/mi-rincon');
		}
		const ok = /** @type {any} */ (
			await m.ingresar.load(fakeEvent({ path: '/ingresar?next=%2Fcalendario%3Fx%3D1' }))
		);
		expect(ok.next).toBe('/calendario?x=1');
	});

	it('con sesión: el encabezado dice "Mi rincón" y /ingresar lleva a next', async () => {
		const m = await modules();
		const account = await m.accounts.upsertVerifiedAccount(t.db, EMAIL);
		const token = await m.session.createSession(t.db, account.id, 'code');
		const event = fakeEvent({
			path: '/ingresar?next=%2Fcalendario',
			cookies: { [m.session.SESSION_COOKIE]: token }
		});
		await m.web.loadMember(event);
		// Con la velocidad de lectura y el permiso de perfiles de la sesión; nada más de la cuenta.
		expect(event.locals.member).toEqual({
			id: account.id,
			email: EMAIL,
			readingSpeed: null,
			canHaveProfiles: false
		});
		// No toca la sesión de admins.
		expect(event.locals.user).toBeUndefined();
		const data = /** @type {any} */ (await m.root.load(event));
		expect(data.member).toBe(true);
		expect(accountLink(data)).toEqual({ href: '/mi-rincon', label: 'Mi rincón' });
		const r = await thrown(() => m.ingresar.load(event));
		expect(r).toMatchObject({ status: 303, location: '/calendario' });
	});

	it('/mi-rincon sin sesión lleva a /ingresar', async () => {
		const m = await modules();
		const r = await thrown(() => m.rincon.load(fakeEvent({ path: '/mi-rincon' })));
		expect(r).toMatchObject({ status: 303, location: '/ingresar?next=%2Fmi-rincon' });
	});

	it('pedir código: responde igual para cualquier mail y no crea la cuenta todavía', async () => {
		const m = await modules();
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		try {
			const before = Date.now();
			const r = await m.ingresar.actions.codigo(
				fakeEvent({ path: '/ingresar', form: { email: EMAIL, next: '//evil.example' } })
			);
			// Con cuándo vence, para mostrar la hora en la página.
			expect(r).toEqual({
				step: 'code',
				email: EMAIL,
				next: '/mi-rincon',
				sent: true,
				expiresAt: expect.any(Number)
			});
			const expiresAt = /** @type {any} */ (r).expiresAt;
			expect(expiresAt).toBeGreaterThanOrEqual(before + 10 * 60 * 1000);
			expect(expiresAt).toBeLessThanOrEqual(Date.now() + 10 * 60 * 1000);
			const row = await t.db.prepare('SELECT expires_at FROM login_codes').first();
			expect(row?.expires_at).toBe(expiresAt);
		} finally {
			log.mockRestore();
		}
		expect((await t.db.prepare('SELECT COUNT(*) AS n FROM accounts').first())?.n).toBe(0);
		expect((await t.db.prepare('SELECT COUNT(*) AS n FROM login_codes').first())?.n).toBe(1);
	});

	it('código mal escrito: la hora en que vence vuelve a la página, solo si es creíble', async () => {
		const m = await modules();
		const verify = async (/** @type {string} */ vence) =>
			/** @type {any} */ (
				await m.ingresar.actions.verificar(
					fakeEvent({
						path: '/ingresar',
						form: { email: EMAIL, next: '/mi-rincon', code: '000000', vence }
					})
				)
			);
		const soon = Date.now() + 5 * 60 * 1000;
		const ok = await verify(String(soon));
		expect(ok.data).toMatchObject({ step: 'code', email: EMAIL, expiresAt: soon });
		expect(ok.data.error).toBeTruthy();
		for (const bad of [
			String(Date.now() + 60 * 60 * 1000), // más lejos que lo que dura un código
			String(Date.now() - 1000), // ya vencido
			'mañana',
			''
		]) {
			expect((await verify(bad)).data.expiresAt, bad).toBeNull();
		}
	});

	/**
	 * Cuenta con sesión, y ayudas para llamar a las actions de Mi rincón.
	 * @param {Awaited<ReturnType<typeof modules>>} m
	 */
	async function signedIn(m) {
		const account = await m.accounts.upsertVerifiedAccount(t.db, EMAIL);
		const token = await m.session.createSession(t.db, account.id, 'code');
		const cookies = { [m.session.SESSION_COOKIE]: token };
		const member = { id: account.id, email: EMAIL };
		/** @param {Record<string, string>} [form] */
		const ev = (form) => fakeEvent({ path: '/mi-rincon', member, cookies, form });
		/**
		 * Pide un código de confirmación y lo "lee del mail" (en dev sin Resend, sale en la consola).
		 * @param {'password' | 'delete'} para
		 */
		const confirmCode = async (para) => {
			/** @type {string[]} */
			const logged = [];
			const log = vi.spyOn(console, 'log').mockImplementation((...a) => {
				logged.push(a.join(' '));
			});
			let res;
			try {
				res = await m.rincon.actions.confirmar(ev({ para }));
			} finally {
				log.mockRestore();
			}
			expect(res).toMatchObject({
				codeSentFor: para,
				message: 'Te mandamos un código a tu mail para confirmar.'
			});
			const code = logged.join('\n').match(new RegExp(`Código \\(${para}\\): (\\d{6})`))?.[1];
			expect(code).toMatch(/^\d{6}$/);
			return /** @type {string} */ (code);
		};
		return { account, token, cookies, member, ev, confirmCode };
	}

	const PW = 'una frase bastante larga';

	it('Mi rincón: datos y compras sin pedir código', async () => {
		const m = await modules();
		const { ev } = await signedIn(m);
		const page = await m.rincon.load(ev());
		expect(page).toMatchObject({
			email: EMAIL,
			hasPassword: false,
			orders: [],
			unconfirmed: [],
			ordersError: false
		});
	});

	it('«¿Son tuyas?»: la gratis pedida sin sesión espera; «Sí» la suma y «No es mía» la saca', async () => {
		const m = await modules();
		const { ev } = await signedIn(m);
		/** @param {string} id @param {string} slug */
		const freeOrder = (id, slug) =>
			t.db
				.prepare(
					`INSERT INTO orders (id, event_slug, ticket_type, quantity, unit_price, subtotal, total,
						buyer_name, buyer_email, status, created_at, updated_at, expires_at, payment_method,
						fondo_option)
					VALUES (?1, ?2, 'general', 1, 0, 0, 0, 'Persona Inventada', ?3, 'approved', 1, 1, 1,
						'gratis', 'gorra')`
				)
				.bind(id, slug, EMAIL)
				.run();
		// Desde cuándo se pregunta (lo escribe la migración 0061): antes de estas órdenes.
		await t.db
			.prepare(
				`INSERT INTO ticket_settings (key, value, updated_at, updated_by)
				VALUES ('free_order_choices_since', '0', 1, 'test')`
			)
			.run();
		const ONE = '00000000-0000-4000-8000-0000000000f1';
		const TWO = '00000000-0000-4000-8000-0000000000f2';
		await freeOrder(ONE, 'evento-uno');
		await freeOrder(TWO, 'evento-dos');
		const before = /** @type {any} */ (await m.rincon.load(ev()));
		expect(before.orders).toEqual([]);
		expect(before.unconfirmed.map((/** @type {any} */ o) => o.id).sort()).toEqual([ONE, TWO]);

		expect(await m.rincon.actions.elegirOrden(ev({ orden: ONE, mine: '1' }))).toEqual({
			action: 'elegirOrden',
			message: 'Listo: las sumamos a tus compras y entradas.'
		});
		expect(await m.rincon.actions.elegirOrden(ev({ orden: TWO, mine: '0' }))).toEqual({
			action: 'elegirOrden',
			message: 'Listo: no te las mostramos más.'
		});
		const after = /** @type {any} */ (await m.rincon.load(ev()));
		expect(after.orders.map((/** @type {any} */ o) => o.id)).toEqual([ONE]);
		expect(after.unconfirmed).toEqual([]);

		// Una orden que no es de este mail, o un valor raro: nada.
		const bad = /** @type {any} */ (
			await m.rincon.actions.elegirOrden(ev({ orden: 'no-existe', mine: '1' }))
		);
		expect(bad.status).toBe(404);
		const odd = /** @type {any} */ (
			await m.rincon.actions.elegirOrden(ev({ orden: ONE, mine: 'x' }))
		);
		expect(odd.status).toBe(400);
	});

	it('«Te invitamos a manejar un perfil»: sin el permiso se ve; aceptar deja dueñe, da el permiso y lleva al perfil', async () => {
		const m = await modules();
		const { ev, account } = await signedIn(m);
		const { makeProfile } = await import('$lib/server/amigues/testing.js');
		const { createManageInvite } = await import('$lib/server/cuentas/invitarManejar.js');
		const a = /** @type {any} */ (await makeProfile(t.db, { title: 'Perfil Inventado' }));
		const b = /** @type {any} */ (await makeProfile(t.db, { title: 'Otro Inventado' }));
		await createManageInvite(t.db, { profileId: a.id, email: EMAIL });
		await createManageInvite(t.db, { profileId: b.id, email: EMAIL });
		const page = /** @type {any} */ (await m.rincon.load(ev()));
		expect(page.canHaveProfiles).toBe(false);
		expect(page.manageInvites.map((/** @type {any} */ i) => i.title)).toEqual([
			'Perfil Inventado',
			'Otro Inventado'
		]);
		const [first, second] = page.manageInvites;
		expect(
			await m.rincon.actions.manejarPerfil(ev({ invitacion: second.id, respuesta: 'no' }))
		).toEqual({ action: 'manejarPerfil', message: 'Listo: no te la mostramos más.' });
		expect(
			await thrown(() =>
				m.rincon.actions.manejarPerfil(ev({ invitacion: first.id, respuesta: 'aceptar' }))
			)
		).toMatchObject({ status: 303, location: `/mi-rincon/perfiles/${a.slug}` });
		const after = /** @type {any} */ (await m.rincon.load(ev()));
		expect(after.manageInvites).toEqual([]);
		expect(await m.accounts.canHaveProfiles(t.db, account.id)).toBe(true);
		const audit = await t.db
			.prepare("SELECT summary, detail FROM admin_audit WHERE action = 'profile.manage_accept'")
			.all();
		expect(audit.results).toHaveLength(1);
		expect(String(audit.results[0].summary)).toBe(
			'Una cuenta aceptó manejar «Perfil Inventado» (y recibió el permiso de perfiles)'
		);
		expect(JSON.stringify(audit.results)).not.toContain('@');
		const bad = /** @type {any} */ (
			await m.rincon.actions.manejarPerfil(ev({ invitacion: first.id, respuesta: 'aceptar' }))
		);
		expect(bad.status).toBe(404);
	});

	it('contraseña: sin código fresco no se pone, cambia ni saca', async () => {
		const m = await modules();
		const { account, ev, confirmCode } = await signedIn(m);
		const hasPw = async () => (await m.accounts.getAccount(t.db, account.id))?.has_password;

		// Sin código, con un código inventado, o con uno de ingreso: nada.
		expect(await m.rincon.actions.contrasena(ev({ password: PW, confirm: PW }))).toMatchObject({
			status: 400
		});
		expect(
			await m.rincon.actions.contrasena(ev({ password: PW, confirm: PW, code: '123456' }))
		).toMatchObject({ status: 400 });
		const { code: loginCode } = await m.codes.createLoginCode(
			t.db,
			await m.accounts.emailHash(EMAIL),
			{ purpose: 'login' }
		);
		expect(
			await m.rincon.actions.contrasena(ev({ password: PW, confirm: PW, code: loginCode }))
		).toMatchObject({ status: 400 });
		// El de ingreso sigue sirviendo para ingresar (no lo gastó el intento de arriba).
		expect(await m.codes.verifyLoginCode(t.db, await m.accounts.emailHash(EMAIL), loginCode)).toBe(
			'ok'
		);
		// Un código de borrar tampoco sirve para la contraseña.
		const deleteCode = await confirmCode('delete');
		expect(
			await m.rincon.actions.contrasena(ev({ password: PW, confirm: PW, code: deleteCode }))
		).toMatchObject({ status: 400 });
		expect(await hasPw()).toBe(false);

		// Con el código bueno: primero se valida lo demás (no gasta el código)…
		const code = await confirmCode('password');
		expect(
			await m.rincon.actions.contrasena(ev({ password: PW, confirm: 'otra', code }))
		).toMatchObject({ status: 400, data: { codeSentFor: 'password' } });
		// …y después se guarda.
		expect(await m.rincon.actions.contrasena(ev({ password: PW, confirm: PW, code }))).toEqual({
			action: 'contrasena',
			message: 'Contraseña guardada.'
		});
		expect(await hasPw()).toBe(true);

		// Un solo uso: el mismo código no sirve otra vez, ni para sacarla.
		expect(await m.rincon.actions.sacarContrasena(ev({ code }))).toMatchObject({ status: 400 });
		expect(await hasPw()).toBe(true);
		const again = await confirmCode('password');
		expect(await m.rincon.actions.sacarContrasena(ev({ code: again }))).toMatchObject({
			action: 'contrasena'
		});
		expect(await hasPw()).toBe(false);
	});

	it('sacar la contraseña cierra las otras sesiones (queda esta)', async () => {
		const m = await modules();
		const { account, token, ev, confirmCode } = await signedIn(m);
		await m.accounts.setPassword(t.db, account.id, PW, { iterations: 1000 });
		const other = await m.session.createSession(t.db, account.id, 'password');
		const code = await confirmCode('password');
		expect(await m.rincon.actions.sacarContrasena(ev({ code }))).toMatchObject({
			action: 'contrasena'
		});
		expect(await m.session.getSessionAccount(t.db, other)).toBeNull();
		expect(await m.session.getSessionAccount(t.db, token)).not.toBeNull();
	});

	it('cerrar sesión en todos lados: se cierran todas, también esta', async () => {
		const m = await modules();
		const { account, token, ev } = await signedIn(m);
		const other = await m.session.createSession(t.db, account.id, 'code');
		const stranger = await m.accounts.upsertVerifiedAccount(t.db, 'otra.persona@example.com');
		const strangerToken = await m.session.createSession(t.db, stranger.id, 'code');
		const event = ev({});
		const r = await thrown(() => m.rincon.actions.salirTodos(event));
		expect(r).toMatchObject({ status: 303, location: '/ingresar?salida=todas' });
		expect(event.jar[m.session.SESSION_COOKIE]).toBeUndefined();
		expect(await m.session.getSessionAccount(t.db, token)).toBeNull();
		expect(await m.session.getSessionAccount(t.db, other)).toBeNull();
		expect(await m.session.getSessionAccount(t.db, strangerToken)).not.toBeNull();
	});

	it('«Dónde tenés la sesión abierta»: solo las de la cuenta, esta primero, sin tokens', async () => {
		const m = await modules();
		const { account, token, ev } = await signedIn(m);
		const other = await m.session.createSession(t.db, account.id, 'password', {
			device: 'Firefox en Android'
		});
		const stranger = await m.accounts.upsertVerifiedAccount(t.db, 'otra.persona@example.com');
		await m.session.createSession(t.db, stranger.id, 'code', { device: 'Safari en iPhone' });
		const page = /** @type {any} */ (await m.rincon.load(ev()));
		expect(page.sessions).toHaveLength(2);
		expect(page.sessions[0]).toMatchObject({ current: true, method: 'code', device: null });
		expect(page.sessions[1]).toMatchObject({
			current: false,
			method: 'password',
			device: 'Firefox en Android'
		});
		const json = JSON.stringify(page.sessions);
		expect(json).not.toContain('Safari en iPhone');
		const hashes = (await t.db.prepare('SELECT token_hash FROM account_sessions').all()).results;
		for (const secret of [token, other, ...hashes.map((r) => String(r.token_hash))])
			expect(json).not.toContain(secret);
	});

	it('«Cerrar esta»: no cierra una sesión de otra cuenta', async () => {
		const m = await modules();
		const { token, ev } = await signedIn(m);
		const stranger = await m.accounts.upsertVerifiedAccount(t.db, 'otra.persona@example.com');
		const strangerToken = await m.session.createSession(t.db, stranger.id, 'code');
		// El id que vería la otra cuenta en su propio Mi rincón.
		const strangerId = await m.session.sessionIdOfToken(strangerToken);
		const r = await m.rincon.actions.cerrarSesion(ev({ sesion: String(strangerId) }));
		expect(r).toMatchObject({ status: 404 });
		expect(await m.session.getSessionAccount(t.db, strangerToken)).not.toBeNull();
		expect(await m.session.getSessionAccount(t.db, token)).not.toBeNull();
		// Basura o vacío: tampoco.
		for (const sesion of ['', 'x'.repeat(32), "' OR 1=1 --"])
			expect(await m.rincon.actions.cerrarSesion(ev({ sesion }))).toMatchObject({ status: 404 });
		expect((await t.db.prepare('SELECT COUNT(*) AS n FROM account_sessions').first())?.n).toBe(2);
	});

	it('«Cerrar esta» en otra sesión propia la invalida al toque; esta sigue', async () => {
		const m = await modules();
		const { account, token, ev } = await signedIn(m);
		const other = await m.session.createSession(t.db, account.id, 'code');
		const page = /** @type {any} */ (await m.rincon.load(ev()));
		const target = page.sessions.find((/** @type {any} */ s) => !s.current);
		const event = ev({ sesion: target.id });
		expect(await m.rincon.actions.cerrarSesion(event)).toEqual({
			action: 'dispositivos',
			message: 'Listo: cerramos esa sesión.'
		});
		// En el pedido siguiente con esa cookie ya no hay cuenta.
		expect(await m.session.getSessionAccount(t.db, other)).toBeNull();
		const stale = fakeEvent({ cookies: { [m.session.SESSION_COOKIE]: other } });
		await m.web.loadMember(stale);
		expect(stale.locals.member).toBeUndefined();
		expect(await m.session.getSessionAccount(t.db, token)).not.toBeNull();
		expect(event.jar[m.session.SESSION_COOKIE]).toBe(token);
		// Cerrarla de nuevo: ya no está.
		expect(await m.rincon.actions.cerrarSesion(ev({ sesion: target.id }))).toMatchObject({
			status: 404
		});
	});

	it('«Cerrar esta» en la sesión de este navegador es salir', async () => {
		const m = await modules();
		const { account, token, ev } = await signedIn(m);
		const other = await m.session.createSession(t.db, account.id, 'code');
		const event = ev({ sesion: String(await m.session.sessionIdOfToken(token)) });
		const r = await thrown(() => m.rincon.actions.cerrarSesion(event));
		expect(r).toMatchObject({ status: 303, location: '/?salida=1' });
		expect(event.jar[m.session.SESSION_COOKIE]).toBeUndefined();
		expect(await m.session.getSessionAccount(t.db, token)).toBeNull();
		expect(await m.session.getSessionAccount(t.db, other)).not.toBeNull();
	});

	it('«Cerrar todas las demás»: queda solo esta, y las de otra cuenta no se tocan', async () => {
		const m = await modules();
		const { account, token, ev } = await signedIn(m);
		const a = await m.session.createSession(t.db, account.id, 'code');
		const b = await m.session.createSession(t.db, account.id, 'password');
		const stranger = await m.accounts.upsertVerifiedAccount(t.db, 'otra.persona@example.com');
		const strangerToken = await m.session.createSession(t.db, stranger.id, 'code');
		const event = ev({});
		expect(await m.rincon.actions.cerrarOtras(event)).toEqual({
			action: 'dispositivos',
			message: 'Listo: cerramos todas tus otras sesiones.'
		});
		expect(await m.session.getSessionAccount(t.db, a)).toBeNull();
		expect(await m.session.getSessionAccount(t.db, b)).toBeNull();
		expect(await m.session.getSessionAccount(t.db, token)).not.toBeNull();
		expect(event.jar[m.session.SESSION_COOKIE]).toBe(token);
		expect(await m.session.getSessionAccount(t.db, strangerToken)).not.toBeNull();
	});

	it('al entrar se guarda solo el nombre corto del navegador, no el user agent', async () => {
		const m = await modules();
		const account = await m.accounts.upsertVerifiedAccount(t.db, EMAIL);
		const ua =
			'Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0 SerialInventado/12345';
		const event = fakeEvent({ path: '/ingresar' });
		event.request = new Request(event.url, { headers: { 'user-agent': ua } });
		await m.web.startSession(event, t.db, account.id, 'code');
		const row = await t.db.prepare('SELECT * FROM account_sessions').first();
		expect(row?.device).toBe('Firefox en Android');
		expect(JSON.stringify(row)).not.toContain('SerialInventado');
	});

	it('borrar: pide «borrar» y un código fresco de borrar', async () => {
		const m = await modules();
		const { account, token, ev, confirmCode } = await signedIn(m);
		const alive = async () => (await m.accounts.getAccount(t.db, account.id)) !== null;

		expect(await m.rincon.actions.borrar(ev({ confirm: 'borrar' }))).toMatchObject({
			status: 400
		});
		const pwCode = await confirmCode('password');
		expect(await m.rincon.actions.borrar(ev({ confirm: 'borrar', code: pwCode }))).toMatchObject({
			status: 400
		});
		const { code: loginCode } = await m.codes.createLoginCode(
			t.db,
			await m.accounts.emailHash(EMAIL),
			{ purpose: 'login' }
		);
		expect(await m.rincon.actions.borrar(ev({ confirm: 'borrar', code: loginCode }))).toMatchObject(
			{ status: 400 }
		);
		expect(await alive()).toBe(true);

		const code = await confirmCode('delete');
		// Sin «borrar» no se gasta el código.
		expect(await m.rincon.actions.borrar(ev({ confirm: 'no', code }))).toMatchObject({
			status: 400
		});
		expect(await alive()).toBe(true);

		const event = ev({ confirm: ' Borrar ', code });
		const r = await thrown(() => m.rincon.actions.borrar(event));
		expect(r).toMatchObject({ status: 303, location: '/ingresar?borrada=1' });
		expect(await alive()).toBe(false);
		expect(event.jar[m.session.SESSION_COOKIE]).toBeUndefined();
		expect(await m.session.getSessionAccount(t.db, token)).toBeNull();
	});

	it('pedir código para confirmar: solo purposes conocidos y con límite', async () => {
		const m = await modules();
		const { ev, confirmCode } = await signedIn(m);
		expect(await m.rincon.actions.confirmar(ev({ para: 'login' }))).toMatchObject({
			status: 400
		});
		// Los de proyectos se piden en la página del proyecto, no acá.
		expect(await m.rincon.actions.confirmar(ev({ para: 'grupo' }))).toMatchObject({
			status: 400
		});
		const { RATE_LIMITS } = await import('$lib/server/cuentas/index.js');
		// Misma conexión: el tope de mail + conexión (más bajo que el del mail solo).
		for (let i = 0; i < RATE_LIMITS.codeRequestEmailClient.limit; i++)
			await confirmCode('password');
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		try {
			expect(await m.rincon.actions.confirmar(ev({ para: 'delete' }))).toMatchObject({
				status: 429
			});
		} finally {
			log.mockRestore();
		}
	});

	it('cerrar sesión borra la sesión y la cookie', async () => {
		const m = await modules();
		const account = await m.accounts.upsertVerifiedAccount(t.db, EMAIL);
		const token = await m.session.createSession(t.db, account.id, 'code');
		const event = fakeEvent({
			path: '/mi-rincon',
			member: { id: account.id, email: EMAIL },
			cookies: { [m.session.SESSION_COOKIE]: token },
			form: {}
		});
		const r = await thrown(() => m.rincon.actions.salir(event));
		expect(r).toMatchObject({ status: 303, location: '/?salida=1' });
		expect(event.jar[m.session.SESSION_COOKIE]).toBeUndefined();
		expect(await m.session.getSessionAccount(t.db, token)).toBeNull();
	});

	it('cuenta suspendida: con el código o la contraseña correctos no entra; ve el aviso con el contacto y nunca el motivo', async () => {
		const m = await modules();
		const { suspendAccount, unsuspendAccount, suspendedMessage } =
			await import('$lib/server/cuentas/suspension.js');
		const { DEFAULT_CONTACT_EMAIL } = await import('$lib/utils/tickets.js');
		const SECRET = 'MOTIVO-PRIVADO-INVENTADO';
		const account = await m.accounts.upsertVerifiedAccount(t.db, EMAIL);
		expect(await m.accounts.setPassword(t.db, account.id, PW, { iterations: 1000 })).toBeNull();
		await suspendAccount(t.db, account.id, { by: 'admin-de-prueba', reason: SECRET });

		const loginCode = async () =>
			(await m.codes.createLoginCode(t.db, await m.accounts.emailHash(EMAIL))).code;
		const sessions = async () =>
			(
				await t.db
					.prepare('SELECT COUNT(*) AS n FROM account_sessions WHERE account_id = ?1')
					.bind(account.id)
					.first()
			)?.n;
		const expected = {
			status: 403,
			data: {
				suspended: true,
				contact: DEFAULT_CONTACT_EMAIL,
				error: suspendedMessage(DEFAULT_CONTACT_EMAIL)
			}
		};
		expect(expected.data.error).toBe(
			`Tu cuenta está suspendida. Si creés que es un error, escribinos a ${DEFAULT_CONTACT_EMAIL}.`
		);

		// Con código por mail.
		const byCode = fakeEvent({
			path: '/ingresar',
			form: { email: EMAIL, next: '/mi-rincon', code: await loginCode() }
		});
		const r1 = /** @type {any} */ (await m.ingresar.actions.verificar(byCode));
		expect(r1).toMatchObject(expected);
		expect(r1.data.step).toBe('email');
		expect(JSON.stringify(r1)).not.toContain(SECRET);
		expect(byCode.jar[m.session.SESSION_COOKIE]).toBeUndefined();

		// Con contraseña.
		const byPassword = fakeEvent({
			path: '/ingresar',
			form: { email: EMAIL, next: '/mi-rincon', password: PW }
		});
		const r2 = /** @type {any} */ (await m.ingresar.actions.contrasena(byPassword));
		expect(r2).toMatchObject(expected);
		expect(JSON.stringify(r2)).not.toContain(SECRET);
		expect(byPassword.jar[m.session.SESSION_COOKIE]).toBeUndefined();
		expect(await sessions()).toBe(0);

		// Sin probar que es su mail, el aviso no sale: nadie se entera de que está suspendida.
		const wrong = /** @type {any} */ (
			await m.ingresar.actions.contrasena(
				fakeEvent({ path: '/ingresar', form: { email: EMAIL, password: 'otra frase cualquiera' } })
			)
		);
		expect(wrong.status).toBe(400);
		expect(wrong.data.suspended).toBeUndefined();
		const wrongCode = /** @type {any} */ (
			await m.ingresar.actions.verificar(
				fakeEvent({ path: '/ingresar', form: { email: EMAIL, code: '000000' } })
			)
		);
		expect(wrongCode.data.suspended).toBeUndefined();

		// Al levantar la suspensión, vuelve a entrar.
		expect(await unsuspendAccount(t.db, account.id)).toBe('unsuspended');
		const again = fakeEvent({
			path: '/ingresar',
			form: { email: EMAIL, next: '/mi-rincon', code: await loginCode() }
		});
		expect(await thrown(() => m.ingresar.actions.verificar(again))).toMatchObject({
			status: 303,
			location: '/mi-rincon'
		});
		expect(again.jar[m.session.SESSION_COOKIE]).toBeTruthy();
		const withPassword = fakeEvent({
			path: '/ingresar',
			form: { email: EMAIL, next: '/mi-rincon', password: PW }
		});
		expect(await thrown(() => m.ingresar.actions.contrasena(withPassword))).toMatchObject({
			status: 303
		});
	});
});
