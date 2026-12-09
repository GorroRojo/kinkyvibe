import { describe, expect, it } from 'vitest';
import { boundsOf, forceLayout } from './grafoLayout.js';

const dist = (/** @type {{x:number,y:number}} */ a, /** @type {{x:number,y:number}} */ b) =>
	Math.hypot(a.x - b.x, a.y - b.y);

describe('forceLayout', () => {
	it('siempre da lo mismo y deja juntos a los unidos', () => {
		const links = /** @type {[number, number][]} */ ([
			[0, 1],
			[2, 3]
		]);
		const a = forceLayout(4, links);
		expect(forceLayout(4, links)).toEqual(a);
		const [x, y] = forceLayout(2, [[0, 1]]);
		const [u, v] = forceLayout(2, []);
		expect(dist(x, y)).toBeLessThan(dist(u, v));
		for (const p of a) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
	});

	it('sin nodos, nada; la caja tiene margen', () => {
		expect(forceLayout(0, [])).toEqual([]);
		expect(boundsOf([{ x: 0, y: 0 }], 10)).toEqual({ x: -10, y: -10, w: 20, h: 20 });
	});
});
