/**
 * Los archivos digitales de la tienda (./archivos.js). Datos INVENTADOS (el repo es público): ni
 * órdenes, ni mails, ni links de verdad. La API de la tienda y el envío del mail son falsos.
 *
 * - una vez por orden: avisos repetidos, juntos y desordenados mandan un solo mail, y una orden
 *   cancelada no manda nada;
 * - una preventa con parte física no se marca entregada en la tienda (una toda digital, sí).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDB } from '$lib/server/db/testing.js';

vi.mock('$env/dynamic/private', () => ({ env: {} }));

const { cancelDelivery, deliverOrderFiles } = await import('./archivos.js');

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const NOW = Date.parse('2031-01-08T15:00:00-03:00');
const DIGITAL = 901;
const COMBO = 902;

/** @param {Record<string, unknown>} over */
const order = (over) =>
	/** @type {any} */ ({
		id: 5001,
		number: 1234,
		status: 'open',
		payment_status: 'paid',
		paid_at: '2031-01-08T17:50:00+0000',
		contact_name: 'Persona Inventada',
		contact_email: 'persona@example.com',
		products: [
			{ product_id: DIGITAL, variant_id: 1, name: 'Fanzine inventado (digital)', quantity: 1 }
		],
		...over
	});

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
	const db = t.db;
	await db.batch([
		db
			.prepare(
				`INSERT INTO tienda_productos (id, name, synced_at, requires_shipping) VALUES
				(?1, 'Fanzine inventado (digital)', 1, 0), (?2, 'Preventa inventada (PDF + impreso)', 1, 1)`
			)
			.bind(DIGITAL, COMBO),
		db
			.prepare(
				`INSERT INTO tienda_archivos (product_id, label, url, position, created_at, updated_at) VALUES
				(?1, 'PDF', 'https://drive.google.com/file/d/inventado-1/view', 1, 1, 1),
				(?2, 'PDF de la preventa', 'https://drive.google.com/file/d/inventado-2/view', 1, 1, 1)`
			)
			.bind(DIGITAL, COMBO),
		// La preventa, además, marcada en el panel con parte física.
		db
			.prepare(
				`INSERT INTO tienda_archivos_productos (product_id, note, physical, updated_at)
				VALUES (?1, 'El impreso sale a fines de enero.', 1, 1)`
			)
			.bind(COMBO)
	]);
});
afterAll(async () => {
	await t?.dispose();
});

/** Un mailer falso que cuenta. */
function fakeMailer() {
	/** @type {{ to: string, subject: string, text: string, key: string }[]} */
	const mails = [];
	/** @type {import('./archivos.js').SendDeps['mailer']} */
	const mailer = async ({ to, message, idempotencyKey }) => {
		mails.push({ to, subject: message.subject, text: message.text, key: idempotencyKey });
		return 'sent';
	};
	return { mails, mailer };
}

/**
 * Una API falsa de envíos: cada orden con sus «fulfillment orders»; guarda cada escritura.
 * @param {Record<number, any[]>} byOrder
 */
function fakeApi(byOrder) {
	/** @type {string[]} */
	const writes = [];
	return {
		writes,
		api: {
			listFulfillmentOrders: async (/** @type {number} */ id) => byOrder[id] ?? [],
			setFulfillmentStatus: async (
				/** @type {number} */ id,
				/** @type {string} */ fo,
				/** @type {string} */ s
			) => {
				writes.push(`${id}:${fo}:${s}`);
			},
			addTrackingEvent: async (
				/** @type {number} */ id,
				/** @type {string} */ fo,
				/** @type {{ status: string }} */ e
			) => {
				writes.push(`${id}:${fo}:${e.status}`);
				return /** @type {const} */ ('created');
			}
		}
	};
}

describe('archivos digitales', () => {
	it('una vez por orden: repetidos y juntos mandan un mail; una cancelada no manda nada', async () => {
		const { mails, mailer } = fakeMailer();
		const deps = { db: t.db, now: NOW, since: 0, mailer, markInStore: false, api: null };
		const results = await Promise.all([
			deliverOrderFiles(order({}), deps),
			deliverOrderFiles(order({}), deps),
			deliverOrderFiles(order({}), deps)
		]);
		expect(results.filter((r) => r === 'sent')).toHaveLength(1);
		expect(await deliverOrderFiles(order({}), { ...deps, now: NOW + 60_000 })).toBe('ya');
		expect(mails).toHaveLength(1);
		expect(mails[0].to).toBe('persona@example.com');
		expect(mails[0].key).toBe('tienda-archivos:5001');
		expect(mails[0].text).toContain('https://drive.google.com/file/d/inventado-1/view');

		// Otra orden: se cancela antes de que llegue el aviso de pago (desordenados): nada.
		await deliverOrderFiles(order({ id: 5002 }), { ...deps, mailer: async () => 'failed' });
		await cancelDelivery(t.db, 5002, NOW);
		expect(await deliverOrderFiles(order({ id: 5002 }), deps)).toBe('ya');
		expect(mails).toHaveLength(1);
	});

	it('una preventa con parte física no se marca entregada; una toda digital, sí', async () => {
		const { mails, mailer } = fakeMailer();
		const { api, writes } = fakeApi({
			// La preventa sola (aunque la tienda la ponga como «no se envía»).
			6001: [
				{
					id: '01JFAKEFULFILLMENTCOMBO01',
					status: 'UNPACKED',
					shipping: { type: 'non-shippable' },
					line_items: [{ quantity: 1, product: { product_id: COMBO } }]
				}
			],
			// Una digital y la preventa en el mismo envío.
			6002: [
				{
					id: '01JFAKEFULFILLMENTMIXED1',
					status: 'UNPACKED',
					shipping: { type: 'ship' },
					line_items: [
						{ quantity: 1, product: { product_id: DIGITAL } },
						{ quantity: 1, product: { product_id: COMBO } }
					]
				}
			],
			// Toda digital.
			6003: [
				{
					id: '01JFAKEFULFILLMENTDIGIT1',
					status: 'UNPACKED',
					shipping: { type: 'non-shippable' },
					line_items: [{ quantity: 1, product: { product_id: DIGITAL } }]
				}
			]
		});
		const deps = { db: t.db, now: NOW, since: 0, mailer, markInStore: true, api };
		const combo = { product_id: COMBO, variant_id: 2, name: 'Preventa inventada', quantity: 1 };
		const digital = { product_id: DIGITAL, variant_id: 1, name: 'Fanzine inventado', quantity: 1 };

		expect(await deliverOrderFiles(order({ id: 6001, products: [combo] }), deps)).toBe('sent');
		expect(await deliverOrderFiles(order({ id: 6002, products: [digital, combo] }), deps)).toBe(
			'sent'
		);
		expect(writes).toEqual([]);
		expect(mails[0].text).toContain('El impreso sale a fines de enero.');

		expect(await deliverOrderFiles(order({ id: 6003, products: [digital] }), deps)).toBe('sent');
		expect(writes).toEqual([
			'6003:01JFAKEFULFILLMENTDIGIT1:DISPATCHED',
			'6003:01JFAKEFULFILLMENTDIGIT1:delivered'
		]);
		const marked = await t.db
			.prepare(
				'SELECT order_id FROM tienda_entregas WHERE delivered_marked_at IS NOT NULL ORDER BY order_id'
			)
			.all();
		expect(marked.results.map((r) => r.order_id)).toEqual([6003]);
	});
});
