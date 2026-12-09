/**
 * El grafo de los objetos (prototipo, interruptor `grafo_objetos`; plan `grafo-objetos`): eventos,
 * material, perfiles y entradas de la Kinkipedia unidos por las relaciones que ya son edges: lo que
 * enlaza su texto (`enlaza`, los de «Lo que enlaza acá»), quién organiza o participa (`persona`),
 * dónde es (`lugar`), partes y subtemas (`parte`, `hijo_de`), temas relacionados
 * (`relacionada_con`) y etiquetas (`etiqueta`). Cada relación con su casilla
 * (src/lib/utils/grafoRelaciones.js).
 *
 * Quién ve qué: igual que «Lo que enlaza acá» (./loQueEnlaza.js, docs/enlaces.md), para todas las
 * relaciones: un edge sale solo si quien mira ve las dos puntas (`visibleWhere`,
 * `partVisibleWhere`, perfiles aprobados y no ocultos) y ninguna es «no listada» (salvo para
 * admins). Sin edges, un objeto no aparece.
 */
import { isAdminViewer, partVisibleWhere, visibleWhere } from '$lib/server/objects/visibility.js';
import { shownProfileSql } from '$lib/server/amigues/profiles.js';
import { GRAPH_RELATIONS } from '$lib/utils/grafoRelaciones.js';
import { pathOf } from './loQueEnlaza.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('$lib/server/objects/visibility.js').Viewer} Viewer */

/** Como mucho esto de edges por relación (el dibujo no da para más). */
export const GRAPH_MAX_EDGES = 2000;

/**
 * @typedef {{ id: string, type: string, title: string, path: string }} GraphNode
 * @typedef {[number, number, string]} GraphLink dos índices de `nodes` y el `id` de la relación
 * @typedef {{ nodes: GraphNode[], links: GraphLink[] }} Graph
 */

/**
 * @param {string} a alias de `objects`
 * @param {Viewer} viewer
 */
function endWhere(a, viewer) {
	const v = visibleWhere(viewer, a);
	const part = partVisibleWhere(viewer, a);
	const unlisted = isAdminViewer(viewer)
		? ''
		: `AND coalesce(json_extract(${a}.data, '$.unlisted'), 0) NOT IN (1, 'true')`;
	return {
		sql: `${v.sql} AND ${part.sql} AND (${a}.type != 'perfil' OR ${shownProfileSql(a)}) ${unlisted}`,
		params: [...v.params, ...part.params]
	};
}

/** @param {string} a */
const cols = (a) => `${a}.id AS ${a}_id, ${a}.type AS ${a}_type, ${a}.slug AS ${a}_slug,
	${a}.title AS ${a}_title,
	CASE WHEN ${a}.type = 'etiqueta' THEN json_extract(${a}.data, '$.key') END AS ${a}_key,
	(SELECT coalesce(cs.legacy_slug, ps.legacy_slug) FROM objects x
		LEFT JOIN content_sources cs ON cs.object_id = x.id
		LEFT JOIN profile_sources ps ON x.type = 'perfil' AND ps.profile_id = x.id
		WHERE x.id = ${a}.id LIMIT 1) AS ${a}_legacy`;

/**
 * Los edges de las relaciones del grafo que quien mira puede ver, como nodos y links. Una consulta
 * por relación (en un solo viaje), cada una con su tope: así las miles de etiquetas no se comen el
 * lugar de las demás.
 *
 * @param {D1Database} db
 * @param {Viewer} viewer
 * @returns {Promise<Graph>}
 */
export async function graphFor(db, viewer) {
	const s = endWhere('s', viewer);
	const t = endWhere('t', viewer);
	const statements = GRAPH_RELATIONS.map((rel) =>
		db
			.prepare(
				`SELECT ${cols('s')}, ${cols('t')}
				FROM edges e
				JOIN objects s ON s.id = e.from_id
				JOIN objects t ON t.id = e.to_id
				WHERE e.kind IN (${rel.kinds.map(() => '?').join(', ')}) AND e.from_id != e.to_id
					AND s.type IN ('evento', 'material', 'perfil', 'etiqueta')
					AND t.type IN ('evento', 'material', 'perfil', 'etiqueta')
					AND ${s.sql} AND ${t.sql}
				LIMIT ${GRAPH_MAX_EDGES}`
			)
			.bind(...rel.kinds, ...s.params, ...t.params)
	);
	const results = await db.batch(statements);
	return buildGraph(
		results.flatMap((r, i) =>
			(r.results ?? []).map((row) => ({
				.../** @type {Record<string, unknown>} */ (row),
				rel: GRAPH_RELATIONS[i].id
			}))
		)
	);
}

/**
 * Filas (`s_*`, `t_*`, `rel`) → nodos sin repetir y links sin repetir (sin dirección; el mismo par
 * puede ir una vez por relación).
 * @param {Record<string, unknown>[]} rows
 * @returns {Graph}
 */
export function buildGraph(rows) {
	/** @type {GraphNode[]} */
	const nodes = [];
	/** @type {Map<string, number>} */
	const index = new Map();
	/** @param {Record<string, unknown>} r @param {'s' | 't'} a */
	const nodeOf = (r, a) => {
		const id = String(r[`${a}_id`]);
		const known = index.get(id);
		if (known !== undefined) return known;
		const path = pathOf({
			type: r[`${a}_type`],
			slug: r[`${a}_slug`],
			legacy: r[`${a}_legacy`],
			key: r[`${a}_key`]
		});
		if (!path) return -1;
		index.set(id, nodes.length);
		nodes.push({ id, type: String(r[`${a}_type`]), title: String(r[`${a}_title`] ?? ''), path });
		return nodes.length - 1;
	};
	/** @type {GraphLink[]} */
	const links = [];
	const seen = new Set();
	for (const r of rows) {
		const a = nodeOf(r, 's');
		const b = nodeOf(r, 't');
		if (a < 0 || b < 0 || a === b) continue;
		const rel = String(r.rel ?? 'enlaza');
		const k = a < b ? `${a}-${b}-${rel}` : `${b}-${a}-${rel}`;
		if (seen.has(k)) continue;
		seen.add(k);
		links.push([a, b, rel]);
	}
	// Fuera los que quedaron sin edges (su otra punta no tiene página pública).
	const used = [...new Set(links.flatMap(([a, b]) => [a, b]))].sort((x, y) => x - y);
	const remap = new Map(used.map((old, i) => [old, i]));
	return {
		nodes: used.map((i) => nodes[i]),
		links: links.map(([a, b, rel]) => [
			/** @type {number} */ (remap.get(a)),
			/** @type {number} */ (remap.get(b)),
			rel
		])
	};
}
