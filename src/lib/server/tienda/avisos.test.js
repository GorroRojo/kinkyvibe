/**
 * Los avisos de la tienda a admins (./avisos.js). Datos INVENTADOS (el repo es público).
 *
 * - lista cerrada: de la orden solo llegan al texto los productos, el total, el nombre, el mail y
 *   el envío; nunca el teléfono, el documento, la dirección ni los datos del pago;
 * - nada dos veces: los avisos de la tienda llegan repetidos y desordenados.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => /** @type {Record<string, string | undefined>} */ ({}));
vi.mock('$env/dynamic/private', () => ({ env }));

import { createTestDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth';
import { setAdminNotice } from '$lib/server/telegram/adminData.js';

const {
	handleTiendaOrderEvent,
	tiendaBajaText,
	tiendaBuyerDetail,
	tiendaOrderSummary,
	tiendaSaleText
} = await import('./avisos.js');

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** 8/1/2031 a las 15:00 de Argentina (fuera del horario de silencio). */
const NOW = Date.parse('2031-01-08T15:00:00-03:00');

/** Lo que nunca puede salir por Telegram. */
const SECRETS = [
	'1199998888',
	'20333444',
	'Calle Inventada 123',
	'pago-secreto',
	'tokensecreto',
	'nota-secreta',
	'Cliente Objeto'
];

/**
 * Una orden como las de la API, con datos personales inventados de más.
 * @param {Record<string, unknown>} [over]
 */
const apiOrder = (over = {}) => ({
	id: 777,
	number: 1234,
	status: 'open',
	payment_status: 'paid',
	paid_at: '2031-01-08T17:50:00+0000',
	total: '23000.00',
	currency: 'ARS',
	products: [
		{ name: 'Libro inventado', quantity: 2, price: '11500.00', sku: 'tokensecreto' },
		{ name: { es: 'Fanzine <b>inventado</b>' }, quantity: '1' }
	],
	contact_name: 'Persona Inventada',
	contact_email: 'persona@example.com',
	contact_phone: '1199998888',
	contact_identification: '20333444',
	shipping_option: 'Retiro en persona',
	shipping_address: { address: 'Calle Inventada 123' },
	customer: { name: 'Cliente Objeto', phone: '1199998888' },
	gateway_id: 'pago-secreto',
	token: 'tokensecreto',
	note: 'nota-secreta',
	...over
});

describe('lista cerrada', () => {
	it('la venta lleva productos, total, nombre, mail y envío; nada más de la orden', () => {
		const order = apiOrder();
		const text = tiendaSaleText(tiendaOrderSummary(order), tiendaBuyerDetail(order));
		expect(text).toBe(
			'🛍 <b>Venta en la tienda</b>: orden #1234 · $ 23.000\n' +
				'• 2 × Libro inventado\n' +
				'• 1 × Fanzine &lt;b&gt;inventado&lt;/b&gt;\n' +
				'<blockquote expandable>👤 Persona Inventada\n✉️ persona@example.com\n🚚 Retiro en persona</blockquote>'
		);
		const baja = tiendaBajaText({ summary: tiendaOrderSummary(order), reason: 'cancelada' });
		expect(baja).toBe('❌ Se canceló la orden #1234 de la tienda ($ 23.000).');
		for (const s of SECRETS) {
			expect(text).not.toContain(s);
			expect(JSON.stringify([tiendaOrderSummary(order), tiendaBuyerDetail(order)])).not.toContain(
				s
			);
		}
		expect(baja).not.toContain('Persona Inventada');
	});
});

describe('nada dos veces', () => {
	/** @type {Awaited<ReturnType<typeof createTestDB>>} */
	let t;
	beforeAll(async () => {
		t = await createTestDB();
	});
	afterAll(async () => {
		await t?.dispose();
	});

	it('repetidos y desordenados: una venta y una baja por orden; una orden sin pagar no avisa', async () => {
		const admin = ADMINS[0];
		await t.db
			.prepare(
				'INSERT INTO telegram_admin_links (telegram_user_id, github_id, github_login, linked_at) VALUES (?1, ?2, ?3, ?4)'
			)
			.bind('5001', admin.id, admin.login, NOW - 86_400_000)
			.run();
		await setAdminNotice(t.db, admin.id, 'tienda_ventas', true);
		/** @type {string[]} */
		const sent = [];
		/** @type {Record<string, unknown>} */
		let current = apiOrder();
		const ctx = {
			db: t.db,
			now: NOW,
			overrides: null,
			send: /** @type {import('$lib/server/telegram/adminNotify.js').AdminSend} */ (
				async (_chat, m) => {
					sent.push(m.text);
					return 'sent';
				}
			)
		};
		const api = { getOrder: async () => /** @type {any} */ (current) };
		/** @param {string} event @param {number} [id] */
		const send = (event, id = 777) => handleTiendaOrderEvent({ api, id, event, ctx });

		expect(await send('order/updated')).toBe('venta');
		expect(await send('order/paid')).toBe('venta');
		expect(await send('order/paid')).toBe('venta');
		expect(sent.length).toBe(1);

		// Cancelada y después reembolsada (y los avisos repetidos): una sola baja.
		current = apiOrder({ status: 'cancelled', cancelled_at: '2031-01-08T18:00:00+0000' });
		expect(await send('order/cancelled')).toBe('baja');
		current = { ...current, payment_status: 'refunded' };
		expect(await send('order/updated')).toBe('baja');
		// Un `order/paid` atrasado de una orden ya cancelada no vuelve a avisar la venta.
		expect(await send('order/paid')).toBe('baja');
		expect(sent.length).toBe(2);
		expect(sent[1]).toContain('Se canceló');
		expect(sent[1]).not.toContain('Persona Inventada');

		// Una orden sin pagar que la tienda cancela sola: nada.
		current = apiOrder({
			id: 778,
			payment_status: 'pending',
			paid_at: null,
			status: 'cancelled',
			cancelled_at: '2031-01-08T18:00:00+0000'
		});
		expect(await send('order/cancelled', 778)).toBe('nada');
		expect(sent.length).toBe(2);
	});
});
