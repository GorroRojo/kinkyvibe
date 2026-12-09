/**
 * La compra (checkout.js), en un solo archivo: una sola base y una sola importación de checkout.js
 * (cada archivo de pruebas paga su worker, su workerd y sus importaciones). D1 de miniflare;
 * datos inventados.
 *
 * - El porcentaje del Fondo (D1 + fondo.kinkyvibe.ar) solo se busca para los eventos que venden
 *   entradas y usan el Fondo: la página de cualquier evento llama a `getTicketsView`.
 * - Comprar con Mercado Pago o PayPal: crear la preferencia de MP (la guarda y manda a su link; si
 *   MP falla, 502, la orden se cancela y se libera el lugar) y `startPaypalOrder` (los dólares que
 *   se cobran, el `custom_id`, la clave de idempotencia y las URLs de vuelta; si PayPal falla o
 *   devuelve un link que no es de PayPal, `null` sin guardar la orden de PayPal). Gateways
 *   simulados solo en esas pruebas (`mocks.active`); las del Fondo usan los de verdad.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	/** Con `true`, `getGateway` y `reportPurchaseFailure` son los de abajo (pruebas de pasarelas). */
	active: false,
	/** @type {any} */
	mp: null,
	reportPurchaseFailure: /** @type {import('vitest').Mock} */ (/** @type {unknown} */ (null))
}));

vi.mock('./index.js', async (importOriginal) => {
	const original = /** @type {any} */ (await importOriginal());
	return {
		...original,
		getGateway: async (/** @type {unknown[]} */ ...a) =>
			mocks.active ? mocks.mp : original.getGateway(...a)
	};
});
vi.mock('$lib/server/telegram/purchaseAlerts.js', async (importOriginal) => {
	const original = /** @type {any} */ (await importOriginal());
	return {
		...original,
		reportPurchaseFailure: (/** @type {unknown[]} */ ...a) =>
			mocks.active ? mocks.reportPurchaseFailure(...a) : original.reportPurchaseFailure(...a)
	};
});

vi.mock('./events.js', async () => {
	const { parseTicketConfig } = await import('./config.js');
	const common = {
		title: 'Evento de prueba',
		start: '2099-12-01T20:00-03:00',
		status: 'abierto',
		location: 'Un lugar inventado 123',
		modalidad: 'presencial',
		payment_methods: ['mercadopago', 'transferencia'],
		tickets: [{ id: 'general', name: 'General', price: 10000, capacity: 50 }]
	};
	/** @type {Record<string, Record<string, any>>} */
	const metas = {
		'con-fondo': { ...common, tags: ['KinkyVibe'] },
		'sin-fondo': { ...common, tags: ['AMBA'] }
	};
	// El de las pruebas de pasarelas: cupo 1, solo Mercado Pago, sin Fondo.
	const pasarelas = {
		title: 'Evento de prueba',
		start: '2099-12-01T20:00-03:00',
		status: 'abierto',
		payment_methods: ['mercadopago'],
		tickets: [{ id: 'general', name: 'General', price: 10000, capacity: 1 }]
	};
	return {
		isValidEventSlug: () => true,
		isTestEventSlug: () => false,
		// Como el de verdad: con `fondo`, lo llama con la configuración sin porcentaje y usa lo que
		// devuelve (si no devuelve nada, sin porcentaje).
		getEventTickets: async (/** @type {string} */ slug, /** @type {any} */ opts = {}) => {
			if (slug === 'fiesta-rara') return parseTicketConfig(pasarelas, opts);
			const meta = metas[slug];
			if (!meta) return null;
			const { fondo, ...rest } = opts;
			if (!fondo) return parseTicketConfig(meta, rest);
			const fondoPercent = await fondo(parseTicketConfig(meta, rest));
			return parseTicketConfig(meta, fondoPercent === undefined ? rest : { ...rest, fondoPercent });
		},
		listTicketedEvents: async () => []
	};
});

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { insertOrder } from '$lib/server/admin/testRows.js';
import {
	buyAction,
	eventTicketsWithFondo,
	fondoChangedMessage,
	getTicketsView,
	startPaypalOrder
} from './checkout.js';
import { resetFondoMemo } from './fondo.js';
import { getOrder } from './orders.js';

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
	resetFondoMemo();
});

/** fetch simulado de fondo.kinkyvibe.ar (30 %), para contar los pedidos. */
const fondoFetch = () =>
	vi.fn(
		async () =>
			new Response(JSON.stringify({ percent: 30 }), {
				headers: { 'content-type': 'application/json' }
			})
	);

describe('eventTicketsWithFondo', () => {
	it('no pide el porcentaje para un evento sin entradas', async () => {
		const fetch = fondoFetch();
		expect(await eventTicketsWithFondo(t.db, 'no-existe', /** @type {any} */ (fetch))).toBeNull();
		expect(await getTicketsView(t.db, 'no-existe', /** @type {any} */ (fetch))).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
	});

	it('no pide el porcentaje para un evento con entradas que no usa el Fondo', async () => {
		const fetch = fondoFetch();
		const config = await eventTicketsWithFondo(t.db, 'sin-fondo', /** @type {any} */ (fetch));
		expect(config?.fondoEnabled).toBe(false);
		expect(config?.types[0].fondo).toBe(0);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('aplica el porcentaje vigente a un evento de KinkyVibe', async () => {
		const fetch = fondoFetch();
		const config = await eventTicketsWithFondo(t.db, 'con-fondo', /** @type {any} */ (fetch));
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(config?.fondoPercent).toBe(30);
		expect(config?.types[0].fondo).toBe(3000);
	});
});

describe('compra (?/buy): el porcentaje del Fondo que se cobra es el que se vio', () => {
	/** Porcentaje que contesta fondo.kinkyvibe.ar (se cambia en cada prueba). */
	let live = 20;
	const liveFetch = /** @type {any} */ (
		async () =>
			new Response(JSON.stringify({ percent: live }), {
				headers: { 'content-type': 'application/json' }
			})
	);
	/** El porcentaje cambia en fondo.kinkyvibe.ar y la memoria del isolate ya no lo tiene. */
	const fondoChangesTo = (/** @type {number} */ percent) => {
		live = percent;
		resetFondoMemo();
	};

	beforeEach(async () => {
		live = 20;
		// Datos para transferir inventados (así se ofrece la transferencia).
		await t.db
			.prepare(
				`INSERT INTO ticket_settings (key, value, updated_at, updated_by)
				VALUES ('transfer_alias', 'EJEMPLO.PRUEBA', 1, 'test')`
			)
			.run();
	});

	let n = 0;
	/**
	 * @param {string} slug
	 * @param {Record<string, string>} [fields]
	 */
	async function buy(slug, fields = {}) {
		const body = new FormData();
		const all = {
			type: 'general',
			quantity: '1',
			name: 'Persona Prueba',
			pronouns: 'elle',
			email: `fondo${++n}@example.com`,
			dni: '30111222',
			method: 'transferencia',
			option: 'fondo',
			accept: 'on',
			holder_name_0: 'Persona Prueba',
			holder_pronouns_0: 'elle',
			...fields
		};
		for (const [k, v] of Object.entries(all)) body.set(k, v);
		/** @type {any} */
		const event = {
			params: { event: slug },
			platform: { ...t.platform, ctx: { waitUntil: () => {} } },
			request: new Request('http://localhost/x', { method: 'POST', body }),
			url: new URL(`http://localhost/calendario/${slug}/entradas`),
			fetch: liveFetch,
			cookies: { get: () => undefined, set: () => {}, delete: () => {} },
			getClientAddress: () => `198.51.100.${n % 250}`
		};
		try {
			return /** @type {any} */ (await buyAction(event));
		} catch (e) {
			const r = /** @type {any} */ (e);
			if (r?.status === 303) return { redirect: r.location };
			throw e;
		}
	}

	/** @param {{ redirect?: string }} r */
	const orderOf = async (r) => {
		const id = String(r.redirect).split('/')[2];
		return /** @type {import('./orders.js').Order} */ (await getOrder(t.db, id));
	};

	const orderCount = async () =>
		(await t.db.prepare('SELECT COUNT(*) AS n FROM orders').first())?.n;

	it('si cambió entre la página y la compra, no cobra sin avisar; confirmar de nuevo cobra el nuevo', async () => {
		const page = await getTicketsView(t.db, 'con-fondo', liveFetch);
		expect(page?.fondoPercent).toBe(20);
		expect(page?.types[0]).toMatchObject({ price: 10000, fondo: 2000 });

		fondoChangesTo(10);
		const r = await buy('con-fondo', { fondo_percent: '20' });
		expect(r.status).toBe(409);
		expect(r.data.buy.error).toBe(fondoChangedMessage(10));
		expect(r.data.buy.errors.option).toBe(fondoChangedMessage(10));
		// La respuesta trae el porcentaje de ahora, para que el formulario muestre esos precios.
		expect(r.data.buy.fondoPercent).toBe(10);
		expect(await orderCount()).toBe(0);

		const ok = await buy('con-fondo', { fondo_percent: '10' });
		expect(ok.redirect).toMatch(/\/estado$/);
		expect(await orderOf(ok)).toMatchObject({
			fondo_percent: 10,
			fondo_option: 'fondo',
			unit_price: 10000,
			fondo_amount: 1000,
			total: 9000
		});
	});

	it('sin el campo (formulario viejo) compra como siempre, con el porcentaje de ahora', async () => {
		fondoChangesTo(10);
		const r = await buy('con-fondo');
		expect(r.redirect).toMatch(/\/estado$/);
		expect(await orderOf(r)).toMatchObject({ fondo_percent: 10, total: 9000 });
		const empty = await buy('con-fondo', { fondo_percent: '' });
		expect(empty.redirect).toMatch(/\/estado$/);
	});

	it('con el mismo porcentaje, compra', async () => {
		const r = await buy('con-fondo', { fondo_percent: '20' });
		expect(await orderOf(r)).toMatchObject({ fondo_percent: 20, fondo_amount: 2000, total: 8000 });
	});

	it('la página del evento (staleOk) no espera a la API; la compra sí, y avisa si cambió', async () => {
		// Se vio 20 % (queda guardado en D1); después fondo.kinkyvibe.ar pasa a 10 %, lento.
		await getTicketsView(t.db, 'con-fondo', liveFetch);
		fondoChangesTo(10);
		/** @type {() => void} */
		let release = () => {};
		const gate = new Promise((r) => (release = () => r(undefined)));
		const slow = vi.fn(async () => {
			await gate;
			return liveFetch();
		});
		/** @type {Promise<unknown>[]} */
		const tasks = [];
		const waitUntil = (/** @type {Promise<unknown>} */ p) => void tasks.push(p);
		const view = await getTicketsView(t.db, 'con-fondo', /** @type {any} */ (slow), {
			fondo: { staleOk: true, waitUntil }
		});
		// Contestó sin esperar: el último porcentaje conocido.
		expect(view?.fondoPercent).toBe(20);
		expect(slow).toHaveBeenCalledTimes(1);
		release();
		await Promise.all(tasks);

		// Guardado ahora: 10 %. La API pasa a 15 %: la compra espera el valor de ahora (aunque la
		// plataforma tenga waitUntil), no usa el guardado, y avisa.
		fondoChangesTo(15);
		const r = await buy('con-fondo', { fondo_percent: '10' });
		expect(r.status).toBe(409);
		expect(r.data.buy.error).toBe(fondoChangedMessage(15));
		expect(r.data.buy.fondoPercent).toBe(15);
		expect(await orderCount()).toBe(0);
	});

	it('un evento sin Fondo no mira el campo', async () => {
		const r = await buy('sin-fondo', { option: 'completo', fondo_percent: '' });
		expect(await orderOf(r)).toMatchObject({ fondo_percent: null, total: 10000 });
		const forged = await buy('sin-fondo', { fondo_percent: '20' });
		expect(forged.redirect).toMatch(/\/estado$/);
		// Sin Fondo, las respuestas con error no traen porcentaje.
		const bad = await buy('sin-fondo', { name: '' });
		expect(bad.status).toBe(400);
		expect(bad.data.buy).not.toHaveProperty('fondoPercent');
	});
});

describe('pasarelas: Mercado Pago y PayPal', { timeout: 60_000 }, () => {
	const ORIGIN = 'http://localhost';

	beforeEach(async () => {
		mocks.active = true;
		onTestFinished(() => {
			mocks.active = false;
		});
		mocks.mp = {
			createPreference: vi.fn(async () => ({
				id: 'pref-inventada',
				init_point: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-inventada'
			}))
		};
		mocks.reportPurchaseFailure = vi.fn(async () => {});
		for (const level of /** @type {const} */ (['log', 'warn', 'error'])) {
			const spy = vi.spyOn(console, level).mockImplementation(() => {});
			onTestFinished(() => spy.mockRestore());
		}
	});

	async function buy() {
		const body = new FormData();
		for (const [k, v] of Object.entries({
			type: 'general',
			method: 'mercadopago',
			quantity: '1',
			name: 'Persona Inventada',
			pronouns: 'elle',
			email: 'persona.inventada@example.com',
			dni: '30111222',
			accept: 'on',
			holder_name_0: 'Persona Inventada',
			holder_pronouns_0: 'elle'
		}))
			body.set(k, v);
		/** @type {any} */
		const event = {
			params: { event: 'fiesta-rara' },
			platform: { env: { DB: t.db } },
			request: new Request(`${ORIGIN}/x`, { method: 'POST', body }),
			url: new URL(`${ORIGIN}/calendario/fiesta-rara/entradas`),
			fetch: async () => new Response('{}', { status: 503 }),
			cookies: { get: () => undefined, set: () => {}, delete: () => {} },
			getClientAddress: () => '203.0.113.7'
		};
		try {
			return /** @type {any} */ (await buyAction(event));
		} catch (e) {
			const r = /** @type {any} */ (e);
			if (r?.status === 303) return { redirect: r.location };
			throw e;
		}
	}

	async function orders() {
		const { results } = await t.db
			.prepare('SELECT id, status, mp_preference_id FROM orders ORDER BY created_at')
			.all();
		return results;
	}

	describe('Mercado Pago: la preferencia', () => {
		it('crea la preferencia con el id de la orden, la guarda y manda a su link', async () => {
			const r = await buy();
			expect(r.redirect).toBe(
				'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-inventada'
			);
			const [row] = await orders();
			expect(row).toMatchObject({ status: 'pending', mp_preference_id: 'pref-inventada' });
			const [preference, key] = mocks.mp.createPreference.mock.calls[0];
			expect(key).toBe(row.id);
			expect(preference.external_reference).toBe(row.id);
		});

		it('si MP falla: 502, la orden queda cancelada y avisa', async () => {
			mocks.mp.createPreference.mockRejectedValue(new Error('MP caído'));
			const r = await buy();
			expect(r.status).toBe(502);
			const [row] = await orders();
			expect(row).toMatchObject({ status: 'cancelled', mp_preference_id: null });
			expect(mocks.reportPurchaseFailure).toHaveBeenCalledWith(
				expect.objectContaining({ code: 'mp_preferencia' })
			);
		});

		it('el lugar que liberó la falla se puede volver a comprar (cupo 1)', async () => {
			mocks.mp.createPreference.mockRejectedValueOnce(new Error('MP caído'));
			expect((await buy()).status).toBe(502);
			expect((await buy()).redirect).toMatch(/^https:\/\/www\.mercadopago\.com\.ar\//);
		});

		it('sin MP configurado no reserva nada', async () => {
			mocks.mp = null;
			const r = await buy();
			expect(r.status).toBeGreaterThanOrEqual(400);
			expect(await orders()).toEqual([]);
		});
	});

	describe('startPaypalOrder', () => {
		const ID = '00000001-0000-4000-8000-000000000000';
		const quote = { base: 1000, adjustmentPct: 0 };

		beforeEach(async () => {
			await insertOrder(t.db, {
				id: ID,
				method: 'paypal',
				status: 'pending',
				unitPrice: 10000,
				quantity: 2,
				emailSentAt: null
			});
		});

		/** @param {any} gateway */
		async function startWith(gateway) {
			const order = await getOrder(t.db, ID);
			return startPaypalOrder({
				db: t.db,
				order: /** @type {any} */ (order),
				gateway,
				quote,
				eventTitle: 'Evento de prueba',
				typeName: 'General',
				origin: ORIGIN
			});
		}
		/** @param {string} href */
		const paypal = (href) => ({
			createOrder: vi.fn(async () => ({ id: 'PPORDER1', links: [{ rel: 'payer-action', href }] }))
		});

		it('cobra los dólares del total, con su custom_id, y guarda la orden de PayPal', async () => {
			const gw = paypal('https://www.paypal.com/checkoutnow?token=PPORDER1');
			expect(await startWith(gw)).toBe('https://www.paypal.com/checkoutnow?token=PPORDER1');
			const [body, key] = /** @type {any[]} */ (gw.createOrder.mock.calls[0]);
			expect(key).toBe(`order-${ID}`);
			const unit = body.purchase_units[0];
			expect(unit.custom_id).toBe(`kv-entrada:${ID}`);
			expect(unit.amount).toEqual({ currency_code: 'USD', value: '20.00' });
			expect(unit.description).toBe('2 × Entrada General · Evento de prueba');
			const order = /** @type {any} */ (await getOrder(t.db, ID));
			expect(order).toMatchObject({
				paypal_order_id: 'PPORDER1',
				usd_amount_cents: 2000,
				rate_base: 1000
			});
			expect(JSON.stringify(body)).toContain(`${ORIGIN}/paypal/vuelta`);
			expect(JSON.stringify(body)).toContain(`${ORIGIN}/paypal/vuelta?cancelado=1`);
		});

		it.each([
			['de otra web', 'https://paypal.com.example.net/checkoutnow'],
			['sin https', 'http://www.paypal.com/checkoutnow'],
			['con usuario', 'https://alguien@www.paypal.com/checkoutnow'],
			['javascript:', 'javascript:alert(1)']
		])('un link de pago %s: null y no guarda la orden de PayPal', async (_name, href) => {
			expect(await startWith(paypal(href))).toBeNull();
			expect(/** @type {any} */ (await getOrder(t.db, ID)).paypal_order_id).toBeNull();
		});

		it('sin link de pago o sin id: null', async () => {
			expect(
				await startWith({ createOrder: vi.fn(async () => ({ id: 'X', links: [] })) })
			).toBeNull();
			expect(
				await startWith({
					createOrder: vi.fn(async () => ({
						links: [{ rel: 'approve', href: 'https://www.paypal.com/checkoutnow' }]
					}))
				})
			).toBeNull();
		});

		it('si PayPal tira: null', async () => {
			const gw = { createOrder: vi.fn(async () => Promise.reject(new Error('PayPal caído'))) };
			expect(await startWith(gw)).toBeNull();
			expect(/** @type {any} */ (await getOrder(t.db, ID)).paypal_order_id).toBeNull();
		});

		it('una cotización inválida no llega a pedirle nada a PayPal', async () => {
			const gw = paypal('https://www.paypal.com/checkoutnow');
			const order = await getOrder(t.db, ID);
			const r = await startPaypalOrder({
				db: t.db,
				order: /** @type {any} */ (order),
				gateway: /** @type {any} */ (gw),
				quote: { base: 0, adjustmentPct: 0 },
				eventTitle: 'Evento de prueba',
				typeName: 'General',
				origin: ORIGIN
			});
			expect(r).toBeNull();
			expect(gw.createOrder).not.toHaveBeenCalled();
		});
	});
});
