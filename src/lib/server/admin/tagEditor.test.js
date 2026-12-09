import { describe, it, expect } from 'vitest';
import {
	commitTagEdit,
	previewOf,
	readPostFiles,
	tagCommitMessage,
	touchesPosts
} from './tagEditor.js';
import { describeOp, postRenamePairs, renameTagsInPosts } from '$lib/utils/tagConfig.js';

function fakeClient() {
	/** @type {any[]} */
	const commits = [];
	/** @type {string[]} */
	const dirReads = [];
	const client = {
		commits,
		dirReads,
		/** @param {string} token @param {any[]} ops */
		plan: async (token, ops) => ({
			files: renameTagsInPosts(
				touchesPosts(ops) ? await readPostFiles(/** @type {any} */ (client), token) : [],
				postRenamePairs(ops)
			),
			summary: ops.map(describeOp)
		}),
		/** @param {string} _t @param {string} dir */
		getDirTexts: async (_t, dir) => {
			dirReads.push(dir);
			if (dir.endsWith('/material'))
				return [
					{ path: `${dir}/a.md`, sha: 'sa', text: '---\ntags:\n  - bondage\n---\n' },
					{ path: `${dir}/_post_template.md`, sha: 'st', text: '---\ntags:\n  - bondage\n---\n' },
					{ path: `${dir}/b.md`, sha: 'sb', text: '---\ntags:\n  - otra\n---\n' }
				];
			return [];
		},
		/** @param {string} _t @param {any} opts */
		commitFiles: async (_t, opts) => {
			commits.push(opts);
			return { sha: 'c', url: 'https://example.com/c' };
		}
	};
	return client;
}

describe('readPostFiles / commitTagEdit', () => {
	it('reads posts only for rename/merge, skips templates, commits once with shas', async () => {
		const client = fakeClient();
		const move = await client.plan('t', [{ type: 'create', id: 'x', parent: 'root' }]);
		expect(client.dirReads).toEqual([]);
		expect(move.files).toEqual([]);
		expect(touchesPosts([{ type: 'merge', from: 'a', into: 'b' }])).toBe(true);

		const plan = await client.plan('t', [{ type: 'rename', from: 'bondage', to: 'cuerdas' }]);
		expect(client.dirReads).toHaveLength(4);
		expect(plan.files.map((f) => f.path)).toEqual(['src/lib/posts/material/a.md']);
		await commitTagEdit(/** @type {any} */ (client), 't', plan, 'gorrite');
		const c = client.commits[0];
		expect(c.files).toHaveLength(1);
		expect(c.files[0].content).toBe('---\ntags:\n  - cuerdas\n---\n');
		expect(c.unchanged).toEqual([{ path: 'src/lib/posts/material/a.md', sha: 'sa' }]);
		expect(c.message.split('\n')[0]).toBe(
			'[admin] gorrite: etiquetas: Renombrar «bondage» a «cuerdas» (el nombre viejo queda como alias)'
		);
	});
	it('refuses a plan that changes nothing', async () => {
		await expect(
			commitTagEdit(/** @type {any} */ (fakeClient()), 't', { files: [], summary: [] }, 'x')
		).rejects.toThrow(/ningún archivo/);
	});
});

describe('previewOf / tagCommitMessage', () => {
	it('summarizes diffs per file', async () => {
		const plan = await fakeClient().plan('t', [{ type: 'rename', from: 'bondage', to: 'cuerdas' }]);
		const p = previewOf(plan);
		expect(p.total).toBe(1);
		expect(p.files[0]).toMatchObject({
			path: 'src/lib/posts/material/a.md',
			added: 1,
			removed: 1,
			more: 0
		});
		expect(previewOf(plan, { maxFiles: 0 }).files).toHaveLength(0);
	});
	it('lists every operation', () => {
		expect(tagCommitMessage('x', ['A', 'B'], 3)).toBe(
			'[admin] x: etiquetas: A (+1)\n\n- A\n- B\n\n3 archivo(s).'
		);
	});
});
