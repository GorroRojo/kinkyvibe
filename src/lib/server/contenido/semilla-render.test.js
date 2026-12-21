// Regression guard for the Markdown extensions of docs/enlaces.md (`enlaces-markdown`): every body
// in the public seed (src/lib/server/semilla/) renders exactly as before, through both paths
// (`libre` and the short sanitized list). The snapshot keeps a short hash per body; if a change
// is meant to alter how some old body renders, update it with `npx vitest run -u <this file>` and
// say which bodies changed (and why) in the PR. (Here `-u` can hang: deleting the snapshot file
// and running the test again rewrites it too.)
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { renderContentBody } from './render.js';
import wiki from '$lib/server/semilla/wiki.json';
import calendario from '$lib/server/semilla/calendario.json';
import material from '$lib/server/semilla/material.json';
import amigues from '$lib/server/semilla/amigues.json';

/** The body of a seed file: its text without the frontmatter. @param {string} raw */
function bodyOf(raw) {
	if (!raw.startsWith('---\n')) return raw;
	const end = raw.indexOf('\n---\n', 4);
	return end < 0 ? raw : raw.slice(end + 5);
}

/** @param {string} s */
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

/** @type {[string, 'calendario' | 'material' | 'wiki', { raw: string, name?: string, legacySlug?: string }[]][]} */
const SETS = [
	['wiki', 'wiki', wiki],
	['calendario', 'calendario', calendario],
	['material', 'material', material],
	['amigues', 'material', amigues]
];

describe('the seed bodies render as before', () => {
	for (const [name, category, files] of SETS) {
		it(name, { timeout: 120_000 }, async () => {
			/** @type {Record<string, string>} */
			const out = {};
			for (const file of files) {
				const id = String(file.legacySlug ?? file.name);
				const body = bodyOf(file.raw);
				for (const body_html of ['libre', 'corta']) {
					const { html, css } = await renderContentBody({ body, body_html }, category, id);
					out[`${id} ${body_html}`] = hash(html + '\n/*css*/\n' + css);
				}
			}
			await expect(JSON.stringify(out, null, '\t') + '\n').toMatchFileSnapshot(
				`./__snapshots__/semilla-render.${name}.json`
			);
		});
	}
});
