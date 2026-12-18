/**
 * El espejo de órdenes de la tienda (./pedidos.js) y lo vendido por mes (./ventas.js): la lista
 * cerrada, que guardar dos veces no duplica nada y los totales por mes. Datos inventados.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDB } from '$lib/server/db/testing.js';
import { buyerStoreOrders, orderToRow, upsertOrders } from './pedidos.js';
import { monthlySales } from './ventas.js';

const NOW = Date.parse('2026-12-16T12:00:00Z');

/** Una orden de la API, con cosas que NO se tienen que guardar. */
const apiOrder = (/** @type {Record<string, unknown>} */ extra = {}) => ({
	id: 9001,
	number: 1234,
	status: 'open',
	payment_status: 'paid',
	shipping_status: 'unpacked',
	created_at: '2026-12-01T10:00:00+0000',
	paid_at: '2026-12-01T10:05:00+0000',
	cancelled_at: null,
	total: '15000.00',
	currency: 'ARS',
	contact_name: ' Persona Inventada ',
	contact_email: ' Fake.Buyer@Example.TEST ',
	contact_phone: '+5400000000',
	contact_identification: '00000000',
	customer: { id: 1, phone: '+5400000000', email: 'fake.buyer@example.test' },
	shipping_address: { address: 'Calle Falsa', number: '123' },
	billing_address: 'Calle Falsa 123',
	gateway_id: 'pago-falso',
	products: [
		{
			product_id: 11,
			variant_id: 111,
			name: 'Fusta de prueba',
			quantity: '2',
			price: '5000.00',
			sku: 'X'
		},
		{ product_id: 12, variant_id: 121, name: { es: 'Libro de prueba' }, quantity: 1, price: '5000' }
	],
	...extra
});

describe('orderToRow (lista cerrada)', () => {
	it('copia solo lo permitido, con el mail en minúsculas', () => {
		const r = orderToRow(/** @type {any} */ (apiOrder()), NOW);
		expect(Object.keys(r?.order ?? {}).sort()).toEqual(
			[
				'buyer_email',
				'buyer_name',
				'cancelled_at',
				'created_at',
				'currency',
				'id',
				'number',
				'paid_at',
				'payment_status',
				'shipping_status',
				'status',
				'synced_at',
				'total'
			].sort()
		);
		expect(r?.order).toMatchObject({
			buyer_email: 'fake.buyer@example.test',
			buyer_name: 'Persona Inventada',
			total: 15000,
			paid_at: Date.parse('2026-12-01T10:05:00Z')
		});
		expect(r?.items[1]).toEqual({
			order_id: 9001,
			position: 1,
			product_id: 12,
			variant_id: 121,
			name: 'Libro de prueba',
			quantity: 1,
			price: 5000
		});
		const all = JSON.stringify(r);
		for (const secret of ['+5400000000', '00000000', 'Calle Falsa', 'pago-falso', '"sku"']) {
			expect(all).not.toContain(secret);
		}
	});
});

describe('upsertOrders y buyerStoreOrders', () => {
	/** @type {Awaited<ReturnType<typeof createTestDB>>} */
	let t;
	beforeAll(async () => {
		t = await createTestDB();
	});
	afterAll(() => t?.dispose());

	it('guardar dos veces pisa la orden y reemplaza sus productos', async () => {
		await upsertOrders(t.db, [/** @type {any} */ (apiOrder())], NOW);
		const changed = apiOrder({
			payment_status: 'refunded',
			products: [{ product_id: 11, name: 'Fusta de prueba', quantity: 1, price: '5000' }]
		});
		await upsertOrders(t.db, [/** @type {any} */ (changed)], NOW + 1);
		const orders = await t.db.prepare('SELECT payment_status FROM tienda_pedidos').all();
		const items = await t.db.prepare('SELECT count(*) AS n FROM tienda_pedidos_items').first();
		expect(orders.results).toEqual([{ payment_status: 'refunded' }]);
		expect(items?.n).toBe(1);

		const mine = await buyerStoreOrders(t.db, 'FAKE.buyer@example.test');
		expect(mine).toEqual([
			{
				number: '1234',
				at: Date.parse('2026-12-01T10:05:00Z'),
				total: 15000,
				currency: 'ARS',
				status: 'Reembolsada',
				products: [{ name: 'Fusta de prueba', quantity: 1 }]
			}
		]);
		expect(await buyerStoreOrders(t.db, 'otra@example.test')).toEqual([]);
	});
});

describe('monthlySales', () => {
	const at = (/** @type {string} */ iso) => Date.parse(iso);
	const base = { created_at: null, status: 'open', cancelled_at: null };

	it('cuenta las pagadas por mes de pago y deja afuera las bajas y las sin pagar', () => {
		const rows = monthlySales(
			[
				{ ...base, paid_at: at('2026-11-10T12:00:00Z'), payment_status: 'paid', total: 1000 },
				{ ...base, paid_at: at('2026-11-20T12:00:00Z'), payment_status: 'paid', total: 500 },
				// Pagada y reembolsada: una baja de noviembre.
				{ ...base, paid_at: at('2026-11-21T12:00:00Z'), payment_status: 'refunded', total: 300 },
				// Pagada y cancelada: también una baja.
				{
					...base,
					paid_at: at('2026-12-02T12:00:00Z'),
					payment_status: 'paid',
					status: 'cancelled',
					cancelled_at: at('2026-12-03T12:00:00Z'),
					total: 700
				},
				// Sin pagar: no cuenta para nada.
				{
					...base,
					paid_at: null,
					created_at: at('2026-12-05T12:00:00Z'),
					payment_status: 'pending',
					total: 900
				},
				// 1/12 a las 01:00 UTC es todavía 30/11 en Argentina.
				{ ...base, paid_at: at('2026-12-01T01:00:00Z'), payment_status: 'paid', total: 50 }
			],
			['2026-11', '2026-12']
		);
		expect(rows).toEqual([
			{
				month: '2026-11',
				label: 'nov 26',
				orders: 3,
				total: 1550,
				reversals: 1,
				reversalsTotal: 300
			},
			{ month: '2026-12', label: 'dic 26', orders: 0, total: 0, reversals: 1, reversalsTotal: 700 }
		]);
	});
});
