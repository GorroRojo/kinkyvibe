/**
 * `perfiles` del conector (gorrite, 8/12: «el conector tiene que ver todo lo que ve el panel»): la
 * lista de Comunidad › Perfiles con sus filtros, los pedidos «Es mi perfil» y Invitar en tanda.
 * Solo lectura; Actividad sin mails. Datos inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { createClaim } from '$lib/server/amigues/claims.js';
import { createManageInvite } from '$lib/server/cuentas/invitarManejar.js';
import { addManager, makeAccount, makeProfile } from '$lib/server/amigues/testing.js';
import { PROFILES_TOOL } from './perfiles.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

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

const ctx = () =>
	/** @type {any} */ ({
		db: t.db,
		user: { id: 1, login: 'admin-de-prueba' },
		fetch: async () => new Response('{}'),
		now: Date.now(),
		origin: 'https://ejemplo.test'
	});

/** @param {Record<string, unknown>} args */
const read = async (args) => {
	const out = await PROFILES_TOOL.run(ctx(), args);
	expect(JSON.stringify(out.log)).not.toContain('@example.com');
	return /** @type {any} */ (out.result);
};

describe('perfiles', () => {
	it('lista: el estado, el mail, quién lo maneja y la invitación pendiente', async () => {
		const ok = await makeProfile(t.db, {
			title: 'Persona Aprobada',
			data: { email: 'aprobada@example.com' }
		});
		await makeProfile(t.db, { title: 'Persona Por Aprobar', approved: false });
		const owner = await makeAccount(t.db, 'duene');
		await addManager(t.db, ok.id, owner.id);
		const invited = await makeProfile(t.db, {
			title: 'Persona Invitada',
			data: { email: 'invitada@example.com' }
		});
		await createManageInvite(t.db, { profileId: invited.id, email: 'invitada@example.com' });

		const all = await read({});
		expect(all.cuentas).toMatchObject({ total: 3, para_aprobar: 1 });
		const byTitle = Object.fromEntries(all.perfiles.map((/** @type {any} */ p) => [p.titulo, p]));
		expect(byTitle['Persona Aprobada']).toMatchObject({
			estado: 'Aprobado',
			mail: 'aprobada@example.com',
			lo_manejan: [{ mail: 'duene@example.com', rol: 'Dueñe' }]
		});
		expect(byTitle['Persona Invitada'].invitacion_pendiente_hasta).toEqual(expect.any(String));

		const toApprove = await read({ estado: 'para-aprobar' });
		expect(toApprove.perfiles.map((/** @type {any} */ p) => p.titulo)).toEqual([
			'Persona Por Aprobar'
		]);
		await expect(PROFILES_TOOL.run(ctx(), { estado: 'otro' })).rejects.toThrow(/estado/);
	});

	it('pedidos: los que esperan, con el mail y el mensaje de quien pidió', async () => {
		const p = await makeProfile(t.db, { title: 'Ficha Pedida' });
		const a = await makeAccount(t.db, 'pide', { profiles: false });
		await createClaim(t.db, {
			accountId: a.id,
			profileId: p.id,
			message: 'Soy yo',
			connection: 'conexion-a'
		});
		const r = await read({ vista: 'pedidos' });
		expect(r.pedidos).toEqual([
			expect.objectContaining({
				perfil: expect.objectContaining({ titulo: 'Ficha Pedida' }),
				quien: 'pide@example.com',
				mensaje: 'Soy yo',
				estado: 'esperando'
			})
		]);
	});

	it('invitar: los perfiles con mail y sin nadie que los maneje', async () => {
		await makeProfile(t.db, { title: 'Sin Dueñe', data: { email: 'sola@example.com' } });
		const managed = await makeProfile(t.db, {
			title: 'Con Dueñe',
			data: { email: 'con@example.com' }
		});
		const owner = await makeAccount(t.db, 'otra-duene');
		await addManager(t.db, managed.id, owner.id);
		await makeProfile(t.db, { title: 'Sin Mail' });
		const r = await read({ vista: 'invitar' });
		expect(r.candidatos).toEqual([
			{ titulo: 'Sin Dueñe', tipo: 'persona', mail: 'sola@example.com' }
		]);
	});
});
