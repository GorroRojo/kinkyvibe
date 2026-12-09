import { describe, expect, it } from 'vitest';
import { buildGraph } from './grafo.js';

/** @param {string} s @param {string} t */
const row = (s, t, sType = 'evento', tType = 'perfil') => ({
	s_id: s,
	s_type: sType,
	s_slug: s,
	s_title: s.toUpperCase(),
	s_key: null,
	s_legacy: null,
	t_id: t,
	t_type: tType,
	t_slug: t,
	t_title: t.toUpperCase(),
	t_key: tType === 'etiqueta' ? t : null,
	t_legacy: null
});

describe('buildGraph', () => {
	it('nodos sin repetir, edges sin dirección ni repetidos', () => {
		const g = buildGraph([row('a', 'b'), row('b', 'a', 'perfil', 'evento'), row('a', 'c')]);
		expect(g.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
		expect(g.links).toEqual([
			[0, 1],
			[0, 2]
		]);
		expect(g.nodes[0]).toEqual({ id: 'a', type: 'evento', title: 'A', path: '/calendario/a' });
		expect(g.nodes[1].path).toBe('/amigues/b');
	});

	it('un objeto sin página pública no entra', () => {
		const g = buildGraph([row('a', 'x', 'evento', 'lugar')]);
		expect(g).toEqual({ nodes: [], links: [] });
	});
});
