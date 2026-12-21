/**
 * `mails` del conector: qué se le mandó a la gente de un evento y cuándo (gorrite, 28/11), solo con
 * cantidades, nunca a quién. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { insertOrder } from '$lib/server/admin/testRows.js';
import { MAILS_TOOL, reminderLabel } from './mails.js';
import { ticketMailState } from './tools.js';

const SLUG = 'fiesta-inventada';

vi.mock('$lib/server/tickets/events.js', () => ({
	getEventTickets: async () => null,
	isTestEventSlug: () => false,
	listTicketedEvents: async () => []
}));
vi.mock('$lib/server/eventos/index.js', () => ({
	listEvents: async () => [
		{ slug: 'fiesta-inventada', title: 'Fiesta Inventada', start: '2031-01-10T21:00:00-03:00' },
		{ slug: 'otra-fiesta', title: 'Otra Fiesta', start: '2031-02-10T21:00:00-03:00' }
	]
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

/** @param {string} sql @param {unknown[]} binds */
const run = (sql, ...binds) =>
	t.db
		.prepare(sql)
		.bind(...binds)
		.run();

async function seed() {
	const a = await insertOrder(t.db, { slug: SLUG, email: 'una@example.com', created: NOW - 9e6 });
	const b = await insertOrder(t.db, { slug: SLUG, email: 'otra@example.com', created: NOW - 8e6 });
	const ajena = await insertOrder(t.db, { slug: 'otra-fiesta', created: NOW - 7e6 });
	await run(
		`INSERT INTO event_mail_sends (id, event_slug, subject, body, created_by, created_at, finished_at)
		VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
		'11111111-1111-4111-8111-111111111111',
		SLUG,
		'Mañana nos vemos',
		'Traé ropa cómoda.\n\nLa puerta abre a las 21.',
		'admin-de-prueba',
		NOW - 3_600_000,
		NOW - 3_500_000
	);
	await run(
		`INSERT INTO event_mail_recipients (send_id, email, status, at) VALUES
		(?1, 'una@example.com', 'sent', ?2), (?1, 'otra@example.com', 'failed', ?2)`,
		'11111111-1111-4111-8111-111111111111',
		NOW - 3_500_000
	);
	await run(
		`INSERT INTO reminder_sends (order_id, reminder_id, sent_at, status) VALUES
		(?1, 'h48', ?3, 'sent'), (?2, 'h48', ?3, 'retry'), (?4, 'h48', ?3, 'sent')`,
		a,
		b,
		NOW - 7_200_000,
		ajena
	);
	const form = await run(
		`INSERT INTO forms (slug, kind, title, access, event_slug, open, created_at, updated_at,
			mail_subject, mail_body)
		VALUES ('formulario-inventado', 'form', 'Formulario Inventado', 'ticket', ?1, 1, ?2, ?2, '', '')`,
		SLUG,
		NOW - 9e6
	);
	await run(
		`INSERT INTO form_sends (order_id, form_id, sent_at, status) VALUES (?1, ?3, ?4, 'sent'),
		(?2, ?3, ?4, 'sent')`,
		a,
		b,
		form.meta.last_row_id,
		NOW - 5_000_000
	);
}

describe('mails: lo que se le mandó a la gente de un evento', () => {
	it('los avisos con cuándo, quién, el texto tal cual y cuántos salieron y fallaron', async () => {
		await seed();
		const out = await MAILS_TOOL.run(ctx(), { evento: 'Fiesta Inventada' });
		const r = /** @type {any} */ (out.result);
		expect(r.slug).toBe(SLUG);
		expect(r.avisos).toEqual([
			{
				cuando: new Date(NOW - 3_600_000).toISOString(),
				quien: 'admin-de-prueba',
				asunto: 'Mañana nos vemos',
				asunto_como_salio: 'Mañana nos vemos · Fiesta Inventada',
				texto: 'Traé ropa cómoda.\n\nLa puerta abre a las 21.',
				a_quienes: 'quienes tienen una compra aprobada (un mail por persona)',
				enviados: 1,
				fallaron: 1,
				terminado: new Date(NOW - 3_500_000).toISOString()
			}
		]);
		expect(r.panel).toBe(`/admin/eventos/${SLUG}/mail`);
	});

	it('recordatorios y formularios por tanda, solo de este evento, con su plantilla', async () => {
		await seed();
		const r = /** @type {any} */ ((await MAILS_TOOL.run(ctx(), { evento: SLUG })).result);
		const rem = r.automaticos.recordatorios;
		expect(rem.tandas).toEqual([
			expect.objectContaining({ cuando: '2 días antes', enviados: 1, fallaron: 0, pendientes: 1 })
		]);
		expect(rem.plantilla.asunto).toBe('Recordatorio: {{evento}} {{cuando}}');
		const [f] = r.automaticos.formularios;
		expect(f).toMatchObject({
			formulario: { slug: 'formulario-inventado', titulo: 'Formulario Inventado' },
			enviados: 2,
			fallaron: 0
		});
		expect(f.plantilla.asunto).toBe('{{formulario}}');
		expect(r.automaticos.link_de_la_transmision).toBeNull();
		expect(r.automaticos.cambio_de_fecha).toBeNull();
		expect(r.automaticos.lista_de_espera).toBeNull();
	});

	it('nunca los mails de las personas', async () => {
		await seed();
		const out = await MAILS_TOOL.run(ctx(), { evento: SLUG });
		expect(JSON.stringify(out)).not.toMatch(/@example\.com/);
		expect(out.log).toEqual({
			summary: 'Claude: miró los mails de «Fiesta Inventada»',
			targetType: 'event',
			targetId: SLUG
		});
	});

	it('el mail con las entradas: enviados, sin mail, no salieron y rebotes, en cantidades', async () => {
		await insertOrder(t.db, { slug: SLUG, email: 'una@example.com', created: NOW - 9e6 });
		// Una venta en la puerta sin mail: no hay a quién mandárselo.
		await insertOrder(t.db, { slug: SLUG, email: '', emailSentAt: null, created: NOW - 8e6 });
		await insertOrder(t.db, { slug: SLUG, email: 'otra@example.com', emailSentAt: null });
		// Con mail, pero sin tildar «Mandarle las entradas por mail».
		const skipped = await insertOrder(t.db, { slug: SLUG, emailSentAt: null });
		await run(`UPDATE orders SET email_skipped_at = ${NOW} WHERE id = ?1`, skipped);
		const rebote = await insertOrder(t.db, { slug: SLUG, email: 'rebota@example.com' });
		await run(`UPDATE orders SET email_problem = 'bounced' WHERE id = ?1`, rebote);
		await insertOrder(t.db, { slug: SLUG, status: 'pending', emailSentAt: null });
		await insertOrder(t.db, { slug: 'otra-fiesta', email: '', emailSentAt: null });
		const r = /** @type {any} */ ((await MAILS_TOOL.run(ctx(), { evento: SLUG })).result);
		expect(r.automaticos.entradas).toMatchObject({
			compras_aprobadas: 5,
			enviados: 1,
			sin_mail: 1,
			no_pedidos: 1,
			no_salieron: 1,
			rebotaron: 1,
			marcados_como_spam: 0
		});
		expect(JSON.stringify(r)).not.toMatch(/@example\.com/);
	});

	it('sin un evento, las opciones', async () => {
		const r = /** @type {any} */ ((await MAILS_TOOL.run(ctx(), { evento: 'fiesta' })).result);
		expect(r.encontrado).toBe(false);
		expect(r.opciones.map((/** @type {any} */ o) => o.slug)).toEqual([SLUG, 'otra-fiesta']);
	});

	it('sin nada mandado, listas vacías', async () => {
		const r = /** @type {any} */ ((await MAILS_TOOL.run(ctx(), { evento: SLUG })).result);
		expect(r.avisos).toEqual([]);
		expect(Object.values(r.automaticos).every((v) => v === null)).toBe(true);
	});
});

describe('ticketMailState (el `mail` de cada orden en `ventas`)', () => {
	it('dice por qué no llegó', () => {
		const base = {
			email: 'una@example.com',
			emailSent: true,
			emailSkipped: false,
			emailProblem: null
		};
		expect(ticketMailState(base)).toBe('enviado');
		expect(ticketMailState({ ...base, emailProblem: 'bounced' })).toBe('el mail rebotó');
		expect(ticketMailState({ ...base, emailProblem: 'complained' })).toBe(
			'marcó el mail como spam'
		);
		expect(ticketMailState({ ...base, email: ' ', emailSent: false })).toMatch(/^sin mail/);
		expect(ticketMailState({ ...base, email: null, emailSent: false })).toMatch(/^sin mail/);
		expect(ticketMailState({ ...base, emailSent: false })).toMatch(/^no salió/);
		expect(ticketMailState({ ...base, emailSent: false, emailSkipped: true })).toMatch(
			/^no pedido/
		);
	});
});

describe('reminderLabel', () => {
	it('lee los ids de los recordatorios', () => {
		expect(reminderLabel('h48')).toBe('2 días antes');
		expect(reminderLabel('h3')).toBe('3 horas antes');
		expect(reminderLabel('d0-0900')).toBe('el mismo día a las 9:00');
		expect(reminderLabel('d1-2000@b')).toBe('el día anterior a las 20:00 (parte b)');
		expect(reminderLabel('raro')).toBe('raro');
	});
});
