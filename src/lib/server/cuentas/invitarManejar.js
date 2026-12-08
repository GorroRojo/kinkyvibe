/**
 * Les admins invitan a alguien de la comunidad a manejar su perfil (gorrite, Mesa 29/11):
 * Comunidad › Perfiles → «Invitar a manejarlo» en cada perfil, o «Invitar en tanda» (los perfiles
 * de Amigues con mail y sin nadie que los maneje; nada sale hasta que le admin toca «Mandar»).
 *
 * No es un mecanismo aparte: son las mismas invitaciones de los proyectos (`profile_invites`,
 * migración 0014; src/lib/server/cuentas/perfiles.js) y se aceptan en Mi rincón. Sin migración:
 * **una invitación de les admins es la que tiene `invited_by` NULL**. Les admins no son cuentas
 * (entran con GitHub), y las de un proyecto siempre llevan la cuenta que invitó (las cuentas se
 * borran suave y sus invitaciones mandadas se borran con ellas, así que ese NULL no sale de otro
 * lado). Lo que cambia con respecto a la de un proyecto:
 *
 * - la manda une admin, a cualquier perfil vivo (persona, proyecto o lugar), y vence a los 30
 *   días ({@link MANAGE_INVITE_TTL_MS}); mientras está pendiente no se vuelve a mandar al mismo
 *   mail, después sí;
 * - el mail sale ya, tenga o no cuenta ese mail (le admin ya lo ve en el perfil o lo escribió):
 *   con ese mail entra (la cuenta se crea al entrar) y acepta en Mi rincón, que la muestra aunque
 *   la cuenta no tenga el permiso de perfiles ({@link myManageInvites});
 * - quien acepta queda como **dueñe** del perfil y la cuenta recibe el permiso "puede tener
 *   perfiles", en una sola tanda ({@link answerManageInvite}). Un perfil de persona tiene una sola
 *   cuenta: si ya tiene quien lo maneje, no se invita ni se acepta.
 *
 * Mi rincón → Perfiles (`myInvites`, `answerInvite`) no muestra ni acepta estas: esas son las de
 * los proyectos, que dejan como `manager`.
 *
 * Privacidad: el mail invitado se guarda solo como hash (como siempre) y no va a Actividad ni a
 * los logs.
 */
import { shownProfileSql } from '$lib/server/amigues/profiles.js';
import { profileKindOf } from '$lib/server/objects/types/perfil.js';
import { argDateLong } from '$lib/utils/dates.js';
import { emailHash, getAccount, getAccountByEmail, normalizeEmail } from './accounts.js';
import { buildManageInviteEmail } from './email.js';
import { accountMailAllowed } from './mailCap.js';
import { MAX_PROFILES_PER_ACCOUNT, PROFILE_TYPE } from './perfiles.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {{ ok: false, status: number, message: string }} Failure */

/** Cuánto vale la invitación (lo dice el mail aprobado: «El link vence en 30 días»). */
export const MANAGE_INVITE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Cómo manda el mail quien llama (`manageInviteSender` en perfilesWeb.js): `stopped` es un «ahora
 * no» de Resend (cupo o demasiados por segundo), que corta la tanda.
 *
 * @typedef {(to: string, message: { subject: string, html: string, text: string }, log: string)
 *   => Promise<'sent' | 'simulated' | 'failed' | 'stopped'>} ManageInviteSend
 */

export const MANAGE_INVITE_MESSAGES = Object.freeze({
	notFound: 'Ese perfil ya no está.',
	badEmail: 'Revisá el mail: no parece una dirección válida.',
	alreadyManages: 'Ese mail ya maneja este perfil.',
	personaTaken:
		'Ese perfil de persona ya tiene quien lo maneje: un perfil de persona tiene una sola cuenta.',
	mailFailed:
		'No se pudo mandar el mail, así que la invitación no quedó. Probá de nuevo en un rato.',
	mailLimited:
		'Salieron muchos mails de cuentas en la última hora, así que la invitación no quedó. Probá de nuevo en un rato.',
	inviteGone: 'Esa invitación ya no está: puede que haya vencido.',
	taken: 'Ese perfil ya tiene quien lo maneje. Si es tuyo, escribinos.',
	tooManyProfiles: `Llegaste al máximo de ${MAX_PROFILES_PER_ACCOUNT} perfiles.`,
	busy: 'Hubo otros cambios al mismo tiempo. Probá de nuevo.'
});

/**
 * «Ya hay una invitación pendiente…»: con la fecha en que vence.
 *
 * @param {number} expiresAt
 */
export function pendingMessage(expiresAt) {
	return `Ya hay una invitación pendiente a ese mail: vence el ${argDateLong(expiresAt)}. Después la podés volver a mandar.`;
}

/**
 * @param {number} status
 * @param {string} message
 * @returns {Failure}
 */
const failure = (status, message) => ({ ok: false, status, message });

/**
 * El perfil vivo, o `null`.
 *
 * @param {D1Database} db
 * @param {unknown} profileId
 */
async function liveProfile(db, profileId) {
	const id = Number(profileId);
	if (!Number.isSafeInteger(id) || id <= 0) return null;
	const row = await db
		.prepare(
			'SELECT id, title, slug, data FROM objects WHERE id = ?1 AND type = ?2 AND deleted_at IS NULL'
		)
		.bind(id, PROFILE_TYPE)
		.first();
	if (!row) return null;
	return {
		id: Number(row.id),
		title: String(row.title),
		slug: String(row.slug),
		kind: profileKindOf(parseData(row.data))
	};
}

/** @param {unknown} raw */
function parseData(raw) {
	try {
		const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
		return data && typeof data === 'object' ? /** @type {Record<string, unknown>} */ (data) : {};
	} catch {
		return {};
	}
}

/**
 * Cuántas cuentas vivas manejan el perfil, sin contar `exceptAccountId`.
 *
 * @param {D1Database} db
 * @param {number} profileId
 * @param {string | null} exceptAccountId
 */
async function otherManagers(db, profileId, exceptAccountId) {
	const row = await db
		.prepare(
			`SELECT COUNT(*) AS n FROM profile_managers pm JOIN accounts a ON a.id = pm.account_id
			WHERE pm.profile_id = ?1 AND a.deleted_at IS NULL AND pm.account_id != ?2`
		)
		.bind(profileId, exceptAccountId ?? '')
		.first();
	return Number(row?.n ?? 0);
}

/**
 * Guarda la invitación de les admins (sin mandar nada todavía). Rechaza si el perfil no está, si el
 * mail no es válido, si ya hay una pendiente para ese perfil y ese mail, si ese mail ya lo maneja o
 * si es un perfil de persona que ya tiene quien lo maneje.
 *
 * @param {D1Database} db
 * @param {{ profileId: unknown, email: unknown, now?: number }} input
 * @returns {Promise<{ ok: true, invite: { profileId: number, title: string, email: string, hash: string, createdAt: number, expiresAt: number } } | Failure>}
 */
export async function createManageInvite(db, { profileId, email: rawEmail, now = Date.now() }) {
	const profile = await liveProfile(db, profileId);
	if (!profile) return failure(404, MANAGE_INVITE_MESSAGES.notFound);
	const email = normalizeEmail(rawEmail);
	if (!email) return failure(400, MANAGE_INVITE_MESSAGES.badEmail);
	const hash = await emailHash(email);
	const pending = await db
		.prepare(
			`SELECT expires_at FROM profile_invites WHERE profile_id = ?1 AND email_hash = ?2
			AND invited_by IS NULL AND expires_at > ?3`
		)
		.bind(profile.id, hash, now)
		.first();
	if (pending) return failure(409, pendingMessage(Number(pending.expires_at)));
	const account = await getAccountByEmail(db, email);
	if (account) {
		const manages = await db
			.prepare('SELECT 1 AS x FROM profile_managers WHERE profile_id = ?1 AND account_id = ?2')
			.bind(profile.id, account.id)
			.first();
		if (manages) return failure(409, MANAGE_INVITE_MESSAGES.alreadyManages);
	}
	if (profile.kind === 'persona' && (await otherManagers(db, profile.id, account?.id ?? null))) {
		return failure(409, MANAGE_INVITE_MESSAGES.personaTaken);
	}
	const expiresAt = now + MANAGE_INVITE_TTL_MS;
	// Si ese mail tenía una invitación de un proyecto a este mismo perfil, pasa a ser la de les
	// admins (la más fuerte: deja como dueñe).
	await db.batch([
		db
			.prepare('DELETE FROM profile_invites WHERE profile_id = ?1 AND expires_at <= ?2')
			.bind(profile.id, now),
		db
			.prepare(
				`INSERT INTO profile_invites (id, profile_id, email_hash, invited_by, created_at, expires_at)
				VALUES (?1, ?2, ?3, NULL, ?4, ?5)
				ON CONFLICT (profile_id, email_hash) DO UPDATE SET invited_by = NULL,
					created_at = excluded.created_at, expires_at = excluded.expires_at`
			)
			.bind(crypto.randomUUID(), profile.id, hash, now, expiresAt)
	]);
	return {
		ok: true,
		invite: { profileId: profile.id, title: profile.title, email, hash, createdAt: now, expiresAt }
	};
}

/**
 * Saca una invitación recién guardada cuyo mail no salió (así se puede volver a mandar ya). Solo
 * la de esta vez (mismo `created_at`).
 *
 * @param {D1Database} db
 * @param {{ profileId: number, hash: string, createdAt: number }} invite
 */
function dropUnsent(db, { profileId, hash, createdAt }) {
	return db
		.prepare(
			`DELETE FROM profile_invites WHERE profile_id = ?1 AND email_hash = ?2
			AND invited_by IS NULL AND created_at = ?3`
		)
		.bind(profileId, hash, createdAt)
		.run();
}

/**
 * Invita y manda el mail ya (lo que sale por un botón sale ya, docs/mails.md). Si el mail no sale
 * (error, cupo de Resend o el tope de mails de cuentas), la invitación no queda.
 *
 * - `sent`: salió (en un preview, a la dirección de `EMAIL_ALLOWLIST`);
 * - `simulated`: la invitación quedó, pero el mail no salió a propósito (esa dirección tocó «No
 *   fui yo», o un preview sin `EMAIL_ALLOWLIST`).
 *
 * @param {D1Database} db
 * @param {{ profileId: unknown, email: unknown, send: ManageInviteSend, origin: string, now?: number }} input
 * @returns {Promise<{ ok: true, status: 'sent' | 'simulated', title: string, expiresAt: number } | (Failure & { stopped?: boolean })>}
 */
export async function inviteToManage(db, { profileId, email, send, origin, now = Date.now() }) {
	const created = await createManageInvite(db, { profileId, email, now });
	if (!created.ok) return created;
	const { invite } = created;
	if (!(await accountMailAllowed(db, now))) {
		await dropUnsent(db, invite);
		return failure(429, MANAGE_INVITE_MESSAGES.mailLimited);
	}
	const message = buildManageInviteEmail({
		profileTitle: invite.title,
		url: new URL('/mi-rincon', origin).href,
		origin
	});
	/** @type {Awaited<ReturnType<ManageInviteSend>>} */
	let result;
	try {
		result = await send(invite.email, message, `Invitación a manejar «${invite.title}»`);
	} catch (error) {
		console.error('[perfiles] no se pudo mandar la invitación a manejar un perfil:', error);
		result = 'failed';
	}
	if (result === 'failed' || result === 'stopped') {
		await dropUnsent(db, invite);
		return { ...failure(502, MANAGE_INVITE_MESSAGES.mailFailed), stopped: result === 'stopped' };
	}
	return { ok: true, status: result, title: invite.title, expiresAt: invite.expiresAt };
}

/**
 * @typedef {{ id: number, title: string, kind: string, email: string, valid: boolean }} BatchCandidate
 *   `valid`: el mail del perfil es una dirección válida (si no, no se puede mandar)
 */

/**
 * «Invitar en tanda»: los perfiles que se ven en Amigues, con un mail en sus datos, sin ninguna
 * cuenta que los maneje y sin una invitación de les admins pendiente. Por nombre.
 *
 * @param {D1Database} db
 * @param {{ now?: number }} [opts]
 * @returns {Promise<BatchCandidate[]>}
 */
export async function listBatchCandidates(db, { now = Date.now() } = {}) {
	const { results } = await db
		.prepare(
			`SELECT o.id, o.title, o.data, json_extract(o.data, '$.email') AS email FROM objects o
			WHERE o.type = ?1 AND o.deleted_at IS NULL AND ${shownProfileSql('o')}
			AND trim(COALESCE(json_extract(o.data, '$.email'), '')) != ''
			AND NOT EXISTS (SELECT 1 FROM profile_managers pm JOIN accounts a ON a.id = pm.account_id
				WHERE pm.profile_id = o.id AND a.deleted_at IS NULL)
			AND NOT EXISTS (SELECT 1 FROM profile_invites i
				WHERE i.profile_id = o.id AND i.invited_by IS NULL AND i.expires_at > ?2)
			ORDER BY lower(o.title), o.id`
		)
		.bind(PROFILE_TYPE, now)
		.all();
	return results.map((r) => {
		const raw = String(r.email).trim();
		const email = normalizeEmail(raw);
		return {
			id: Number(r.id),
			title: String(r.title),
			kind: profileKindOf(parseData(r.data)),
			email: email ?? raw,
			valid: email !== null
		};
	});
}

/**
 * «Mandar» de «Invitar en tanda»: invita a los perfiles marcados, cada uno a SU mail (el de sus
 * datos, nunca uno que venga del formulario), en el momento y de a uno. Solo los que siguen siendo
 * candidatos ({@link listBatchCandidates}); hasta `limit` por toque (el «de a cuántos» de los
 * mails). Un «ahora no» de Resend corta la tanda: lo que falta queda para el próximo toque.
 *
 * @param {D1Database} db
 * @param {{ ids: unknown[], send: ManageInviteSend, origin: string, limit: number, now?: number }} input
 * @returns {Promise<{ sent: number[], simulated: number[], failed: number, skipped: number, left: number }>}
 *   `sent`/`simulated`: los ids de los perfiles; `skipped`: ya no eran candidatos o su mail no es
 *   válido; `left`: no se llegaron a mandar (tope o corte)
 */
export async function sendBatchInvites(db, { ids, send, origin, limit, now = Date.now() }) {
	const wanted = [...new Set(ids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
	const candidates = new Map((await listBatchCandidates(db, { now })).map((c) => [c.id, c]));
	/** @type {number[]} */
	const sent = [];
	/** @type {number[]} */
	const simulated = [];
	let failed = 0;
	let skipped = 0;
	let left = 0;
	let stopped = false;
	for (const id of wanted) {
		const c = candidates.get(id);
		if (!c || !c.valid) {
			skipped++;
			continue;
		}
		if (stopped || sent.length + simulated.length + failed >= limit) {
			left++;
			continue;
		}
		const r = await inviteToManage(db, { profileId: id, email: c.email, send, origin, now });
		if (r.ok) (r.status === 'sent' ? sent : simulated).push(id);
		else if (r.status === 502 || r.status === 429) {
			// El mail no salió: la invitación no quedó. Con el tope o un «ahora no», se corta.
			if (r.status === 429 || ('stopped' in r && r.stopped)) {
				stopped = true;
				left++;
			} else failed++;
		} else skipped++;
	}
	return { sent, simulated, failed, skipped, left };
}

/**
 * Las invitaciones de les admins para el mail verificado de esta cuenta (con o sin el permiso de
 * perfiles: aceptar se lo da). Sin las de perfiles que ya maneja como dueñe.
 *
 * @param {D1Database} db
 * @param {string} accountId
 * @param {{ now?: number }} [opts]
 * @returns {Promise<{ id: string, title: string, expiresAt: number }[]>}
 */
export async function myManageInvites(db, accountId, { now = Date.now() } = {}) {
	const account = await getAccount(db, accountId);
	if (!account?.email_verified_at || !account.email) return [];
	const { results } = await db
		.prepare(
			`SELECT i.id, i.expires_at, o.title FROM profile_invites i
			JOIN objects o ON o.id = i.profile_id
			WHERE i.email_hash = ?1 AND i.invited_by IS NULL AND i.expires_at > ?2
			AND o.deleted_at IS NULL AND o.type = ?3
			AND NOT EXISTS (SELECT 1 FROM profile_managers p WHERE p.profile_id = i.profile_id
				AND p.account_id = ?4 AND p.role = 'owner')
			ORDER BY i.created_at`
		)
		.bind(await emailHash(account.email), now, PROFILE_TYPE, accountId)
		.all();
	return results.map((r) => ({
		id: String(r.id),
		title: String(r.title),
		expiresAt: Number(r.expires_at)
	}));
}

/**
 * Acepta o rechaza una invitación de les admins dirigida al mail verificado de esta cuenta. Al
 * aceptar, en una sola tanda: la cuenta queda como dueñe del perfil (un perfil de persona, solo si
 * sigue sin nadie más), recibe el permiso "puede tener perfiles" y la invitación se borra.
 *
 * @param {D1Database} db
 * @param {string} accountId
 * @param {unknown} inviteId
 * @param {boolean} accept
 * @param {{ now?: number }} [opts]
 * @returns {Promise<{ ok: true, profile: { id: number, slug: string, title: string } | null, permissionGranted: boolean } | Failure>}
 */
export async function answerManageInvite(
	db,
	accountId,
	inviteId,
	accept,
	{ now = Date.now() } = {}
) {
	const account = await getAccount(db, accountId);
	if (!account?.email_verified_at || !account.email) {
		return failure(404, MANAGE_INVITE_MESSAGES.inviteGone);
	}
	const invite = await db
		.prepare(
			`SELECT i.id, i.profile_id FROM profile_invites i JOIN objects o ON o.id = i.profile_id
			WHERE i.id = ?1 AND i.email_hash = ?2 AND i.invited_by IS NULL AND i.expires_at > ?3
			AND o.deleted_at IS NULL AND o.type = ?4`
		)
		.bind(
			typeof inviteId === 'string' ? inviteId : '',
			await emailHash(account.email),
			now,
			PROFILE_TYPE
		)
		.first();
	if (!invite) return failure(404, MANAGE_INVITE_MESSAGES.inviteGone);
	const id = String(invite.id);
	if (!accept) {
		await db.prepare('DELETE FROM profile_invites WHERE id = ?1').bind(id).run();
		return { ok: true, profile: null, permissionGranted: false };
	}
	const profile = await liveProfile(db, invite.profile_id);
	if (!profile) return failure(404, MANAGE_INVITE_MESSAGES.inviteGone);
	if (profile.kind === 'persona' && (await otherManagers(db, profile.id, accountId))) {
		return failure(409, MANAGE_INVITE_MESSAGES.taken);
	}
	// Aceptar suma un perfil a los que maneja (salvo que ya lo manejara): el mismo tope que al crear.
	const count = await db
		.prepare(
			`SELECT COUNT(*) AS n FROM profile_managers pm JOIN objects o ON o.id = pm.profile_id
			WHERE pm.account_id = ?1 AND o.deleted_at IS NULL AND pm.profile_id != ?2`
		)
		.bind(accountId, profile.id)
		.first();
	if (Number(count?.n ?? 0) >= MAX_PROFILES_PER_ACCOUNT) {
		return failure(400, MANAGE_INVITE_MESSAGES.tooManyProfiles);
	}
	const isOwner = `EXISTS (SELECT 1 FROM profile_managers WHERE profile_id = ?1 AND account_id = ?2
		AND role = 'owner')`;
	const [, permission] = await db.batch([
		// Solo si la invitación sigue ahí y, en un perfil de persona, si nadie más lo maneja.
		db
			.prepare(
				`INSERT INTO profile_managers (profile_id, account_id, role, created_at)
				SELECT ?1, ?2, 'owner', ?3 WHERE EXISTS (SELECT 1 FROM profile_invites WHERE id = ?4
					AND invited_by IS NULL AND expires_at > ?3)
				AND (?5 != 'persona' OR NOT EXISTS (SELECT 1 FROM profile_managers pm
					JOIN accounts a ON a.id = pm.account_id
					WHERE pm.profile_id = ?1 AND pm.account_id != ?2 AND a.deleted_at IS NULL))
				ON CONFLICT (profile_id, account_id) DO UPDATE SET role = 'owner'`
			)
			.bind(profile.id, accountId, now, id, profile.kind),
		db
			.prepare(
				`UPDATE accounts SET can_have_profiles = 1, updated_at = ?3
				WHERE id = ?2 AND deleted_at IS NULL AND can_have_profiles = 0 AND ${isOwner}`
			)
			.bind(profile.id, accountId, now),
		db
			.prepare(`DELETE FROM profile_invites WHERE id = ?3 AND ${isOwner}`)
			.bind(profile.id, accountId, id)
	]);
	const role = await db
		.prepare('SELECT role FROM profile_managers WHERE profile_id = ?1 AND account_id = ?2')
		.bind(profile.id, accountId)
		.first();
	if (role?.role !== 'owner') return failure(409, MANAGE_INVITE_MESSAGES.busy);
	return {
		ok: true,
		profile: { id: profile.id, slug: profile.slug, title: profile.title },
		permissionGranted: Number(permission?.meta?.changes ?? 0) > 0
	};
}

/**
 * Hasta cuándo vale la invitación de les admins pendiente de cada perfil (la que vence más tarde),
 * para la lista de Comunidad › Perfiles. Todas las pendientes (son pocas: una por perfil y mail, y
 * vencen a los 30 días), así se lee a la par de la lista. Sin los mails.
 *
 * @param {D1Database} db
 * @param {{ now?: number }} [opts]
 * @returns {Promise<Map<number, number>>}
 */
export async function pendingManageInvites(db, { now = Date.now() } = {}) {
	const { results } = await db
		.prepare(
			`SELECT profile_id, MAX(expires_at) AS until FROM profile_invites
			WHERE invited_by IS NULL AND expires_at > ?1 GROUP BY profile_id`
		)
		.bind(now)
		.all();
	return new Map(results.map((r) => [Number(r.profile_id), Number(r.until)]));
}
