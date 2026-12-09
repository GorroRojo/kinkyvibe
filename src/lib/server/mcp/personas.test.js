/**
 * `persona` del conector (gorrite, 8/12: «el conector tiene que ver todo lo que ve el panel»): la
 * ficha de una persona con sus notas, como Comunidad › Personas. Nunca el DNI; Actividad sin el
 * mail. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { insertOrder } from '$lib/server/admin/testRows.js';
import { addNote } from '$lib/server/admin/people.js';
import { PERSON_TOOL } from './personas.js';

vi.mock('$lib/server/tickets/events.js', () => ({
	getEventInfo: async () => ({ title: 'Fiesta Inventada', start: '2031-01-10T21:00:00-03:00' }),
	getEventTickets: async () => null,
	isTestEventSlug: () => false,
	listTicketedEvents: async () => []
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

async function seed() {
	await insertOrder(t.db, {
		slug: 'fiesta-inventada',
		email: 'una@example.com',
		name: 'Una Persona Inventada',
		dni: '30123456',
		created: NOW - 9e6
	});
	await insertOrder(t.db, { slug: 'fiesta-inventada', email: 'otra@example.com', created: NOW });
	await addNote(t.db, {
		email: 'una@example.com',
		body: 'Pidió ayuda con la silla',
		by: 'admin-una'
	});
}

describe('persona', () => {
	it('por mail: el resumen, las notas y sus compras, sin el DNI', async () => {
		await seed();
		const out = await PERSON_TOOL.run(ctx(), { persona: 'UNA@example.com ' });
		const r = /** @type {any} */ (out.result);
		expect(r.encontrada).toBe(true);
		expect(r.notas).toEqual([
			expect.objectContaining({ quien: 'admin-una', nota: 'Pidió ayuda con la silla' })
		]);
		expect(r.compras).toHaveLength(1);
		expect(r.compras[0]).toMatchObject({
			evento: { slug: 'fiesta-inventada' },
			estado: 'aprobada'
		});
		expect(r.compras[0].con_dni).toBe(true);
		expect(JSON.stringify(r)).not.toContain('30123456');
		expect(r.panel).toMatch(/^\/admin\/comunidad\/personas\/[0-9a-f]{16}$/);
		// Actividad: el id corto, nunca el mail.
		expect(out.log.targetType).toBe('person');
		expect(JSON.stringify(out.log)).not.toContain('@example.com');
	});

	it('por parte del nombre: una sola, o las opciones', async () => {
		await seed();
		const one = /** @type {any} */ (
			(await PERSON_TOOL.run(ctx(), { persona: 'una persona' })).result
		);
		expect(one.mail).toBe('una@example.com');
		const many = /** @type {any} */ ((await PERSON_TOOL.run(ctx(), { persona: 'example' })).result);
		expect(many.encontrada).toBe(false);
		expect(many.opciones).toHaveLength(2);
		const none = /** @type {any} */ (
			(await PERSON_TOOL.run(ctx(), { persona: 'nadie@example.com' })).result
		);
		expect(none.encontrada).toBe(false);
	});
});
