import { describe, expect, it } from 'vitest';
import { compare, findViolations, serialize } from './design-tokens-ratchet.js';

describe('findViolations', () => {
	it('only looks inside <style> in a .svelte file, with the real line numbers', () => {
		const text = [
			'<script>const c = "#fff";</script>',
			'<p style="color: #000">hola</p>',
			'<style>',
			'\t.a { color: #ff00aa; gap: 0.4rem; }',
			'</style>'
		].join('\n');
		expect(findViolations('src/X.svelte', text)).toEqual([
			{ line: 4, kind: 'color', value: '#ff00aa' },
			{ line: 4, kind: 'size', value: 'gap: 0.4rem' }
		]);
	});

	it('counts rgb/hsl and px/rem in padding and font-size, not tokens, 0 or other properties', () => {
		const css = [
			'.a { background: rgba(0, 0, 0, 0.1); color: hsl(10 20% 30%); }',
			'.b { padding: var(--space-s) 12px; font-size: 0.9rem; }',
			'.c { padding: 0; gap: var(--space-xs); width: 12rem; border: 1px solid var(--line); }',
			'.d { color: color-mix(in srgb, var(--ink) 60%, transparent); }'
		].join('\n');
		expect(findViolations('src/a.scss', css).map((v) => `${v.line} ${v.value}`)).toEqual([
			'1 rgba(',
			'1 hsl(',
			'2 padding: 12px',
			'2 font-size: 0.9rem'
		]);
	});

	it('ignores comments and lines marked token-ok', () => {
		const css = [
			'/* #fff in a comment */',
			'// gap: 3px',
			'.a { color: #123456; } /* token-ok: color del evento */',
			'.b { color: #654321; }'
		].join('\n');
		expect(findViolations('src/a.scss', css)).toEqual([
			{ line: 4, kind: 'color', value: '#654321' }
		]);
	});

	it('lets the token files define colors, but not other files', () => {
		const css = ':root {\n\t--pink: #ff66aa;\n}\n.a { color: #ff66aa; }';
		expect(findViolations('src/lib/styles/style.scss', css)).toHaveLength(1);
		expect(findViolations('src/lib/components/X.scss', css)).toHaveLength(2);
	});
});

describe('compare', () => {
	const baseline = { 'a.svelte': { colors: 2, sizes: 1 } };

	it('fails when a file goes up, including a new file', () => {
		expect(compare({ 'a.svelte': { colors: 3, sizes: 1 } }, baseline).ok).toBe(false);
		const res = compare({ ...baseline, 'b.svelte': { colors: 0, sizes: 1 } }, baseline);
		expect(res.ok).toBe(false);
		expect(res.above).toEqual(['b.svelte: 1 loose sizes (baseline 0)']);
	});

	it('passes and reports what went down', () => {
		const res = compare({}, baseline);
		expect(res.ok).toBe(true);
		expect(res.below).toHaveLength(2);
	});
});

describe('serialize', () => {
	it('sorts files and drops the clean ones', () => {
		const out = serialize({
			'b.svelte': { colors: 1, sizes: 0 },
			'a.svelte': { colors: 0, sizes: 0 }
		});
		expect(JSON.parse(out)).toEqual({ 'b.svelte': { colors: 1, sizes: 0 } });
	});
});
