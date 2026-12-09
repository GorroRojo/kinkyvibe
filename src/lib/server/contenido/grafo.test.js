import { describe, expect, it } from 'vitest';
import { GRAPH_RELATIONS } from '$lib/utils/grafoRelaciones.js';
import { buildGraph, graphFor } from './grafo.js';

/** @type {import('$lib/server/objects/visibility.js').Viewer} */
const ANON = { role: 'anon' };

/** @param {string} s @param {string} t */
const row = (s, t, sType = 'evento', tType = 'perfil', rel = 'enlaza') => ({
	s_id: s,
	s_type: sType,
	s_slug: s,
	s_title: s.toUpperCase(),
	s_key: sType === 'etiqueta' ? s : null,
	s_legacy: null,
	t_id: t,
	t_type: tType,
	t_slug: t,
	t_title: t.toUpperCase(),
	t_key: tType === 'etiqueta' ? t : null,
	t_legacy: null,
	rel
});

describe('buildGraph', () => {
	it('nodos sin repetir, edges sin dirección ni repetidos', () => {
		const g = buildGraph([row('a', 'b'), row('b', 'a', 'perfil', 'evento'), row('a', 'c')]);
		expect(g.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
		expect(g.links).toEqual([
			[0, 1, 'enlaza'],
			[0, 2, 'enlaza']
		]);
		expect(g.nodes[0]).toEqual({ id: 'a', type: 'evento', title: 'A', path: '/calendario/a' });
		expect(g.nodes[1].path).toBe('/amigues/b');
	});

	it('el mismo par va una vez por relación', () => {
		const g = buildGraph([
			row('a', 'b'),
			row('a', 'b', 'evento', 'perfil', 'persona'),
			row('a', 'b', 'evento', 'perfil', 'persona')
		]);
		expect(g.links).toEqual([
			[0, 1, 'enlaza'],
			[0, 1, 'persona']
		]);
	});

	it('un objeto sin página pública no entra', () => {
		const g = buildGraph([row('a', 'x', 'evento', 'lugar')]);
		expect(g).toEqual({ nodes: [], links: [] });
	});
});

describe('graphFor', () => {
	/** Una base de mentira: guarda cada consulta con sus valores y contesta `answers` en orden. */
	const fakeDb = (/** @type {Record<string, unknown>[][]} */ answers) => {
		/** @type {{ sql: string, params: unknown[] }[]} */
		const calls = [];
		const db = {
			prepare: (/** @type {string} */ sql) => ({
				bind: (/** @type {unknown[]} */ ...params) => {
					const call = { sql, params };
					calls.push(call);
					return call;
				}
			}),
			batch: async (/** @type {unknown[]} */ stmts) =>
				stmts.map((_, i) => ({ results: answers[i] ?? [] }))
		};
		return { db: /** @type {any} */ (db), calls };
	};

	it('una consulta por relación, cada una con sus kinds, las dos puntas filtradas y su tope', async () => {
		const { db, calls } = fakeDb([]);
		await graphFor(db, ANON);
		expect(calls).toHaveLength(GRAPH_RELATIONS.length);
		GRAPH_RELATIONS.forEach((rel, i) => {
			expect(calls[i].params.slice(0, rel.kinds.length)).toEqual(rel.kinds);
			expect(calls[i].sql).toContain(`e.kind IN (${rel.kinds.map(() => '?').join(', ')})`);
			expect(calls[i].sql).toContain('LIMIT 2000');
			// Las reglas de quien mira, para las dos puntas (como «Lo que enlaza acá»).
			expect(calls[i].sql).toContain(`json_extract(s.data, '$.unlisted')`);
			expect(calls[i].sql).toContain(`json_extract(t.data, '$.unlisted')`);
			expect(calls[i].sql).toContain('shown_pa.profile_id = s.id');
			expect(calls[i].sql).toContain('shown_pa.profile_id = t.id');
		});
		expect(GRAPH_RELATIONS.flatMap((r) => r.kinds)).toEqual([
			'enlaza',
			'persona',
			'lugar',
			'parte',
			'hijo_de',
			'relacionada_con',
			'etiqueta'
		]);
	});

	it('cada link lleva la relación de su consulta', async () => {
		const answers = GRAPH_RELATIONS.map(() => /** @type {Record<string, unknown>[]} */ ([]));
		const at = (/** @type {string} */ id) => GRAPH_RELATIONS.findIndex((r) => r.id === id);
		answers[at('lugar')] = [row('fiesta', 'sotano')];
		answers[at('relacionada')] = [row('soga', 'nudos', 'etiqueta', 'etiqueta')];
		const { db } = fakeDb(answers);
		const g = await graphFor(db, ANON);
		expect(g.links.map((l) => l[2])).toEqual(['lugar', 'relacionada']);
		expect(g.nodes.map((n) => n.path)).toContain('/amigues/sotano');
	});
});
