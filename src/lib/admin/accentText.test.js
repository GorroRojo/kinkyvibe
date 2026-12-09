/**
 * `--accent-dark` es un fondo (el rosa oscuro de un botón apretado o con el mouse encima); en el
 * tema oscuro del panel es rosa con negro, y como color de texto sobre el fondo del panel daba
 * 2,6:1 (las fechas de la lista de eventos, «Elegir archivo»). El texto rosa va con
 * `--accent-text`, que tiene su valor para cada tema (panel.scss). Auditoría de accesibilidad de
 * diciembre, B6; WCAG 1.4.3.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = new URL('../../', import.meta.url).pathname;
/** @returns {string[]} los .svelte y .scss de src/ */
function files(/** @type {string} */ dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.isDirectory()
			? files(join(dir, e.name))
			: /\.(svelte|scss)$/.test(e.name)
				? [join(dir, e.name)]
				: []
	);
}

describe('--accent-dark no es un color de texto', () => {
	it('ninguna regla usa `color: var(--accent-dark…)`', () => {
		const uses = files(root).flatMap((file) =>
			readFileSync(file, 'utf8')
				.split('\n')
				.map((line, i) => ({ line, at: `${file.slice(root.length)}:${i + 1}` }))
				.filter(({ line }) => /^\s*color:\s*var\(--accent-dark\b/.test(line))
				.map(({ at }) => at)
		);
		expect(uses).toEqual([]);
	});
});
