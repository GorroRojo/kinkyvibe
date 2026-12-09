/**
 * Perfiles para el público (/amigues): lo que ve cualquiera, una cuenta o une admin.
 *
 * Reglas (además de las de visibilidad de los objetos, que deciden `getObject`, `getEdges` y
 * `visibleWhere`; ver docs/objetos.md):
 * - **aprobación**: un perfil aparece en /amigues solo si tiene fila en `profile_approvals`
 *   (migración 0017). Los importados y los creados por admins nacen aprobados; los que crea una
 *   cuenta esperan a une admin. Sin aprobar, lo ven solo quienes lo gestionan (con el permiso de
 *   perfiles) y les admins; para el resto no existe (404, como cualquier cosa que no se puede ver);
 * - **listados**: solo aprobados, nunca ocultos (tampoco para admins: para eso está el panel) y
 *   nunca los marcados "no listado";
 * - **integrantes**: solo si el proyecto eligió mostrarlos (`show_members`) y solo perfiles de persona
 *   aprobados que quien mira puede ver; quienes gestionan no se muestran nunca;
 * - **lista blanca de campos**: las páginas reciben {@link publicProfile}, nunca el objeto entero
 *   (ni `created_by`, ni el contacto, ni la dirección de un lugar más allá de su nivel).
 *
 * «Se muestra al público» (las listas, los integrantes, el lugar de un evento) es UNA regla:
 * {@link shownProfileWhere} en SQL e {@link isShownProfile} con el objeto ya leído.
 */
import { ANON } from '$lib/server/objects/index.js';
import { OBJECT_COLUMNS, forViewer, rowToObject } from '$lib/server/objects/read.js';
import { visibleWhere } from '$lib/server/objects/visibility.js';
import { isAdmin } from '$lib/server/auth';
import { MEMBER_EDGE, PROFILE_TYPE, memberViewer } from '$lib/server/cuentas/perfiles.js';
import { profileKindOf, profileNoindex } from '$lib/server/objects/types/perfil.js';
import { pronounLabel } from '$lib/utils/mentions';
import { textOrNull as s } from '$lib/utils/text.js';
import { batchesReads } from '$lib/server/db/autoBatch.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('$lib/server/objects/read.js').StoredObject} StoredObject */
/** @typedef {import('$lib/server/objects/visibility.js').Viewer} Viewer */
/** @typedef {import('$lib/server/cuentas/perfiles.js').ProfileKind} ProfileKind */

/**
 * Quién mira, a partir de la sesión: admin (GitHub), cuenta del público o anónime.
 *
 * @param {App.Locals} locals
 * @returns {Viewer}
 */
export function viewerFor(locals) {
	if (locals.user && isAdmin(locals.user)) return { role: 'admin', id: locals.user.login };
	if (locals.member) return memberViewer(locals.member.id);
	return ANON;
}

/**
 * La parte propia de los perfiles de «se muestra al público», sin quién mira: no está oculto
 * (`hidden`: tampoco para admins; para eso está el panel) y está aprobado (fila en
 * `profile_approvals`). Para una consulta que ya filtra por visibilidad (como las listas de
 * src/lib/server/contenido/posts.js); si no, {@link shownProfileWhere}.
 *
 * @param {string} [alias] nombre o alias de la tabla `objects` en la consulta
 */
export function shownProfileSql(alias = 'o') {
	if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`alias inválido: ${alias}`);
	return `(${alias}.visibility != 'hidden' AND EXISTS (SELECT 1 FROM profile_approvals shown_pa WHERE shown_pa.profile_id = ${alias}.id))`;
}

/**
 * «Se muestra al público», como condición SQL: quien mira lo puede ver (`visibleWhere`), no está
 * oculto y está aprobado. Es la misma regla que {@link isShownProfile}. Usa `?` sin número, como
 * `visibleWhere`.
 *
 * @param {Viewer} viewer
 * @param {string} [alias] nombre o alias de la tabla `objects` en la consulta
 * @returns {{ sql: string, params: string[] }}
 */
export function shownProfileWhere(viewer, alias = 'o') {
	const visible = visibleWhere(viewer, alias);
	return { sql: `(${visible.sql} AND ${shownProfileSql(alias)})`, params: visible.params };
}

/**
 * «Se muestra al público» con lo ya leído: `seen` es el perfil como lo ve quien mira (`getObject`,
 * `getEdges` o `canSee`; `null` si no lo puede ver) y `approved`, si tiene fila en
 * `profile_approvals`. La misma regla que {@link shownProfileWhere}.
 *
 * @param {{ visibility: string } | null | undefined} seen
 * @param {boolean} approved
 */
export function isShownProfile(seen, approved) {
	return Boolean(seen) && seen?.visibility !== 'hidden' && approved === true;
}

/** @param {StoredObject} o @param {string | null} legacySlug */
export function urlSlugOf(o, legacySlug) {
	return legacySlug || o.slug;
}

/**
 * A qué perfil lleva una dirección de /amigues (sin mirar visibilidad: para decidir el camino).
 * Primero la dirección vieja de una ficha importada ("Gorro_Rojo"), después la del objeto.
 *
 * @param {D1Database} db
 * @param {string} urlSlug
 * @returns {Promise<{ id: number, legacySlug: string | null } | null>}
 */
export async function resolveProfileSlug(db, urlSlug) {
	if (typeof urlSlug !== 'string' || !urlSlug || urlSlug.length > 100) return null;
	const byObject = () =>
		db
			.prepare(
				`SELECT o.id, s.legacy_slug FROM objects o LEFT JOIN profile_sources s ON s.profile_id = o.id
			WHERE o.type = ?1 AND o.slug = ?2`
			)
			.bind(PROFILE_TYPE, urlSlug)
			.first();
	// Con las tandas automáticas, las dos consultas salen juntas (una ida); sin, la segunda solo
	// si hace falta. Si la primera encuentra, la segunda no cuenta (ni su error).
	const early = batchesReads(db) ? byObject() : null;
	early?.catch(() => {});
	const legacy = await db
		.prepare('SELECT profile_id FROM profile_sources WHERE legacy_slug = ?1')
		.bind(urlSlug)
		.first();
	if (legacy) return { id: Number(legacy.profile_id), legacySlug: urlSlug };
	const row = await (early ?? byObject());
	if (!row) return null;
	return {
		id: Number(row.id),
		legacySlug: row.legacy_slug == null ? null : String(row.legacy_slug)
	};
}

/**
 * ¿Está aprobado para /amigues?
 *
 * @param {D1Database} db
 * @param {number} id
 */
export async function isApproved(db, id) {
	const row = await db
		.prepare('SELECT 1 AS x FROM profile_approvals WHERE profile_id = ?1')
		.bind(id)
		.first();
	return Boolean(row);
}

/**
 * El rol de una cuenta en un perfil, si lo gestiona y tiene el permiso de perfiles.
 *
 * @param {D1Database} db
 * @param {string} accountId
 * @param {number} profileId
 * @returns {Promise<'owner' | 'manager' | null>}
 */
export async function managerRole(db, accountId, profileId) {
	const row = await db
		.prepare(
			`SELECT pm.role FROM profile_managers pm JOIN accounts a ON a.id = pm.account_id
			WHERE pm.profile_id = ?1 AND pm.account_id = ?2 AND a.deleted_at IS NULL
			AND a.can_have_profiles = 1`
		)
		.bind(profileId, accountId)
		.first();
	if (!row) return null;
	return row.role === 'owner' ? 'owner' : 'manager';
}

/**
 * @typedef {{ object: StoredObject, legacySlug: string | null, approved: boolean, role: 'owner' | 'manager' | null, avatarKey: string | null }} FoundProfile
 *   `role`: el de la cuenta de la sesión, si lo gestiona y tiene el permiso de perfiles.
 *   `avatarKey`: la clave de su imagen de la biblioteca (edge `avatar`, docs/imagenes.md), si
 *   tiene una que ve cualquiera
 */

/**
 * Un perfil para su página pública, si quien mira lo puede ver; si no, `null` (404).
 *
 * @param {D1Database} db
 * @param {string} urlSlug
 * @param {Viewer} viewer
 * @param {{ accountId?: string }} [opts] la cuenta de la sesión, para saber si lo gestiona
 * @returns {Promise<FoundProfile | null>}
 */
export async function findPublicProfile(db, urlSlug, viewer, { accountId } = {}) {
	// Una consulta: la dirección, el perfil, si está aprobado, su imagen y el rol de la cuenta (la
	// base está lejos: cada consulta que espera a otra es una ida y vuelta).
	const found = await findPublicProfiles(db, [urlSlug], viewer, { accountId });
	return found.get(urlSlug) ?? null;
}

/**
 * Varios perfiles para su página pública (o la de quien los nombra: les autores de un evento, un
 * material o un perfil) en UNA consulta. Por cada dirección: primero la dirección vieja de una
 * ficha importada (como `resolveProfileSlug`), después la del objeto; si quien mira no lo ve, no
 * es un perfil o no está aprobado (salvo admins y, con `accountId`, quienes lo gestionan), no
 * está en el resultado. {@link findPublicProfile} es esto con una sola dirección.
 *
 * @param {D1Database} db
 * @param {readonly string[]} urlSlugs
 * @param {Viewer} viewer
 * @param {{ accountId?: string }} [opts] la cuenta de la sesión, para saber si lo gestiona
 * @returns {Promise<Map<string, FoundProfile>>}
 */
export async function findPublicProfiles(db, urlSlugs, viewer, { accountId } = {}) {
	/** @type {Map<string, FoundProfile>} */
	const out = new Map();
	// Las mismas direcciones que acepta `resolveProfileSlug`.
	const wanted = [
		...new Set(urlSlugs.filter((u) => typeof u === 'string' && u && u.length <= 100))
	];
	if (!wanted.length) return out;
	const cols = OBJECT_COLUMNS.split(', ');
	const vo = visibleWhere(viewer, 'o');
	const vi = visibleWhere(ANON, 'i');
	// Solo `?` sin número: visibleWhere agrega los suyos en el medio. A qué perfil lleva cada
	// dirección se decide sin mirar visibilidad (como `resolveProfileSlug`); después, si se ve.
	const { results } = await db
		.prepare(
			`SELECT r.url_slug, r.legacy_slug AS ref_legacy_slug, ${cols.map((c) => `o.${c}`).join(', ')},
				EXISTS (SELECT 1 FROM profile_approvals WHERE profile_id = o.id) AS approved,
				(SELECT json_extract(i.data, '$.key') FROM edges e
					JOIN objects i ON i.id = e.to_id AND i.type = 'imagen'
					WHERE e.from_id = o.id AND e.kind = 'avatar' AND ${vi.sql}
					ORDER BY e.position LIMIT 1) AS avatar_key,
				(SELECT pm.role FROM profile_managers pm JOIN accounts a ON a.id = pm.account_id
					WHERE pm.profile_id = o.id AND pm.account_id = ? AND a.deleted_at IS NULL
					AND a.can_have_profiles = 1) AS manager_role
			FROM (
				SELECT w.value AS url_slug,
					COALESCE(ls.profile_id, os.id) AS id,
					CASE WHEN ls.profile_id IS NOT NULL THEN w.value ELSE ss.legacy_slug END AS legacy_slug
				FROM json_each(?) w
				LEFT JOIN profile_sources ls ON ls.legacy_slug = w.value
				LEFT JOIN objects os ON ls.profile_id IS NULL AND os.type = ? AND os.slug = w.value
				LEFT JOIN profile_sources ss ON ss.profile_id = os.id
			) r
			JOIN objects o ON o.id = r.id
			WHERE o.type = ? AND ${vo.sql}`
		)
		.bind(
			...vi.params,
			// Sin cuenta, ningún rol (como `managerRole`).
			accountId ? accountId : null,
			JSON.stringify(wanted),
			PROFILE_TYPE,
			PROFILE_TYPE,
			...vo.params
		)
		.all();
	for (const r of results) {
		const approved = Boolean(r.approved);
		/** @type {'owner' | 'manager' | null} */
		const role = r.manager_role == null ? null : r.manager_role === 'owner' ? 'owner' : 'manager';
		// Sin aprobar: solo admins y quienes lo gestionan.
		if (!approved && viewer.role !== 'admin' && !role) continue;
		const row = Object.fromEntries(cols.map((c) => [c, r[c]]));
		out.set(String(r.url_slug), {
			object: forViewer(rowToObject(row), viewer),
			legacySlug: r.ref_legacy_slug == null ? null : String(r.ref_legacy_slug),
			approved,
			role,
			avatarKey: typeof r.avatar_key === 'string' ? r.avatar_key : null
		});
	}
	return out;
}

/**
 * Los perfiles de /amigues: aprobados, no ocultos, no "no listados" y que quien mira puede ver.
 * Con `unlisted`, al revés: los aprobados y no ocultos marcados «no listado» (la cuenta de «No
 * listadas» y su lista).
 *
 * @param {D1Database} db
 * @param {Viewer} viewer
 * @param {{ kind?: ProfileKind, unlisted?: boolean }} [opts]
 * @returns {Promise<{ object: StoredObject, legacySlug: string | null }[]>}
 */
export async function listPublicProfiles(db, viewer, { kind, unlisted = false } = {}) {
	const shown = shownProfileWhere(viewer, 'o');
	const cols = OBJECT_COLUMNS.split(', ')
		.map((c) => `o.${c}`)
		.join(', ');
	// Solo `?` sin número: shownProfileWhere agrega los suyos en el medio.
	const { results } = await db
		.prepare(
			`SELECT ${cols}, s.legacy_slug AS legacy_slug FROM objects o
			LEFT JOIN profile_sources s ON s.profile_id = o.id
			WHERE o.type = ? AND ${shown.sql}
			AND COALESCE(json_extract(o.data, '$.unlisted'), 0) = ${unlisted ? 1 : 0}
			ORDER BY o.title COLLATE NOCASE, o.id LIMIT 1000`
		)
		.bind(PROFILE_TYPE, ...shown.params)
		.all();
	// El tipo se filtra con profileKindOf() (lee el viejo `grupo` como proyecto y lo desconocido
	// como persona), no en el SQL.
	return results
		.map((r) => ({
			object: forViewer(rowToObject(r), viewer),
			legacySlug: r.legacy_slug == null ? null : String(r.legacy_slug)
		}))
		.filter((p) => !kind || profileKindOf(p.object.data) === kind);
}

/**
 * Una marca que cambia cuando cambia algo de lo que lista {@link listPublicProfiles}: cuántos
 * perfiles hay y cuándo cambió el último (todo cambio de un objeto pasa por `saveObject`, que
 * actualiza `updated_at`: también ocultar, borrar o marcar «no listado»), las aprobaciones y las
 * fichas importadas. Una consulta chica, para quien recuerda algo armado con los perfiles (el
 * índice de la búsqueda).
 *
 * @param {D1Database} db
 * @returns {Promise<string>}
 */
export async function profilesStamp(db) {
	const row = await db
		.prepare(
			`SELECT (SELECT count(*) FROM objects WHERE type = ?1) AS n,
				(SELECT max(updated_at) FROM objects WHERE type = ?1) AS u,
				(SELECT count(*) FROM profile_approvals) AS an,
				(SELECT total(profile_id) FROM profile_approvals) AS ai,
				(SELECT count(*) FROM profile_sources) AS sn,
				(SELECT max(updated_at) FROM profile_sources) AS su`
		)
		.bind(PROFILE_TYPE)
		.first();
	return `${row?.n}:${row?.u}:${row?.an}:${row?.ai}:${row?.sn}:${row?.su}`;
}

/**
 * Las direcciones viejas de todas las fichas importadas (también ocultas o borradas): con el
 * interruptor prendido, esas fichas se muestran solo desde la base (aunque el .md siga).
 *
 * @param {D1Database} db
 * @returns {Promise<Set<string>>}
 */
export async function importedLegacySlugs(db) {
	const { results } = await db.prepare('SELECT legacy_slug FROM profile_sources').all();
	return new Set(results.map((r) => String(r.legacy_slug)));
}

/**
 * Integrantes de un proyecto para su página: solo si el proyecto los muestra, solo personas aprobadas
 * y visibles para quien mira (nunca ocultas), con la dirección pública de cada una.
 *
 * @param {D1Database} db
 * @param {StoredObject} group
 * @param {Viewer} viewer
 * @returns {Promise<{ slug: string, title: string }[] | null>} `null` si no se muestran
 */
export async function groupMembers(db, group, viewer) {
	if (profileKindOf(group.data) !== 'proyecto' || group.data.show_members !== true) return null;
	// En una consulta (la base está lejos): los edges de integrante que ve quien mira, como
	// `getEdges(db, group.id, viewer, { direction: 'in', kind: MEMBER_EDGE })`, con si cada perfil
	// está aprobado y su dirección vieja.
	const cols = OBJECT_COLUMNS.split(', ');
	const visibleSelf = visibleWhere(viewer, 's');
	const visibleOther = visibleWhere(viewer, 'o');
	// Solo `?` sin número: visibleWhere agrega los suyos en el medio.
	const { results } = await db
		.prepare(
			`SELECT ${cols.map((c) => `o.${c}`).join(', ')},
				EXISTS (SELECT 1 FROM profile_approvals pa WHERE pa.profile_id = o.id) AS approved,
				(SELECT ps.legacy_slug FROM profile_sources ps WHERE ps.profile_id = o.id) AS legacy_slug
			FROM edges e
			JOIN objects s ON s.id = e.to_id
			JOIN objects o ON o.id = e.from_id
			WHERE e.to_id = ? AND e.kind = ? AND ${visibleSelf.sql} AND ${visibleOther.sql}
			ORDER BY e.kind, e.position, e.id`
		)
		.bind(group.id, MEMBER_EDGE, ...visibleSelf.params, ...visibleOther.params)
		.all();
	// Ya filtrado por quien mira: falta el resto de «se muestra al público».
	return results
		.map((r) => ({
			o: forViewer(rowToObject(Object.fromEntries(cols.map((c) => [c, r[c]]))), viewer),
			approved: Boolean(r.approved),
			legacySlug: r.legacy_slug == null ? null : String(r.legacy_slug)
		}))
		.filter(({ o, approved }) => profileKindOf(o.data) === 'persona' && isShownProfile(o, approved))
		.map(({ o, legacySlug }) => ({ slug: urlSlugOf(o, legacySlug), title: o.title }))
		.sort((a, b) => a.title.localeCompare(b.title, 'es'));
}

/**
 * @typedef {{
 *   slug: string,
 *   title: string,
 *   kind: ProfileKind,
 *   bio: string | null,
 *   pronoun: string | null,
 *   pronounLabel: string | null,
 *   links: string[],
 *   linkText: string | null,
 *   email: string | null,
 *   tel: string | null,
 *   tags: string[],
 *   authors: string[],
 *   jobTitle: string | null,
 *   publishedDate: string | null,
 *   updatedDate: string | null,
 *   image: string | null,
 *   imported: boolean,
 *   noindex: boolean
 * }} PublicProfile
 * `noindex`: una persona que pidió no aparecer en buscadores (`profileNoindex`): no va al
 * sitemap ni a IndexNow y su página lleva `noindex`.
 */

/**
 * Lo que una página pública puede saber de un perfil (lista blanca): nombre, pronombres,
 * resumen, etiquetas, autores, links, su imagen y el contacto (mail y teléfono: el de las fichas
 * es público a propósito, decisión de gorrite, docs/decisiones/0023-contacto-publico.md). Sin
 * cumpleaños ni identidad de género (la página vieja no los mostraba) y sin nada de la dirección
 * de un lugar (eso va aparte, según su privacidad).
 *
 * @param {StoredObject} o
 * @param {{ legacySlug: string | null, image?: string | null, tags?: string[] }} extra
 * @returns {PublicProfile}
 */
export function publicProfile(o, { legacySlug, image = null, tags }) {
	const d = o.data;
	/** @param {unknown} v */
	const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
	const pronoun = s(d.pronouns) ?? s(d.pronouns_url);
	return {
		slug: urlSlugOf(o, legacySlug),
		title: o.title,
		kind: profileKindOf(d),
		bio: s(d.bio),
		pronoun,
		pronounLabel: pronounLabel(pronoun) ?? null,
		links: list(d.links),
		linkText: s(d.link_text),
		email: s(d.email),
		tel: s(d.tel),
		tags: tags ?? list(d.tags),
		authors: list(d.authors),
		jobTitle: s(d.job_title),
		publishedDate: s(d.published_date),
		updatedDate: s(d.updated_date),
		image,
		imported: Boolean(legacySlug),
		noindex: profileNoindex(d)
	};
}

/**
 * Un perfil con la forma de un post (`ProcessedPost`), para mostrarlo con los mismos componentes
 * de lista que las fichas .md (PostList / PostListItem).
 *
 * @param {PublicProfile} p
 * @returns {ProcessedPost}
 */
export function profileAsPost(p) {
	return /** @type {ProcessedPost} */ (
		/** @type {unknown} */ ({
			path: `/amigues/${p.slug}`,
			meta: {
				title: p.title,
				summary: p.bio ?? '',
				tags: p.tags,
				authors: p.authors,
				published_date: p.publishedDate ?? undefined,
				updated_date: p.updatedDate ?? undefined,
				featured: p.image ?? undefined,
				link: p.links[0],
				link_text: p.linkText ?? undefined,
				job_title: p.jobTitle ?? undefined,
				pronoun: p.pronoun ?? undefined,
				category: 'amigues',
				layout: 'amigues',
				postID: p.slug,
				kind: p.kind,
				// Fuera del sitemap y de IndexNow (sitemap.js, seo/indexnow.js).
				...(p.noindex ? { noindex: true } : {})
			}
		})
	);
}

/**
 * La trayectoria de un perfil (prototipo, interruptor `perfil_cv`): afiliación y, una por línea,
 * formación, experiencia y habilidades. `null` si no tiene nada cargado.
 *
 * @param {Record<string, unknown>} d los datos del objeto
 * @returns {{ affiliation: string | null, education: string[], experience: string[], skills: string[] } | null}
 */
export function cvOf(d) {
	/** @param {unknown} v */
	const lines = (v) =>
		typeof v === 'string'
			? v
					.split('\n')
					.map((l) => l.trim())
					.filter(Boolean)
			: [];
	const affiliation = typeof d.affiliation === 'string' ? d.affiliation.trim() || null : null;
	const cv = {
		affiliation,
		education: lines(d.education),
		experience: lines(d.experience),
		skills: lines(d.skills)
	};
	return affiliation || cv.education.length || cv.experience.length || cv.skills.length ? cv : null;
}
