/**
 * Lo que sale por un botón sale ya (gorrite, 28/11): «Mandar el link a quienes tienen entrada»
 * manda la primera tanda («de a cuántos») en el mismo pedido y deja el resto para el cron, sin
 * mandarle dos veces a nadie; «Mandar ahora» de «Links por entrada» manda el mail de una compra
 * (idempotente con el cron); «Copiar link» deja el link andando antes del mail; «No fui yo» y
 * `MAILS_PAUSED` se respetan, y ninguno de los botones corre recordatorios, la lista de espera ni
 * la conciliación con Mercado Pago. Lo que se le manda a Resend se captura (nunca sale un mail).
 * D1 de miniflare; eventos y personas inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { clearFlagCache } from '$lib/server/flags.js';
import { applyPayment, reserveOrder } from '$lib/server/tickets/orders.js';
import { suppressAddress } from '$lib/server/email/suppressions.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

vi.mock('$lib/server/tickets/events.js', async () => {
	const { parseTicketConfig } = await import('$lib/server/tickets/config.js');
	const meta = {
		title: 'Fiesta de prueba',
		start: '2099-11-14T22:00:00-03:00',
		end: '2099-11-15T03:00:00-03:00',
		status: 'abierto',
		payment_methods: ['mercadopago'],
		location: 'Calle Falsa 123',
		tickets: [{ id: 'general', name: 'General', price: 8000, capacity: 10 }]
	};
	return {
		isValidEventSlug: () => true,
		isTestEventSlug: () => false,
		getEventMeta: async (/** @type {string} */ slug) => (slug === 'evento-de-prueba' ? meta : null),
		getEventTickets: async (/** @type {string} */ slug, /** @type {any} */ opts) =>
			slug === 'evento-de-prueba' ? parseTicketConfig(meta, opts) : null,
		listTicketedEvents: async () => [
			{ slug: 'evento-de-prueba', config: parseTicketConfig(meta, {}) }
		]
	};
});
const env = vi.hoisted(() => ({
	/** @type {Record<string, string>} */ value: { RESEND_API_KEY: 're_inventada' }
}));
vi.mock('$env/dynamic/private', () => ({ env: env.value }));

// Los botones no corren nada del resto del cron: cada función de esos módulos queda espiada.
/** @param {Record<string, unknown>} mod */
const spied = (mod) =>
	Object.fromEntries(
		Object.entries(mod).map(([k, v]) => [
			k,
			typeof v === 'function' ? vi.fn(/** @type {any} */ (v)) : v
		])
	);
vi.mock('$lib/server/tickets/waitlistEngine.js', async (orig) => spied(await orig()));
vi.mock('$lib/server/tickets/reminders.js', async (orig) => spied(await orig()));
vi.mock('$lib/server/tickets/reconcile.js', async (orig) => spied(await orig()));

const waitlist = await import('$lib/server/tickets/waitlistEngine.js');
const reminders = await import('$lib/server/tickets/reminders.js');
const reconcile = await import('$lib/server/tickets/reconcile.js');
const { actions } = await import('./+page.server.js');
const { runFormsCron } = await import('$lib/server/formularios/send.js');
const { createForm, saveForm, getForm, sendStats, ticketLinkRows } =
	await import('$lib/server/formularios/store.js');
const { inviteToken } = await import('$lib/server/formularios/invite.js');
const { checkInvite } = await import('$lib/server/formularios/public.js');

const ADMIN = { id: 4594048, login: 'GorroRojo', name: null, avatar_url: '' };
const ORIGIN = 'https://kinkyvibe.example';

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
	for (const k of Object.keys(env.value)) if (k !== 'RESEND_API_KEY') delete env.value[k];
	env.value.FORMULARIOS_ENABLED = '1';
	clearFlagCache();
	vi.clearAllMocks();
	for (const level of /** @type {const} */ (['log', 'warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

let payment = 1;
/** @param {string} email @param {number} [quantity] */
async function order(email, quantity = 1) {
	const r = /** @type {any} */ (
		await reserveOrder(t.db, {
			eventSlug: 'evento-de-prueba',
			type: { id: 'general', price: 8000, capacity: 10 },
			quantity,
			holders: Array.from({ length: quantity }, (_, i) => ({
				name: `Persona ${i + 1}`,
				pronouns: 'elle'
			})),
			buyer: { name: 'Persona Demo', pronouns: 'elle', email, dni: '30111222' }
		})
	);
	await applyPayment(t.db, {
		id: payment++,
		status: 'approved',
		external_reference: r.order.id,
		transaction_amount: 8000 * quantity,
		currency_id: 'ARS'
	});
	return /** @type {string} */ (r.order.id);
}

async function ticketForm() {
	const id = await createForm(t.db, { title: 'Qué música querés' }, { by: 'x' });
	const form = /** @type {any} */ (await getForm(t.db, id));
	await saveForm(
		t.db,
		id,
		{
			...form,
			access: 'ticket',
			eventSlug: 'evento-de-prueba',
			questions: [{ id: 'p1', kind: 'short', label: 'Algo', required: true, options: [] }]
		},
		{ by: 'x' }
	);
	return id;
}

function captureFetch() {
	/** @type {any[]} */
	const sent = [];
	const fetch = /** @type {any} */ (
		vi.fn(async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
			sent.push(JSON.parse(String(init.body)));
			return new Response('{"id":"x"}', { status: 200 });
		})
	);
	return { sent, fetch };
}

/**
 * @param {number} id
 * @param {string} name
 * @param {typeof fetch} fetch
 * @param {Record<string, string>} [form]
 */
function event(id, name, fetch, form = {}) {
	const body = new FormData();
	for (const [k, v] of Object.entries(form)) body.set(k, v);
	const url = new URL(`${ORIGIN}/admin/comunidad/formularios/${id}`);
	return /** @type {any} */ ({
		locals: { user: ADMIN, user_token: 't' },
		url,
		params: { id: String(id) },
		platform: t.platform,
		request: new Request(`${url.href}?/${name}`, { method: 'POST', body }),
		fetch
	});
}

/** @param {number} n */
async function batchSize(n) {
	await t.db
		.prepare(
			"INSERT INTO ticket_settings (key, value, updated_at, updated_by) VALUES ('mail_batch_size', ?1, 0, 'x')"
		)
		.bind(String(n))
		.run();
}

const recipients = (/** @type {any[]} */ sent) => sent.map((m) => [m.to].flat()[0]).sort();

function expectNoOtherCronWork() {
	for (const mod of [waitlist, reminders, reconcile]) {
		for (const [name, fn] of Object.entries(mod)) {
			if (vi.isMockFunction(fn)) expect(fn, name).not.toHaveBeenCalled();
		}
	}
}

describe('«Mandar el link a quienes tienen entrada»', () => {
	it('manda la primera tanda ya; el cron sigue con el resto sin repetirle a nadie', async () => {
		await batchSize(5);
		const emails = Array.from({ length: 7 }, (_, i) => `p${i}@example.com`);
		for (const e of emails) await order(e);
		const id = await ticketForm();
		const { sent, fetch } = captureFetch();
		const r = /** @type {any} */ (await actions.send(event(id, 'send', fetch)));
		expect(r.send.ok).toBe(true);
		expect(r.send.message).toBe(
			'Link enviado a 5 personas. Faltan 2 personas: siguen solas en las próximas vueltas del cron (cada 15 minutos).'
		);
		expect(sent).toHaveLength(5);
		expect((await sendStats(t.db, id)).sent).toBe(5);
		// El cron, después: solo las 2 que faltaban.
		await runFormsCron({ db: t.db, platform: t.platform, origin: ORIGIN, fetch });
		expect(sent).toHaveLength(7);
		expect(recipients(sent)).toEqual([...emails].sort());
		// Otro toque: nada nuevo.
		const again = /** @type {any} */ (await actions.send(event(id, 'send', fetch)));
		expect(again.send.message).toMatch(/^No había a quién mandarle/);
		expect(sent).toHaveLength(7);
		expectNoOtherCronWork();
		const log = await t.db
			.prepare("SELECT summary FROM admin_audit WHERE action = 'form.send' ORDER BY rowid")
			.all();
		expect(String(log.results[0].summary)).toMatch(/a 5 personas \(faltan 2: siguen con el cron\)/);
	});

	it('respeta «No fui yo»: a esa dirección no le sale (y no se reintenta)', async () => {
		await order('a@example.com');
		await order('no@example.com');
		await suppressAddress(t.db, 'no@example.com');
		const id = await ticketForm();
		const { sent, fetch } = captureFetch();
		await actions.send(event(id, 'send', fetch));
		await runFormsCron({ db: t.db, platform: t.platform, origin: ORIGIN, fetch });
		expect(recipients(sent)).toEqual(['a@example.com']);
	});

	it('con MAILS_PAUSED: queda pedido, no sale nada y lo manda el cron después', async () => {
		await order('a@example.com');
		const id = await ticketForm();
		const { sent, fetch } = captureFetch();
		env.value.MAILS_PAUSED = '1';
		const r = /** @type {any} */ (await actions.send(event(id, 'send', fetch)));
		expect(r.status).toBe(503);
		expect(sent).toHaveLength(0);
		expect((await getForm(t.db, id))?.sendAt).not.toBeNull();
		delete env.value.MAILS_PAUSED;
		await runFormsCron({ db: t.db, platform: t.platform, origin: ORIGIN, fetch });
		expect(sent).toHaveLength(1);
	});

	it('si Resend pide esperar, lo dice y el cron termina', async () => {
		await order('a@example.com');
		await order('b@example.com');
		const id = await ticketForm();
		let quota = true;
		/** @type {any[]} */
		const sent = [];
		const fetch = /** @type {any} */ (
			async (/** @type {string} */ _u, /** @type {RequestInit} */ init) => {
				if (quota) return new Response('{"name":"rate_limit_exceeded"}', { status: 429 });
				sent.push(JSON.parse(String(init.body)));
				return new Response('{"id":"x"}', { status: 200 });
			}
		);
		const r = /** @type {any} */ (await actions.send(event(id, 'send', fetch)));
		expect(r.status).toBe(502);
		expect(r.data.send.message).toMatch(/Resend pidió esperar/);
		quota = false;
		await runFormsCron({ db: t.db, platform: t.platform, origin: ORIGIN, fetch });
		expect(recipients(sent)).toEqual(['a@example.com', 'b@example.com']);
	});
});

describe('«Mandar ahora» de una compra', () => {
	it('manda solo esa; ni otro toque ni el cron se la repiten', async () => {
		const a = await order('a@example.com');
		await order('b@example.com');
		const id = await ticketForm();
		await t.db.prepare('UPDATE forms SET open = 1 WHERE id = ?1').bind(id).run();
		const { sent, fetch } = captureFetch();
		const r = /** @type {any} */ (
			await actions.sendOrder(event(id, 'sendOrder', fetch, { order: a }))
		);
		expect(r.sendOrder).toEqual({ ok: true, order: a, message: 'Listo: le mandamos el mail.' });
		expect(recipients(sent)).toEqual(['a@example.com']);
		const again = /** @type {any} */ (
			await actions.sendOrder(event(id, 'sendOrder', fetch, { order: a }))
		);
		expect(again.status).toBe(409);
		// Después, el botón de todes (y el cron): solo la otra.
		await actions.send(event(id, 'send', fetch));
		await runFormsCron({ db: t.db, platform: t.platform, origin: ORIGIN, fetch });
		expect(recipients(sent)).toEqual(['a@example.com', 'b@example.com']);
		expectNoOtherCronWork();
	});

	it('si el cron ya se la mandó, no sale de nuevo', async () => {
		const a = await order('a@example.com');
		const id = await ticketForm();
		const { sent, fetch } = captureFetch();
		await actions.send(event(id, 'send', fetch));
		expect(sent).toHaveLength(1);
		const r = /** @type {any} */ (
			await actions.sendOrder(event(id, 'sendOrder', fetch, { order: a }))
		);
		expect(r.status).toBe(409);
		expect(sent).toHaveLength(1);
	});

	it('respeta «No fui yo», MAILS_PAUSED y solo compras confirmadas del evento', async () => {
		const a = await order('no@example.com');
		await suppressAddress(t.db, 'no@example.com');
		const id = await ticketForm();
		await t.db.prepare('UPDATE forms SET open = 1 WHERE id = ?1').bind(id).run();
		const { sent, fetch } = captureFetch();
		env.value.MAILS_PAUSED = '1';
		const paused = /** @type {any} */ (
			await actions.sendOrder(event(id, 'sendOrder', fetch, { order: a }))
		);
		expect(paused.status).toBe(503);
		delete env.value.MAILS_PAUSED;
		await actions.sendOrder(event(id, 'sendOrder', fetch, { order: a }));
		expect(sent).toHaveLength(0);
		const bad = /** @type {any} */ (
			await actions.sendOrder(event(id, 'sendOrder', fetch, { order: 'KV-NOEXISTE' }))
		);
		expect(bad.status).toBe(400);
	});
});

describe('«Copiar link» antes del mail', () => {
	it('el link sirve ya y el mail sigue pendiente (sale una vez)', async () => {
		const a = await order('a@example.com', 2);
		const id = await ticketForm();
		await t.db.prepare('UPDATE forms SET open = 1 WHERE id = ?1').bind(id).run();
		const form = /** @type {any} */ (await getForm(t.db, id));
		const rows = await ticketLinkRows(t.db, id, { eventSlug: 'evento-de-prueba' });
		expect(rows.map((r) => [r.ticket, r.state])).toEqual([
			[1, 'pending'],
			[2, 'pending']
		]);
		const token = await inviteToken(t.db, id, a, 2);
		expect((await checkInvite(t.db, form, token)).state).toBe('invalid');
		const { sent, fetch } = captureFetch();
		const r = /** @type {any} */ (
			await actions.copyLink(event(id, 'copyLink', fetch, { order: a }))
		);
		expect(r.copyLink.ok).toBe(true);
		expect((await checkInvite(t.db, form, token)).state).toBe('ok');
		expect(sent).toHaveLength(0);
		await actions.send(event(id, 'send', fetch));
		await runFormsCron({ db: t.db, platform: t.platform, origin: ORIGIN, fetch });
		expect(recipients(sent)).toEqual(['a@example.com']);
		const after = await ticketLinkRows(t.db, id, { eventSlug: 'evento-de-prueba' });
		expect(after.map((r) => r.state)).toEqual(['sent', 'sent']);
	});
});

describe('«Programar para más tarde» (Gancho Fácil, 29/11)', () => {
	/** Un valor de `datetime-local` en hora de Buenos Aires, `ms` desde ahora. @param {number} ms */
	const local = (ms) => new Date(Date.now() + ms - 3 * 3600_000).toISOString().slice(0, 16);

	it('no manda nada al programar; el cron lo manda cuando llega la hora, una vez', async () => {
		await order('a@example.com');
		await order('b@example.com');
		const id = await ticketForm();
		const { sent, fetch } = captureFetch();
		const r = /** @type {any} */ (
			await actions.schedule(event(id, 'schedule', fetch, { at: local(2 * 3600_000) }))
		);
		expect(r.schedule.ok).toBe(true);
		expect(r.schedule.message).toMatch(/^Programado: sale el .+ \(hora de Buenos Aires\)/);
		expect(sent).toHaveLength(0);
		const form = /** @type {any} */ (await getForm(t.db, id));
		expect(form.sendAt).toBeGreaterThan(Date.now() + 3600_000);
		// Antes de la hora, el cron no lo manda.
		await runFormsCron({ db: t.db, platform: t.platform, origin: ORIGIN, fetch });
		expect(sent).toHaveLength(0);
		// A la hora, sí (una vez a cada compra), y la vuelta siguiente no repite.
		const later = form.sendAt + 60_000;
		await runFormsCron({ db: t.db, platform: t.platform, origin: ORIGIN, fetch, now: later });
		await runFormsCron({
			db: t.db,
			platform: t.platform,
			origin: ORIGIN,
			fetch,
			now: later + 900_000
		});
		expect(recipients(sent)).toEqual(['a@example.com', 'b@example.com']);
		expectNoOtherCronWork();
	});

	it('rechaza una hora que ya pasó, sin fecha o a más de 60 días', async () => {
		await order('a@example.com');
		const id = await ticketForm();
		const { fetch } = captureFetch();
		for (const at of [local(-3600_000), '', local(61 * 24 * 3600_000), 'mañana']) {
			const r = /** @type {any} */ (await actions.schedule(event(id, 'schedule', fetch, { at })));
			expect(r.status, at).toBe(400);
		}
		expect(/** @type {any} */ (await getForm(t.db, id)).sendAt).toBeNull();
	});

	it('«Cancelar el envío programado» lo saca antes de que salga', async () => {
		await order('a@example.com');
		const id = await ticketForm();
		const { sent, fetch } = captureFetch();
		await actions.schedule(event(id, 'schedule', fetch, { at: local(2 * 3600_000) }));
		const sendAt = /** @type {any} */ (await getForm(t.db, id)).sendAt;
		const r = /** @type {any} */ (await actions.unschedule(event(id, 'unschedule', fetch)));
		expect(r.schedule.ok).toBe(true);
		await runFormsCron({
			db: t.db,
			platform: t.platform,
			origin: ORIGIN,
			fetch,
			now: sendAt + 60_000
		});
		expect(sent).toHaveLength(0);
		// Sin nada programado, cancelar avisa.
		const again = /** @type {any} */ (await actions.unschedule(event(id, 'unschedule', fetch)));
		expect(again.status).toBe(409);
	});
});
