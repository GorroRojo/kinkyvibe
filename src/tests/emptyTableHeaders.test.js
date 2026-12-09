// Guard for axe `empty-table-header` (a11y audit 2026-12, B9): every <th> has a name. A column
// of buttons with no visible title gets one for screen readers:
// `<th><span class="visually-hidden">Acciones</span></th>`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string} dir @returns {string[]} */
function svelteFiles(dir) {
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) return e.name === 'node_modules' ? [] : svelteFiles(p);
		return e.name.endsWith('.svelte') ? [p] : [];
	});
}

/** A <th> with nothing but whitespace (or Svelte's `>` line-wrapping) inside. */
const EMPTY_TH = /<th\b[^>]*>\s*<\/th\s*>|<th\b[^>]*\/>/g;

describe('table headers', () => {
	it('no <th> is empty', () => {
		const offenders = svelteFiles(SRC).flatMap((file) =>
			[...fs.readFileSync(file, 'utf8').matchAll(EMPTY_TH)].map(
				(m) => `${path.relative(SRC, file)}: ${m[0]}`
			)
		);
		expect(offenders).toEqual([]);
	});

	it('the pattern catches an empty header', () => {
		expect('<tr><th>Estado</th><th></th></tr>'.match(EMPTY_TH)).toHaveLength(1);
		expect('<th class="r">\n\t</th>'.match(EMPTY_TH)).toHaveLength(1);
		expect('<th><span class="visually-hidden">Acciones</span></th>'.match(EMPTY_TH)).toBeNull();
	});
});
