/**
 * «Invitar a manejarlo» e «Invitar en tanda» (invitarManejar.js) contra un D1 de miniflare: la
 * invitación de les admins (`invited_by` NULL), el mail aprobado, el vencimiento de 30 días, la
 * tanda (solo los candidatos, cada uno a su mail) y aceptar en Mi rincón (dueñe + permiso de
 * perfiles). También que no se cruza con las invitaciones de los proyectos. Datos inventados
 * (dominio example.com).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { addManager, makeAccount, makeProfile } from '$lib/server/amigues/testing.js';
import { canHaveProfiles, emailHash } from './accounts.js';
import { answerInvite, inviteManager, myInvites } from './perfiles.js';
import { buildManageInviteEmail } from './email.js';
import {
	MANAGE_INVITE_MESSAGES,
	MANAGE_INVITE_TTL_MS,
	answerManageInvite,
	createManageInvite,
	inviteToManage,
	listBatchCandidates,
	myManageInvites,
	pendingManageInvites,
	pendingMessage,
	sendBatchInvites
} from './invitarManejar.js';
import { batchResultMessage } from '$lib/server/admin/invitarManejar.js';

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

const NOW = Date.parse('2026-11-29T15:00:00Z');
const ORIGIN = 'https://kinkyvibe.example';

/** Un `send` de prueba que anota lo que se mandó. */
function fakeSend(/** @type {'sent' | 'simulated' | 'failed' | 'stopped'} */ result = 'sent') {
	/** @type {{ to: string, subject: string, text: string, html: string }[]} */
	const mails = [];
	/** @type {import('./invitarManejar.js').ManageInviteSend} */
	const send = async (to, message) => {
		mails.push({ to, ...message });
		return result;
	};
	return { send, mails };
}

/** @param {string} title @param {Record<string, unknown>} [data] @param {object} [more] */
const profile = async (title, data = {}, more = {}) =>
	/** @type {{ id: number, slug: string }} */ (
		/** @type {unknown} */ (await makeProfile(t.db, { title, data, ...more }))
	);

const invites = async () =>
	(
		await t.db
			.prepare('SELECT profile_id, invited_by, created_at, expires_at FROM profile_invites')
			.all()
	).results;

describe('el mail aprobado', () => {
	it('lleva el asunto y el texto tal cual, con el nombre del perfil y el link a Mi rincón', () => {
		const m = buildManageInviteEmail({
			profileTitle: 'Perfil <Inventado>',
			url: `${ORIGIN}/mi-rincon`,
			origin: ORIGIN
		});
		expect(m.subject).toBe('Tu perfil en Kinky Vibe: ¿lo querés manejar vos?');
		expect(m.text).toBe(
			'Hola: en kinkyvibe.ar está el perfil de Perfil <Inventado> en Amigues. Si querés, ahora lo podés editar y manejar vos: entrá con este mail y aceptá la invitación en Mi rincón. El link vence en 30 días. Si no te interesa, ignorá este mail.\n\nhttps://kinkyvibe.example/mi-rincon'
		);
		expect(m.html).toContain('Perfil &lt;Inventado&gt;');
		expect(m.html).not.toContain('<Inventado>');
		expect(m.html).toContain('href="https://kinkyvibe.example/mi-rincon"');
		expect(m.html).toContain('El link vence en 30 días. Si no te interesa, ignorá este mail.');
	});
});

describe('Invitar a manejarlo', () => {
	it('guarda la invitación de les admins (sin cuenta que invite, 30 días) y manda el mail ya, aunque ese mail no tenga cuenta', async () => {
		const p = await profile('Persona Inventada', { email: 'persona-inventada@example.com' });
		const { send, mails } = fakeSend();
		const r = await inviteToManage(t.db, {
			profileId: p.id,
			email: ' Persona-Inventada@Example.com ',
			send,
			origin: ORIGIN,
			now: NOW
		});
		expect(r).toMatchObject({ ok: true, status: 'sent', title: 'Persona Inventada' });
		expect(mails).toHaveLength(1);
		expect(mails[0].to).toBe('persona-inventada@example.com');
		expect(mails[0].subject).toBe('Tu perfil en Kinky Vibe: ¿lo querés manejar vos?');
		expect(mails[0].text).toContain('el perfil de Persona Inventada en Amigues');
		expect(await invites()).toEqual([
			{
				profile_id: p.id,
				invited_by: null,
				created_at: NOW,
				expires_at: NOW + MANAGE_INVITE_TTL_MS
			}
		]);
		expect(MANAGE_INVITE_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);
	});

	it('mientras está pendiente no se vuelve a mandar al mismo mail; vencida, sí', async () => {
		const p = await profile('Persona Inventada');
		const { send, mails } = fakeSend();
		const input = { profileId: p.id, email: 'otra-inventada@example.com', send, origin: ORIGIN };
		expect((await inviteToManage(t.db, { ...input, now: NOW })).ok).toBe(true);
		const again = await inviteToManage(t.db, { ...input, now: NOW + 1000 });
		expect(again).toMatchObject({ ok: false, status: 409 });
		expect(again.ok === false && again.message).toBe(pendingMessage(NOW + MANAGE_INVITE_TTL_MS));
		expect(mails).toHaveLength(1);
		const later = NOW + MANAGE_INVITE_TTL_MS + 1;
		expect(await inviteToManage(t.db, { ...input, now: later })).toMatchObject({ ok: true });
		expect(mails).toHaveLength(2);
		expect(await invites()).toHaveLength(1);
	});

	it('si el mail no sale, la invitación no queda (se puede volver a mandar)', async () => {
		const p = await profile('Persona Inventada');
		for (const result of /** @type {const} */ (['failed', 'stopped'])) {
			const { send } = fakeSend(result);
			const r = await inviteToManage(t.db, {
				profileId: p.id,
				email: 'inventada@example.com',
				send,
				origin: ORIGIN,
				now: NOW
			});
			expect(r).toMatchObject({ ok: false, status: 502, stopped: result === 'stopped' });
			expect(await invites()).toEqual([]);
		}
	});

	it('«No fui yo» (simulated): la invitación queda', async () => {
		const p = await profile('Persona Inventada');
		const { send } = fakeSend('simulated');
		const r = await inviteToManage(t.db, {
			profileId: p.id,
			email: 'inventada@example.com',
			send,
			origin: ORIGIN,
			now: NOW
		});
		expect(r).toMatchObject({ ok: true, status: 'simulated' });
		expect(await invites()).toHaveLength(1);
	});

	it('rechaza un mail inválido, un perfil borrado o inexistente, un mail que ya lo maneja y una persona que ya tiene cuenta', async () => {
		const p = await profile('Persona Inventada');
		const owner = await makeAccount(t.db, 'duene-inventade');
		const { send, mails } = fakeSend();
		const base = { send, origin: ORIGIN, now: NOW };
		expect(
			await inviteToManage(t.db, { ...base, profileId: p.id, email: 'no-es-un-mail' })
		).toMatchObject({ ok: false, status: 400, message: MANAGE_INVITE_MESSAGES.badEmail });
		expect(
			await inviteToManage(t.db, { ...base, profileId: 999999, email: 'x@example.com' })
		).toMatchObject({ ok: false, status: 404 });
		await addManager(t.db, p.id, owner.id);
		expect(
			await inviteToManage(t.db, { ...base, profileId: p.id, email: owner.email })
		).toMatchObject({ ok: false, message: MANAGE_INVITE_MESSAGES.alreadyManages });
		expect(
			await inviteToManage(t.db, { ...base, profileId: p.id, email: 'otre@example.com' })
		).toMatchObject({ ok: false, message: MANAGE_INVITE_MESSAGES.personaTaken });
		// Un proyecto con dueñe sí se puede invitar (suma otre dueñe).
		const g = await profile('Proyecto Inventado', {}, { kind: 'proyecto' });
		await addManager(t.db, g.id, owner.id);
		expect(
			await inviteToManage(t.db, { ...base, profileId: g.id, email: 'otre@example.com' })
		).toMatchObject({ ok: true });
		await t.db
			.prepare('UPDATE objects SET deleted_at = ?1, version = version + 1 WHERE id = ?2')
			.bind(NOW, g.id)
			.run();
		expect(
			await inviteToManage(t.db, { ...base, profileId: g.id, email: 'tercere@example.com' })
		).toMatchObject({ ok: false, status: 404 });
		expect(mails).toHaveLength(1);
	});

	it('la lista del panel sabe hasta cuándo vale cada invitación pendiente', async () => {
		const p = await profile('Persona Inventada');
		await createManageInvite(t.db, { profileId: p.id, email: 'a@example.com', now: NOW });
		expect(await pendingManageInvites(t.db, { now: NOW })).toEqual(
			new Map([[p.id, NOW + MANAGE_INVITE_TTL_MS]])
		);
		expect(await pendingManageInvites(t.db, { now: NOW + MANAGE_INVITE_TTL_MS })).toEqual(
			new Map()
		);
	});
});

describe('Invitar en tanda', () => {
	it('lista los perfiles de Amigues con mail y sin nadie que los maneje ni invitación pendiente', async () => {
		const ok = await profile('B Inventade', { email: 'B-Inventade@Example.com' });
		const bad = await profile('A Inventade', { email: 'no es un mail' });
		await profile('Sin mail');
		await profile('Oculto', { email: 'oculto@example.com' }, { visibility: 'hidden' });
		await profile('Sin aprobar', { email: 'sin-aprobar@example.com' }, { approved: false });
		const managed = await profile('Con dueñe', { email: 'con-duene@example.com' });
		await addManager(t.db, managed.id, (await makeAccount(t.db, 'duene')).id);
		const invited = await profile('Invitade', { email: 'invitade@example.com' });
		await createManageInvite(t.db, {
			profileId: invited.id,
			email: 'invitade@example.com',
			now: NOW
		});
		expect(await listBatchCandidates(t.db, { now: NOW })).toEqual([
			{ id: bad.id, title: 'A Inventade', kind: 'persona', email: 'no es un mail', valid: false },
			{
				id: ok.id,
				title: 'B Inventade',
				kind: 'persona',
				email: 'b-inventade@example.com',
				valid: true
			}
		]);
		// Vencida la invitación, vuelve a la lista.
		const later = await listBatchCandidates(t.db, { now: NOW + MANAGE_INVITE_TTL_MS + 1 });
		expect(later.map((c) => c.title)).toContain('Invitade');
	});

	it('manda solo a los marcados que siguen siendo candidatos, cada uno a su mail, hasta el tope', async () => {
		const a = await profile('A Inventade', { email: 'a@example.com' });
		const b = await profile('B Inventade', { email: 'b@example.com' });
		const c = await profile('C Inventade', { email: 'c@example.com' });
		const invalid = await profile('D Inventade', { email: 'roto' });
		const managed = await profile('E Inventade', { email: 'e@example.com' });
		await addManager(t.db, managed.id, (await makeAccount(t.db, 'duene')).id);
		const { send, mails } = fakeSend();
		const r = await sendBatchInvites(t.db, {
			ids: [String(a.id), String(b.id), String(c.id), invalid.id, managed.id, 'basura', a.id],
			send,
			origin: ORIGIN,
			limit: 2,
			now: NOW
		});
		expect(r).toEqual({ sent: [a.id, b.id], simulated: [], failed: 0, skipped: 2, left: 1 });
		expect(mails.map((m) => m.to)).toEqual(['a@example.com', 'b@example.com']);
		expect(batchResultMessage(r)).toBe(
			'Listo: 2 invitaciones mandadas. 1 quedó para el próximo «Mandar». 2 ya no estaban para invitar (alguien lo maneja, ya tiene invitación o el mail no es válido).'
		);
		// El segundo toque manda lo que quedó; los ya invitados no vuelven a salir.
		const again = await sendBatchInvites(t.db, {
			ids: [a.id, b.id, c.id],
			send,
			origin: ORIGIN,
			limit: 2,
			now: NOW + 1000
		});
		expect(again).toEqual({ sent: [c.id], simulated: [], failed: 0, skipped: 2, left: 0 });
	});

	it('un «ahora no» de Resend corta la tanda y no deja invitaciones sin mail', async () => {
		const a = await profile('A Inventade', { email: 'a@example.com' });
		const b = await profile('B Inventade', { email: 'b@example.com' });
		const { send, mails } = fakeSend('stopped');
		const r = await sendBatchInvites(t.db, {
			ids: [a.id, b.id],
			send,
			origin: ORIGIN,
			limit: 40,
			now: NOW
		});
		expect(r).toEqual({ sent: [], simulated: [], failed: 0, skipped: 0, left: 2 });
		expect(mails).toHaveLength(1);
		expect(await invites()).toEqual([]);
	});
});

describe('aceptar en Mi rincón', () => {
	it('la ve una cuenta sin el permiso de perfiles; al aceptar queda dueñe, recibe el permiso y la invitación se va', async () => {
		const p = await profile('Persona Inventada');
		const acc = await makeAccount(t.db, 'persona-inventada', { profiles: false });
		await createManageInvite(t.db, { profileId: p.id, email: acc.email, now: NOW });
		const list = await myManageInvites(t.db, acc.id, { now: NOW });
		expect(list).toEqual([
			{ id: expect.any(String), title: 'Persona Inventada', expiresAt: NOW + MANAGE_INVITE_TTL_MS }
		]);
		// Mi rincón → Perfiles (las de los proyectos) no la muestra ni la acepta.
		await t.db
			.prepare('UPDATE accounts SET can_have_profiles = 1 WHERE id = ?1')
			.bind(acc.id)
			.run();
		expect(await myInvites(t.db, acc.id, { now: NOW })).toEqual([]);
		expect(await answerInvite(t.db, acc.id, list[0].id, true, { now: NOW })).toMatchObject({
			ok: false,
			status: 404
		});
		await t.db
			.prepare('UPDATE accounts SET can_have_profiles = 0 WHERE id = ?1')
			.bind(acc.id)
			.run();

		const r = await answerManageInvite(t.db, acc.id, list[0].id, true, { now: NOW });
		expect(r).toEqual({
			ok: true,
			profile: { id: p.id, slug: p.slug, title: 'Persona Inventada' },
			permissionGranted: true
		});
		const role = await t.db
			.prepare('SELECT role FROM profile_managers WHERE profile_id = ?1 AND account_id = ?2')
			.bind(p.id, acc.id)
			.first();
		expect(role?.role).toBe('owner');
		expect(await canHaveProfiles(t.db, acc.id)).toBe(true);
		expect(await invites()).toEqual([]);
		expect(await myManageInvites(t.db, acc.id, { now: NOW })).toEqual([]);
	});

	it('con el permiso ya dado, no lo cuenta como dado de nuevo; en un proyecto, une manager pasa a dueñe', async () => {
		const g = await profile('Proyecto Inventado', {}, { kind: 'proyecto' });
		const acc = await makeAccount(t.db, 'integrante');
		await addManager(t.db, g.id, acc.id, 'manager');
		await createManageInvite(t.db, { profileId: g.id, email: acc.email, now: NOW });
		// Ya lo maneja: la invitación no se crea.
		expect(await invites()).toEqual([]);
		await addManager(t.db, g.id, (await makeAccount(t.db, 'otre')).id, 'owner');
		await t.db.prepare('DELETE FROM profile_managers WHERE account_id = ?1').bind(acc.id).run();
		expect(
			(await createManageInvite(t.db, { profileId: g.id, email: acc.email, now: NOW })).ok
		).toBe(true);
		const [inv] = await myManageInvites(t.db, acc.id, { now: NOW });
		expect(await answerManageInvite(t.db, acc.id, inv.id, true, { now: NOW })).toMatchObject({
			ok: true,
			permissionGranted: false
		});
	});

	it('rechazar la saca; vencida o de otro mail, no está', async () => {
		const p = await profile('Persona Inventada');
		const acc = await makeAccount(t.db, 'persona-inventada', { profiles: false });
		const other = await makeAccount(t.db, 'otra-inventada', { profiles: false });
		await createManageInvite(t.db, { profileId: p.id, email: acc.email, now: NOW });
		const [inv] = await myManageInvites(t.db, acc.id, { now: NOW });
		expect(await answerManageInvite(t.db, other.id, inv.id, true, { now: NOW })).toMatchObject({
			ok: false,
			message: MANAGE_INVITE_MESSAGES.inviteGone
		});
		const late = NOW + MANAGE_INVITE_TTL_MS;
		expect(await myManageInvites(t.db, acc.id, { now: late })).toEqual([]);
		expect(await answerManageInvite(t.db, acc.id, inv.id, true, { now: late })).toMatchObject({
			ok: false,
			status: 404
		});
		expect(await answerManageInvite(t.db, acc.id, inv.id, false, { now: NOW })).toEqual({
			ok: true,
			profile: null,
			permissionGranted: false
		});
		expect(await invites()).toEqual([]);
		expect(await canHaveProfiles(t.db, acc.id)).toBe(false);
	});

	it('un perfil de persona que mientras tanto tomó otra cuenta no se acepta', async () => {
		const p = await profile('Persona Inventada');
		const acc = await makeAccount(t.db, 'persona-inventada', { profiles: false });
		await createManageInvite(t.db, { profileId: p.id, email: acc.email, now: NOW });
		await addManager(t.db, p.id, (await makeAccount(t.db, 'otra')).id);
		const [inv] = await myManageInvites(t.db, acc.id, { now: NOW });
		expect(await answerManageInvite(t.db, acc.id, inv.id, true, { now: NOW })).toMatchObject({
			ok: false,
			message: MANAGE_INVITE_MESSAGES.taken
		});
		expect(await canHaveProfiles(t.db, acc.id)).toBe(false);
	});
});

describe('no se cruza con las invitaciones de los proyectos', () => {
	it('une dueñe que invita al mismo mail no pisa la de les admins', async () => {
		const g = await profile(
			'Proyecto Inventado',
			{},
			{ kind: 'proyecto', slug: 'proyecto-inventado' }
		);
		const owner = await makeAccount(t.db, 'duene');
		await addManager(t.db, g.id, owner.id);
		await createManageInvite(t.db, { profileId: g.id, email: 'nueve@example.com', now: NOW });
		const r = await inviteManager(t.db, owner.id, 'proyecto-inventado', 'nueve@example.com', {
			now: NOW + 1000
		});
		expect(r.ok).toBe(true);
		const row = await t.db
			.prepare('SELECT invited_by, expires_at FROM profile_invites WHERE email_hash = ?1')
			.bind(await emailHash('nueve@example.com'))
			.first();
		expect(row).toEqual({ invited_by: null, expires_at: NOW + MANAGE_INVITE_TTL_MS });
	});
});
