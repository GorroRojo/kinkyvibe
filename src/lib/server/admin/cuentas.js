/**
 * Panel → Cuentas: las cuentas del público y sus perfiles, para admins (docs/panel.md,
 * docs/cuentas.md). Solo lecturas y las acciones de admins:
 * - prender o apagar el permiso "puede tener perfiles" de una cuenta (`accounts.can_have_profiles`,
 *   migración 0015);
 * - marcar un perfil como revisado, ocultarlo o borrarlo (suave). Ocultar y borrar van por
 *   `saveObject()`, el único camino de escritura de los objetos (docs/objetos.md).
 *
 * Les admins son superadmins de confianza: ven el mail de cada cuenta y quiénes gestionan cada
 * perfil. El registro de actividad, en cambio, no lleva mails (ver los `summary` de las rutas).
 *
 * "Para revisar": un perfil creado por una cuenta queda pendiente hasta que une admin lo marca
 * como revisado, lo oculta o lo borra. No hay columna nueva para eso: la marca es la entrada del
 * registro de actividad de esa acción ({@link PROFILE_REVIEW_ACTIONS}), que de todos modos se
 * escribe.
 */
import { getObject, saveObject, visibleWhere } from '$lib/server/objects/index.js';
import { OBJECT_COLUMNS, rowToObject } from '$lib/server/objects/read.js';
import {
	LEGACY_PROJECT_KIND,
	profileKindOf,
	profileNoindex
} from '$lib/server/objects/types/perfil.js';
import { DELETED_ACTOR, PROFILE_TYPE } from '$lib/server/cuentas/perfiles.js';
import { rowsOf, runQuery } from '$lib/server/db/batch.js';
import { PROFILE_KIND_FILTERS, profileOrigin } from '$lib/admin/perfiles.js';
import { unapproveStatement } from '$lib/server/amigues/approvals.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('$lib/server/objects/read.js').StoredObject} StoredObject */
/** @typedef {import('$lib/server/objects/visibility.js').Viewer} Viewer */

/** Acciones del registro que cuentan como "le admin ya miró este perfil". */
export const PROFILE_REVIEW_ACTIONS = Object.freeze([
	'profile.review',
	'profile.hide',
	'profile.delete',
	// Aprobar para /amigues también es haberlo revisado (docs/amigues.md).
	'profile.approve',
	// Rechazar un lugar de una cuenta (sigue existiendo, ver pendingVenues.js), también.
	'profile.reject'
]);

/** Cuántas filas muestran las listas (el buscador encuentra el resto). */
export const LIST_LIMIT = 500;

/** Prefijo de `created_by` de lo que creó una cuenta (ver `accountActor` en perfiles.js). */
const ACCOUNT_PREFIX = 'cuenta:';

/**
 * Quién mira, para las lecturas de objetos del panel.
 *
 * @param {{ login: string }} user
 * @returns {Viewer}
 */
export function adminViewer(user) {
	return { role: 'admin', id: user.login };
}

/** Viewer de admin para las consultas (el id no cambia nada en `visibleWhere` de admins). */
const ADMIN = /** @type {Viewer} */ ({ role: 'admin', id: 'panel' });

/** ¿Parece el id de una cuenta (UUID)? */
export function isAccountId(/** @type {unknown} */ id) {
	return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id);
}

/**
 * @typedef {{
 *   id: string, email: string | null, verified: boolean, hasPassword: boolean, createdAt: number,
 *   deletedAt: number | null, canHaveProfiles: boolean, suspendedAt: number | null,
 *   profiles: number
 * }} AdminAccount
 */

/** @param {Record<string, unknown>} r @returns {AdminAccount} */
function toAdminAccount(r) {
	return {
		id: String(r.id),
		email: r.email == null ? null : String(r.email),
		verified: r.email_verified_at != null,
		hasPassword: Number(r.has_password) === 1,
		createdAt: Number(r.created_at),
		deletedAt: r.deleted_at == null ? null : Number(r.deleted_at),
		canHaveProfiles: Number(r.can_have_profiles) === 1,
		suspendedAt: r.suspended_at == null ? null : Number(r.suspended_at),
		profiles: Number(r.profiles ?? 0)
	};
}

/** Perfiles vivos que gestiona cada cuenta (subconsulta; la cuenta es `a`). */
function liveProfilesCount() {
	const vis = visibleWhere(ADMIN, 'o');
	return {
		sql: `(SELECT COUNT(*) FROM profile_managers pm JOIN objects o ON o.id = pm.profile_id
			WHERE pm.account_id = a.id AND o.type = ? AND ${vis.sql})`,
		params: [PROFILE_TYPE, ...vis.params]
	};
}

const ACCOUNT_SELECT = `a.id, a.email, a.email_verified_at, a.password_hash IS NOT NULL AS has_password,
	a.created_at, a.deleted_at, a.can_have_profiles, a.suspended_at`;

/**
 * Las cuentas, de la más nueva a la más vieja, con la búsqueda por mail (`q`, parte del mail) y
 * los totales.
 *
 * @param {D1Database} db
 * @param {{ q?: string, limit?: number, sort?: import('$lib/admin/cuentas.js').AccountSort }} [opts]
 *   `sort`: el orden que se eligió en la tabla (`parseAccountSort`); sin él, la más nueva primero.
 */
export async function listAccounts(db, { q = '', limit = LIST_LIMIT, sort } = {}) {
	const needle = q.trim().toLowerCase().slice(0, 254);
	const count = liveProfilesCount();
	// `instr` y no `LIKE`: D1 no acepta patrones de más de 50 bytes y un mail puede ser más largo.
	const where = needle ? 'WHERE instr(lower(a.email), ?) > 0' : '';
	const { results } = await db
		.prepare(
			`SELECT ${ACCOUNT_SELECT}, ${count.sql} AS profiles FROM accounts a ${where}
			ORDER BY ${accountOrderBy(sort)} LIMIT ?`
		)
		.bind(...count.params, ...(needle ? [needle] : []), limit)
		.all();
	const totals = await db
		.prepare(
			`SELECT COUNT(*) AS total,
				COALESCE(SUM(deleted_at IS NULL), 0) AS active,
				COALESCE(SUM(deleted_at IS NULL AND can_have_profiles = 1), 0) AS with_profiles,
				COALESCE(SUM(deleted_at IS NULL AND suspended_at IS NOT NULL), 0) AS suspended,
				COALESCE(SUM(deleted_at IS NOT NULL), 0) AS deleted
			FROM accounts`
		)
		.first();
	return {
		accounts: results.map(toAdminAccount),
		totals: {
			total: Number(totals?.total ?? 0),
			active: Number(totals?.active ?? 0),
			withProfiles: Number(totals?.with_profiles ?? 0),
			suspended: Number(totals?.suspended ?? 0),
			deleted: Number(totals?.deleted ?? 0)
		}
	};
}

/**
 * Una cuenta (también borrada) con sus perfiles (también borrados) y su rol en cada uno.
 *
 * @param {D1Database} db
 * @param {string} id
 */
export async function getAccountDetail(db, id) {
	if (!isAccountId(id)) return null;
	const count = liveProfilesCount();
	const row = await db
		.prepare(`SELECT ${ACCOUNT_SELECT}, ${count.sql} AS profiles FROM accounts a WHERE a.id = ?`)
		.bind(...count.params, id)
		.first();
	if (!row) return null;
	const vis = visibleWhere(ADMIN, 'o', { includeDeleted: true });
	const { results } = await db
		.prepare(
			`SELECT ${prefixed('o')}, pm.role AS role FROM profile_managers pm
			JOIN objects o ON o.id = pm.profile_id
			WHERE pm.account_id = ? AND o.type = ? AND ${vis.sql}
			ORDER BY o.deleted_at IS NOT NULL, o.created_at DESC`
		)
		.bind(id, PROFILE_TYPE, ...vis.params)
		.all();
	return {
		account: toAdminAccount(row),
		profiles: results.map((r) => ({
			...profileSummary(rowToObject(r)),
			role: r.role === 'owner' ? 'owner' : 'manager'
		}))
	};
}

/** @param {string} alias */
function prefixed(alias) {
	return OBJECT_COLUMNS.split(', ')
		.map((c) => `${alias}.${c}`)
		.join(', ');
}

/**
 * Lo que muestran las listas de un perfil.
 *
 * @param {StoredObject} o
 */
function profileSummary(o) {
	return {
		id: o.id,
		slug: o.slug,
		title: o.title,
		kind: profileKindOf(o.data),
		visibility: o.visibility,
		createdAt: o.created_at,
		deletedAt: o.deleted_at,
		byAccount: o.created_by.startsWith(ACCOUNT_PREFIX) && o.created_by !== DELETED_ACTOR
	};
}

/**
 * Prende o apaga el permiso "puede tener perfiles". Solo cuentas vivas.
 *
 * @param {D1Database} db
 * @param {string} id
 * @param {boolean} value
 * @param {{ now?: number }} [opts]
 * @returns {Promise<'changed' | 'unchanged' | 'not_found'>}
 */
export async function setProfilePermission(db, id, value, { now = Date.now() } = {}) {
	if (!isAccountId(id)) return 'not_found';
	const v = value ? 1 : 0;
	const res = await db
		.prepare(
			`UPDATE accounts SET can_have_profiles = ?2, updated_at = ?3
			WHERE id = ?1 AND deleted_at IS NULL AND can_have_profiles != ?2`
		)
		.bind(id, v, now)
		.run();
	if (res.meta.changes) return 'changed';
	const row = await db
		.prepare('SELECT 1 AS x FROM accounts WHERE id = ?1 AND deleted_at IS NULL')
		.bind(id)
		.first();
	return row ? 'unchanged' : 'not_found';
}

/** Condición SQL: el perfil `o` ya fue revisado por une admin (ver PROFILE_REVIEW_ACTIONS). */
const REVIEWED = `EXISTS (SELECT 1 FROM admin_audit r WHERE r.target_type = 'profile'
	AND r.target_id = CAST(o.id AS TEXT) AND r.action IN (${PROFILE_REVIEW_ACTIONS.map((a) => `'${a}'`).join(', ')}))`;

/** Condición SQL: lo creó una cuenta (no une admin, no una cuenta ya borrada). */
const BY_ACCOUNT = `o.created_by LIKE '${ACCOUNT_PREFIX}%' AND o.created_by != '${DELETED_ACTOR}'`;

/** Filtro por tipo (`?tipo=`): las mismas claves que la página (src/lib/admin/perfiles.js). */
export { PROFILE_KIND_FILTERS };

/**
 * Condición SQL (alias `o`): el perfil está aprobado para /amigues (migración 0017). La usan
 * también los roles de personas en eventos (src/lib/server/personas/), además de la visibilidad
 * de los objetos: un perfil que no aparece en /amigues tampoco aparece en un evento.
 */
export const PROFILE_APPROVED_SQL =
	'EXISTS (SELECT 1 FROM profile_approvals ap WHERE ap.profile_id = o.id)';
const APPROVED = PROFILE_APPROVED_SQL;

/** Condición SQL: un lugar de una cuenta que une admin rechazó (migración 0025). */
const REJECTED = 'EXISTS (SELECT 1 FROM profile_rejections rj WHERE rj.profile_id = o.id)';

/** Condición SQL: vino de una ficha .md (migración 0017). */
const IMPORTED = 'EXISTS (SELECT 1 FROM profile_sources ps WHERE ps.profile_id = o.id)';

/** Vivo y no oculto: los estados aprobado, rechazado y para aprobar. */
const LIVE_SHOWN = "o.deleted_at IS NULL AND o.visibility != 'hidden'";

/**
 * Condición SQL de cada estado (`?estado=`, src/lib/admin/perfiles.js). Los cinco primeros son
 * excluyentes y siguen el orden de `profileState()`: borrado, oculto, aprobado, rechazado, para
 * aprobar.
 * @type {Record<string, string>}
 */
const STATE_SQL = {
	borrado: 'o.deleted_at IS NOT NULL',
	oculto: "o.deleted_at IS NULL AND o.visibility = 'hidden'",
	aprobado: `${LIVE_SHOWN} AND ${APPROVED}`,
	rechazado: `${LIVE_SHOWN} AND NOT ${APPROVED} AND ${REJECTED}`,
	'para-aprobar': `${LIVE_SHOWN} AND NOT ${APPROVED} AND NOT ${REJECTED}`,
	'sin-revisar': `o.deleted_at IS NULL AND ${BY_ACCOUNT} AND NOT ${REVIEWED}`
};

/** Condición SQL de cada origen (`?origen=`), igual que `profileOrigin()`. */
const ORIGIN_SQL = /** @type {Record<string, string>} */ ({
	ficha: IMPORTED,
	cuenta: `NOT ${IMPORTED} AND o.created_by LIKE '${ACCOUNT_PREFIX}%'`,
	panel: `NOT ${IMPORTED} AND o.created_by NOT LIKE '${ACCOUNT_PREFIX}%'`
});

/**
 * @typedef {ReturnType<typeof profileSummary> & {
 *   reviewed: boolean,
 *   approved: boolean,
 *   rejected: boolean,
 *   legacySlug: string | null,
 *   origin: 'ficha' | 'cuenta' | 'panel',
 *   email: string,
 *   managers: { accountId: string, email: string | null, role: 'owner' | 'manager', deleted: boolean }[]
 * }} AdminProfile
 */

/**
 * Todos los perfiles (también ocultos y borrados), del más nuevo al más viejo, con quiénes los
 * gestionan, si ya se revisaron, su origen y su estado. `q` busca en el nombre y la dirección;
 * `kind`, `origin` y `state` son claves de src/lib/admin/perfiles.js (lo desconocido no filtra).
 *
 * @param {D1Database} db
 * @param {{ q?: string, kind?: string, origin?: string, state?: string, limit?: number }} [opts]
 * @returns {Promise<{ profiles: AdminProfile[], counts: { total: number, toReview: number, toApprove: number, hidden: number, deleted: number } }>}
 */
export async function listProfiles(
	db,
	{ q = '', kind = '', origin = '', state = '', limit = LIST_LIMIT } = {}
) {
	const vis = visibleWhere(ADMIN, 'o', { includeDeleted: true });
	/** @type {string[]} */
	const where = ['o.type = ?', vis.sql];
	/** @type {(string | number)[]} */
	const params = [PROFILE_TYPE, ...vis.params];
	const needle = q.trim().toLowerCase().slice(0, 200);
	if (needle) {
		// `instr` y no `LIKE`: D1 no acepta patrones de más de 50 bytes.
		where.push('(instr(lower(o.title), ?) > 0 OR instr(lower(o.slug), ?) > 0)');
		params.push(needle, needle);
	}
	if (Object.hasOwn(STATE_SQL, state)) where.push(STATE_SQL[state]);
	if (Object.hasOwn(ORIGIN_SQL, origin)) where.push(ORIGIN_SQL[origin]);
	if (Object.hasOwn(PROFILE_KIND_FILTERS, kind)) {
		// Igual que profileKindOf(): lo desconocido es persona y el viejo `grupo` es proyecto.
		const kindSql = "COALESCE(json_extract(o.data, '$.kind'), 'persona')";
		if (kind === 'persona') where.push(`${kindSql} NOT IN ('proyecto', ?, 'lugar')`);
		else if (kind === 'proyecto') where.push(`${kindSql} IN ('proyecto', ?)`);
		else where.push(`${kindSql} = ?`);
		params.push(kind === 'lugar' ? 'lugar' : LEGACY_PROJECT_KIND);
	}
	const { results } = await db
		.prepare(
			`SELECT ${prefixed('o')}, ${REVIEWED} AS reviewed, ${APPROVED} AS approved,
				${REJECTED} AS rejected,
				(SELECT ps.legacy_slug FROM profile_sources ps WHERE ps.profile_id = o.id) AS legacy_slug
			FROM objects o WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC, o.id DESC LIMIT ?`
		)
		.bind(...params, limit)
		.all();
	const profiles = results.map((r) => {
		const o = rowToObject(r);
		const legacySlug = r.legacy_slug == null ? null : String(r.legacy_slug);
		return {
			...profileSummary(o),
			reviewed: Number(r.reviewed) === 1,
			approved: Number(r.approved) === 1,
			rejected: Number(r.rejected) === 1,
			legacySlug,
			origin: profileOrigin({ imported: legacySlug !== null, createdBy: o.created_by }),
			// El mail de los datos del perfil (el que propone «Invitar a manejarlo»).
			email: typeof o.data?.email === 'string' ? o.data.email.trim() : '',
			/** @type {AdminProfile['managers']} */
			managers: []
		};
	});
	const managers = await managersOf(
		db,
		profiles.map((p) => p.id)
	);
	for (const p of profiles) p.managers = managers.get(p.id) ?? [];
	const all = visibleWhere(ADMIN, 'o', { includeDeleted: true });
	const counts = await db
		.prepare(
			`SELECT COUNT(*) AS total,
				COALESCE(SUM(${STATE_SQL['sin-revisar']}), 0) AS to_review,
				COALESCE(SUM(${STATE_SQL['para-aprobar']}), 0) AS to_approve,
				COALESCE(SUM(o.deleted_at IS NULL AND o.visibility = 'hidden'), 0) AS hidden,
				COALESCE(SUM(o.deleted_at IS NOT NULL), 0) AS deleted
			FROM objects o WHERE o.type = ? AND ${all.sql}`
		)
		.bind(PROFILE_TYPE, ...all.params)
		.first();
	return {
		profiles,
		counts: {
			total: Number(counts?.total ?? 0),
			toReview: Number(counts?.to_review ?? 0),
			toApprove: Number(counts?.to_approve ?? 0),
			hidden: Number(counts?.hidden ?? 0),
			deleted: Number(counts?.deleted ?? 0)
		}
	};
}

/**
 * Quiénes gestionan cada perfil (también cuentas borradas, marcadas).
 *
 * @param {D1Database} db
 * @param {number[]} ids
 */
async function managersOf(db, ids) {
	/** @type {Map<number, AdminProfile['managers']>} */
	const out = new Map();
	// De a tandas: D1 acepta hasta 100 parámetros por sentencia.
	for (let i = 0; i < ids.length; i += 90) {
		const chunk = ids.slice(i, i + 90);
		const { results } = await db
			.prepare(
				`SELECT pm.profile_id, pm.account_id, pm.role, a.email, a.deleted_at
				FROM profile_managers pm JOIN accounts a ON a.id = pm.account_id
				WHERE pm.profile_id IN (${chunk.map(() => '?').join(', ')})
				ORDER BY pm.role = 'owner' DESC, pm.created_at`
			)
			.bind(...chunk)
			.all();
		for (const r of results) {
			const id = Number(r.profile_id);
			const list = out.get(id) ?? [];
			list.push({
				accountId: String(r.account_id),
				email: r.email == null ? null : String(r.email),
				role: r.role === 'owner' ? 'owner' : 'manager',
				deleted: r.deleted_at != null
			});
			out.set(id, list);
		}
	}
	return out;
}

/**
 * Un perfil (también oculto o borrado) con todo lo que hace falta para la ficha del panel.
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {Viewer} viewer de admin
 */
export async function getProfileDetail(db, id, viewer) {
	if (!Number.isSafeInteger(id) || id <= 0) return null;
	const o = await getObject(db, { id }, viewer, { includeDeleted: true });
	if (!o || o.type !== PROFILE_TYPE) return null;
	const reviewed = await db
		.prepare(
			`SELECT r.at, r.actor_login, r.action FROM admin_audit r WHERE r.target_type = 'profile'
			AND r.target_id = ? AND r.action IN (${PROFILE_REVIEW_ACTIONS.map(() => '?').join(', ')})
			ORDER BY r.id DESC LIMIT 1`
		)
		.bind(String(o.id), ...PROFILE_REVIEW_ACTIONS)
		.first();
	const managers = (await managersOf(db, [o.id])).get(o.id) ?? [];
	// Aprobación para /amigues y dirección vieja de una ficha importada (migración 0017).
	const extra = await db
		.prepare(
			`SELECT (SELECT approved_at FROM profile_approvals WHERE profile_id = ?1) AS approved_at,
				(SELECT approved_by FROM profile_approvals WHERE profile_id = ?1) AS approved_by,
				(SELECT legacy_slug FROM profile_sources WHERE profile_id = ?1) AS legacy_slug`
		)
		.bind(o.id)
		.first()
		.catch(() => null);
	return {
		approval:
			extra?.approved_at != null
				? { at: Number(extra.approved_at), by: String(extra.approved_by) }
				: null,
		urlSlug: extra?.legacy_slug != null ? String(extra.legacy_slug) : o.slug,
		profile: {
			...profileSummary(o),
			version: o.version,
			bio: typeof o.data.bio === 'string' ? o.data.bio : '',
			pronouns: typeof o.data.pronouns === 'string' ? o.data.pronouns : '',
			links: Array.isArray(o.data.links) ? o.data.links.map(String) : [],
			showMembers: o.data.show_members === true,
			// «No aparecer en buscadores» (solo personas, lo eligen quienes lo gestionan).
			noindex: profileNoindex(o.data),
			updatedAt: o.updated_at,
			// Quién lo creó o editó: una cuenta (`cuenta:<id>`), une admin (login) o una cuenta borrada.
			createdBy: o.created_by,
			updatedBy: o.updated_by
		},
		managers,
		review: reviewed
			? {
					at: Number(reviewed.at),
					by: String(reviewed.actor_login),
					action: String(reviewed.action)
				}
			: null
	};
}

/**
 * Oculta un perfil (visibilidad `hidden`: lo ven solo admins; quienes lo gestionan lo siguen
 * viendo en Mi rincón). Con `saveObject()` y la versión que se abrió. En la misma tanda le saca la
 * aprobación (como «Sacar de Amigues»): si quien lo gestiona le vuelve a cambiar la visibilidad
 * desde Mi rincón, no reaparece hasta que une admin lo apruebe de nuevo.
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {number} version
 * @param {{ login: string }} user
 * @param {{ now?: number }} [opts]
 */
export function hideProfile(db, id, version, user, { now = Date.now() } = {}) {
	return saveObject(
		db,
		{ id, type: PROFILE_TYPE, version, visibility: 'hidden' },
		{ actor: user.login, now, also: () => [unapproveStatement(db, id)] }
	);
}

/**
 * Borra un perfil (suave: `deleted_at`, se puede deshacer desde la base). Con `saveObject()` y
 * la versión que se abrió. Las filas de gestión y los edges quedan, como al borrar desde Mi rincón.
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {number} version
 * @param {{ login: string }} user
 * @param {{ now?: number }} [opts]
 */
export function deleteProfileAsAdmin(db, id, version, user, { now = Date.now() } = {}) {
	return saveObject(
		db,
		{ id, type: PROFILE_TYPE, version, deleted: true },
		{ actor: user.login, now }
	);
}

/**
 * "Para revisar" del Inicio: perfiles vivos creados por cuentas que ninguna admin revisó todavía,
 * del más viejo al más nuevo. `[]` sin base o si falla (por ejemplo, sin la migración 0014).
 *
 * @param {D1Database | null | undefined} db
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<{ id: number, title: string, kind: import('$lib/server/objects/types/perfil.js').ProfileKind, createdAt: number }[]>}
 */
export function profilesToReview(db, { limit = 50 } = {}) {
	return runQuery(db, profilesToReviewQuery({ limit }));
}

/**
 * {@link profilesToReview} para correr en una tanda (`runQueries`).
 *
 * @param {{ limit?: number }} [opts]
 * @returns {import('$lib/server/db/batch.js').BatchQuery<{ id: number, title: string, kind: import('$lib/server/objects/types/perfil.js').ProfileKind, createdAt: number }[]>}
 */
export function profilesToReviewQuery({ limit = 50 } = {}) {
	return {
		what: 'perfiles para revisar',
		fallback: [],
		statements: (db) => {
			const vis = visibleWhere(ADMIN, 'o');
			return [
				db
					.prepare(
						`SELECT o.id, o.title, o.data, o.created_at FROM objects o
						WHERE o.type = ? AND ${vis.sql} AND ${BY_ACCOUNT} AND NOT ${REVIEWED}
						ORDER BY o.created_at, o.id LIMIT ?`
					)
					.bind(PROFILE_TYPE, ...vis.params, limit)
			];
		},
		read: (results) =>
			rowsOf(results).map((r) => {
				let kind = /** @type {import('$lib/server/objects/types/perfil.js').ProfileKind} */ (
					'persona'
				);
				try {
					kind = profileKindOf(JSON.parse(String(r.data)));
				} catch {
					// datos rotos: el chequeo nocturno lo reporta
				}
				return { id: Number(r.id), title: String(r.title), kind, createdAt: Number(r.created_at) };
			})
	};
}

/**
 * Cuántos perfiles esperan revisión (contador del menú). `0` sin base o si falla.
 *
 * @param {D1Database | null | undefined} db
 */
export function countProfilesToReview(db) {
	return runQuery(db, countProfilesToReviewQuery());
}

/**
 * {@link countProfilesToReview} para correr en una tanda (`runQueries`).
 * @returns {import('$lib/server/db/batch.js').BatchQuery<number>}
 */
export function countProfilesToReviewQuery() {
	return {
		what: 'contador de perfiles para revisar',
		fallback: 0,
		statements: (db) => {
			const vis = visibleWhere(ADMIN, 'o');
			return [
				db
					.prepare(
						`SELECT COUNT(*) AS n FROM objects o
						WHERE o.type = ? AND ${vis.sql} AND ${BY_ACCOUNT} AND NOT ${REVIEWED}`
					)
					.bind(PROFILE_TYPE, ...vis.params)
			];
		},
		read: (results) => Number(rowsOf(results)[0]?.n ?? 0)
	};
}

/**
 * El ORDER BY de la lista de Cuentas: solo las columnas de `ACCOUNT_ORDER` (nunca texto de la
 * URL) y, para desempatar, el id, así el corte de las 500 es siempre el mismo. Las cuentas
 * borradas (sin mail) van al final al ordenar por mail, como las celdas vacías en `Table`.
 *
 * @param {import('$lib/admin/cuentas.js').AccountSort} [sort]
 */
function accountOrderBy(sort) {
	const column = sort && Object.hasOwn(ACCOUNT_ORDER, sort.key) ? ACCOUNT_ORDER[sort.key] : null;
	if (!column) return 'a.created_at DESC, a.id DESC';
	const dir = sort?.dir === 'asc' ? 'ASC' : 'DESC';
	// Por fecha, el id desempata en la misma dirección: así sirve el índice
	// `accounts (created_at, id)` (migración 0089) y no hace falta ordenar aparte.
	if (sort?.key === 'createdAt') return `a.created_at ${dir}, a.id ${dir}`;
	return `${column} ${dir}, a.id`;
}

/** @type {Readonly<Record<string, string>>} */
const ACCOUNT_ORDER = Object.freeze({
	createdAt: 'a.created_at',
	email: 'a.email IS NULL, a.email',
	profiles: 'profiles'
});
