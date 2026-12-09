/**
 * Un acomodo de fuerzas chico para el grafo de los objetos (prototipo `grafo_objetos`): los nodos
 * se repelen, los edges tiran como resortes y todo tiende al centro. Sin dependencias y sin azar
 * (arranca en espiral), así el mismo grafo da siempre el mismo dibujo. O(n²) por paso: alcanza para
 * unos cientos de nodos.
 */

/**
 * @param {number} n cuántos nodos
 * @param {[number, number][]} links pares de índices
 * @param {{ iterations?: number }} [opts]
 * @returns {{ x: number, y: number }[]} posiciones, centradas en 0,0
 */
export function forceLayout(n, links, { iterations = 300 } = {}) {
	const golden = Math.PI * (3 - Math.sqrt(5));
	const pos = Array.from({ length: n }, (_, i) => {
		const r = 10 * Math.sqrt(i + 0.5);
		return { x: r * Math.cos(i * golden), y: r * Math.sin(i * golden) };
	});
	const REPEL = 900;
	const SPRING = 0.05;
	const LENGTH = 40;
	const GRAVITY = 0.01;
	for (let it = 0; it < iterations; it++) {
		const cool = 1 - it / iterations;
		const dx = new Float64Array(n);
		const dy = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			for (let j = i + 1; j < n; j++) {
				let ex = pos[i].x - pos[j].x;
				let ey = pos[i].y - pos[j].y;
				let d2 = ex * ex + ey * ey;
				if (d2 < 0.01) {
					ex = 0.1 * ((i % 3) - 1) || 0.1;
					ey = 0.1;
					d2 = 0.02;
				}
				const f = REPEL / d2;
				const d = Math.sqrt(d2);
				dx[i] += (ex / d) * f;
				dy[i] += (ey / d) * f;
				dx[j] -= (ex / d) * f;
				dy[j] -= (ey / d) * f;
			}
		}
		for (const [a, b] of links) {
			const ex = pos[b].x - pos[a].x;
			const ey = pos[b].y - pos[a].y;
			const d = Math.sqrt(ex * ex + ey * ey) || 0.1;
			const f = SPRING * (d - LENGTH);
			dx[a] += (ex / d) * f;
			dy[a] += (ey / d) * f;
			dx[b] -= (ex / d) * f;
			dy[b] -= (ey / d) * f;
		}
		for (let i = 0; i < n; i++) {
			dx[i] -= pos[i].x * GRAVITY;
			dy[i] -= pos[i].y * GRAVITY;
			const m = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]);
			const max = 10 * cool + 0.5;
			const k = m > max ? max / m : 1;
			pos[i].x += dx[i] * k;
			pos[i].y += dy[i] * k;
		}
	}
	return pos;
}

/**
 * La caja que contiene todo, con margen, para el `viewBox` del SVG.
 * @param {{ x: number, y: number }[]} pos
 * @param {number} [pad]
 */
export function boundsOf(pos, pad = 30) {
	if (!pos.length) return { x: -100, y: -100, w: 200, h: 200 };
	const xs = pos.map((p) => p.x);
	const ys = pos.map((p) => p.y);
	const x = Math.min(...xs) - pad;
	const y = Math.min(...ys) - pad;
	return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
}

/**
 * El acomodo de solo los nodos que tienen algún link en `links` (los de las relaciones prendidas):
 * el resto queda en `null` y no se dibuja.
 *
 * @param {number} n cuántos nodos hay en total
 * @param {[number, number, ...unknown[]][]} links
 * @returns {({ x: number, y: number } | null)[]}
 */
export function subLayout(n, links) {
	const used = [...new Set(links.flatMap(([a, b]) => [a, b]))].sort((x, y) => x - y);
	const local = new Map(used.map((old, i) => [old, i]));
	const pos = forceLayout(
		used.length,
		links.map(([a, b]) => [
			/** @type {number} */ (local.get(a)),
			/** @type {number} */ (local.get(b))
		])
	);
	/** @type {({ x: number, y: number } | null)[]} */
	const out = Array.from({ length: n }, () => null);
	used.forEach((old, i) => (out[old] = pos[i]));
	return out;
}
