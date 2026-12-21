/**
 * Cuentas del público contra un D1 de miniflare: códigos, límites, contraseñas, sesiones,
 * borrado y compras por mail verificado. Datos inventados (dominio example.com).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import {
	checkPassword,
	deleteAccount,
	emailHash,
	getAccount,
	getAccountByEmail,
	normalizeEmail,
	removePassword,
	setPassword,
	upsertVerifiedAccount
} from './accounts.js';
import {
	CODE_MAX_ATTEMPTS,
	CODE_TTL_MS,
	createLoginCode,
	normalizeCode,
	verifyLoginCode
} from './codes.js';
import {
	MESSAGES,
	checkConfirmCode,
	isConfirmPurpose,
	requestConfirmCode,
	RATE_LIMITS,
	eventRequiresAccount,
	passwordLogin,
	requestCode,
	verifyCode
} from './index.js';
import { ACCOUNT_MAIL_CAP, accountMailAllowed } from './mailCap.js';
import { createProfile } from './perfiles.js';
import {
	chooseFreeOrder,
	markFreeOrderMine,
	ordersForAccount,
	unconfirmedFreeOrders
} from './orders.js';
import { clientHash } from '$lib/server/tickets/safeguards.js';
import {
	LAST_SEEN_EVERY_MS,
	SESSION_COOKIE_MAX_AGE,
	createSession,
	destroyOtherSessions,
	destroySession,
	endSessionById,
	getSessionAccount,
	listSessions,
	sessionCookieOptions,
	sessionIdOfToken
} from './session.js';

const DAY_MS = 24 * 60 * 60 * 1000;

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

const NOW = Date.parse('2026-10-01T12:00:00Z');
const EMAIL = 'persona.prueba@example.com';
const CLIENT = 'cliente-de-prueba';
const PW = 'una frase bastante larga';

/** Mails "mandados" en el test. */
function fakeSender() {
	/** @type {{ to: string, subject: string, text: string, code: string }[]} */
	const sent = [];
	/** @type {import('./index.js').SendMail} */
	const send = async (to, message) => {
		const code = message.text.match(/\b(\d{6})\b/)?.[1] ?? '';
		sent.push({ to, subject: message.subject, text: message.text, code });
		return 'sent';
	};
	return { sent, send };
}

let orderSeq = 0;
/**
 * Orden mínima válida (datos inventados).
 * @param {{ email: string, status?: string, accountId?: string | null, createdAt?: number,
 *   slug?: string, method?: string, channel?: string }} o
 */
async function insertOrder({
	email,
	status = 'approved',
	accountId = null,
	createdAt = NOW,
	slug = 'evento-de-prueba',
	method = 'mercadopago',
	channel = 'online'
}) {
	const id = `00000000-0000-4000-8000-${String(++orderSeq).padStart(12, '0')}`;
	await t.db
		.prepare(
			`INSERT INTO orders (id, event_slug, ticket_type, quantity, unit_price, subtotal, total,
				buyer_name, buyer_email, status, created_at, updated_at, expires_at, account_id,
				payment_method, fondo_option, channel)
			VALUES (?1, ?2, 'general', 1, ?7, ?7, ?7, 'Persona de Prueba', ?3, ?4, ?5, ?5, ?5, ?6, ?8,
				CASE WHEN ?8 = 'gratis' THEN 'gorra' ELSE 'completo' END, ?9)`
		)
		.bind(
			id,
			slug,
			email,
			status,
			createdAt,
			accountId,
			method === 'gratis' ? 0 : 1000,
			method,
			channel
		)
		.run();
	return id;
}

describe('normalización', () => {
	it('mail: espacios y mayúsculas; rechaza lo que no es mail', () => {
		expect(normalizeEmail('  Persona.Prueba@Example.COM ')).toBe(EMAIL);
		expect(normalizeEmail('sin-arroba')).toBeNull();
		expect(normalizeEmail('a b@example.com')).toBeNull();
		expect(normalizeEmail(42)).toBeNull();
	});
	it('código: acepta espacios y guiones', () => {
		expect(normalizeCode('123 456')).toBe('123456');
		expect(normalizeCode('123-456')).toBe('123456');
		expect(normalizeCode('12345')).toBeNull();
		expect(normalizeCode('abcdef')).toBeNull();
	});
});

describe('códigos por mail', () => {
	it('el código sirve una sola vez y no se guarda en claro', async () => {
		const hash = await emailHash(EMAIL);
		const { code } = await createLoginCode(t.db, hash, { now: NOW });
		const row = await t.db.prepare('SELECT * FROM login_codes').first();
		expect(JSON.stringify(row)).not.toContain(code);
		expect(JSON.stringify(row)).not.toContain(EMAIL);
		expect(await verifyLoginCode(t.db, hash, code, { now: NOW + 1000 })).toBe('ok');
		expect(await verifyLoginCode(t.db, hash, code, { now: NOW + 2000 })).toBe('expired');
	});

	it('vence a los 10 minutos', async () => {
		const hash = await emailHash(EMAIL);
		const { code } = await createLoginCode(t.db, hash, { now: NOW });
		expect(await verifyLoginCode(t.db, hash, code, { now: NOW + CODE_TTL_MS })).toBe('expired');
		const again = await createLoginCode(t.db, hash, { now: NOW });
		expect(await verifyLoginCode(t.db, hash, again.code, { now: NOW + CODE_TTL_MS - 1 })).toBe(
			'ok'
		);
	});

	it(`después de ${CODE_MAX_ATTEMPTS} intentos fallidos, ni el correcto sirve`, async () => {
		const hash = await emailHash(EMAIL);
		const { code } = await createLoginCode(t.db, hash, { now: NOW });
		const wrong = code === '000000' ? '111111' : '000000';
		for (let i = 0; i < CODE_MAX_ATTEMPTS; i++) {
			expect(await verifyLoginCode(t.db, hash, wrong, { now: NOW })).toBe('wrong');
		}
		expect(await verifyLoginCode(t.db, hash, code, { now: NOW })).toBe('expired');
	});

	it('pedir otro código anula el anterior', async () => {
		const hash = await emailHash(EMAIL);
		const first = await createLoginCode(t.db, hash, { now: NOW });
		const second = await createLoginCode(t.db, hash, { now: NOW + 1000 });
		// El viejo queda marcado como usado; escribirlo cuenta como intento contra el nuevo.
		const { results } = await t.db
			.prepare('SELECT used_at FROM login_codes ORDER BY created_at')
			.all();
		expect(results.map((r) => r.used_at)).toEqual([NOW + 1000, null]);
		if (first.code !== second.code) {
			expect(await verifyLoginCode(t.db, hash, first.code, { now: NOW + 2000 })).toBe('wrong');
		}
		expect(await verifyLoginCode(t.db, hash, second.code, { now: NOW + 2000 })).toBe('ok');
	});

	it('el código de un mail no sirve para otro', async () => {
		const { code } = await createLoginCode(t.db, await emailHash(EMAIL), { now: NOW });
		const other = await emailHash('otra.persona@example.com');
		expect(await verifyLoginCode(t.db, other, code, { now: NOW })).toBe('expired');
	});
});

describe('ingresar con código', () => {
	it('manda el código y crea la cuenta verificada al ingresar (una sola vez)', async () => {
		const { sent, send } = fakeSender();
		const r = await requestCode({
			db: t.db,
			email: ' Persona.Prueba@example.com',
			client: CLIENT,
			send,
			now: NOW
		});
		expect(r).toEqual({ ok: true, email: EMAIL, expiresAt: NOW + CODE_TTL_MS });
		expect(sent).toHaveLength(1);
		expect(sent[0].to).toBe(EMAIL);
		// El código va en el cuerpo, nunca en el asunto (se ve en las notificaciones).
		expect(sent[0].code).toMatch(/^\d{6}$/);
		expect(sent[0].subject).not.toMatch(/\d{6}/);
		expect(sent[0].subject).toBe('Tu código para entrar a Kinky Vibe');
		expect(await getAccountByEmail(t.db, EMAIL)).toBeNull(); // todavía no hay cuenta

		const v = await verifyCode({
			db: t.db,
			email: EMAIL,
			code: sent[0].code,
			client: CLIENT,
			now: NOW + 1000
		});
		expect(v.ok).toBe(true);
		if (!v.ok) return;
		expect(v.account.email).toBe(EMAIL);
		expect(v.account.email_verified_at).toBe(NOW + 1000);

		// Segundo ingreso: la misma cuenta.
		await requestCode({ db: t.db, email: EMAIL, client: CLIENT, send, now: NOW + 60_000 });
		const v2 = await verifyCode({
			db: t.db,
			email: EMAIL,
			code: sent[1].code,
			client: CLIENT,
			now: NOW + 61_000
		});
		expect(v2.ok && v2.account.id).toBe(v.account.id);
		const { results } = await t.db.prepare('SELECT id FROM accounts').all();
		expect(results).toHaveLength(1);
	});

	it('mensajes: código equivocado y vencido', async () => {
		const { sent, send } = fakeSender();
		await requestCode({ db: t.db, email: EMAIL, client: CLIENT, send, now: NOW });
		const wrong = sent[0].code === '000000' ? '111111' : '000000';
		const w = await verifyCode({ db: t.db, email: EMAIL, code: wrong, client: CLIENT, now: NOW });
		expect(w).toMatchObject({ ok: false, message: MESSAGES.wrongCode });
		const e = await verifyCode({
			db: t.db,
			email: EMAIL,
			code: sent[0].code,
			client: CLIENT,
			now: NOW + CODE_TTL_MS
		});
		expect(e).toMatchObject({ ok: false, message: MESSAGES.expiredCode });
		const bad = await verifyCode({ db: t.db, email: EMAIL, code: '12', client: CLIENT, now: NOW });
		expect(bad).toMatchObject({ ok: false, message: MESSAGES.badCode });
	});

	it('si el mail no se puede mandar, lo dice', async () => {
		const r = await requestCode({
			db: t.db,
			email: EMAIL,
			client: CLIENT,
			send: async () => 'failed',
			now: NOW
		});
		expect(r).toMatchObject({ ok: false, status: 502, message: MESSAGES.mailFailed });
	});

	it('límite de códigos por mail (aunque cambie la conexión)', async () => {
		const { sent, send } = fakeSender();
		const n = RATE_LIMITS.codeRequestEmail.limit;
		for (let i = 0; i < n; i++) {
			const r = await requestCode({ db: t.db, email: EMAIL, client: `c${i}`, send, now: NOW });
			expect(r.ok).toBe(true);
		}
		const r = await requestCode({ db: t.db, email: EMAIL, client: 'otra', send, now: NOW });
		expect(r).toMatchObject({ ok: false, status: 429, message: MESSAGES.tooManyCodes });
		expect(sent).toHaveLength(n);
		// Otro mail sigue pudiendo.
		const other = await requestCode({
			db: t.db,
			email: 'otra.persona@example.com',
			client: 'otra',
			send,
			now: NOW
		});
		expect(other.ok).toBe(true);
	});

	it('límite de códigos por conexión (para cualquier mail)', async () => {
		const { send } = fakeSender();
		const n = RATE_LIMITS.codeRequestClient.limit;
		for (let i = 0; i < n; i++) {
			const r = await requestCode({
				db: t.db,
				email: `persona${i}@example.com`,
				client: CLIENT,
				send,
				now: NOW
			});
			expect(r.ok).toBe(true);
		}
		const r = await requestCode({
			db: t.db,
			email: 'una.mas@example.com',
			client: CLIENT,
			send,
			now: NOW
		});
		expect(r).toMatchObject({ ok: false, status: 429 });
	});

	it('límite de intentos de código por conexión', async () => {
		const n = RATE_LIMITS.codeVerifyClient.limit;
		for (let i = 0; i < n; i++) {
			const r = await verifyCode({
				db: t.db,
				email: `p${i}@example.com`,
				code: '123456',
				client: CLIENT,
				now: NOW
			});
			expect(r).toMatchObject({ ok: false, message: MESSAGES.expiredCode });
		}
		const r = await verifyCode({
			db: t.db,
			email: EMAIL,
			code: '123456',
			client: CLIENT,
			now: NOW
		});
		expect(r).toMatchObject({ ok: false, status: 429, message: MESSAGES.tooManyAttempts });
	});

	it('los límites no guardan el mail ni la conexión en claro', async () => {
		const { send } = fakeSender();
		await requestCode({ db: t.db, email: EMAIL, client: CLIENT, send, now: NOW });
		const { results } = await t.db.prepare('SELECT bucket FROM rate_limits').all();
		expect(results.length).toBeGreaterThan(0);
		for (const r of results) {
			expect(String(r.bucket)).not.toContain(EMAIL);
			expect(String(r.bucket)).not.toContain(CLIENT);
		}
	});
});

describe('los límites por mail no los gasta otra conexión', () => {
	const MIN = 60 * 1000;

	it('los pedidos rechazados no cuentan para el tope diario del mail', async () => {
		const { send } = fakeSender();
		for (let i = 0; i < 10; i++) {
			await requestCode({ db: t.db, email: EMAIL, client: 'otra-conexion', send, now: NOW + i });
		}
		// En la ventana siguiente de 15 minutos y horas después, desde su propia conexión, puede.
		const later = await requestCode({
			db: t.db,
			email: EMAIL,
			client: CLIENT,
			send,
			now: NOW + 20 * MIN
		});
		expect(later.ok).toBe(true);
		const muchLater = await requestCode({
			db: t.db,
			email: EMAIL,
			client: 'cliente-2',
			send,
			now: NOW + 6 * 60 * MIN
		});
		expect(muchLater.ok).toBe(true);
	});

	it('una sola conexión no llega al tope diario de un mail ajeno', async () => {
		const { sent, send } = fakeSender();
		// Durante hora y media, 3 pedidos en cada ventana de 15 minutos desde la misma conexión
		// (18 pedidos: más que el tope por mail y conexión, y que el diario por mail).
		for (let w = 0; w < 6; w++) {
			for (let i = 0; i < 3; i++) {
				await requestCode({
					db: t.db,
					email: EMAIL,
					client: 'otra-conexion',
					send,
					now: NOW + w * 15 * MIN + i
				});
			}
		}
		expect(sent.length).toBe(RATE_LIMITS.codeRequestEmailClientDay.limit);
		expect(RATE_LIMITS.codeRequestEmailClientDay.limit).toBeLessThan(
			RATE_LIMITS.codeRequestEmailDay.limit
		);
		const own = await requestCode({
			db: t.db,
			email: EMAIL,
			client: CLIENT,
			send,
			now: NOW + 11 * 60 * MIN
		});
		expect(own.ok).toBe(true);
	});

	it('lo mismo con los códigos para confirmar (comparten el cupo)', async () => {
		const { send } = fakeSender();
		for (let i = 0; i < 10; i++) {
			await requestConfirmCode({
				db: t.db,
				email: EMAIL,
				purpose: 'delete',
				client: 'otra-conexion',
				send,
				now: NOW + i
			});
		}
		const r = await requestConfirmCode({
			db: t.db,
			email: EMAIL,
			purpose: 'password',
			client: CLIENT,
			send,
			now: NOW + 20 * MIN
		});
		expect(r.ok).toBe(true);
	});

	it('las contraseñas mal escritas desde otras conexiones no frenan el ingreso con código', async () => {
		const a = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		await setPassword(t.db, a.id, PW, { iterations: 1000 });
		for (let i = 0; i <= RATE_LIMITS.passwordEmail.limit; i++) {
			await passwordLogin({
				db: t.db,
				email: EMAIL,
				password: 'no es la contraseña',
				client: `c${i}`,
				now: NOW
			});
		}
		const { sent, send } = fakeSender();
		expect(
			await requestCode({ db: t.db, email: EMAIL, client: CLIENT, send, now: NOW })
		).toMatchObject({
			ok: true
		});
		const r = await verifyCode({
			db: t.db,
			email: EMAIL,
			code: sent[0].code,
			client: CLIENT,
			now: NOW
		});
		expect(r).toMatchObject({ ok: true, account: { id: a.id } });
	});
});

describe('tope global de mails y conexiones IPv6', () => {
	it('con el tope global lleno: el mismo aviso para cualquier mail, sin mandar nada', async () => {
		// El contador global de esta hora arranca lleno (hacer 300 llamadas tarda más que el
		// tiempo de un test en la CI). Misma ventana que calcula hitRateLimit.
		const nowSeconds = Math.floor(NOW / 1000);
		const windowStart = nowSeconds - (nowSeconds % ACCOUNT_MAIL_CAP.windowSeconds);
		await t.db
			.prepare('INSERT INTO rate_limits (bucket, window_start, hits) VALUES (?1, ?2, ?3)')
			.bind('cuentas:mail:global', windowStart, ACCOUNT_MAIL_CAP.limit)
			.run();
		expect(await accountMailAllowed(t.db, NOW)).toBe(false);
		const { sent, send } = fakeSender();
		const a = await requestCode({ db: t.db, email: EMAIL, client: 'c1', send, now: NOW });
		const b = await requestCode({
			db: t.db,
			email: 'otra.persona@example.com',
			client: 'c2',
			send,
			now: NOW
		});
		expect(a).toEqual({ ok: false, status: 429, message: MESSAGES.mailBusy });
		expect(b).toEqual(a);
		const c = await requestConfirmCode({
			db: t.db,
			email: EMAIL,
			purpose: 'password',
			client: 'c3',
			send,
			now: NOW
		});
		expect(c).toEqual(a);
		expect(sent).toEqual([]);
		// En la hora siguiente vuelve a andar.
		const later = await requestCode({
			db: t.db,
			email: EMAIL,
			client: 'c1',
			send,
			now: NOW + 3600_000
		});
		expect(later.ok).toBe(true);
	});

	it('cada mail que sale suma al tope; los pedidos rechazados no', async () => {
		const { send } = fakeSender();
		await requestCode({ db: t.db, email: EMAIL, client: 'c1', send, now: NOW });
		for (let i = 0; i < 5; i++) {
			await requestCode({ db: t.db, email: EMAIL, client: 'c1', send, now: NOW + i });
		}
		const row = await t.db
			.prepare("SELECT hits FROM rate_limits WHERE bucket = 'cuentas:mail:global'")
			.first();
		expect(Number(row?.hits)).toBe(RATE_LIMITS.codeRequestEmailClient.limit);
	});

	it('dos direcciones de la misma red IPv6 /64 comparten el límite por conexión', async () => {
		const { send } = fakeSender();
		const n = RATE_LIMITS.codeRequestClient.limit;
		for (let i = 0; i < n; i++) {
			const client = await clientHash(`2001:db8:1:2::${i + 1}`, NOW);
			const r = await requestCode({ db: t.db, email: `p${i}@example.com`, client, send, now: NOW });
			expect(r.ok).toBe(true);
		}
		const client = await clientHash('2001:db8:1:2:aaaa::1', NOW);
		const r = await requestCode({ db: t.db, email: 'una.mas@example.com', client, send, now: NOW });
		expect(r).toMatchObject({ ok: false, status: 429 });
	});
});

describe('códigos para confirmar (acciones delicadas de Mi rincón)', () => {
	/** @param {string} code */
	const other = (code) => (code === '000000' ? '111111' : '000000');

	it('cada código sirve solo para su purpose', async () => {
		const { sent, send } = fakeSender();
		const r = await requestConfirmCode({
			db: t.db,
			email: EMAIL,
			purpose: 'password',
			client: CLIENT,
			send,
			now: NOW
		});
		expect(r.ok).toBe(true);
		expect(sent[0].code).toMatch(/^\d{6}$/);
		expect(sent[0].subject).toBe('Tu código para confirmar en Kinky Vibe');
		const pwCode = sent[0].code;
		// No sirve para ingresar ni para borrar.
		expect(
			await verifyCode({ db: t.db, email: EMAIL, code: pwCode, client: CLIENT, now: NOW })
		).toMatchObject({ ok: false, message: MESSAGES.expiredCode });
		expect(
			await checkConfirmCode({
				db: t.db,
				email: EMAIL,
				purpose: 'delete',
				code: pwCode,
				client: CLIENT,
				now: NOW
			})
		).toMatchObject({ ok: false, message: MESSAGES.expiredCode });
		// Y sigue sirviendo para lo suyo (los intentos de arriba no lo tocaron).
		expect(
			await checkConfirmCode({
				db: t.db,
				email: EMAIL,
				purpose: 'password',
				code: pwCode,
				client: CLIENT,
				now: NOW
			})
		).toEqual({ ok: true });

		// Uno de ingreso no confirma nada.
		await requestCode({ db: t.db, email: EMAIL, client: CLIENT, send, now: NOW });
		const loginCode = sent[1].code;
		for (const purpose of /** @type {const} */ (['password', 'delete'])) {
			expect(
				await checkConfirmCode({
					db: t.db,
					email: EMAIL,
					purpose,
					code: loginCode,
					client: CLIENT,
					now: NOW
				})
			).toMatchObject({ ok: false });
		}
		expect(
			(await verifyCode({ db: t.db, email: EMAIL, code: loginCode, client: CLIENT, now: NOW })).ok
		).toBe(true);
	});

	it('pedir uno de confirmación no anula el de ingreso (ni al revés)', async () => {
		const hash = await emailHash(EMAIL);
		const login = await createLoginCode(t.db, hash, { now: NOW });
		const del = await createLoginCode(t.db, hash, { now: NOW, purpose: 'delete' });
		expect(await verifyLoginCode(t.db, hash, login.code, { now: NOW })).toBe('ok');
		expect(await verifyLoginCode(t.db, hash, del.code, { now: NOW, purpose: 'delete' })).toBe('ok');
	});

	it('vence, se usa una sola vez y tiene 5 intentos', async () => {
		const { sent, send } = fakeSender();
		const args = {
			db: t.db,
			email: EMAIL,
			purpose: /** @type {const} */ ('delete'),
			client: CLIENT
		};
		await requestConfirmCode({ ...args, send, now: NOW });
		expect(
			await checkConfirmCode({ ...args, code: sent[0].code, now: NOW + CODE_TTL_MS })
		).toMatchObject({ ok: false, message: MESSAGES.expiredCode });

		await requestConfirmCode({ ...args, send, now: NOW });
		expect(await checkConfirmCode({ ...args, code: sent[1].code, now: NOW + 1 })).toEqual({
			ok: true
		});
		expect(await checkConfirmCode({ ...args, code: sent[1].code, now: NOW + 2 })).toMatchObject({
			ok: false,
			message: MESSAGES.expiredCode
		});

		await requestConfirmCode({ ...args, send, now: NOW });
		for (let i = 0; i < CODE_MAX_ATTEMPTS; i++) {
			expect(
				await checkConfirmCode({ ...args, code: other(sent[2].code), now: NOW })
			).toMatchObject({ ok: false, message: MESSAGES.wrongCode });
		}
		expect(await checkConfirmCode({ ...args, code: sent[2].code, now: NOW })).toMatchObject({
			ok: false,
			message: MESSAGES.expiredCode
		});
	});

	it('los mismos límites que los de ingreso (y el mismo cupo por mail)', async () => {
		const { sent, send } = fakeSender();
		const n = RATE_LIMITS.codeRequestEmail.limit;
		await requestCode({ db: t.db, email: EMAIL, client: 'c-login', send, now: NOW });
		for (let i = 1; i < n; i++) {
			const r = await requestConfirmCode({
				db: t.db,
				email: EMAIL,
				purpose: 'password',
				client: `c${i}`,
				send,
				now: NOW
			});
			expect(r.ok).toBe(true);
		}
		const r = await requestConfirmCode({
			db: t.db,
			email: EMAIL,
			purpose: 'delete',
			client: 'otra',
			send,
			now: NOW
		});
		expect(r).toMatchObject({ ok: false, status: 429, message: MESSAGES.tooManyCodes });
		expect(sent).toHaveLength(n);

		// Intentos por conexión: compartidos con los de ingreso.
		for (let i = 0; i < RATE_LIMITS.codeVerifyClient.limit; i++) {
			await checkConfirmCode({
				db: t.db,
				email: `p${i}@example.com`,
				purpose: 'password',
				code: '123456',
				client: 'x',
				now: NOW
			});
		}
		expect(
			await checkConfirmCode({
				db: t.db,
				email: EMAIL,
				purpose: 'password',
				code: sent[n - 1].code,
				client: 'x',
				now: NOW
			})
		).toMatchObject({ ok: false, status: 429 });
		expect(
			await verifyCode({ db: t.db, email: EMAIL, code: '123456', client: 'x', now: NOW })
		).toMatchObject({ ok: false, status: 429 });
	});

	it("'grupo' es un purpose más: no se cruza con 'delete' ni con los demás", async () => {
		const hash = await emailHash(EMAIL);
		const { code: deleteCode } = await createLoginCode(t.db, hash, { now: NOW, purpose: 'delete' });
		const { code: groupCode } = await createLoginCode(t.db, hash, { now: NOW, purpose: 'grupo' });
		// Pedir uno de 'grupo' no anuló el de 'delete'.
		const rows = await t.db
			.prepare('SELECT purpose, used_at FROM login_codes ORDER BY purpose')
			.all();
		expect(rows.results).toEqual([
			{ purpose: 'delete', used_at: null },
			{ purpose: 'grupo', used_at: null }
		]);
		if (groupCode !== deleteCode) {
			expect(await verifyLoginCode(t.db, hash, groupCode, { now: NOW, purpose: 'delete' })).toBe(
				'wrong'
			);
			expect(await verifyLoginCode(t.db, hash, deleteCode, { now: NOW, purpose: 'grupo' })).toBe(
				'wrong'
			);
		}
		expect(await verifyLoginCode(t.db, hash, groupCode, { now: NOW, purpose: 'login' })).toBe(
			'expired'
		);
		expect(await verifyLoginCode(t.db, hash, groupCode, { now: NOW, purpose: 'grupo' })).toBe('ok');
		expect(await verifyLoginCode(t.db, hash, deleteCode, { now: NOW, purpose: 'delete' })).toBe(
			'ok'
		);
		expect(isConfirmPurpose('grupo')).toBe(true);
	});

	it("borrar la cuenta borra también sus códigos de 'grupo'", async () => {
		const a = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const hash = await emailHash(EMAIL);
		await createLoginCode(t.db, hash, { now: NOW, purpose: 'grupo' });
		await createLoginCode(t.db, hash, { now: NOW, purpose: 'login' });
		await deleteAccount(t.db, a.id, { now: NOW });
		expect((await t.db.prepare('SELECT COUNT(*) AS n FROM login_codes').first())?.n).toBe(0);
	});

	it('purpose desconocido: error', async () => {
		await expect(
			createLoginCode(t.db, 'x', { purpose: /** @type {any} */ ('otra') })
		).rejects.toThrow(RangeError);
		expect(isConfirmPurpose('login')).toBe(false);
		expect(isConfirmPurpose('password')).toBe(true);
	});
});

describe('contraseña', () => {
	it('poner, ingresar, cambiar y sacar', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		expect(await setPassword(t.db, account.id, 'corta')).toMatch(/al menos/);
		expect(await setPassword(t.db, account.id, PW, { now: NOW })).toBeNull();
		expect((await getAccount(t.db, account.id))?.has_password).toBe(true);
		const stored = await t.db.prepare('SELECT password_hash FROM accounts').first();
		expect(String(stored?.password_hash)).not.toContain(PW);

		const ok = await passwordLogin({
			db: t.db,
			email: EMAIL.toUpperCase(),
			password: PW,
			client: CLIENT,
			now: NOW
		});
		expect(ok.ok && ok.account.id).toBe(account.id);

		await setPassword(t.db, account.id, 'otra frase bastante larga', { now: NOW });
		expect(await checkPassword(t.db, EMAIL, PW)).toBeNull();
		expect((await checkPassword(t.db, EMAIL, 'otra frase bastante larga'))?.id).toBe(account.id);

		await removePassword(t.db, account.id);
		expect(await checkPassword(t.db, EMAIL, 'otra frase bastante larga')).toBeNull();
	});

	it('mismo mensaje sin cuenta, sin contraseña o con la contraseña mal (sin enumerar)', async () => {
		const withPw = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		await setPassword(t.db, withPw.id, PW);
		await upsertVerifiedAccount(t.db, 'sin.contrasena@example.com', { now: NOW });
		const cases = [
			{ email: 'nadie@example.com', password: PW },
			{ email: 'sin.contrasena@example.com', password: PW },
			{ email: EMAIL, password: 'no es esta para nada' }
		];
		for (const c of cases) {
			const r = await passwordLogin({ db: t.db, ...c, client: CLIENT, now: NOW });
			expect(r).toEqual({ ok: false, status: 400, message: MESSAGES.badLogin });
		}
	});

	it('límite de intentos por mail y por conexión', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		await setPassword(t.db, account.id, PW, { iterations: 1000 });
		for (let i = 0; i < RATE_LIMITS.passwordEmail.limit; i++) {
			await passwordLogin({
				db: t.db,
				email: EMAIL,
				password: 'mal mal mal mal',
				client: `c${i}`,
				now: NOW
			});
		}
		// Ni la contraseña correcta, desde otra conexión, hasta que pase la ventana.
		const blocked = await passwordLogin({
			db: t.db,
			email: EMAIL,
			password: PW,
			client: 'nueva',
			now: NOW
		});
		expect(blocked).toMatchObject({ ok: false, status: 429 });
		const later = NOW + RATE_LIMITS.passwordEmail.windowSeconds * 1000;
		const ok = await passwordLogin({
			db: t.db,
			email: EMAIL,
			password: PW,
			client: 'nueva',
			now: later
		});
		expect(ok.ok).toBe(true);

		// Un mail distinto por intento (así no se llega al límite por mail). El primero no tiene
		// cuenta: también cuenta para el límite de la conexión. Los demás tienen una contraseña
		// con hash barato, porque un mail sin cuenta deriva un hash de mentira con las iteraciones
		// de verdad y 20 de esos hacían lenta la prueba.
		const n = RATE_LIMITS.passwordClient.limit;
		for (let i = 1; i < n; i++) {
			const other = await upsertVerifiedAccount(t.db, `p${i}@example.com`, { now: NOW });
			await setPassword(t.db, other.id, PW, { iterations: 1000 });
		}
		for (let i = 0; i < n; i++) {
			const r = await passwordLogin({
				db: t.db,
				email: `p${i}@example.com`,
				password: 'x',
				client: CLIENT,
				now: later
			});
			expect(r).toEqual({ ok: false, status: 400, message: MESSAGES.badLogin });
		}
		const perClient = await passwordLogin({
			db: t.db,
			email: EMAIL,
			password: PW,
			client: CLIENT,
			now: later
		});
		expect(perClient).toMatchObject({ ok: false, status: 429 });
	});

	it('rehace el hash si tiene parámetros viejos', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		await setPassword(t.db, account.id, PW, { iterations: 1000 });
		expect(
			String((await t.db.prepare('SELECT password_hash FROM accounts').first())?.password_hash)
		).toContain('$1000$');
		expect(await checkPassword(t.db, EMAIL, PW)).not.toBeNull();
		expect(
			String((await t.db.prepare('SELECT password_hash FROM accounts').first())?.password_hash)
		).not.toContain('$1000$');
	});
});

describe('sesiones', () => {
	it('solo se guarda el hash del token; la sesión no vence sola', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const token = await createSession(t.db, account.id, 'code', { now: NOW });
		expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
		const row = await t.db.prepare('SELECT * FROM account_sessions').first();
		expect(JSON.stringify(row)).not.toContain(token);

		const tenYears = NOW + 10 * 365 * 24 * 60 * 60 * 1000;
		const found = await getSessionAccount(t.db, token, { now: tenYears });
		// Con la velocidad de lectura y el permiso de perfiles (sin elegir / sin permiso).
		expect(found).toEqual({
			id: account.id,
			email: EMAIL,
			readingSpeed: null,
			canHaveProfiles: false,
			touched: true
		});
		// last_seen se actualiza como mucho una vez por día.
		expect((await getSessionAccount(t.db, token, { now: tenYears + 1000 }))?.touched).toBe(false);
		expect(
			(await getSessionAccount(t.db, token, { now: tenYears + LAST_SEEN_EVERY_MS }))?.touched
		).toBe(true);
	});

	it('cookie: httpOnly, SameSite=Lax, Secure fuera de localhost y el máximo de vida', () => {
		const prod = sessionCookieOptions(new URL('https://kinkyvibe.ar/mi-rincon'));
		expect(prod).toMatchObject({ httpOnly: true, sameSite: 'lax', secure: true, path: '/' });
		expect(prod.maxAge).toBe(SESSION_COOKIE_MAX_AGE);
		expect(SESSION_COOKIE_MAX_AGE).toBe(400 * 24 * 60 * 60);
		expect(sessionCookieOptions(new URL('http://localhost:5173/')).secure).toBe(false);
	});

	it('cerrar sesión borra solo esa sesión', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const a = await createSession(t.db, account.id, 'code', { now: NOW });
		const b = await createSession(t.db, account.id, 'password', { now: NOW });
		await destroySession(t.db, a);
		expect(await getSessionAccount(t.db, a, { now: NOW })).toBeNull();
		expect(await getSessionAccount(t.db, b, { now: NOW })).not.toBeNull();
	});

	it('destroyOtherSessions deja solo la actual', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const a = await createSession(t.db, account.id, 'code', { now: NOW });
		const b = await createSession(t.db, account.id, 'code', { now: NOW });
		await destroyOtherSessions(t.db, account.id, b);
		expect(await getSessionAccount(t.db, a, { now: NOW })).toBeNull();
		expect(await getSessionAccount(t.db, b, { now: NOW })).not.toBeNull();
	});

	it('listSessions: solo las de la cuenta, esta primero y después la usada más reciente', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const other = await upsertVerifiedAccount(t.db, 'otra.prueba@example.com', { now: NOW });
		const old = await createSession(t.db, account.id, 'code', { now: NOW - 10 * DAY_MS });
		const recent = await createSession(t.db, account.id, 'password', {
			now: NOW - DAY_MS,
			device: 'Chrome en Windows'
		});
		const here = await createSession(t.db, account.id, 'code', { now: NOW - 20 * DAY_MS });
		await createSession(t.db, other.id, 'code', { now: NOW });
		const list = await listSessions(t.db, account.id, here);
		expect(list.map((s) => [s.current, s.method, s.device, s.lastSeenAt])).toEqual([
			[true, 'code', null, NOW - 20 * DAY_MS],
			[false, 'password', 'Chrome en Windows', NOW - DAY_MS],
			[false, 'code', null, NOW - 10 * DAY_MS]
		]);
		expect(list[0].id).toBe(await sessionIdOfToken(here));
		for (const s of list) expect(s.id).toMatch(/^[0-9a-f]{32}$/);
		expect(JSON.stringify(list)).not.toContain(old);
		expect(JSON.stringify(list)).not.toContain(recent);
		// Sin cookie (o con una que no es de la cuenta), ninguna es «esta».
		expect((await listSessions(t.db, account.id, undefined)).some((s) => s.current)).toBe(false);
	});

	it('endSessionById: cierra solo una sesión de esa cuenta, al toque', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const other = await upsertVerifiedAccount(t.db, 'otra.prueba@example.com', { now: NOW });
		const a = await createSession(t.db, account.id, 'code', { now: NOW });
		const b = await createSession(t.db, account.id, 'code', { now: NOW });
		const theirs = await createSession(t.db, other.id, 'code', { now: NOW });
		// Con el id de una sesión ajena, nada.
		expect(await endSessionById(t.db, account.id, await sessionIdOfToken(theirs))).toBe(false);
		expect(await getSessionAccount(t.db, theirs, { now: NOW })).not.toBeNull();
		for (const bad of [undefined, '', 'nada', 'F'.repeat(32), 42])
			expect(await endSessionById(t.db, account.id, bad)).toBe(false);
		expect(await endSessionById(t.db, account.id, await sessionIdOfToken(a))).toBe(true);
		expect(await getSessionAccount(t.db, a, { now: NOW })).toBeNull();
		expect(await getSessionAccount(t.db, b, { now: NOW })).not.toBeNull();
		expect(await endSessionById(t.db, account.id, await sessionIdOfToken(a))).toBe(false);
	});

	it('el nombre del navegador se recorta y vacío queda NULL', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		await createSession(t.db, account.id, 'code', { now: NOW, device: 'x'.repeat(200) });
		await createSession(t.db, account.id, 'code', { now: NOW + 1, device: '' });
		const rows = await t.db
			.prepare('SELECT device FROM account_sessions ORDER BY created_at')
			.all();
		expect(rows.results.map((r) => r.device)).toEqual(['x'.repeat(60), null]);
	});

	it('tokens inválidos o desconocidos: null', async () => {
		expect(await getSessionAccount(t.db, undefined)).toBeNull();
		expect(await getSessionAccount(t.db, 'corto')).toBeNull();
		expect(await getSessionAccount(t.db, 'A'.repeat(43))).toBeNull();
	});
});

describe('borrar la cuenta', () => {
	it('las órdenes quedan desvinculadas; sesiones, códigos y datos se van', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		await setPassword(t.db, account.id, PW, { iterations: 1000 });
		const token = await createSession(t.db, account.id, 'code', { now: NOW });
		await createLoginCode(t.db, await emailHash(EMAIL), { now: NOW });
		const linked = await insertOrder({ email: 'otro.mail@example.com', accountId: account.id });
		const byEmail = await insertOrder({ email: EMAIL });

		expect(await deleteAccount(t.db, account.id, { now: NOW + 1 })).toBe(true);

		const orders = await t.db.prepare('SELECT id, account_id FROM orders ORDER BY id').all();
		expect(orders.results).toEqual([
			{ id: linked, account_id: null },
			{ id: byEmail, account_id: null }
		]);
		expect(await getSessionAccount(t.db, token, { now: NOW + 2 })).toBeNull();
		expect((await t.db.prepare('SELECT COUNT(*) AS n FROM account_sessions').first())?.n).toBe(0);
		expect((await t.db.prepare('SELECT COUNT(*) AS n FROM login_codes').first())?.n).toBe(0);
		const row = await t.db.prepare('SELECT * FROM accounts WHERE id = ?1').bind(account.id).first();
		expect(row).toMatchObject({
			email: null,
			password_hash: null,
			email_verified_at: null,
			preferences: '{}',
			deleted_at: NOW + 1
		});
		expect(await getAccount(t.db, account.id)).toBeNull();
		expect(await ordersForAccount(t.db, account.id)).toEqual([]);
		expect(await deleteAccount(t.db, account.id)).toBe(false);

		// El mail queda libre: una cuenta nueva es otra, y ve las compras de su mail (P7.5).
		const again = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW + 3 });
		expect(again.id).not.toBe(account.id);
		expect((await ordersForAccount(t.db, again.id)).map((o) => o.id)).toEqual([byEmail]);
	});
});

describe('borrar la cuenta: lo que el borrado suave deja atrás', () => {
	/** @param {string} sql @param {...unknown} args */
	const run = (sql, ...args) =>
		t.db
			.prepare(sql)
			.bind(...args)
			.run();
	/** @param {string} sql @param {...unknown} args */
	const count = async (sql, ...args) =>
		Number(
			(
				await t.db
					.prepare(sql)
					.bind(...args)
					.first()
			)?.n
		);
	let seq = 0;
	const uuid = () => `00000000-0000-4000-9000-${String(++seq).padStart(12, '0')}`;

	/**
	 * Calendario personal, una serie seguida (con un aviso ya mandado), una invitación a gestionar
	 * para su mail y dos «Es mi perfil» (uno pendiente y uno decidido), todo para `accountId`.
	 * @param {string} accountId @param {string} email @param {number} profileId @param {string} tag
	 */
	async function seed(accountId, email, profileId, tag) {
		await run(
			'INSERT INTO calendar_feeds (token_hash, account_id, created_at) VALUES (?1, ?2, ?3)',
			(await emailHash(`feed:${accountId}`)).padEnd(64, '0'),
			accountId,
			NOW
		);
		const sub = uuid();
		await run(
			`INSERT INTO series_subscriptions (id, series_tag, account_id, subscriber_key, created_at,
				confirmed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)`,
			sub,
			tag,
			accountId,
			`a:${accountId}`,
			NOW
		);
		await run(
			'INSERT INTO series_notifications (subscription_id, event_slug, sent_at) VALUES (?1, ?2, ?3)',
			sub,
			`${tag}-1`,
			NOW
		);
		await run(
			`INSERT INTO profile_invites (id, profile_id, email_hash, created_at, expires_at)
			VALUES (?1, ?2, ?3, ?4, ?5)`,
			uuid(),
			profileId,
			await emailHash(email),
			NOW,
			NOW + 1e9
		);
		await run(
			`INSERT INTO profile_claims (profile_id, account_id, message, status, created_at)
			VALUES (?1, ?2, 'pendiente inventado', 'pending', ?3)`,
			profileId,
			accountId,
			NOW
		);
		await run(
			`INSERT INTO profile_claims (profile_id, account_id, message, status, created_at, decided_at,
				decided_by) VALUES (?1, ?2, 'decidido inventado', 'rejected', ?3, ?3, 'admin-de-prueba')`,
			profileId,
			accountId,
			NOW
		);
	}

	it('se van su calendario, sus series, las invitaciones a su mail y sus pedidos pendientes', async () => {
		const owner = await upsertVerifiedAccount(t.db, 'duene.prueba@example.com', { now: NOW });
		await run('UPDATE accounts SET can_have_profiles = 1 WHERE id = ?1', owner.id);
		const prof = await createProfile(
			t.db,
			owner.id,
			{ kind: 'proyecto', title: 'Proyecto Inventado' },
			{ now: NOW }
		);
		if (!prof.ok) throw new Error('no se creó el perfil');
		const profileId = Number(prof.profile.id);

		const gone = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const stays = await upsertVerifiedAccount(t.db, 'queda.prueba@example.com', { now: NOW });
		await seed(gone.id, EMAIL, profileId, 'serie-a');
		await seed(stays.id, 'queda.prueba@example.com', profileId, 'serie-b');
		// Una suscripción hecha sin cuenta, con el mismo mail: queda (tiene su propio link de baja).
		await run(
			`INSERT INTO series_subscriptions (id, series_tag, email, subscriber_key, created_at,
				confirmed_at) VALUES (?1, 'serie-a', ?2, ?3, ?4, ?4)`,
			uuid(),
			EMAIL,
			`e:${await emailHash(EMAIL)}`,
			NOW
		);

		expect(await deleteAccount(t.db, gone.id, { now: NOW + 1 })).toBe(true);

		const mine = { id: gone.id, hash: await emailHash(EMAIL) };
		expect(
			await count('SELECT COUNT(*) AS n FROM calendar_feeds WHERE account_id = ?1', mine.id)
		).toBe(0);
		expect(
			await count('SELECT COUNT(*) AS n FROM series_subscriptions WHERE account_id = ?1', mine.id)
		).toBe(0);
		expect(
			await count(
				`SELECT COUNT(*) AS n FROM series_notifications n
				LEFT JOIN series_subscriptions s ON s.id = n.subscription_id WHERE s.id IS NULL`
			)
		).toBe(0);
		expect(
			await count('SELECT COUNT(*) AS n FROM profile_invites WHERE email_hash = ?1', mine.hash)
		).toBe(0);
		// «Es mi perfil»: el pendiente se va; el decidido queda, sin el mensaje.
		const claims = await t.db
			.prepare('SELECT status, message FROM profile_claims WHERE account_id = ?1')
			.bind(mine.id)
			.all();
		expect(claims.results).toEqual([{ status: 'rejected', message: '' }]);
		// La suscripción por mail (sin cuenta) queda.
		expect(
			await count('SELECT COUNT(*) AS n FROM series_subscriptions WHERE email = ?1', EMAIL)
		).toBe(1);

		// Lo de otra cuenta no se toca.
		const other = { id: stays.id, hash: await emailHash('queda.prueba@example.com') };
		expect(
			await count('SELECT COUNT(*) AS n FROM calendar_feeds WHERE account_id = ?1', other.id)
		).toBe(1);
		expect(
			await count('SELECT COUNT(*) AS n FROM series_subscriptions WHERE account_id = ?1', other.id)
		).toBe(1);
		expect(await count('SELECT COUNT(*) AS n FROM series_notifications')).toBe(1);
		expect(
			await count('SELECT COUNT(*) AS n FROM profile_invites WHERE email_hash = ?1', other.hash)
		).toBe(1);
		const otherClaims = await t.db
			.prepare('SELECT status, message FROM profile_claims WHERE account_id = ?1 ORDER BY status')
			.bind(other.id)
			.all();
		expect(otherClaims.results).toEqual([
			{ status: 'pending', message: 'pendiente inventado' },
			{ status: 'rejected', message: 'decidido inventado' }
		]);
	});
});

describe('compras de la cuenta', () => {
	it('por mail verificado (sin importar mayúsculas) y por account_id; sin reservas vencidas', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const a = await insertOrder({ email: EMAIL, createdAt: NOW - 3000 });
		const b = await insertOrder({
			email: 'Persona.Prueba@Example.com',
			createdAt: NOW - 2000,
			status: 'awaiting_transfer'
		});
		const c = await insertOrder({
			email: 'otro.mail@example.com',
			accountId: account.id,
			createdAt: NOW - 1000,
			status: 'refunded'
		});
		await insertOrder({ email: EMAIL, status: 'expired' });
		await insertOrder({ email: EMAIL, status: 'cancelled' });
		await insertOrder({ email: EMAIL, status: 'pending' });
		await insertOrder({ email: 'otra.persona@example.com' });

		const orders = await ordersForAccount(t.db, account.id);
		expect(orders.map((o) => o.id)).toEqual([c, b, a]);
		expect(orders[0]).toMatchObject({
			event_slug: 'evento-de-prueba',
			quantity: 1,
			total: 1000,
			status: 'refunded'
		});
		// Solo columnas para listar: nada de DNI ni nombres.
		expect(Object.keys(orders[0]).sort()).toEqual(
			[
				'created_at',
				'donated',
				'event_slug',
				'id',
				'payment_method',
				'quantity',
				'status',
				'ticket_type',
				'total'
			].sort()
		);
	});

	it('sin mail verificado, las compras por mail no aparecen', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		await t.db.prepare('UPDATE accounts SET email_verified_at = NULL').run();
		await insertOrder({ email: EMAIL });
		const linked = await insertOrder({ email: 'otro.mail@example.com', accountId: account.id });
		expect((await ordersForAccount(t.db, account.id)).map((o) => o.id)).toEqual([linked]);
	});

	it('una cuenta no ve las compras de otra', async () => {
		const one = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const two = await upsertVerifiedAccount(t.db, 'otra.persona@example.com', { now: NOW });
		const mine = await insertOrder({ email: EMAIL });
		await insertOrder({ email: 'otra.persona@example.com' });
		expect((await ordersForAccount(t.db, one.id)).map((o) => o.id)).toEqual([mine]);
		expect(await ordersForAccount(t.db, two.id)).toHaveLength(1);
	});
});

describe('«¿Son tuyas?»: órdenes gratis hechas sin la sesión de la cuenta («No fui yo», parte 2)', () => {
	/** Desde cuándo se pregunta (lo escribe la migración 0061 al aplicarse). */
	const SINCE = NOW - 10_000;
	/** @param {number} since */
	const setSince = (since) =>
		t.db
			.prepare(
				`INSERT INTO ticket_settings (key, value, updated_at, updated_by)
				VALUES ('free_order_choices_since', ?1, 1, 'test')`
			)
			.bind(String(since))
			.run();
	beforeEach(() => setSince(SINCE));
	/** @param {string} accountId */
	const ids = async (accountId) => ({
		list: (await ordersForAccount(t.db, accountId)).map((o) => o.id),
		unconfirmed: (await unconfirmedFreeOrders(t.db, accountId)).map((o) => o.id)
	});

	it('una orden gratis con el mail de la cuenta no va en la lista sino en «¿Son tuyas?»', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const free = await insertOrder({ email: 'Persona.Prueba@Example.com', method: 'gratis' });
		expect(await ids(account.id)).toEqual({ list: [], unconfirmed: [free] });
		const [row] = await unconfirmedFreeOrders(t.db, account.id);
		expect(row).toMatchObject({ payment_method: 'gratis', total: 0, status: 'approved' });
	});

	it('«No es mía» la saca de todos lados, solo para esa cuenta', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const free = await insertOrder({ email: EMAIL, method: 'gratis' });
		expect(
			await chooseFreeOrder(t.db, { accountId: account.id, orderId: free, mine: false, now: NOW })
		).toBe(true);
		expect(await ids(account.id)).toEqual({ list: [], unconfirmed: [] });
		// La orden no se toca: sigue aprobada y sin cuenta.
		const order = await t.db
			.prepare('SELECT status, account_id FROM orders WHERE id = ?1')
			.bind(free)
			.first();
		expect(order).toEqual({ status: 'approved', account_id: null });
	});

	it('«Sí, son mías» la pasa a la lista; se puede cambiar de idea', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const paid = await insertOrder({ email: EMAIL, createdAt: NOW - 1000 });
		const free = await insertOrder({ email: EMAIL, method: 'gratis' });
		await chooseFreeOrder(t.db, { accountId: account.id, orderId: free, mine: true, now: NOW });
		expect(await ids(account.id)).toEqual({ list: [free, paid], unconfirmed: [] });
		await chooseFreeOrder(t.db, { accountId: account.id, orderId: free, mine: false, now: NOW });
		expect(await ids(account.id)).toEqual({ list: [paid], unconfirmed: [] });
	});

	it('las compras pagas se ven siempre, sin preguntar', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const card = await insertOrder({ email: EMAIL, createdAt: NOW - 1000 });
		const transfer = await insertOrder({
			email: EMAIL,
			method: 'transferencia',
			status: 'awaiting_transfer'
		});
		expect(await ids(account.id)).toEqual({ list: [transfer, card], unconfirmed: [] });
		// Una paga no se puede marcar (ni esconder).
		expect(
			await chooseFreeOrder(t.db, { accountId: account.id, orderId: card, mine: false, now: NOW })
		).toBe(false);
		expect(await ids(account.id)).toEqual({ list: [transfer, card], unconfirmed: [] });
	});

	it('pedida con la sesión de esa cuenta (o con su account_id), se ve como siempre', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const withSession = await insertOrder({ email: EMAIL, method: 'gratis', createdAt: NOW - 1 });
		await markFreeOrderMine(t.db, { accountId: account.id, orderId: withSession, now: NOW });
		const linked = await insertOrder({
			email: 'otro.mail@example.com',
			accountId: account.id,
			method: 'gratis'
		});
		expect(await ids(account.id)).toEqual({ list: [linked, withSession], unconfirmed: [] });
	});

	it('no se puede elegir sobre la orden de otro mail ni sin mail verificado', async () => {
		const one = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const two = await upsertVerifiedAccount(t.db, 'otra.persona@example.com', { now: NOW });
		const free = await insertOrder({ email: EMAIL, method: 'gratis' });
		expect(
			await chooseFreeOrder(t.db, { accountId: two.id, orderId: free, mine: true, now: NOW })
		).toBe(false);
		expect(await ids(two.id)).toEqual({ list: [], unconfirmed: [] });
		await t.db
			.prepare('UPDATE accounts SET email_verified_at = NULL WHERE id = ?1')
			.bind(one.id)
			.run();
		expect(
			await chooseFreeOrder(t.db, { accountId: one.id, orderId: free, mine: true, now: NOW })
		).toBe(false);
		expect(await ids(one.id)).toEqual({ list: [], unconfirmed: [] });
	});

	it('las de antes de la migración se ven como siempre y no se pueden elegir', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const old = await insertOrder({ email: EMAIL, method: 'gratis', createdAt: SINCE - 1 });
		const fresh = await insertOrder({ email: EMAIL, method: 'gratis', createdAt: SINCE });
		expect(await ids(account.id)).toEqual({ list: [old], unconfirmed: [fresh] });
		expect(
			await chooseFreeOrder(t.db, { accountId: account.id, orderId: old, mine: false, now: NOW })
		).toBe(false);
		expect(await ids(account.id)).toEqual({ list: [old], unconfirmed: [fresh] });
	});

	it('la migración 0061 pone el corte justo después de la orden más nueva que haya', async () => {
		await t.db.prepare("DELETE FROM ticket_settings WHERE key = 'free_order_choices_since'").run();
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const before = await insertOrder({ email: EMAIL, method: 'gratis', createdAt: NOW - 5 });
		await insertOrder({ email: 'otra.persona@example.com', createdAt: NOW });
		const sql = readFileSync(
			fileURLToPath(new URL('../../../../migrations/0061_free_order_choices.sql', import.meta.url)),
			'utf8'
		);
		const insert = sql.slice(sql.indexOf('INSERT OR IGNORE INTO ticket_settings'));
		await t.db.prepare(insert).run();
		const row = await t.db
			.prepare("SELECT value FROM ticket_settings WHERE key = 'free_order_choices_since'")
			.first();
		expect(row?.value).toBe(String(NOW + 1));
		const after = await insertOrder({ email: EMAIL, method: 'gratis', createdAt: NOW + 1 });
		expect(await ids(account.id)).toEqual({ list: [before], unconfirmed: [after] });
	});

	it('sin la fila de la migración no se pregunta por ninguna (todo se ve como antes)', async () => {
		await t.db.prepare("DELETE FROM ticket_settings WHERE key = 'free_order_choices_since'").run();
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const free = await insertOrder({ email: EMAIL, method: 'gratis' });
		expect(await ids(account.id)).toEqual({ list: [free], unconfirmed: [] });
	});

	it('las gratis que cargan les admins (puerta, carga a mano) se ven siempre', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const door = await insertOrder({
			email: EMAIL,
			method: 'gratis',
			channel: 'puerta',
			createdAt: NOW - 1
		});
		const manual = await insertOrder({ email: EMAIL, method: 'gratis', channel: 'manual' });
		expect(await ids(account.id)).toEqual({ list: [manual, door], unconfirmed: [] });
		expect(
			await chooseFreeOrder(t.db, { accountId: account.id, orderId: manual, mine: false, now: NOW })
		).toBe(false);
	});

	it('al borrar la cuenta se borra lo elegido; una cuenta nueva con ese mail vuelve a preguntar', async () => {
		const account = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW });
		const free = await insertOrder({ email: EMAIL, method: 'gratis' });
		await chooseFreeOrder(t.db, { accountId: account.id, orderId: free, mine: true, now: NOW });
		expect(await deleteAccount(t.db, account.id, { now: NOW + 1 })).toBe(true);
		expect((await t.db.prepare('SELECT COUNT(*) AS n FROM free_order_choices').first())?.n).toBe(0);
		const again = await upsertVerifiedAccount(t.db, EMAIL, { now: NOW + 2 });
		expect(await ids(again.id)).toEqual({ list: [], unconfirmed: [free] });
	});
});

describe('evento que pide cuenta (hook, P7.1)', () => {
	it('solo con requiere_cuenta: true', () => {
		expect(eventRequiresAccount({ requiere_cuenta: true })).toBe(true);
		expect(eventRequiresAccount({ requiere_cuenta: 'true' })).toBe(false);
		expect(eventRequiresAccount({})).toBe(false);
		expect(eventRequiresAccount(null)).toBe(false);
	});
});

describe('esquema', () => {
	it('una cuenta activa necesita mail; una borrada no puede tener datos', async () => {
		await expect(
			t.db
				.prepare('INSERT INTO accounts (id, email, created_at, updated_at) VALUES (?1, NULL, 1, 1)')
				.bind(crypto.randomUUID())
				.run()
		).rejects.toThrow();
		await expect(
			t.db
				.prepare('INSERT INTO accounts (id, email, created_at, updated_at) VALUES (?1, ?2, 1, 1)')
				.bind(crypto.randomUUID(), 'Con.Mayusculas@example.com')
				.run()
		).rejects.toThrow();
		await expect(
			t.db
				.prepare(
					"INSERT INTO accounts (id, email, password_hash, created_at, updated_at, deleted_at) VALUES (?1, NULL, 'x', 1, 1, 1)"
				)
				.bind(crypto.randomUUID())
				.run()
		).rejects.toThrow();
	});
});
