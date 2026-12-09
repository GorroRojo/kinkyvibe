/**
 * Historial de los objetos (decisión 0004: «historial: todo, para siempre»; «guardar escribe
 * siempre una versión nueva, nunca pisa»): leerlo y mostrarlo.
 *
 * Lo escribe saveObject() en CADA guardado, de cualquier tipo y quien sea que llame, en la misma
 * tanda (../objects/revisions.js, con las fuentes `REVISION_SOURCES`): quien llama solo dice de
 * dónde viene (`source`).
 *
 * Solo imports relativos.
 */

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

/**
 * Quién hizo un guardado, para mostrar: «Claude, confirmado por Mel» o «Claude» en un cambio del
 * conector (más le admin que lo autorizó, si se pide), y el login de siempre en todo lo demás.
 *
 * @param {{ savedBy: string, source: string, confirmedBy?: string | null }} r
 * @param {{ withAdmin?: boolean }} [opts] sumar «(autorizó @login)» en los de Claude
 */
export function revisionAuthorLabel(r, { withAdmin = false } = {}) {
	if (r.source !== 'claude') return r.savedBy ? `@${r.savedBy}` : '—';
	const who = r.confirmedBy ? `Claude, confirmado por ${r.confirmedBy}` : 'Claude';
	return withAdmin && r.savedBy ? `${who} (autorizó @${r.savedBy})` : who;
}

/**
 * @typedef {{
 *   version: number, slug: string, title: string, data: Record<string, unknown>,
 *   visibility: string, deleted: boolean, savedAt: number, savedBy: string, source: string,
 *   confirmedBy: string | null, edges: RevisionEdge[] | null
 * }} Revision
 *
 * `edges`: las relaciones como quedaron en ese guardado (`null` en lo guardado antes de la
 * migración 0073).
 *
 * @typedef {{ kind: string, to: number, position: number, data: Record<string, unknown> | null, slug: string, key: string | null }} RevisionEdge
 */

/**
 * El historial de un objeto, de la versión más nueva a la más vieja. Solo para el panel (admins):
 * quien llama ya verificó el acceso.
 *
 * @param {D1Database} db
 * @param {number} objectId
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<Revision[]>}
 */
export async function listRevisions(db, objectId, { limit = 50 } = {}) {
	const { results } = await db
		.prepare(
			`SELECT ${REVISION_COLUMNS}
			FROM object_revisions WHERE object_id = ?1 ORDER BY version DESC LIMIT ?2`
		)
		.bind(objectId, Math.min(Math.max(1, limit), 500))
		.all();
	return results.map(rowToRevision);
}

/**
 * Una versión del historial de un objeto, o `null` si no está.
 *
 * @param {D1Database} db
 * @param {number} objectId
 * @param {number} version
 * @returns {Promise<Revision | null>}
 */
export async function getRevision(db, objectId, version) {
	const row = await db
		.prepare(
			`SELECT ${REVISION_COLUMNS} FROM object_revisions WHERE object_id = ?1 AND version = ?2`
		)
		.bind(objectId, version)
		.first();
	return row ? rowToRevision(row) : null;
}

const REVISION_COLUMNS = `version, slug, title, data, visibility, deleted_at, saved_at, saved_by,
	source, confirmed_by, edges`;

/** @param {unknown} raw @returns {RevisionEdge[] | null} */
function parseEdges(raw) {
	if (raw == null) return null;
	try {
		const list = JSON.parse(String(raw));
		if (!Array.isArray(list)) return null;
		return list
			.filter((e) => e && typeof e === 'object' && typeof e.kind === 'string')
			.map((e) => ({
				kind: String(e.kind),
				to: Number(e.to),
				position: Number(e.position) || 0,
				data: e.data && typeof e.data === 'object' && !Array.isArray(e.data) ? e.data : null,
				slug: String(e.slug ?? ''),
				key: typeof e.key === 'string' ? e.key : null
			}));
	} catch {
		return null;
	}
}

/**
 * @param {Record<string, unknown>} r
 * @returns {Revision}
 */
function rowToRevision(r) {
	let data = {};
	try {
		data = JSON.parse(String(r.data));
	} catch {
		data = {};
	}
	return {
		version: Number(r.version),
		slug: String(r.slug),
		title: String(r.title),
		data: /** @type {Record<string, unknown>} */ (data),
		visibility: String(r.visibility),
		deleted: r.deleted_at != null,
		savedAt: Number(r.saved_at),
		savedBy: String(r.saved_by),
		source: String(r.source),
		confirmedBy: r.confirmed_by == null ? null : String(r.confirmed_by),
		edges: parseEdges(r.edges)
	};
}
