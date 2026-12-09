/**
 * `lista_de_espera` y `codigos` del conector (gorrite, 8/12: «el conector tiene que ver todo lo que
 * ve el panel»): lo mismo que las pestañas Lista de espera y Códigos, solo lectura, y Actividad sin
 * mails. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { insertOrder } from '$lib/server/admin/testRows.js';
import { WAITLIST_TOOL } from './listaEspera.js';
import { CODES_TOOL, codeState } from './codigos.js';

const SLUG = 'fiesta-inventada';
const CONFIG = {
	title: 'Fiesta Inventada',
	types: [
		{ id: 'general', name: 'General', capacity: 10 },
		{ id: 'pareja', name: 'Pareja', capacity: null }
	],
	waitlist: { scope: 'type', allAtOnce: false }
};

vi.mock('$lib/server/tickets/events.js', () => ({
	getEventTickets: async (/** @type {string} */ slug) =>
		slug === 'fiesta-inventada' ? CONFIG : null,
	isTestEventSlug: () => false,
	listTicketedEvents: async () => [{ slug: 'fiesta-inventada', config: CONFIG }]
}));
vi.mock('$lib/server/eventos/index.js', () => ({
	listEvents: async () => [
		{ slug: 'fiesta-inventada', title: 'Fiesta Inventada', start: '2031-01-10T21:00:00-03:00' },
		{ slug: 'charla-sin-entradas', title: 'Charla', start: '2031-02-10T19:00:00-03:00' }
	]
}));
vi.mock('$lib/server/flags.js', () => ({
	isFlagOn: async (/** @type {unknown} */ _db, /** @type {string} */ key) => key === 'lista_espera'
}));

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

const NOW = Date.parse('2031-01-09T12:00:00Z');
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

/** @param {number} i @param {string} email @param {string} status @param {string} [extra] @param {string} [vals] */
const entry = (i, email, status, extra = '', vals = '') =>
	run(
		`INSERT INTO waitlist_entries (id, event_slug, ticket_type, email, status, confirmed_at,
			created_at, updated_at${extra})
		VALUES (?1, ?2, 'general', ?3, ?4, ?5, ?5, ?5${vals})`,
		`00000000-0000-4000-8000-00000000000${i}`,
		SLUG,
		email,
		status,
		NOW - (10 - i) * 60_000
	);

describe('lista_de_espera', () => {
	it('las cuentas por alcance y cada anotación, como la pestaña', async () => {
		await entry(1, 'primera@example.com', 'waiting');
		await entry(2, 'segunda@example.com', 'waiting');
		await entry(3, 'se-fue@example.com', 'cancelled', ', end_reason, ended_at', `, 'left', ${NOW}`);
		const out = await WAITLIST_TOOL.run(ctx(), { evento: 'Fiesta Inventada' });
		const r = /** @type {any} */ (out.result);
		expect(r.encontrado).toBe(true);
		expect(r.lista_prendida_en_el_sitio).toBe(true);
		expect(r.lista).toEqual({ alcance: 'por tipo de entrada', a_todes_juntes: false });
		// Solo los tipos con cupo son un alcance.
		expect(r.alcances.map((/** @type {any} */ a) => a.alcance)).toEqual(['General']);
		expect(r.alcances[0]).toMatchObject({ esperando: 2, salieron: 1 });
		expect(r.anotaciones.slice(0, 2)).toEqual([
			expect.objectContaining({
				mail: 'primera@example.com',
				estado: 'Esperando',
				lugar_en_la_fila: 1
			}),
			expect.objectContaining({ mail: 'segunda@example.com', lugar_en_la_fila: 2 })
		]);
		expect(r.anotaciones[2]).toMatchObject({
			estado: 'Salió',
			por_que: 'salió con el link del mail'
		});
		expect(r.panel).toBe('/admin/eventos/fiesta-inventada/lista-espera');
		// Actividad: el evento, nunca un mail.
		expect(out.log.targetId).toBe(SLUG);
		expect(JSON.stringify(out.log)).not.toContain('@example.com');
	});

	it('la compra de quien pasó por la lista', async () => {
		const order = await insertOrder(t.db, {
			slug: SLUG,
			email: 'compro@example.com',
			created: NOW
		});
		await entry(4, 'compro@example.com', 'purchased', ', order_id', `, '${order}'`);
		const r = /** @type {any} */ ((await WAITLIST_TOOL.run(ctx(), { evento: SLUG })).result);
		expect(r.anotaciones[0]).toMatchObject({ estado: 'Compró', su_compra: 'aprobada' });
		expect(r.alcances[0].compraron).toBe(1);
	});

	it('sin un evento: las opciones; uno sin entradas: el error', async () => {
		const none = /** @type {any} */ (
			(await WAITLIST_TOOL.run(ctx(), { evento: 'no existe' })).result
		);
		expect(none.encontrado).toBe(false);
		await expect(WAITLIST_TOOL.run(ctx(), { evento: 'charla-sin-entradas' })).rejects.toThrow(
			/no vende entradas/
		);
		await expect(WAITLIST_TOOL.run(ctx(), {})).rejects.toThrow(/Falta/);
	});
});

describe('codigos', () => {
	/** @param {string} code @param {string | null} event @param {string} [more] @param {string} [vals] */
	const code = (code, event, more = '', vals = '') =>
		run(
			`INSERT INTO discount_codes (code, kind, value, event_slug, created_at, created_by${more})
			VALUES (?1, 'percent', 20, ?2, ?3, 'admin-de-prueba'${vals})`,
			code,
			event,
			NOW - 1000
		);

	it('todos, con su estado y sus usos, como Ventas › Códigos', async () => {
		await code('AMIGUES', SLUG, ', max_uses', ', 1');
		await code('TODES', null, ', active', ', 0');
		await code('OTRA', 'otra-fiesta');
		const used = await insertOrder(t.db, { slug: SLUG, created: NOW - 500 });
		await run(
			`UPDATE orders SET discount_code = 'AMIGUES', discount_amount = 2000, total = total - 2000
			WHERE id = ?1`,
			used
		);
		const out = await CODES_TOOL.run(ctx(), {});
		const r = /** @type {any} */ (out.result);
		expect(r.total).toBe(3);
		const byCode = Object.fromEntries(r.codigos.map((/** @type {any} */ c) => [c.codigo, c]));
		expect(byCode.TODES).toMatchObject({ estado: 'Apagado', evento: 'todos los eventos' });
		expect(byCode.AMIGUES).toMatchObject({
			descuento: '20 %',
			evento: { slug: SLUG, titulo: 'Fiesta Inventada' },
			usos_maximos: 1,
			usos_aprobados: 1,
			estado: 'Sin usos disponibles',
			creado_por: 'admin-de-prueba'
		});
		expect(r.panel).toBe('/admin/ventas/codigos');
	});

	it('con `evento`: los suyos y los de todos; con `codigo`: solo ese', async () => {
		await code('AMIGUES', SLUG);
		await code('TODES', null);
		await code('OTRA', 'otra-fiesta');
		const r = /** @type {any} */ ((await CODES_TOOL.run(ctx(), { evento: SLUG })).result);
		expect(r.codigos.map((/** @type {any} */ c) => c.codigo).sort()).toEqual(['AMIGUES', 'TODES']);
		expect(r.combos).toBeUndefined(); // combo_codigos apagado
		const one = /** @type {any} */ ((await CODES_TOOL.run(ctx(), { codigo: 'amigues' })).result);
		expect(one.codigos.map((/** @type {any} */ c) => c.codigo)).toEqual(['AMIGUES']);
		await expect(CODES_TOOL.run(ctx(), { codigo: 'a b' })).rejects.toThrow(/codigo/);
	});

	it('el estado, como la tabla del panel', () => {
		const base = /** @type {any} */ ({
			active: 1,
			starts_at: null,
			ends_at: null,
			max_uses: null,
			approved: 0,
			held: 0
		});
		expect(codeState(base, NOW)).toBe('Activo');
		expect(codeState({ ...base, active: 0 }, NOW)).toBe('Apagado');
		expect(codeState({ ...base, ends_at: NOW - 1 }, NOW)).toBe('Vencido');
		expect(codeState({ ...base, starts_at: NOW + 1 }, NOW)).toBe('Todavía no empieza');
		expect(codeState({ ...base, max_uses: 2, approved: 1, held: 1 }, NOW)).toBe(
			'Sin usos disponibles'
		);
	});
});
