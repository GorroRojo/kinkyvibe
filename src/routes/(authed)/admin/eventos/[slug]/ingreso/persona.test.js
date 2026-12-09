/**
 * «¿Es esta persona?» en «Vender en puerta»: las sugerencias (GET …/ingreso/persona, solo admins,
 * sin mail, teléfono ni DNI completo, con tope por minuto) y la venta con la persona elegida (el
 * servidor pone su mail, su cuenta y, si el DNI quedó vacío, el que ya tenemos en la orden). Ignorar la sugerencia deja la venta como siempre. Datos
 * inventados (example.com); D1 de miniflare.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const meta = /** @type {Record<string, any>} */ ({
	title: 'Fiesta de prueba',
	start: '2099-12-01T20:00-03:00',
	status: 'abierto',
	location: 'Lugar de prueba',
	payment_methods: ['transferencia'],
	puerta: true,
	tickets: [{ id: 'general', name: 'General', price: 8000, door_price: 10000, capacity: 20 }]
});

vi.mock('$lib/server/tickets/events.js', async (importOriginal) => {
	const actual = /** @type {any} */ (await importOriginal());
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	return {
		...actual,
		isValidEventSlug: () => true,
		getEventMeta: async () => meta,
		getEventInfo: async (/** @type {string} */ slug) => ({
			title: slug === 'fiesta-vieja' ? 'Fiesta vieja de prueba' : 'Fiesta de prueba',
			start: null,
			tags: []
		}),
		getEventTickets: async (/** @type {string} */ _slug, /** @type {any} */ opts) =>
			parseTicketConfig(meta, opts)
	};
});

vi.mock('$lib/utils', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	fetchMarkdownPosts: async () => []
}));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth.js';
import { listAudit } from '$lib/server/admin/audit.js';
import { sellAtDoor } from '$lib/server/tickets/door.js';
import {
	nameMatch,
	pickPeople,
	PERSON_SUGGEST_RATE_LIMIT
} from '$lib/server/tickets/doorPerson.js';
import * as door from './+page.server.js';
import { GET } from './persona/+server.js';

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

const SLUG = 'fiesta-de-prueba';
const admin = { user: { id: ADMINS[0].id, login: ADMINS[0].login }, user_token: 'prueba' };
const notAdmin = { user: { id: 1, login: 'persona-de-prueba' }, user_token: 'prueba' };
const noFetch = /** @type {any} */ (async () => new Response('{}', { status: 503 }));
const ACCOUNT = '11111111-2222-4333-8444-555555555555';
const OTHER_ACCOUNT = '66666666-7777-4888-9999-000000000000';

/** @param {any} locals @param {string} url */
function event(locals, url, body = /** @type {FormData | null} */ (null)) {
	return /** @type {any} */ ({
		params: { slug: SLUG },
		platform: t.platform,
		locals,
		request: new Request('http://localhost/x', body ? { method: 'POST', body } : {}),
		url: new URL(url, 'http://localhost'),
		fetch: noFetch,
		cookies: { get: () => undefined, set: () => {}, delete: () => {} },
		getClientAddress: () => '203.0.113.9',
		setHeaders: () => {}
	});
}

/** @param {string} q @param {any} [locals] */
async function suggest(q, locals = admin) {
	try {
		const res = await GET(
			event(locals, `/admin/eventos/${SLUG}/ingreso/persona?q=${encodeURIComponent(q)}`)
		);
		return { status: res.status, text: await res.text() };
	} catch (e) {
		return { status: /** @type {any} */ (e).status, text: '' };
	}
}

/** @param {Record<string, string>} fields */
async function sell(fields) {
	const body = new FormData();
	for (const [k, v] of Object.entries({
		type: 'general',
		quantity: '1',
		method: 'efectivo',
		...fields
	}))
		body.set(k, v);
	return /** @type {any} */ (
		await door.actions.sell(event(admin, `/admin/eventos/${SLUG}/ingreso`, body))
	);
}

/**
 * Una compra aprobada vieja (inventada).
 * @param {string} name
 * @param {string} email
 */
async function pastBuyer(
	name,
	email,
	{ slug = 'fiesta-vieja', pronouns = 'elle', dni = /** @type {string | null} */ ('30123456') } = {}
) {
	const r = await sellAtDoor(t.db, {
		eventSlug: slug,
		type: { id: 'general', name: 'General', price: 8000, fondo: 0, capacity: null, gorra: null },
		quantity: 1,
		holders: [{ name, pronouns }],
		buyer: { name, pronouns, email, dni },
		method: 'efectivo',
		by: 'admin-de-prueba'
	});
	if (!r.ok) throw new Error('no se vendió');
	return r.order;
}

/** @param {string} id @param {string} email @param {object} [saved] @param {string} [extra] */
async function account(id, email, saved, extra = '') {
	await t.db
		.prepare(
			`INSERT INTO accounts (id, email, preferences, created_at, updated_at${extra ? ', suspended_at' : ''})
			VALUES (?1, ?2, ?3, 1, 1${extra ? ', 1' : ''})`
		)
		.bind(id, email, JSON.stringify(saved ? { savedBuyer: saved } : {}))
		.run();
}

describe('nameMatch y pickPeople (puras)', () => {
	it('cada palabra escrita es el comienzo de una palabra del nombre, sin tildes ni mayúsculas', () => {
		expect(nameMatch('Ana María Pérez', 'mar')).toBe(1);
		expect(nameMatch('Mariana', 'MARI')).toBe(0);
		expect(nameMatch('Mariana', 'ana')).toBeNull();
		expect(nameMatch('José Pérez', 'jose per')).toBe(0);
		expect(nameMatch('José Pérez', 'perez jo')).toBe(1);
	});
	it('una por mail, como mucho 5, primero las que empiezan así y después las más nuevas', () => {
		/** @param {number} i @param {string} name @param {string} email @param {number} at */
		const o = (i, name, email, at) => ({
			id: `o${i}`,
			name,
			pronouns: null,
			email,
			eventSlug: 's',
			at,
			accountId: null
		});
		const orders = [
			o(1, 'Ana Mar', 'a@example.com', 9),
			o(2, 'Mara', 'b@example.com', 8),
			o(3, 'Mara Vieja', 'b@example.com', 1),
			...[4, 5, 6, 7].map((i) => o(i, `Marta ${i}`, `m${i}@example.com`, i))
		];
		const picked = pickPeople(orders, [], 'mar');
		expect(picked).toHaveLength(5);
		expect(picked[0]).toMatchObject({ ref: 'o:o2', name: 'Mara' });
		expect(picked.map((p) => p.ref)).not.toContain('o:o3');
		expect(picked.map((p) => p.ref)).not.toContain('o:o1');
	});
	it('sin pronombres en la compra que coincidió: los de su compra más nueva o los de su cuenta', () => {
		const orders = [
			{
				id: 'o1',
				name: 'Mara',
				pronouns: '',
				email: 'a@example.com',
				eventSlug: 's',
				at: 9,
				accountId: null
			},
			{
				id: 'o2',
				name: 'Otra',
				pronouns: 'elle',
				email: 'a@example.com',
				eventSlug: 's',
				at: 5,
				accountId: null
			},
			{
				id: 'o3',
				name: 'Mara B',
				pronouns: null,
				email: 'b@example.com',
				eventSlug: 's',
				at: 4,
				accountId: null
			}
		];
		const accounts = [{ id: 'c1', email: 'b@example.com', name: 'Mara B', pronouns: 'ella' }];
		const picked = pickPeople(orders, accounts, 'mara');
		expect(picked.map((p) => [p.name, p.pronouns])).toEqual([
			['Mara', 'elle'],
			['Mara B', 'ella']
		]);
	});
});

describe('GET …/ingreso/persona', () => {
	it('sugiere quien ya compró y quien tiene cuenta, sin mail, teléfono ni DNI completo', async () => {
		await pastBuyer('Mariela Inventada', 'mariela@example.com');
		await account(ACCOUNT, 'marisol@example.com', { name: 'Marisol De Prueba', pronouns: 'ella' });
		const r = await suggest('mari');
		expect(r.status).toBe(200);
		const body = JSON.parse(r.text);
		expect(body.results).toHaveLength(2);
		expect(body.results).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: 'Mariela Inventada',
					pronouns: 'elle',
					lastEvent: 'Fiesta vieja de prueba',
					hasAccount: false,
					dniTail: '456'
				}),
				expect.objectContaining({
					name: 'Marisol De Prueba',
					pronouns: 'ella',
					lastEvent: null,
					hasAccount: true,
					dniTail: ''
				})
			])
		);
		// Del DNI, solo los últimos 3 (como «Buscar persona»); el completo nunca.
		expect(r.text).not.toMatch(/@|example\.com|30123|123456/);
		for (const s of body.results) {
			expect(Object.keys(s).sort()).toEqual([
				'dniTail',
				'hasAccount',
				'lastEvent',
				'name',
				'pronouns',
				'ref'
			]);
		}
	});

	it('nada con menos de 3 letras; sin cuentas borradas ni suspendidas', async () => {
		await account(ACCOUNT, 'suspendida@example.com', { name: 'Marisol Suspendida' }, 'suspended');
		await pastBuyer('Mariela Inventada', 'mariela@example.com');
		expect(JSON.parse((await suggest('ma')).text).results).toEqual([]);
		const names = JSON.parse((await suggest('mar')).text).results.map(
			(/** @type {any} */ s) => s.name
		);
		expect(names).toEqual(['Mariela Inventada']);
	});

	it('solo admins y con tope por minuto', async () => {
		expect((await suggest('mari', notAdmin)).status).toBe(403);
		for (let i = 0; i < PERSON_SUGGEST_RATE_LIMIT.limit; i++) await suggest('mari');
		expect((await suggest('mari')).status).toBe(429);
	});
});

describe('vender con la persona elegida', () => {
	it('la orden lleva su mail y su cuenta; el registro dice que fue sugerida, sin datos', async () => {
		await account(ACCOUNT, 'mariela@example.com');
		await pastBuyer('Mariela Inventada', 'mariela@example.com');
		const [s] = JSON.parse((await suggest('mariela')).text).results;
		expect(s.hasAccount).toBe(true);
		const r = await sell({ name: 'Mariela Inventada', person: s.ref, send_email: 'on' });
		expect(r.sale.ok).toBe(true);
		const order = await t.db
			.prepare(`SELECT buyer_email, account_id FROM orders WHERE event_slug = ?1`)
			.bind(SLUG)
			.first();
		expect(order).toEqual({ buyer_email: 'mariela@example.com', account_id: ACCOUNT });
		const entry = (await listAudit(t.db)).find((e) => e.action === 'order.door_sale');
		expect(entry?.summary).toMatch(/persona sugerida/);
		expect(entry?.detail).toMatchObject({ personMatch: 'compra' });
		expect(JSON.stringify(entry)).not.toMatch(/example\.com/);
	});

	it('una cuenta sin compras: su mail y su cuenta', async () => {
		await account(OTHER_ACCOUNT, 'nueva@example.com', { name: 'Persona Nueva' });
		const [s] = JSON.parse((await suggest('persona nu')).text).results;
		expect(s.ref).toBe(`a:${OTHER_ACCOUNT}`);
		await sell({ name: 'Persona Nueva', person: s.ref });
		const order = await t.db
			.prepare(`SELECT buyer_email, account_id FROM orders WHERE event_slug = ?1`)
			.bind(SLUG)
			.first();
		expect(order).toEqual({ buyer_email: 'nueva@example.com', account_id: OTHER_ACCOUNT });
		const entry = (await listAudit(t.db)).find((e) => e.action === 'order.door_sale');
		expect(entry?.detail).toMatchObject({ personMatch: 'cuenta' });
	});

	it('sin elegir: como siempre (sin mail ni cuenta, sin marca en el registro)', async () => {
		await pastBuyer('Mariela Inventada', 'mariela@example.com');
		const r = await sell({ name: 'Mariela Inventada' });
		expect(r.sale.ok).toBe(true);
		const order = await t.db
			.prepare(`SELECT buyer_email, account_id FROM orders WHERE event_slug = ?1`)
			.bind(SLUG)
			.first();
		expect(order).toEqual({ buyer_email: '', account_id: null });
		const entry = (await listAudit(t.db)).find((e) => e.action === 'order.door_sale');
		expect(entry?.detail).not.toHaveProperty('personMatch');
		expect(entry?.summary).not.toMatch(/persona sugerida/);
	});

	it('un mail escrito manda; una referencia que no existe vende igual, sin mail, y lo avisa', async () => {
		const past = await pastBuyer('Mariela Inventada', 'mariela@example.com');
		await sell({ name: 'Otra', email: 'escrito@example.com', person: `o:${past.id}` });
		const bogus = await sell({ name: 'Otra más', person: `o:${ACCOUNT}` });
		expect(bogus.sale.ok).toBe(true);
		expect(bogus.sale.message).toMatch(/No se encontró a la persona elegida/);
		const { results } = await t.db
			.prepare(`SELECT buyer_email FROM orders WHERE event_slug = ?1 ORDER BY created_at, rowid`)
			.bind(SLUG)
			.all();
		expect(results.map((r) => r.buyer_email)).toEqual(['escrito@example.com', '']);
	});

	it('con el DNI vacío pone el que ya tenemos (el de su compra más nueva que lo tenga)', async () => {
		await pastBuyer('Mariela Inventada', 'mariela@example.com', { dni: '30123456' });
		// Una compra más nueva, sin DNI: no lo borra.
		await pastBuyer('Mariela Inventada', 'mariela@example.com', { slug: 'otra', dni: null });
		const [s] = JSON.parse((await suggest('mariela')).text).results;
		expect(s.dniTail).toBe('456');
		expect((await sell({ name: 'Mariela Inventada', person: s.ref })).sale.ok).toBe(true);
		const order = await t.db
			.prepare(`SELECT buyer_dni FROM orders WHERE event_slug = ?1`)
			.bind(SLUG)
			.first();
		expect(order?.buyer_dni).toBe('30123456');
	});

	it('un DNI escrito manda; sin DNI guardado queda vacío', async () => {
		await pastBuyer('Mariela Inventada', 'mariela@example.com', { dni: '30123456' });
		await pastBuyer('Mirta Sin Dni', 'mirta@example.com', { dni: null });
		const [mariela] = JSON.parse((await suggest('mariela')).text).results;
		const [mirta] = JSON.parse((await suggest('mirta')).text).results;
		expect(mirta.dniTail).toBe('');
		await sell({ name: 'Mariela Inventada', person: mariela.ref, dni: '40.111.222' });
		await sell({ name: 'Mirta Sin Dni', person: mirta.ref });
		const { results } = await t.db
			.prepare(`SELECT buyer_dni FROM orders WHERE event_slug = ?1 ORDER BY created_at, rowid`)
			.bind(SLUG)
			.all();
		expect(results.map((r) => r.buyer_dni)).toEqual(['40111222', null]);
	});

	it('una cuenta sin compras no trae DNI (el guardado en la cuenta no se lee)', async () => {
		await account(OTHER_ACCOUNT, 'nueva@example.com', {
			name: 'Persona Nueva',
			pronouns: 'elle',
			dni: '30999765'
		});
		const r = await suggest('persona nu');
		expect(r.text).not.toMatch(/765|30999/);
		const [s] = JSON.parse(r.text).results;
		expect(s).toMatchObject({ pronouns: 'elle', dniTail: '' });
		await sell({ name: 'Persona Nueva', person: s.ref });
		const order = await t.db
			.prepare(`SELECT buyer_dni FROM orders WHERE event_slug = ?1`)
			.bind(SLUG)
			.first();
		expect(order?.buyer_dni).toBeNull();
	});

	it('la pantalla sabe si ofrece sugerencias (une admin del panel sí)', async () => {
		const r = /** @type {any} */ (await door.load(event(admin, `/admin/eventos/${SLUG}/ingreso`)));
		expect(r.personSuggest).toBe(true);
	});
});
