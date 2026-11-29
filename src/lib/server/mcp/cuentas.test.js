/**
 * `cuentas` y `actividad` del conector (gorrite, 24/11): las cuentas como en Comunidad › Cuentas,
 * lo que sigue cada una y la actividad. Nunca contraseñas, códigos ni sesiones. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { insertOrder } from '$lib/server/admin/testRows.js';
import { ACCOUNTS_TOOL, ACTIVITY_TOOL, weekOf } from './cuentas.js';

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

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2030-12-04T15:00:00Z'); // miércoles
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ctx = () =>
	/** @type {any} */ ({
		db: t.db,
		user: { id: 1, login: 'admin-de-prueba' },
		fetch: async () => new Response('{}'),
		now: NOW,
		origin: 'https://ejemplo.test'
	});

/** @param {string} sql @param {...unknown} binds */
const run = (sql, ...binds) =>
	t.db
		.prepare(sql)
		.bind(...binds)
		.run();

async function seed() {
	await run(
		`INSERT INTO accounts (id, email, email_verified_at, password_hash, created_at, updated_at)
		VALUES (?1, 'una@example.com', ?3, 'pbkdf2-sha256$1$x$y', ?3, ?3),
			(?2, 'otra@example.com', ?4, NULL, ?4, ?4)`,
		A,
		B,
		NOW - 40 * DAY,
		NOW - 2 * DAY
	);
	await run(
		`INSERT INTO account_sessions (token_hash, account_id, method, created_at, last_seen_at)
		VALUES (?1, ?2, 'code', ?3, ?4)`,
		'a'.repeat(64),
		A,
		NOW - 10 * DAY,
		NOW - 3 * DAY
	);
	await run(
		`INSERT INTO follows (account_id, target_kind, target_key, in_calendar, mail_new, tg_new,
			created_at, updated_at)
		VALUES (?1, 'etiqueta', 'gancho-facil', 1, 1, 0, ?3, ?3),
			(?2, 'etiqueta', 'gancho-facil', 1, 0, 1, ?3, ?3),
			(?1, 'etiqueta', 'fiesta', 1, 0, 0, ?3, ?3)`,
		A,
		B,
		NOW - DAY
	);
	await run(
		`INSERT INTO series_subscriptions (id, series_tag, account_id, email, subscriber_key,
			created_at, confirmed_at, confirm_hash)
		VALUES ('33333333-3333-4333-8333-333333333333', 'gancho-facil', ?1, NULL, ?2, ?3, ?3, NULL),
			('44444444-4444-4444-8444-444444444444', 'gancho-facil', NULL, 'sin@example.com',
				'e:hash', ?3, NULL, ?4)`,
		A,
		`a:${A}`,
		NOW - DAY,
		'c'.repeat(64)
	);
	// La compra llega por el mail verificado de la cuenta.
	await insertOrder(t.db, {
		slug: 'fiesta-inventada',
		email: 'una@example.com',
		created: NOW - 5 * DAY
	});
}

describe('cuentas', () => {
	it('la lista: totales, último ingreso y cuántas cosas sigue', async () => {
		await seed();
		const r = /** @type {any} */ ((await ACCOUNTS_TOOL.run(ctx(), {})).result);
		expect(r.totales).toMatchObject({ cuentas: 2 });
		const una = r.cuentas.find((/** @type {any} */ c) => c.id === A);
		expect(una).toMatchObject({
			mail: 'una@example.com',
			verificada: true,
			con_contrasena: true,
			ultima_vez: new Date(NOW - 3 * DAY).toISOString(),
			sigue: 2
		});
		expect(r.cuentas.find((/** @type {any} */ c) => c.id === B).ultima_vez).toBeNull();
	});

	it('una cuenta por mail: lo que sigue con sus avisos, sus «Avisame» y sus compras', async () => {
		await seed();
		const out = await ACCOUNTS_TOOL.run(ctx(), { cuenta: 'UNA@example.com ' });
		const r = /** @type {any} */ (out.result);
		expect(r.encontrada).toBe(true);
		expect(r.sigue).toEqual([
			expect.objectContaining({ etiqueta: 'fiesta', avisos: ['en su calendario'] }),
			expect.objectContaining({
				etiqueta: 'gancho-facil',
				avisos: ['en su calendario', 'mail cuando se anuncia algo']
			})
		]);
		expect(r.avisame_si_se_repite).toEqual([
			expect.objectContaining({ serie: 'gancho-facil', confirmado: true })
		]);
		expect(r.compras).toEqual([expect.objectContaining({ evento: 'fiesta-inventada' })]);
		// Nunca la contraseña ni las sesiones; Actividad sin el mail.
		expect(JSON.stringify(r)).not.toMatch(/pbkdf2|token/);
		expect(JSON.stringify(out.log)).not.toContain('@');
	});

	it('una cuenta que no existe', async () => {
		const r = /** @type {any} */ (
			(await ACCOUNTS_TOOL.run(ctx(), { cuenta: 'nadie@example.com' })).result
		);
		expect(r.encontrada).toBe(false);
	});
});

describe('actividad', () => {
	it('altas por semana, quiénes entraron, lo más seguido y los «Avisame»', async () => {
		await seed();
		const out = await ACTIVITY_TOOL.run(ctx(), { semanas: 2 });
		const r = /** @type {any} */ (out.result);
		expect(r.altas_por_semana).toEqual([
			{ semana: '2030-11-25', altas: 0 },
			{ semana: '2030-12-02', altas: 1 }
		]);
		expect(r.entraron).toEqual({ ultimo_dia: 0, ultimos_7_dias: 1, ultimos_30_dias: 1 });
		expect(r.lo_mas_seguido[0]).toEqual({
			tipo: 'etiqueta',
			etiqueta: 'gancho-facil',
			cuentas: 2,
			con_mail: 1,
			con_telegram: 1
		});
		expect(r.avisame_si_se_repite).toEqual([
			{ serie: 'gancho-facil', anotades: 2, confirmades: 1, sin_cuenta: 1 }
		]);
		expect(JSON.stringify(r)).not.toContain('@');
	});

	it('weekOf: el lunes de la semana, en hora de Buenos Aires', () => {
		// Lunes 02:00 UTC = domingo 23:00 en Buenos Aires: todavía la semana anterior.
		expect(weekOf(Date.parse('2030-12-02T02:00:00Z'))).toBe('2030-11-25');
		expect(weekOf(Date.parse('2030-12-02T03:00:00Z'))).toBe('2030-12-02');
	});
});
