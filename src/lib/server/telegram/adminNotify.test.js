/**
 * Los avisos para admins, PR 2 (decisión 0041): el resumen diario y los avisos de cada venta y
 * cada transferencia. D1 de miniflare; datos INVENTADOS (el repo es público).
 *
 * - a quién: solo admins vinculades, todavía en `ADMINS`, que prendieron ese aviso;
 * - los textos: solo cantidades, el evento, el tipo y el tramo; ningún dato de quien compra
 *   (aunque estén todos en la base y en la orden). La excepción es el detalle de «Cada venta»
 *   (decisión 0058, adminNotify-detalle.test.js): nombre, pronombres y mail sí; el DNI, les
 *   titulares, el id del pago, la nota y los tokens nunca;
 * - nada dos veces (`telegram_admin_sent`), y si Telegram falla se suelta para reintentar;
 * - los interruptores, el token, la hora del resumen y el horario de silencio.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => /** @type {Record<string, string | undefined>} */ ({}));
vi.mock('$env/dynamic/private', () => ({ env }));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth';
import { clearFlagCache, setFlag } from '$lib/server/flags.js';
import { setAdminNotice } from './adminData.js';
import { adminStartParam, botAdminLink, createAdminLinkCode, linkedAdmin } from './adminLink.js';
import { consumeLinkCode, createLinkCode } from './link.js';
import { makeAccount } from '$lib/server/amigues/testing.js';

const {
	ADMIN_DAILY_HOUR,
	SENT_KEEP_MS,
	adminLinkedNoticeText,
	argentinaDate,
	chargebackNoticeText,
	claimNotice,
	dailySummaryText,
	dailyWindow,
	isDailyTime,
	notifyAdminLinked,
	notifyMailQuota,
	notifyOrder,
	orderSummary,
	queueAdminLinkedNotice,
	queueOrderNotice,
	runAdminNoticesCron,
	saleNoticeText,
	transferNoticeText
} = await import('./adminNotify.js');

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ORIGIN = 'https://ejemplo.test';
const SLUG = 'fiesta-inventada';
/** 8/1/2031 a las 9:05 de Argentina: ya es hora del resumen. */
const MORNING = Date.parse('2031-01-08T09:05:00-03:00');
/** 8/1/2031 a las 15:00 de Argentina. */
const AFTERNOON = Date.parse('2031-01-08T15:00:00-03:00');
const ADMIN = { id: ADMINS[0].id, login: ADMINS[0].login };
const OTHER_ADMIN = { id: ADMINS[1].id, login: ADMINS[1].login };
/** Une vinculade que no está (o ya no está) en ADMINS. */
const EX_ADMIN = { id: Math.max(...ADMINS.map((a) => a.id)) + 12_345, login: 'ex-admin-inventade' };
const ADMIN_TG = 5001;
const OTHER_TG = 5002;
const EX_TG = 6002;

/** Lo que nunca puede salir por Telegram. */
const SECRETS = [
	'Persona Secreta',
	'secreta@example.com',
	'30111222',
	'Titular Secreto',
	'he/him-secreto',
	'pago-secreto',
	'hash-secreto',
	'detalle-secreto',
	'nota-secreta',
	'tokensecreto',
	'QRS234'
];

const CONFIG = {
	title: 'Fiesta inventada',
	start: '2031-01-10T23:00:00-03:00',
	types: [
		{
			id: 'general',
			name: 'General',
			price: 1000,
			fondo: 0,
			capacity: 50,
			gorra: null,
			tiers: [
				{ id: 'p1', name: 'Preventa 1', price: 800, fondo: 0, quantity: 10, until: null },
				{ id: 'final', name: 'Final', price: 1000, fondo: 0, quantity: null, until: null }
			]
		},
		{ id: 'gorra', name: 'A la gorra', price: 0, fondo: 0, capacity: null, gorra: null }
	]
};
const config = async (/** @type {string} */ slug) =>
	slug === SLUG ? /** @type {any} */ (CONFIG) : null;
const list = async () => [{ slug: SLUG, config: /** @type {any} */ (CONFIG) }];

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});

let seq = 0;
/**
 * Una orden con todos los datos personales inventados (que nunca tienen que salir).
 *
 * @param {{ type?: string, tier?: string | null, quantity?: number, status: string,
 *   method?: string, at: number, createdAt?: number, expiresAt?: number, channel?: string }} o
 */
async function order({
	type = 'general',
	tier = null,
	quantity = 1,
	status,
	method = 'mercadopago',
	at,
	createdAt = at,
	expiresAt = at + 86_400_000,
	channel = 'online'
}) {
	const id = `00000000-0000-4000-9000-${String(++seq).padStart(12, '0')}`;
	await t.db
		.prepare(
			`INSERT INTO orders (id, event_slug, ticket_type, ticket_tier, quantity, unit_price, subtotal,
				total, buyer_name, buyer_pronouns, buyer_email, buyer_dni, holders, status,
				payment_method, mp_payment_id, review_detail, client_hash, admin_note, channel,
				created_at, updated_at, expires_at)
			VALUES (?1, ?2, ?3, ?4, ?5, 1000, ?6, ?6, 'Persona Secreta', 'he/him-secreto',
				'secreta@example.com', '30111222', '[{"name":"Titular Secreto","pronouns":""}]', ?7, ?8,
				'pago-secreto', 'detalle-secreto', 'hash-secreto', 'nota-secreta', ?9, ?10, ?11, ?12)`
		)
		.bind(
			id,
			SLUG,
			type,
			tier,
			quantity,
			1000 * quantity,
			status,
			method,
			channel,
			createdAt,
			at,
			expiresAt
		)
		.run();
	const row = await t.db.prepare('SELECT * FROM orders WHERE id = ?1').bind(id).first();
	return /** @type {any} */ (row);
}

/** @param {number} telegramUserId @param {{ id: number, login: string }} who */
async function link(telegramUserId, who) {
	await t.db
		.prepare(
			'INSERT INTO telegram_admin_links (telegram_user_id, github_id, github_login, linked_at) VALUES (?1, ?2, ?3, ?4)'
		)
		.bind(String(telegramUserId), who.id, who.login, MORNING - 86_400_000)
		.run();
}

/** Un Telegram de mentira: guarda lo que se mandó a cada chat. */
function telegram(result = /** @type {'sent' | 'failed' | 'blocked'} */ ('sent')) {
	/** @type {{ chatId: string, text: string, panelUrl: string | null, silent?: boolean }[]} */
	const sent = [];
	return {
		sent,
		/** @type {import('./adminNotify.js').AdminSend} */
		send: async (chatId, message) => {
			sent.push({ chatId, ...message });
			return result;
		}
	};
}

/** @param {string} text */
function expectNoSecrets(text) {
	for (const s of SECRETS) expect(text, s).not.toContain(s);
}

/**
 * Lo que nunca sale ni en el detalle de «Cada venta» (decisión 0058): todo {@link SECRETS} menos
 * el nombre, los pronombres y el mail de quien compra, que el detalle sí lleva.
 */
const NEVER_IN_SALE = SECRETS.filter(
	(s) => !['Persona Secreta', 'secreta@example.com', 'he/him-secreto'].includes(s)
);

/** @param {string} text */
function expectNoSaleSecrets(text) {
	for (const s of NEVER_IN_SALE) expect(text, s).not.toContain(s);
}

async function flagsOn() {
	await setFlag(t.db, 'telegram_bot', true, { by: 'prueba' });
	await setFlag(t.db, 'telegram_admin', true, { by: 'prueba' });
	clearFlagCache();
}

beforeEach(async () => {
	await resetDB(t.db);
	clearFlagCache();
	seq = 0;
	for (const k of Object.keys(env)) delete env[k];
	await link(ADMIN_TG, ADMIN);
	await link(OTHER_TG, OTHER_ADMIN);
	await link(EX_TG, EX_ADMIN);
});

// ---------------------------------------------------------------------------------------------

describe('la hora del resumen', () => {
	it(`sale desde las ${ADMIN_DAILY_HOUR} de Argentina y hasta el horario de silencio`, () => {
		expect(isDailyTime(Date.parse('2031-01-08T08:59:00-03:00'))).toBe(false);
		expect(isDailyTime(Date.parse('2031-01-08T09:00:00-03:00'))).toBe(true);
		expect(isDailyTime(AFTERNOON)).toBe(true);
		expect(isDailyTime(Date.parse('2031-01-08T23:10:00-03:00'))).toBe(false);
	});

	it('la ventana va de las 9 de ayer a las 9 de hoy (hora de Argentina)', () => {
		const w = dailyWindow(AFTERNOON);
		expect(w.date).toBe('2031-01-08');
		expect(w.to).toBe(Date.parse('2031-01-08T09:00:00-03:00'));
		expect(w.from).toBe(Date.parse('2031-01-07T09:00:00-03:00'));
		// A las 2 de la mañana de Argentina ya es otro día en UTC, pero no en Argentina.
		expect(argentinaDate(Date.parse('2031-01-08T23:30:00-03:00'))).toBe('2031-01-08');
		// El cambio de día cae a las 03:00 UTC, ni un milisegundo antes ni después.
		expect(argentinaDate(Date.parse('2031-01-09T02:59:59.999Z'))).toBe('2031-01-08');
		expect(argentinaDate(Date.parse('2031-01-09T03:00:00Z'))).toBe('2031-01-09');
	});
});

describe('los textos: solo cantidades', () => {
	const summary = orderSummary(
		/** @type {any} */ ({
			quantity: 1,
			ticket_type: 'general',
			ticket_tier: 'p1',
			buyer_name: 'Persona Secreta',
			buyer_email: 'secreta@example.com',
			buyer_dni: '30111222',
			holders: '[{"name":"Titular Secreto"}]'
		}),
		/** @type {any} */ (CONFIG.types[0])
	);

	it('el resumen de la orden solo lleva cantidad, tipo y tramo', () => {
		expect(summary).toEqual({ quantity: 1, typeName: 'General', tierName: 'Preventa 1' });
	});

	it('cada venta', () => {
		const text = saleNoticeText({ summary, eventTitle: 'Fiesta X', sold: 23, capacity: 50 });
		expect(text).toBe('🎟 Se vendió 1 General (Preventa 1) de <b>Fiesta X</b> · 23/50');
		expect(
			saleNoticeText({
				summary: { quantity: 3, typeName: 'A la gorra', tierName: null },
				eventTitle: 'Fiesta X',
				sold: 7,
				capacity: null
			})
		).toBe('🎟 Se vendieron 3 A la gorra de <b>Fiesta X</b> · 7');
	});

	it('cada transferencia', () => {
		expect(
			transferNoticeText({
				summary: { quantity: 2, typeName: 'General', tierName: null },
				eventTitle: 'Fiesta X',
				pending: 3
			})
		).toBe('💸 Transferencia para confirmar: 2 General de <b>Fiesta X</b> · 3 por confirmar');
	});

	it('contracargo: la referencia de la orden, el evento y el total', () => {
		expect(
			chargebackNoticeText({
				reference: 'KV-1A2B3C4D',
				eventTitle: 'Fiesta X',
				amount: '$ 10.000'
			})
		).toBe(
			'⚠️ Contracargo en Mercado Pago: orden KV-1A2B3C4D de <b>Fiesta X</b> ($ 10.000). El banco revirtió el pago; las entradas quedaron anuladas.'
		);
	});

	it('escapa el título del evento', () => {
		const text = saleNoticeText({
			summary,
			eventTitle: '<b>Fiesta</b> & más',
			sold: 1,
			capacity: null
		});
		expect(text).toContain('&lt;b&gt;Fiesta&lt;/b&gt; &amp; más');
	});
});

describe('cada venta y cada transferencia', () => {
	beforeEach(async () => {
		await setAdminNotice(t.db, ADMIN.id, 'cada_venta', true);
		await setAdminNotice(t.db, EX_ADMIN.id, 'cada_venta', true);
		await setAdminNotice(t.db, OTHER_ADMIN.id, 'transferencia', true);
	});

	it('la venta llega solo a quien la prendió y sigue en ADMINS, una sola vez', async () => {
		await order({ tier: 'p1', quantity: 2, status: 'approved', at: AFTERNOON - 60_000 });
		const sold = await order({ tier: 'p1', status: 'approved', at: AFTERNOON });
		const tg = telegram();
		const r = await notifyOrder({
			db: t.db,
			kind: 'cada_venta',
			order: sold,
			origin: ORIGIN,
			send: tg.send,
			now: AFTERNOON,
			config
		});
		expect(r).toEqual({ sent: 1, failed: 0, skipped: 0 });
		expect(tg.sent).toEqual([
			{
				chatId: String(ADMIN_TG),
				text: expect.any(String),
				panelUrl: `${ORIGIN}/admin/eventos/${SLUG}`,
				silent: false
			}
		]);
		// La primera línea, la de siempre; abajo, el detalle desplegable (decisión 0058).
		expect(tg.sent[0].text.split('\n')[0]).toBe(
			'🎟 Se vendió 1 General (Preventa 1) de <b>Fiesta inventada</b> · 3/50'
		);
		expect(tg.sent[0].text).toContain(
			'\n<blockquote expandable>👤 Persona Secreta (he/him-secreto)'
		);
		expect(tg.sent[0].text.endsWith('</blockquote>')).toBe(true);
		expectNoSaleSecrets(tg.sent[0].text);
		// Otra vez la misma orden (un webhook repetido, dos clicks): no sale de nuevo.
		const again = await notifyOrder({
			db: t.db,
			kind: 'cada_venta',
			order: sold,
			origin: ORIGIN,
			send: tg.send,
			now: AFTERNOON,
			config
		});
		expect(again).toEqual({ sent: 0, failed: 0, skipped: 1 });
		expect(tg.sent).toHaveLength(1);
	});

	it('la transferencia llega a quien prendió «Cada transferencia», sin datos de quien compra', async () => {
		await order({ status: 'awaiting_transfer', method: 'transferencia', at: AFTERNOON - 1 });
		const tr = await order({
			quantity: 2,
			status: 'awaiting_transfer',
			method: 'transferencia',
			at: AFTERNOON
		});
		const tg = telegram();
		await notifyOrder({
			db: t.db,
			kind: 'transferencia',
			order: tr,
			origin: ORIGIN,
			send: tg.send,
			now: AFTERNOON,
			config
		});
		expect(tg.sent.map((m) => m.chatId)).toEqual([String(OTHER_TG)]);
		expect(tg.sent[0].text).toBe(
			'💸 Transferencia para confirmar: 2 General de <b>Fiesta inventada</b> · 2 por confirmar'
		);
		expectNoSecrets(JSON.stringify(tg.sent));
	});

	it('si Telegram falla, se suelta (puede reintentarse); si bloqueó al bot, no', async () => {
		const sold = await order({ status: 'approved', at: AFTERNOON });
		const failing = telegram('failed');
		const args = {
			db: t.db,
			kind: /** @type {const} */ ('cada_venta'),
			order: sold,
			origin: ORIGIN,
			now: AFTERNOON,
			config
		};
		expect(await notifyOrder({ ...args, send: failing.send })).toEqual({
			sent: 0,
			failed: 1,
			skipped: 0
		});
		const ok = telegram();
		expect(await notifyOrder({ ...args, send: ok.send })).toEqual({
			sent: 1,
			failed: 0,
			skipped: 0
		});
		const other = await order({ status: 'approved', at: AFTERNOON });
		const blocked = telegram('blocked');
		await notifyOrder({ ...args, order: other, send: blocked.send });
		await notifyOrder({ ...args, order: other, send: ok.send });
		expect(ok.sent).toHaveLength(1);
	});

	it('un contracargo llega a quien prendió «Cada venta», una sola vez y sin datos de quien compra', async () => {
		const back = await order({ quantity: 2, status: 'refunded', at: AFTERNOON });
		const tg = telegram();
		const args = {
			db: t.db,
			kind: /** @type {const} */ ('contracargo'),
			order: back,
			origin: ORIGIN,
			now: AFTERNOON,
			config
		};
		expect(await notifyOrder({ ...args, send: tg.send })).toEqual({
			sent: 1,
			failed: 0,
			skipped: 0
		});
		expect(tg.sent.map((m) => m.chatId)).toEqual([String(ADMIN_TG)]);
		expect(tg.sent[0].text).toMatch(
			new RegExp(
				`^⚠️ Contracargo en Mercado Pago: orden KV-${back.id.slice(0, 8).toUpperCase()} de <b>Fiesta inventada</b> \\(\\$\\s2\\.000\\)\\. El banco revirtió el pago; las entradas quedaron anuladas\\.$`
			)
		);
		expect(tg.sent[0].panelUrl).toBe(`${ORIGIN}/admin/eventos/${SLUG}`);
		expectNoSecrets(JSON.stringify(tg.sent));
		// No se confunde con el aviso de la venta de la misma orden, y no sale dos veces.
		expect(await notifyOrder({ ...args, send: tg.send })).toEqual({
			sent: 0,
			failed: 0,
			skipped: 1
		});
		const sale = await notifyOrder({ ...args, kind: 'cada_venta', send: tg.send });
		expect(sale?.sent).toBe(1);
	});

	it('un contracargo resuelto a favor tiene su propio aviso, aparte del contracargo', async () => {
		const back = await order({ quantity: 2, status: 'approved', at: AFTERNOON });
		const tg = telegram();
		const args = { db: t.db, order: back, origin: ORIGIN, now: AFTERNOON, config };
		await notifyOrder({ ...args, kind: 'contracargo', send: tg.send });
		const won = await notifyOrder({ ...args, kind: 'contracargo_a_favor', send: tg.send });
		expect(won?.sent).toBe(1);
		expect(tg.sent[1].text).toMatch(
			/^✅ Contracargo resuelto a favor: orden KV-\w{8} de <b>Fiesta inventada<\/b> .*para revisar/
		);
		expectNoSecrets(JSON.stringify(tg.sent));
		const again = await notifyOrder({ ...args, kind: 'contracargo_a_favor', send: tg.send });
		expect(again?.sent).toBe(0);
	});

	it('las ventas de la puerta y las cargadas a mano no avisan', async () => {
		const tg = telegram();
		for (const channel of ['puerta', 'manual']) {
			const o = await order({
				status: 'approved',
				method: channel === 'puerta' ? 'efectivo' : 'otro',
				channel,
				at: AFTERNOON
			});
			expect(
				await notifyOrder({
					db: t.db,
					kind: 'cada_venta',
					order: o,
					origin: ORIGIN,
					send: tg.send,
					now: AFTERNOON,
					config
				})
			).toBeNull();
		}
		expect(tg.sent).toEqual([]);
	});

	it('en el horario de silencio sale igual, pero sin sonido', async () => {
		const night = Date.parse('2031-01-09T02:00:00-03:00');
		const sold = await order({ status: 'approved', at: night });
		const tg = telegram();
		await notifyOrder({
			db: t.db,
			kind: 'cada_venta',
			order: sold,
			origin: ORIGIN,
			send: tg.send,
			now: night,
			config
		});
		expect(tg.sent[0].silent).toBe(true);
	});

	it('sin nadie que lo prendió, ni consulta el evento', async () => {
		await setAdminNotice(t.db, ADMIN.id, 'cada_venta', false);
		const sold = await order({ status: 'approved', at: AFTERNOON });
		const spy = /** @type {typeof config & import("vitest").Mock} */ (vi.fn(config));
		expect(
			await notifyOrder({
				db: t.db,
				kind: 'cada_venta',
				order: sold,
				origin: ORIGIN,
				send: telegram().send,
				config: spy
			})
		).toBeNull();
		expect(spy).not.toHaveBeenCalled();
	});
});

describe('el aviso del cupo de mails', () => {
	it('cuenta las aprobadas que esperan el mail, sin las que no tienen mail (venta en la puerta)', async () => {
		await flagsOn();
		await setAdminNotice(t.db, ADMIN.id, 'cada_venta', true);
		await order({ status: 'approved', at: AFTERNOON - 60_000 });
		await order({ status: 'approved', at: AFTERNOON - 120_000 });
		const door = await order({ status: 'approved', at: AFTERNOON - 60_000, channel: 'puerta' });
		const blank = await order({ status: 'approved', at: AFTERNOON - 60_000, channel: 'puerta' });
		await t.db.prepare('UPDATE orders SET buyer_email = ?2 WHERE id = ?1').bind(door.id, '').run();
		await t.db
			.prepare('UPDATE orders SET buyer_email = ?2 WHERE id = ?1')
			.bind(blank.id, ' ')
			.run();
		const tg = telegram();
		const r = await notifyMailQuota({ db: t.db, origin: ORIGIN, send: tg.send, now: AFTERNOON });
		expect(r).toEqual({ sent: 1, failed: 0, skipped: 0 });
		expect(tg.sent[0].text).toContain('esperan el mail con sus entradas: 2.');
		expectNoSecrets(tg.sent[0].text);
	});
});

describe('queueOrderNotice (lo que llaman los flujos de compra)', () => {
	/** Telegram por fetch: guarda los cuerpos de sendMessage. */
	function telegramFetch(status = 200) {
		/** @type {any[]} */
		const bodies = [];
		/** @type {typeof fetch} */
		const fetchFn = async (input, init) => {
			expect(String(input)).toMatch(/^https:\/\/api\.telegram\.org\/bot.+\/sendMessage$/);
			bodies.push(JSON.parse(String(init?.body)));
			return new Response(JSON.stringify({ ok: status === 200 }), { status });
		};
		return { bodies, fetchFn };
	}

	beforeEach(async () => {
		await setAdminNotice(t.db, ADMIN.id, 'cada_venta', true);
	});

	it('con los interruptores apagados o sin token no manda nada', async () => {
		const sold = await order({ status: 'approved', at: Date.now() });
		const tg = telegramFetch();
		env.TELEGRAM_BOT_TOKEN = 'token-inventado';
		await queueOrderNotice({
			db: t.db,
			kind: 'cada_venta',
			order: sold,
			origin: ORIGIN,
			fetch: tg.fetchFn
		});
		await flagsOn();
		delete env.TELEGRAM_BOT_TOKEN;
		await queueOrderNotice({
			db: t.db,
			kind: 'cada_venta',
			order: sold,
			origin: ORIGIN,
			fetch: tg.fetchFn
		});
		expect(tg.bodies).toEqual([]);
	});

	it('prendido: un sendMessage al chat privado, con «Ver en el panel ↗»; nunca tira', async () => {
		await flagsOn();
		env.TELEGRAM_BOT_TOKEN = 'token-inventado';
		const sold = await order({ status: 'approved', at: Date.now() });
		const tg = telegramFetch();
		/** @type {Promise<unknown>[]} */
		const background = [];
		const platform = /** @type {any} */ ({
			ctx: { waitUntil: (/** @type {Promise<unknown>} */ p) => background.push(p) }
		});
		await queueOrderNotice({
			db: t.db,
			platform,
			kind: 'cada_venta',
			order: sold,
			origin: ORIGIN,
			fetch: tg.fetchFn,
			config
		});
		expect(background).toHaveLength(1);
		await Promise.all(background);
		expect(tg.bodies).toHaveLength(1);
		const body = tg.bodies[0];
		expect(body).toMatchObject({
			chat_id: String(ADMIN_TG),
			parse_mode: 'HTML',
			text: expect.stringMatching(
				/^🎟 Se vendió 1 General de <b>Fiesta inventada<\/b> · 1\/50\n<blockquote expandable>/
			),
			reply_markup: {
				inline_keyboard: [[{ text: 'Ver en el panel ↗', url: `${ORIGIN}/admin/eventos/${SLUG}` }]]
			}
		});
		expectNoSaleSecrets(JSON.stringify(tg.bodies));
		// Un evento que ya no vende entradas: nada, y no tira.
		await queueOrderNotice({
			db: t.db,
			kind: 'cada_venta',
			order: { ...sold, id: 'otra', event_slug: 'otro-evento' },
			origin: ORIGIN,
			fetch: tg.fetchFn,
			config
		});
		expect(tg.bodies).toHaveLength(1);
		// Una base rota tampoco tira.
		await expect(
			queueOrderNotice({
				db: /** @type {any} */ ({
					prepare: () => {
						throw new Error('base rota inventada');
					}
				}),
				kind: 'cada_venta',
				order: sold,
				origin: ORIGIN,
				fetch: tg.fetchFn
			})
		).resolves.toBeUndefined();
	});
});

describe('el aviso al vincular un Telegram de admin', () => {
	/** Telegram por fetch: guarda los cuerpos de sendMessage. */
	function telegramFetch(status = 200) {
		/** @type {any[]} */
		const bodies = [];
		/** @type {typeof fetch} */
		const fetchFn = async (input, init) => {
			expect(String(input)).toMatch(/^https:\/\/api\.telegram\.org\/bot.+\/sendMessage$/);
			bodies.push(JSON.parse(String(init?.body)));
			return new Response(JSON.stringify({ ok: status === 200 }), { status });
		};
		return { bodies, fetchFn };
	}

	/** Lo mismo que engancha la ruta del webhook (`onLinked` → `queueAdminLinkedNotice`). */
	function wiredLink(/** @type {typeof fetch} */ fetchFn) {
		return botAdminLink(t.db, {
			onLinked: (who) => queueAdminLinkedNotice({ db: t.db, admin: who, fetch: fetchFn })
		});
	}

	/** @param {{ id: number, login: string }} who */
	async function newAdminCode(who) {
		const r = await createAdminLinkCode(t.db, who);
		if (!r.ok) throw new Error(r.reason);
		return adminStartParam(r.code);
	}

	it('el texto: solo el login de GitHub', () => {
		expect(adminLinkedNoticeText({ login: 'Admin-Inventade' })).toBe(
			'🔗 Se vinculó un Telegram a la cuenta de admin de @Admin-Inventade.'
		);
		expect(adminLinkedNoticeText({ login: '<b>x' })).toBe(
			'🔗 Se vinculó un Telegram a la cuenta de admin de @&lt;b&gt;x.'
		);
	});

	it('les llega a les otres admins vinculades (sin «Mis avisos»), no a quien vincula ni a ex admins', async () => {
		const tg = telegram();
		const r = await notifyAdminLinked({ db: t.db, admin: ADMIN, send: tg.send, now: AFTERNOON });
		expect(r).toEqual({ sent: 1, failed: 0, skipped: 0 });
		expect(tg.sent).toEqual([
			{
				chatId: String(OTHER_TG),
				text: `🔗 Se vinculó un Telegram a la cuenta de admin de @${ADMIN.login}.`,
				panelUrl: null,
				silent: false
			}
		]);
		// De noche, sin sonido.
		const night = telegram();
		await notifyAdminLinked({
			db: t.db,
			admin: OTHER_ADMIN,
			send: night.send,
			now: Date.parse('2031-01-08T02:00:00-03:00')
		});
		expect(night.sent.map((m) => [m.chatId, m.silent])).toEqual([[String(ADMIN_TG), true]]);
	});

	it('sin otres admins vinculades, nada', async () => {
		await t.db
			.prepare('DELETE FROM telegram_admin_links WHERE github_id <> ?1')
			.bind(ADMIN.id)
			.run();
		const tg = telegram();
		expect(await notifyAdminLinked({ db: t.db, admin: ADMIN, send: tg.send })).toBeNull();
		expect(tg.sent).toEqual([]);
	});

	it('vincular desde el bot avisa a les otres; con los interruptores apagados o sin token, no', async () => {
		const tg = telegramFetch();
		env.TELEGRAM_BOT_TOKEN = 'token-inventado';
		// Apagado: vincula igual, sin aviso.
		expect(await wiredLink(tg.fetchFn)(await newAdminCode(ADMIN), 9001)).toEqual({
			linked: ADMIN.login
		});
		expect(tg.bodies).toEqual([]);
		await flagsOn();
		expect(await wiredLink(tg.fetchFn)(await newAdminCode(ADMIN), 9002)).toEqual({
			linked: ADMIN.login
		});
		expect(tg.bodies).toHaveLength(1);
		expect(tg.bodies[0]).toMatchObject({
			chat_id: String(OTHER_TG),
			parse_mode: 'HTML',
			text: `🔗 Se vinculó un Telegram a la cuenta de admin de @${ADMIN.login}.`
		});
		expect(tg.bodies[0].reply_markup).toBeUndefined();
		// Nada de Telegram de quien vinculó en el aviso.
		expect(JSON.stringify(tg.bodies)).not.toContain('9002');
	});

	it('vincular una cuenta de Mi rincón (no de admin) no avisa a nadie', async () => {
		await flagsOn();
		env.TELEGRAM_BOT_TOKEN = 'token-inventado';
		const tg = telegramFetch();
		const account = await makeAccount(t.db, 'persona-inventada');
		const c = await createLinkCode(t.db, account.id);
		if (!c.ok) throw new Error('sin código');
		expect(await consumeLinkCode(t.db, c.code, 9100)).toMatchObject({ ok: true });
		// Y un `/start adm_…` que no sirve tampoco.
		expect(await wiredLink(tg.fetchFn)('adm_ZZZZZZZZ', 9101)).toBe('invalid');
		expect(tg.bodies).toEqual([]);
	});

	it('si Telegram falla o la base se rompe, el vínculo queda y se anota en el log', async () => {
		await flagsOn();
		env.TELEGRAM_BOT_TOKEN = 'token-inventado';
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const down = telegramFetch(500);
			expect(await wiredLink(down.fetchFn)(await newAdminCode(ADMIN), 9200)).toEqual({
				linked: ADMIN.login
			});
			expect(await linkedAdmin(t.db, 9200)).toEqual(ADMIN);
			expect(down.bodies).toHaveLength(1);
			expect(log).toHaveBeenCalled();
			log.mockClear();
			/** @type {typeof fetch} */
			const broken = async () => {
				throw new Error('red rota inventada');
			};
			expect(await wiredLink(broken)(await newAdminCode(OTHER_ADMIN), 9201)).toEqual({
				linked: OTHER_ADMIN.login
			});
			expect(await linkedAdmin(t.db, 9201)).toEqual(OTHER_ADMIN);
			expect(log).toHaveBeenCalled();
			// Una base rota tampoco tira.
			await expect(
				queueAdminLinkedNotice({
					db: /** @type {any} */ ({
						prepare: () => {
							throw new Error('base rota inventada');
						}
					}),
					admin: ADMIN
				})
			).resolves.toBeUndefined();
		} finally {
			log.mockRestore();
		}
	});

	it('en segundo plano con `waitUntil`', async () => {
		await flagsOn();
		env.TELEGRAM_BOT_TOKEN = 'token-inventado';
		const tg = telegramFetch();
		/** @type {Promise<unknown>[]} */
		const background = [];
		const platform = /** @type {any} */ ({
			ctx: { waitUntil: (/** @type {Promise<unknown>} */ p) => background.push(p) }
		});
		await queueAdminLinkedNotice({ db: t.db, platform, admin: OTHER_ADMIN, fetch: tg.fetchFn });
		expect(background).toHaveLength(1);
		await Promise.all(background);
		expect(tg.bodies.map((b) => b.chat_id)).toEqual([String(ADMIN_TG)]);
	});
});

describe('el resumen diario (cron)', () => {
	beforeEach(async () => {
		await flagsOn();
		await setAdminNotice(t.db, ADMIN.id, 'resumen_diario', true);
		await setAdminNotice(t.db, EX_ADMIN.id, 'resumen_diario', true);
		const yesterday = Date.parse('2031-01-07T18:00:00-03:00');
		// Desde ayer a las 9: 2 vendidas en Preventa 1, 1 a la gorra y una transferencia nueva.
		await order({ tier: 'p1', quantity: 2, status: 'approved', at: yesterday });
		await order({ type: 'gorra', status: 'approved', at: yesterday + 1 });
		await order({
			status: 'awaiting_transfer',
			method: 'transferencia',
			at: yesterday + 2,
			expiresAt: MORNING + 3 * 3_600_000
		});
		// De antes (no cuenta como «desde ayer», sí en el total).
		await order({ tier: 'p1', status: 'approved', at: yesterday - 2 * 86_400_000 });
	});

	const run = (/** @type {object} */ over = {}) =>
		runAdminNoticesCron({ db: t.db, origin: ORIGIN, token: 'x', now: MORNING, list, ...over });

	it('a las 9: un resumen por evento con movimiento, solo a quien lo prendió', async () => {
		const tg = telegram();
		expect(await run({ send: tg.send })).toEqual({ sent: 1, failed: 0, events: 1 });
		expect(tg.sent).toHaveLength(1);
		expect(tg.sent[0].chatId).toBe(String(ADMIN_TG));
		expect(tg.sent[0].panelUrl).toBe(`${ORIGIN}/admin/eventos/${SLUG}`);
		const text = tg.sent[0].text;
		expect(text).toContain('☀️ <b>Resumen diario · Fiesta inventada</b>');
		expect(text).toContain('🎟 Desde ayer a las 9:00: 3 vendidas · en total: 4');
		expect(text).toContain('💸 Transferencias nuevas desde ayer: 1');
		expect(text).toContain('⏳ Reservas sin pagar: 1 · vencen en las próximas 24 horas: 1');
		expect(text).toContain('💸 Transferencias por confirmar: 1');
		expectNoSecrets(text);
	});

	it('el día después, con Gastos y reparto: la ganancia estimada y que falta cerrar la cuenta', async () => {
		const ayer = { ...CONFIG, start: '2031-01-07T18:00:00-03:00' };
		const listAyer = async () => [{ slug: SLUG, config: /** @type {any} */ (ayer) }];
		const tg = telegram();
		expect(await run({ send: tg.send, list: listAyer })).toEqual({
			sent: 1,
			failed: 0,
			events: 1
		});
		const text = tg.sent[0].text;
		expect(text).toContain('🌙 <b>Ayer · Fiesta inventada</b>');
		expect(text).toContain('🎟 Vendidas: 4\n');
		expect(text).toMatch(/💰 Ganancia estimada: <b>\+\$\s[\d.]+<\/b> · falta cerrar la cuenta/);
		expectNoSecrets(text);
		// Una vez por día.
		expect(await run({ send: tg.send, list: listAyer, now: MORNING + 900_000 })).toMatchObject({
			sent: 0
		});
		expect(tg.sent).toHaveLength(1);
		expect(tg.sent[0].text).not.toContain('Resumen diario');
	});

	describe('un evento de ayer que todavía cuenta como de hoy (terminó a la madrugada)', () => {
		const tarde = { ...CONFIG, start: '2031-01-07T23:00:00-03:00' };
		const listTarde = async () => [{ slug: SLUG, config: /** @type {any} */ (tarde) }];
		it('con movimiento: un solo mensaje, el resumen diario con la ganancia, y no se repite', async () => {
			const tg = telegram();
			expect(await run({ send: tg.send, list: listTarde })).toEqual({
				sent: 1,
				failed: 0,
				events: 1
			});
			const text = tg.sent[0].text;
			expect(text).toContain('☀️ <b>Resumen diario · Fiesta inventada</b>');
			expect(text).toContain('🎟 Desde ayer a las 9:00: 3 vendidas · en total: 4');
			expect(text).toMatch(/💰 Ganancia estimada: <b>\+\$\s[\d.]+<\/b> · falta cerrar la cuenta/);
			expect(text).not.toContain('🌙');
			expectNoSecrets(text);
			// Ni en la corrida siguiente (todavía «hoy») ni a la tarde (ya no): ningún «Ayer» aparte.
			await run({ send: tg.send, list: listTarde, now: MORNING + 900_000 });
			await run({ send: tg.send, list: listTarde, now: AFTERNOON });
			expect(tg.sent).toHaveLength(1);
		});

		it('sin movimiento desde ayer: el «Ayer» aparte, una sola vez', async () => {
			await t.db.prepare('DELETE FROM orders').run();
			await order({ tier: 'p1', status: 'approved', at: MORNING - 3 * 86_400_000 });
			const tg = telegram();
			expect(await run({ send: tg.send, list: listTarde })).toEqual({
				sent: 1,
				failed: 0,
				events: 1
			});
			expect(tg.sent[0].text).toContain('🌙 <b>Ayer · Fiesta inventada</b>');
			await run({ send: tg.send, list: listTarde, now: MORNING + 900_000 });
			await run({ send: tg.send, list: listTarde, now: AFTERNOON });
			expect(tg.sent).toHaveLength(1);
		});

		it('si el resumen con la ganancia falla, no sale el «Ayer» en la misma corrida', async () => {
			const failed = telegram('failed');
			expect(await run({ send: failed.send, list: listTarde })).toEqual({
				sent: 0,
				failed: 1,
				events: 1
			});
			expect(failed.sent).toHaveLength(1);
			// Ya no es «hoy»: le llega el «Ayer» (una vez).
			const tg = telegram();
			await run({ send: tg.send, list: listTarde, now: AFTERNOON });
			await run({ send: tg.send, list: listTarde, now: AFTERNOON + 900_000 });
			expect(tg.sent).toHaveLength(1);
			expect(tg.sent[0].text).toContain('🌙 <b>Ayer · Fiesta inventada</b>');
		});
	});

	it('no se repite en el día (ni en la corrida siguiente), y al otro día sí', async () => {
		const tg = telegram();
		await run({ send: tg.send });
		expect(await run({ send: tg.send, now: MORNING + 15 * 60_000 })).toEqual({
			sent: 0,
			failed: 0,
			events: 0
		});
		expect(tg.sent).toHaveLength(1);
		await order({ status: 'approved', at: MORNING + 3_600_000 });
		await run({ send: tg.send, now: MORNING + 86_400_000 });
		expect(tg.sent).toHaveLength(2);
	});

	it('si Telegram falla, se reintenta en la corrida siguiente', async () => {
		expect(await run({ send: telegram('failed').send })).toEqual({
			sent: 0,
			failed: 1,
			events: 1
		});
		const tg = telegram();
		await run({ send: tg.send, now: MORNING + 15 * 60_000 });
		expect(tg.sent).toHaveLength(1);
	});

	it('sin movimiento desde ayer, nada', async () => {
		await t.db.prepare('DELETE FROM orders').run();
		await order({ status: 'approved', at: MORNING - 5 * 86_400_000 });
		const tg = telegram();
		expect(await run({ send: tg.send })).toEqual({ sent: 0, failed: 0, events: 0 });
		expect(tg.sent).toEqual([]);
	});

	it('antes de las 9, con los interruptores apagados, sin token o sin nadie: nada', async () => {
		const tg = telegram();
		expect(await run({ send: tg.send, now: Date.parse('2031-01-08T08:50:00-03:00') })).toEqual({
			skipped: 'hour'
		});
		await setAdminNotice(t.db, ADMIN.id, 'resumen_diario', false);
		expect(await run({ send: tg.send })).toEqual({ skipped: 'nobody' });
		expect(await run({ token: undefined })).toEqual({ skipped: 'token' });
		await setFlag(t.db, 'telegram_admin', false, { by: 'prueba' });
		clearFlagCache();
		expect(await run({ send: tg.send })).toEqual({ skipped: 'off' });
		expect(tg.sent).toEqual([]);
	});

	it('borra lo enviado hace más de 30 días', async () => {
		await claimNotice(t.db, ADMIN.id, 'venta:vieja', MORNING - SENT_KEEP_MS - 1);
		await claimNotice(t.db, ADMIN.id, 'venta:nueva', MORNING - 1);
		await run({ send: telegram().send });
		const { results } = await t.db
			.prepare("SELECT notice_key FROM telegram_admin_sent WHERE notice_key LIKE 'venta:%'")
			.all();
		expect(results.map((r) => r.notice_key)).toEqual(['venta:nueva']);
	});

	it('el texto, sin lista de espera ni pendientes', () => {
		const text = dailySummaryText(
			{
				title: 'Fiesta X',
				start: 'no es una fecha',
				soldSince: 2,
				newTransfers: 0,
				status: {
					types: [],
					sold: 23,
					capacity: 50,
					held: 0,
					expiring: 0,
					transfers: 0,
					review: 0,
					waitlist: null
				}
			},
			MORNING
		);
		expect(text).toBe(
			[
				'☀️ <b>Resumen diario · Fiesta X</b>',
				'🎟 Desde ayer a las 9:00: 2 vendidas · en total: 23/50',
				'✅ Sin reservas sin pagar ni nada para revisar.'
			].join('\n\n')
		);
	});
});
