#!/usr/bin/env node
// Design-token ratchet (docs/estilo.md, «Lo que no se rompe»): counts loose colors and loose
// sizes in the styles of every file and fails if any file has MORE than its number in
// scripts/design-tokens-baseline.json (a file that isn't there has 0). Same idea as
// scripts/svelte-check-ratchet.js: the existing code had many, so the numbers only go down.
//
//   node scripts/design-tokens-ratchet.js            check (CI)
//   node scripts/design-tokens-ratchet.js --list     print every loose value, file:line
//   node scripts/design-tokens-ratchet.js --update   write the lower counts (never raises one)
//
// What counts (inside `<style>` in .svelte, and in .scss/.css under src/):
// - color: a hex literal (`#fff`) or `rgb()`/`rgba()`/`hsl()`/`hsla()`. Use a token (`var(--…)`,
//   `color-mix()` of tokens). Token definitions (`--name: #…`) only in the token files below.
// - size: a px/rem number in `font-size`, `gap` (and row/column) or `padding*`. Use `--text-*`
//   and `--space-*`. `0`, `var()` and `calc()` of tokens are fine.
// A line can opt out with a `/* token-ok: reason */` comment (for real exceptions, like the
// print agenda or a color that comes from the data). Don't use it to get green.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const BASELINE_FILE = fileURLToPath(
	new URL('./design-tokens-baseline.json', import.meta.url)
);

/** Files where `--token: <color>` defines the palette (light and dark). */
export const TOKEN_FILES = ['src/lib/styles/style.scss', 'src/lib/admin/panel.scss'];

const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/g;
const SIZE_PROP =
	/(?:^|[;{\s])(font-size|gap|row-gap|column-gap|padding(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?)\s*:\s*([^;}]*)/g;
const LENGTH = /(?<![\w.-])(\d*\.?\d+)(px|rem)\b/g;

/**
 * The CSS of a file, with the same line numbers: outside `<style>` (in .svelte) and comments are
 * blanked out, keeping the newlines.
 * @param {string} file
 * @param {string} text
 */
export function cssOf(file, text) {
	const blank = (/** @type {string} */ s) => s.replace(/[^\n]/g, ' ');
	let css = text;
	if (file.endsWith('.svelte')) {
		css = '';
		let last = 0;
		for (const m of text.matchAll(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g)) {
			const start = /** @type {number} */ (m.index) + m[1].length;
			css += blank(text.slice(last, start)) + m[2];
			last = start + m[2].length;
		}
		css += blank(text.slice(last));
	}
	// Comments out, except the opt-out marker (kept as a word on its line).
	css = css.replace(/\/\*[\s\S]*?\*\//g, (c) =>
		/token-ok/.test(c) ? c.replace(/[^\n]/g, ' ').replace(/^ {8}/, 'token-ok') : blank(c)
	);
	css = css.replace(/(^|[^:])\/\/[^\n]*/g, (c, pre) => pre + blank(c.slice(pre.length)));
	return css;
}

/**
 * @param {string} file repo-relative path
 * @param {string} text file contents
 * @returns {{ line: number, kind: 'color' | 'size', value: string }[]}
 */
export function findViolations(file, text) {
	/** @type {{ line: number, kind: 'color' | 'size', value: string }[]} */
	const out = [];
	const tokenFile = TOKEN_FILES.includes(file);
	cssOf(file, text)
		.split('\n')
		.forEach((line, i) => {
			if (/token-ok/.test(line)) return;
			if (!(tokenFile && /^\s*--[\w-]+\s*:/.test(line))) {
				for (const m of line.matchAll(COLOR)) out.push({ line: i + 1, kind: 'color', value: m[0] });
			}
			for (const p of line.matchAll(SIZE_PROP)) {
				const value = p[2].replace(/var\([^()]*\)/g, '');
				for (const l of value.matchAll(LENGTH)) {
					if (Number(l[1]) !== 0)
						out.push({ line: i + 1, kind: 'size', value: `${p[1]}: ${l[0]}` });
				}
			}
		});
	return out;
}

/** @param {{ kind: string }[]} list */
export function countOf(list) {
	return {
		colors: list.filter((v) => v.kind === 'color').length,
		sizes: list.filter((v) => v.kind === 'size').length
	};
}

/**
 * @typedef {Record<string, { colors: number, sizes: number }>} Counts
 * @param {Counts} current
 * @param {Counts} baseline
 * @returns {{ ok: boolean, above: string[], below: string[] }}
 */
export function compare(current, baseline) {
	const above = [];
	const below = [];
	for (const file of new Set([...Object.keys(current), ...Object.keys(baseline)])) {
		for (const kind of /** @type {const} */ (['colors', 'sizes'])) {
			const now = current[file]?.[kind] ?? 0;
			const was = baseline[file]?.[kind] ?? 0;
			if (now > was) above.push(`${file}: ${now} loose ${kind} (baseline ${was})`);
			else if (now < was) below.push(`${file}: ${now} loose ${kind} (baseline ${was})`);
		}
	}
	return { ok: above.length === 0, above, below };
}

/** @param {Counts} counts */
export function serialize(counts) {
	/** @type {Counts} */
	const sorted = {};
	for (const f of Object.keys(counts).sort()) {
		if (counts[f].colors || counts[f].sizes) sorted[f] = counts[f];
	}
	return JSON.stringify(sorted, null, '\t') + '\n';
}

function main() {
	const args = process.argv.slice(2);
	const files = execFileSync(
		'git',
		['ls-files', 'src/**/*.svelte', 'src/**/*.scss', 'src/**/*.css'],
		{
			encoding: 'utf8'
		}
	)
		.split('\n')
		.filter(Boolean);
	/** @type {Counts} */
	const current = {};
	for (const file of files) {
		const list = findViolations(file, readFileSync(file, 'utf8'));
		if (args.includes('--list')) {
			for (const v of list) console.log(`${file}:${v.line}  ${v.kind}  ${v.value}`);
		}
		if (list.length) current[file] = countOf(list);
	}
	/** @type {Counts} */
	const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
	const { ok, above, below } = compare(current, baseline);
	const total = (/** @type {Counts} */ c) =>
		Object.values(c).reduce((n, v) => n + v.colors + v.sizes, 0);

	if (args.includes('--update')) {
		if (!ok) {
			console.error(above.join('\n'));
			console.error('Some files went up: fix those first; the baseline is never raised.');
			process.exit(1);
		}
		writeFileSync(BASELINE_FILE, serialize(current));
		console.log(`Baseline updated: ${total(current)} loose values (was ${total(baseline)}).`);
		return;
	}
	if (!ok) {
		console.error(above.join('\n'));
		console.error(
			'\nLoose colors or sizes went up. Use the tokens of docs/estilo.md (`--text-*`, ' +
				'`--space-*`, the color tokens); `node scripts/design-tokens-ratchet.js --list` shows ' +
				'each one. Never raise scripts/design-tokens-baseline.json to get green.'
		);
		process.exit(1);
	}
	if (below.length) {
		console.log(below.join('\n'));
		console.log(
			'\nNice! Some went down: run `node scripts/design-tokens-ratchet.js --update` and ' +
				'commit the baseline in this PR.'
		);
	}
	console.log(`Design tokens: ${total(current)} loose values, none above the baseline.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
