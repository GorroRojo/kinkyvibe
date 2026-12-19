/**
 * GET /api/fondo/propinas-total (docs/propinas.md, «Total para el Fondo»): secreto, `mes`, los
 * bordes del mes Fondo (del 5 a las 00:00 de Argentina al 5 siguiente, exclusive), solo aprobadas
 * al Fondo, reembolsadas afuera, 503 si falla la base y la forma de la respuesta; los aportes de las
 * entradas y las compras donadas al Fondo (issue #878). D1 de miniflare; datos inventados.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { applyTipPayment, createTip, tipReference } from '$lib/server/propinas/index.js';
import { fondoMonthRange, handlePropinasTotal } from '$lib/server/fondo/propinasTotal.js';
import { insertOrder } from '$lib/server/admin/testRows.js';
import { makeEvent } from '$lib/server/amigues/testing.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const SECRET = 'fondo-secreto-de-prueba-0123456789';
const NOW = Date.parse('2026-10-11T12:00:00Z');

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
	vi.restoreAllMocks();
});

/** @param {Record<string, string>} [env] */
async function endpoint(env = { FONDO_MAIL_SECRET: SECRET }) {
	vi.resetModules();
	vi.doMock('$env/dynamic/private', () => ({ env }));
	return await import('./+server.js');
}

/**
 * @param {string} query
 * @param {Record<string, string>} [headers]
 * @param {any} [platform]
 */
function event(query, headers = { 'x-fondo-secret': SECRET }, platform = t.platform) {
	const url = new URL(`/api/fondo/propinas-total${query}`, 'https://kinkyvibe.ar');
	return /** @type {any} */ ({ url, request: new Request(url, { headers }), platform });
}

let paymentId = 100;
/**
 * Una propina aprobada en `approvedAt` (y opcionalmente reembolsada después).
 * @param {{ amount: number, approvedAt: number, destination?: 'fondo' | 'kinkyvibe', source?: 'post' | 'fondo', status?: 'approved' | 'refunded' | 'rejected' | 'pending' }} o
 */
async function tip({
	amount,
	approvedAt,
	destination = 'fondo',
	source = 'post',
	status = 'approved'
}) {
	const created = await createTip(
		t.db,
		{
			amount,
			message: 'mensaje privado de prueba',
			category: 'material',
			slug: 'guia-de-prueba',
			destination,
			source
		},
		{ now: approvedAt - 60_000 }
	);
	if (status === 'pending') return created;
	const id = ++paymentId;
	/** @param {string} s @param {number} now */
	const pay = (s, now) =>
		applyTipPayment(
			t.db,
			{
				id,
				status: s,
				external_reference: tipReference(created.id),
				transaction_amount: amount,
				currency_id: 'ARS'
			},
			{ now }
		);
	if (status === 'rejected') {
		await pay('rejected', approvedAt);
		return created;
	}
	await pay('approved', approvedAt);
	if (status === 'refunded') await pay('refunded', approvedAt + 1000);
	return created;
}

describe('fondoMonthRange', () => {
	it('del 5 a las 00:00 de Argentina al 5 del mes siguiente (exclusive)', () => {
		expect(fondoMonthRange('2026-10')).toEqual({
			from: Date.parse('2026-10-05T03:00:00Z'),
			to: Date.parse('2026-11-05T03:00:00Z')
		});
		// Diciembre termina en enero del año siguiente.
		expect(fondoMonthRange('2026-12')).toEqual({
			from: Date.parse('2026-12-05T03:00:00Z'),
			to: Date.parse('2027-01-05T03:00:00Z')
		});
		expect(fondoMonthRange('2027-01')?.from).toBe(Date.parse('2027-01-05T03:00:00Z'));
	});

	it('otra forma: null', () => {
		for (const mes of [
			'',
			'2026-13',
			'2026-00',
			'2026-1',
			'26-10',
			'2026-10-05',
			'2026/10',
			' 2026-10',
			'2026-10 '
		]) {
			expect(fondoMonthRange(mes), mes).toBeNull();
		}
	});
});

describe('GET /api/fondo/propinas-total', () => {
	it('401 sin secreto, con uno incorrecto o sin FONDO_MAIL_SECRET configurado; sin detalle', async () => {
		const { GET } = await endpoint();
		for (const headers of /** @type {Record<string, string>[]} */ ([
			{},
			{ 'x-fondo-secret': 'otro-secreto-cualquiera-0000' },
			{ 'x-fondo-secret': '' }
		])) {
			const res = await GET(event('?mes=2026-10', headers));
			expect(res.status).toBe(401);
			expect(await res.text()).toBe('');
			expect(res.headers.get('cache-control')).toBe('no-store');
		}
		const unset = await endpoint({});
		expect((await unset.GET(event('?mes=2026-10'))).status).toBe(401);
		// El secreto se chequea antes que `mes`.
		expect((await GET(event('?mes=nada', {}))).status).toBe(401);
	});

	it('400 con un `mes` mal formado o sin `mes`', async () => {
		const { GET } = await endpoint();
		for (const q of [
			'',
			'?mes=',
			'?mes=2026-13',
			'?mes=2026-1',
			'?mes=octubre',
			'?mes=2026-10-01'
		]) {
			const res = await GET(event(q));
			expect(res.status, q).toBe(400);
			expect(await res.text()).toBe('');
		}
	});

	it('bordes del mes Fondo: el 5 a las 03:00Z entra; un ms antes, al mes anterior; el 5 siguiente, afuera', async () => {
		const start = Date.parse('2026-10-05T03:00:00Z');
		const end = Date.parse('2026-11-05T03:00:00Z');
		await tip({ amount: 1000, approvedAt: start }); // entra (inclusive)
		await tip({ amount: 2000, approvedAt: start - 1 }); // 4/10 23:59:59.999 ART: septiembre
		await tip({ amount: 4000, approvedAt: end - 1 }); // 4/11 23:59:59.999 ART: entra
		await tip({ amount: 8000, approvedAt: end }); // 5/11 00:00 ART: noviembre
		const { GET } = await endpoint();
		const oct = await (await GET(event('?mes=2026-10'))).json();
		expect(oct).toMatchObject({ total: 5000, count: 2, month: '2026-10' });
		const sep = await (await GET(event('?mes=2026-09'))).json();
		expect(sep).toMatchObject({ total: 2000, count: 1, month: '2026-09' });
		const nov = await (await GET(event('?mes=2026-11'))).json();
		expect(nov).toMatchObject({ total: 8000, count: 1, month: '2026-11' });
	});

	it('solo aprobadas y al Fondo, de publicaciones y desde el Fondo; las reembolsadas no cuentan', async () => {
		const at = Date.parse('2026-10-20T15:00:00Z');
		await tip({ amount: 1000, approvedAt: at }); // publicación, al Fondo
		await tip({ amount: 3000, approvedAt: at, source: 'fondo' }); // «Una vez» desde el Fondo
		await tip({ amount: 500, approvedAt: at, destination: 'kinkyvibe' }); // vieja, no suma
		await tip({ amount: 7000, approvedAt: at, status: 'refunded' }); // reembolsada
		await tip({ amount: 600, approvedAt: at, status: 'rejected' });
		await tip({ amount: 700, approvedAt: at, status: 'pending' });
		const { GET } = await endpoint();
		const res = await GET(event('?mes=2026-10'));
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ total: 4000, count: 2 });
	});

	it('forma de la respuesta: solo { total, count, month, updatedAt } y las partes de las entradas, caché privado', async () => {
		await tip({ amount: 1500, approvedAt: Date.parse('2026-10-06T00:00:00Z') });
		const res = await handlePropinasTotal({
			request: new Request('https://kinkyvibe.ar/', { headers: { 'x-fondo-secret': SECRET } }),
			url: new URL('https://kinkyvibe.ar/api/fondo/propinas-total?mes=2026-10'),
			secret: SECRET,
			db: t.db,
			now: NOW
		});
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, max-age=300');
		expect(res.headers.get('content-type')).toMatch(/^application\/json/);
		const text = await res.text();
		expect(JSON.parse(text)).toEqual({
			total: 1500,
			count: 1,
			month: '2026-10',
			updatedAt: '2026-10-11T12:00:00.000Z',
			aportes_entradas: { ars: 0, count: 0 },
			donadas: { ars: 0, count: 0 }
		});
		// Nada de la persona ni del pago.
		expect(text).not.toContain('mensaje privado');
		expect(text).not.toMatch(/payment|mp_|guia-de-prueba/);
		// Un mes sin propinas: ceros.
		const { GET } = await endpoint();
		expect(await (await GET(event('?mes=2025-01'))).json()).toMatchObject({
			total: 0,
			count: 0,
			month: '2025-01'
		});
	});

	it('503 sin detalle si la base falla o no está', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const broken = /** @type {any} */ ({
			prepare: () => {
				throw new Error('D1 caída');
			}
		});
		const res = await handlePropinasTotal({
			request: new Request('https://kinkyvibe.ar/', { headers: { 'x-fondo-secret': SECRET } }),
			url: new URL('https://kinkyvibe.ar/api/fondo/propinas-total?mes=2026-10'),
			secret: SECRET,
			db: broken
		});
		expect(res.status).toBe(503);
		expect(await res.text()).toBe('');
		expect(res.headers.get('cache-control')).toBe('no-store');
		spy.mockRestore();
		const { GET } = await endpoint();
		expect((await GET(event('?mes=2026-10', undefined, {}))).status).toBe(503);
	});
});

describe('GET /api/fondo/propinas-total: aportes de las entradas y compras donadas', () => {
	const OCT = Date.parse('2026-10-20T15:00:00Z');
	const NOV = Date.parse('2026-11-20T15:00:00Z');

	it('`aportes_entradas` por la fecha de compra y `donadas` por `donated_at`, sin contar dos veces ni restar lo que cubre el Fondo', async () => {
		await tip({ amount: 1500, approvedAt: OCT });
		await insertOrder(t.db, { contribution: 2000, created: OCT });
		await insertOrder(t.db, { contribution: 1000, quantity: 2, created: OCT });
		// Lo que cubre el Fondo no se resta; una sin aporte no cuenta.
		await insertOrder(t.db, { fondoAmount: 4000, created: OCT });
		await insertOrder(t.db, { created: OCT });
		// Reembolsada (sin donar) o sin pagar: afuera.
		await insertOrder(t.db, { contribution: 7000, status: 'refunded', created: OCT });
		await insertOrder(t.db, { contribution: 600, status: 'pending', created: OCT });
		// Comprada con aporte en septiembre y donada en octubre: solo en `donadas` de octubre.
		const donated = await insertOrder(t.db, {
			contribution: 500,
			status: 'refunded',
			created: Date.parse('2026-09-20T15:00:00Z')
		});
		// Comprada en octubre y donada en noviembre: no está en octubre.
		const donatedLater = await insertOrder(t.db, { status: 'refunded', created: OCT });
		for (const [id, at, amount] of /** @type {[string, number, number][]} */ ([
			[donated, OCT, 9500],
			[donatedLater, NOV, 8000]
		])) {
			await t.db
				.prepare(
					'UPDATE orders SET donated_at = ?2, donated_amount = ?3, donated_by = ?4 WHERE id = ?1'
				)
				.bind(id, at, amount, 'admin-de-prueba')
				.run();
		}
		const { GET } = await endpoint();
		const oct = await (await GET(event('?mes=2026-10'))).json();
		// `total` y `count` siguen siendo solo las propinas de Mercado Pago.
		expect(oct).toMatchObject({ total: 1500, count: 1 });
		expect(oct.aportes_entradas).toEqual({ ars: 3000, count: 2 });
		expect(oct.donadas).toEqual({ ars: 9500, count: 1 });
		const sep = await (await GET(event('?mes=2026-09'))).json();
		expect(sep.aportes_entradas).toEqual({ ars: 0, count: 0 });
		expect(sep.donadas).toEqual({ ars: 0, count: 0 });
		const nov = await (await GET(event('?mes=2026-11'))).json();
		expect(nov).toMatchObject({ total: 0, count: 0 });
		expect(nov.aportes_entradas).toEqual({ ars: 0, count: 0 });
		expect(nov.donadas).toEqual({ ars: 8000, count: 1 });
	});

	it('una entrada comprada este mes para un evento del mes que viene suma este mes', async () => {
		await makeEvent(t.db, 'fiesta-de-noviembre', { data: { start: '2026-11-10T22:00-03:00' } });
		await insertOrder(t.db, { slug: 'fiesta-de-noviembre', contribution: 3000, created: OCT });
		const { GET } = await endpoint();
		const oct = await (await GET(event('?mes=2026-10'))).json();
		expect(oct.aportes_entradas).toEqual({ ars: 3000, count: 1 });
		const nov = await (await GET(event('?mes=2026-11'))).json();
		expect(nov.aportes_entradas).toEqual({ ars: 0, count: 0 });
	});
});

describe('GET /api/fondo/propinas-total: PayPal (interruptor `paypal`)', () => {
	const ON = { FONDO_MAIL_SECRET: SECRET, PAYPAL_ENABLED: '1' };
	const OFF = { FONDO_MAIL_SECRET: SECRET, PAYPAL_ENABLED: '0' };
	let order = 0;
	/**
	 * Una propina de PayPal como la va a guardar el cobro (todavía no existe): directo en la tabla.
	 * @param {{ netCents: number, base: number, approvedAt: number, status?: string }} o
	 */
	async function paypalTip({ netCents, base, approvedAt, status = 'approved' }) {
		await t.db
			.prepare(
				`INSERT INTO tips (id, amount, status, post_category, post_slug, created_at, updated_at,
					approved_at, destination, source, provider, currency, usd_gross_cents, usd_net_cents,
					rate_base, paypal_order_id)
				VALUES (?1, 1, ?2, 'material', '', ?3, ?3, ?3, 'fondo', 'fondo', 'paypal', 'USD', ?4, ?4, ?5, ?6)`
			)
			.bind(crypto.randomUUID(), status, approvedAt, netCents, base, `ORDEN-PRUEBA-${++order}`)
			.run();
	}

	it('apagado: la respuesta de siempre, sin `paypal`, aunque haya propinas de PayPal', async () => {
		const at = Date.parse('2026-10-20T15:00:00Z');
		await tip({ amount: 1500, approvedAt: at });
		await paypalTip({ netCents: 1000, base: 1200, approvedAt: at });
		const { GET } = await endpoint(OFF);
		const body = await (await GET(event('?mes=2026-10'))).json();
		expect(Object.keys(body).sort()).toEqual([
			'aportes_entradas',
			'count',
			'donadas',
			'month',
			'total',
			'updatedAt'
		]);
		expect(body).toMatchObject({ total: 1500, count: 1 });
	});

	it('prendido sin propinas de PayPal: `paypal` en ceros y `total`/`count` iguales', async () => {
		await tip({ amount: 1500, approvedAt: Date.parse('2026-10-06T00:00:00Z') });
		const { GET } = await endpoint(ON);
		const res = await GET(event('?mes=2026-10'));
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('private, max-age=300');
		const body = await res.json();
		expect(body).toMatchObject({ total: 1500, count: 1, month: '2026-10' });
		expect(body.paypal).toEqual({ usd: 0, ars: 0, count: 0 });
	});

	it('prendido: `paypal` suma lo neto y los pesos estimados con el ajuste; `total` sigue siendo solo Mercado Pago', async () => {
		const at = Date.parse('2026-10-20T15:00:00Z');
		await tip({ amount: 1500, approvedAt: at });
		await paypalTip({ netCents: 1000, base: 1200, approvedAt: at });
		await paypalTip({ netCents: 941, base: 1567.4, approvedAt: at });
		await paypalTip({ netCents: 5000, base: 1200, approvedAt: at, status: 'refunded' });
		await paypalTip({ netCents: 5000, base: 1200, approvedAt: Date.parse('2026-11-05T03:00:00Z') });
		await t.db
			.prepare(
				"INSERT INTO ticket_settings (key, value, updated_at, updated_by) VALUES ('paypal_rate_adjustment_pct', '-4', 1, 'admin-de-prueba')"
			)
			.run();
		const { GET } = await endpoint(ON);
		const body = await (await GET(event('?mes=2026-10'))).json();
		expect(body).toMatchObject({ total: 1500, count: 1 });
		// 10 × 1200 × 0,96 = 11.520; 9,41 × 1567,40 × 0,96 = 14.159,26 → 14.159.
		expect(body.paypal).toEqual({ usd: 19.41, ars: 11_520 + 14_159, count: 2 });
	});
});
