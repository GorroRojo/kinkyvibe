import { describe, it, expect } from 'vitest';
import seedTagList from '../server/semilla/etiquetas.json';
import {
	addTagToPost,
	analyzeTags,
	applyTagOps,
	describeOp,
	lineDiff,
	readOps,
	isAssetFileName,
	isTagImage,
	renameWikiLinks,
	replaceTagInPost,
	validateTagName
} from './tagConfig.js';

const SRC = `export const hardcodedTags = [
	{ id: 'root', children: ['BDSM', 'prácticas', 'material'] },
	{
		id: 'BDSM',
		icon: '❤️',
		description: 'Una conjunción de [[bondage]] y [[disciplina : disciplinas]].',
		related: ['top'],
		children: ['seguridad']
	},
	{ id: 'prácticas', children: ['bondage', 'impacto'] },
	// cuerdas y demás
	{ id: 'bondage', aka: ['ataduras'], children: ['shibari'] },
	{ id: 'impacto', icon: '👋' },
	{ id: 'material', children: ['guía'] },
	{ id: 'suelta' },
	{ id: 'top', icon: '⬆️', related: ['fantasma'] },
	{ id: 'bdsm', aliasOf: 'BDSM' },
	{ id: 'Shibari', aliasOf: 'shibari' }
];
export default hardcodedTags;
`;

/** Reads the SRC fixture (an array literal) into entries. @param {string} src */
const load = (src) =>
	/** @type {import('./tagConfig.js').TagEntry[]} */ (
		new Function(
			src
				.replace('export const hardcodedTags =', 'const hardcodedTags =')
				.replace('export default hardcodedTags;', 'return hardcodedTags;')
		)()
	);
/** @param {import('./tagConfig.js').TagOp[]} ops @param {string | import('./tagConfig.js').TagEntry[]} [from] */
const run = (ops, from = SRC) =>
	applyTagOps(
		(typeof from === 'string' ? load(from) : from).map((value) => ({ value })),
		ops
	).map((e) => e.value);
/** @param {import('./tagConfig.js').TagEntry[]} out @param {string} id */
const entry = (out, id) => out.find((e) => e.id === id && !e.aliasOf);
/** @param {import('./tagConfig.js').TagEntry[]} out */
const ids = (out) => out.map((e) => (e.aliasOf ? `${e.id}→${e.aliasOf}` : e.id));

describe('applyTagOps', () => {
	it('create: under a parent, placed after it, with fields', () => {
		const out = run([
			{ type: 'create', id: 'spanking', parent: 'impacto', icon: '🍑', aka: ['nalgadas'] }
		]);
		expect(entry(out, 'impacto')?.children).toEqual(['spanking']);
		expect(ids(out).slice(ids(out).indexOf('impacto'), ids(out).indexOf('impacto') + 2)).toEqual([
			'impacto',
			'spanking'
		]);
		expect(entry(out, 'spanking')).toEqual({ id: 'spanking', icon: '🍑', aka: ['nalgadas'] });
		expect(() => run([{ type: 'create', id: 'ataduras' }])).toThrow(/Ya existe/);
		expect(() => run([{ type: 'create', id: 'x', parent: 'nada' }])).toThrow(/No existe/);
		expect(() => run([{ type: 'create', id: '  ' }])).toThrow(/Falta/);
	});
	it('create without parent goes before the aliases', () => {
		const out = run([{ type: 'create', id: 'nueva' }]);
		expect(ids(out).slice(ids(out).indexOf('nueva'), ids(out).indexOf('nueva') + 2)).toEqual([
			'nueva',
			'bdsm→BDSM'
		]);
	});
	it('update: sets and removes fields keeping key order, declares child-only tags', () => {
		const out = run([
			{
				type: 'update',
				id: 'impacto',
				set: { icon: '', visible_name: 'Juegos de impacto', description: 'Golpes.' }
			},
			{ type: 'update', id: 'shibari', set: { icon: '🪢' } }
		]);
		expect(entry(out, 'impacto')).toEqual({
			id: 'impacto',
			visible_name: 'Juegos de impacto',
			description: 'Golpes.'
		});
		expect(entry(out, 'shibari')).toEqual({ id: 'shibari', icon: '🪢' });
		expect(() => run([{ type: 'update', id: 'impacto', set: { children: [] } }])).toThrow(
			/No se puede/
		);
		expect(() => run([{ type: 'update', id: 'bdsm', set: { icon: 'x' } }])).toThrow(/alias/);
		expect(() => run([{ type: 'update', id: 'impacto', set: { aka: ['ataduras'] } }])).toThrow(
			/otra/
		);
	});
	it('move: reparent, refuse cycles, detach', () => {
		const out = run([{ type: 'move', id: 'impacto', from: 'prácticas', to: 'BDSM' }]);
		expect(entry(out, 'prácticas')?.children).toEqual(['bondage']);
		expect(entry(out, 'BDSM')?.children).toEqual(['seguridad', 'impacto']);
		expect(() => run([{ type: 'move', id: 'prácticas', from: 'root', to: 'bondage' }])).toThrow(
			/sí misma/
		);
		expect(() => run([{ type: 'move', id: 'impacto', from: 'BDSM', to: 'root' }])).toThrow(
			/no está/
		);
		const detached = run([{ type: 'move', id: 'impacto', from: 'prácticas', to: null }]);
		expect(entry(detached, 'prácticas')?.children).toEqual(['bondage']);
		// an orphan gets a parent
		expect(
			entry(run([{ type: 'move', id: 'suelta', to: 'material' }]), 'material')?.children
		).toEqual(['guía', 'suelta']);
	});
	it('rename: id, references, aliases, wiki links, old name kept as alias', () => {
		const out = run([{ type: 'rename', from: 'bondage', to: 'ataduras y cuerdas' }]);
		expect(entry(out, 'ataduras y cuerdas')?.children).toEqual(['shibari']);
		expect(entry(out, 'prácticas')?.children).toEqual(['ataduras y cuerdas', 'impacto']);
		expect(entry(out, 'BDSM')?.description).toContain('[[ataduras y cuerdas]]');
		expect(out).toContainEqual({ id: 'bondage', aliasOf: 'ataduras y cuerdas' });
		const noAlias = run([{ type: 'rename', from: 'bondage', to: 'x', keepAlias: false }]);
		expect(noAlias.some((e) => e.aliasOf === 'x')).toBe(false);
		expect(() => run([{ type: 'rename', from: 'bondage', to: 'impacto' }])).toThrow(/Fusionar/);
		// the new name was an alias of the same tag: it stops being one
		const swap = run([{ type: 'rename', from: 'bondage', to: 'ataduras' }]);
		expect(entry(swap, 'ataduras')?.aka).toBeUndefined();
		expect(swap).toContainEqual({ id: 'bondage', aliasOf: 'ataduras' });
	});
	it('merge: children, aliases, parents, related go to the target', () => {
		const out = run([{ type: 'merge', from: 'bondage', into: 'impacto' }]);
		expect(entry(out, 'bondage')).toBeUndefined();
		expect(entry(out, 'impacto')).toMatchObject({ children: ['shibari'], aka: ['ataduras'] });
		expect(entry(out, 'prácticas')?.children).toEqual(['impacto']);
		expect(out).toContainEqual({ id: 'bondage', aliasOf: 'impacto' });
		const rel = run([{ type: 'merge', from: 'top', into: 'impacto' }]);
		expect(entry(rel, 'BDSM')?.related).toEqual(['impacto']);
		expect(entry(rel, 'impacto')?.related).toEqual(['fantasma']);
		expect(() => run([{ type: 'merge', from: 'bondage', into: 'shibari' }])).toThrow(/adentro/);
		expect(() => run([{ type: 'merge', from: 'top', into: 'bdsm' }])).toThrow(/alias/);
	});
	it('aliases: add to aka, remove from aka or aliasOf entries', () => {
		const add = run([{ type: 'addAlias', id: 'impacto', alias: 'impact play' }]);
		expect(entry(add, 'impacto')?.aka).toEqual(['impact play']);
		expect(() => run([{ type: 'addAlias', id: 'impacto', alias: 'bdsm' }])).toThrow(
			/alias de «BDSM»/
		);
		expect(() => run([{ type: 'addAlias', id: 'impacto', alias: 'top' }])).toThrow(
			/ya es una etiqueta/
		);
		const rm = run([{ type: 'removeAlias', id: 'bondage', alias: 'ataduras' }]);
		expect(entry(rm, 'bondage')).toEqual({ id: 'bondage', children: ['shibari'] });
		const rm2 = run([{ type: 'removeAlias', id: 'BDSM', alias: 'bdsm' }]);
		expect(rm2.some((e) => e.aliasOf === 'BDSM')).toBe(false);
		expect(() => run([{ type: 'removeAlias', id: 'BDSM', alias: 'nada' }])).toThrow(/no es alias/);
	});
});

describe('replaceTagInPost', () => {
	const post = `---
title: Algo
wiki: bondage # para la wiki #
tags:
  - español # español | inglés #
  - bondage
  #  - bondage
  - 'a la gorra'
layout: material
---
Texto con bondage.
`;
	it('renames list items and wiki keeping comments', () => {
		const out = replaceTagInPost(post, 'bondage', 'cuerdas');
		expect(out).toContain('wiki: cuerdas # para la wiki #');
		expect(out).toContain('  - cuerdas\n');
		expect(out).toContain('  #  - bondage'); // comments untouched
		expect(out).toContain('Texto con bondage.'); // body untouched
		expect(replaceTagInPost(post, 'a la gorra', 'gorra')).toContain("  - 'gorra'");
	});
	it('drops the line when the post already has the target', () => {
		const out = replaceTagInPost(post, 'bondage', 'español');
		expect(out).not.toMatch(/^ {2}- bondage$/m);
		expect(out.match(/- español/g)).toHaveLength(1);
	});
	it('quotes values YAML would misread, handles flow lists, leaves others alone', () => {
		expect(replaceTagInPost(post, 'bondage', '24/7: sí')).toContain("  - '24/7: sí'");
		expect(replaceTagInPost('---\ntags: [a, bondage]\n---\n', 'bondage', 'b')).toBe(
			'---\ntags: [a, b]\n---\n'
		);
		expect(replaceTagInPost(post, 'nada', 'x')).toBe(post);
		expect(replaceTagInPost('sin frontmatter', 'a', 'b')).toBe('sin frontmatter');
	});
	it('keeps CRLF line endings', () => {
		const crlf = '---\r\ntags:\r\n  - bondage\r\n---\r\n';
		expect(replaceTagInPost(crlf, 'bondage', 'cuerdas')).toBe(
			'---\r\ntags:\r\n  - cuerdas\r\n---\r\n'
		);
	});
});

describe('lineDiff', () => {
	it('groups nearby changes and keeps context', () => {
		const a = Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n');
		const b = a.replace('l5', 'L5').replace('l7', 'L7').replace('l25', 'L25');
		const h = lineDiff(a, b, 2);
		expect(h).toHaveLength(2);
		expect(h[0].oldStart).toBe(4);
		expect(h[0].lines.map((l) => l.t + l.s)).toEqual([
			' l3',
			' l4',
			'-l5',
			'+L5',
			' l6',
			'-l7',
			'+L7',
			' l8',
			' l9'
		]);
		expect(lineDiff('igual', 'igual')).toEqual([]);
	});
});

describe('analyzeTags', () => {
	const parsed = load(SRC);
	const a = analyzeTags(
		parsed,
		{ material: { bondage: 2, bdsm: 1, 'juegos de mesa': 3 }, calendario: { Shibari: 1 } },
		{ bondage: 'bondage' }
	);
	/** @param {string} id */
	const n = (id) => a.nodes.find((x) => x.id === id);
	it('builds parents, children, aliases and bidirectional related', () => {
		expect(n('shibari')).toMatchObject({ declared: false, parents: ['bondage'] });
		expect(n('BDSM')?.variants).toEqual(['bdsm']);
		expect(n('top')?.related).toContain('BDSM');
		expect(n('bondage')?.wiki).toBe('bondage');
		expect(a.aliases.ataduras).toBe('bondage');
	});
	it('counts usage by canonical id per content type, with subtotals', () => {
		expect(n('BDSM')?.counts).toEqual({ material: 1 });
		expect(n('shibari')?.counts).toEqual({ calendario: 1 });
		expect(n('bondage')?.subtotal).toBe(3);
	});
	it('finds orphans, unused, undeclared and broken references', () => {
		expect(a.orphans).toEqual(['suelta', 'top']);
		expect(a.unused).toEqual(expect.arrayContaining(['impacto', 'guía', 'suelta', 'seguridad']));
		expect(a.unused).not.toContain('shibari');
		expect(a.undeclared).toEqual([{ id: 'juegos de mesa', counts: { material: 3 }, total: 3 }]);
		expect(a.broken).toEqual([{ from: 'top', to: 'fantasma', kind: 'related' }]);
	});
	it('inherits colors from ancestors', () => {
		const b = analyzeTags(structuredClone(seedTagList), {});
		expect(b.nodes.find((x) => x.id === 'cabaret')?.color).toBe('var(--3-dark)');
	});
});

describe('helpers', () => {
	it('validateTagName', () => {
		expect(validateTagName('juegos de mesa')).toBeNull();
		expect(validateTagName('a#b')).toMatch(/no puede/);
		expect(validateTagName('root')).toMatch(/reservado/);
	});
	it('renameWikiLinks', () => {
		expect(renameWikiLinks('[[a]] y [[a : texto]] y [[ab]]', 'a', 'b')).toBe(
			'[[b]] y [[b : texto]] y [[ab]]'
		);
	});
	it('readOps validates the JSON from the form', () => {
		expect(readOps([{ type: 'rename', from: 'a', to: 'b' }])).toEqual([
			{ type: 'rename', from: 'a', to: 'b', keepAlias: true }
		]);
		expect(() => readOps([])).toThrow(/No hay/);
		expect(() => readOps([{ type: 'delete' }])).toThrow(/desconocida/);
		expect(() => readOps(Array(31).fill({ type: 'merge', from: 'a', into: 'b' }))).toThrow(
			/Demasiados/
		);
	});
	it('describeOp', () => {
		expect(describeOp({ type: 'move', id: 'a', from: 'b', to: 'c' })).toBe(
			'Mover «a» de «b» a «c»'
		);
	});
});

describe('image (imagen de una serie)', () => {
	it('update: pone la imagen después del color, y vacía la saca', () => {
		const out = run([
			{ type: 'update', id: 'impacto', set: { color: 'red', image: 'impacto-serie.webp' } }
		]);
		expect(entry(out, 'impacto')).toEqual({
			id: 'impacto',
			icon: '👋',
			color: 'red',
			image: 'impacto-serie.webp'
		});
		expect(Object.keys(entry(out, 'impacto') ?? {})).toEqual(['id', 'icon', 'color', 'image']);
		const cleared = run([{ type: 'update', id: 'impacto', set: { image: '' } }], out);
		expect(entry(cleared, 'impacto')).toEqual({ id: 'impacto', icon: '👋', color: 'red' });
	});
	it('solo acepta un archivo de src/lib/assets (sin carpetas ni otras extensiones)', () => {
		for (const bad of ['../secreto.webp', 'carpeta/x.png', 'x.svg', 'javascript:alert(1)']) {
			expect(() => run([{ type: 'update', id: 'impacto', set: { image: bad } }])).toThrow(
				/src\/lib\/assets/
			);
		}
		expect(isAssetFileName('picantearla-miniatura.webp')).toBe(true);
		expect(isAssetFileName('foto.JPG')).toBe(true);
	});
	it('también acepta la imagen de un evento (calendario:<evento>/<archivo>)', () => {
		const ref = 'calendario:colectiver-2026-08/1.webp';
		const out = run([{ type: 'update', id: 'impacto', set: { image: ref } }]);
		expect(entry(out, 'impacto')?.image).toBe(ref);
		expect(isTagImage(ref)).toBe(true);
		expect(isTagImage('picantearla-miniatura.webp')).toBe(true);
		for (const bad of ['calendario:../x.webp', 'calendario:a/b/c.webp', 'otra:a/1.webp']) {
			expect(isTagImage(bad), bad).toBe(false);
			expect(() => run([{ type: 'update', id: 'impacto', set: { image: bad } }])).toThrow(
				/src\/lib\/assets/
			);
		}
	});
	it('merge: la imagen pasa a la etiqueta que queda si no tenía', () => {
		const src = SRC.replace("{ id: 'suelta' }", "{ id: 'suelta', image: 's.webp' }");
		const out = run([{ type: 'merge', from: 'suelta', into: 'impacto' }], src);
		expect(entry(out, 'impacto')?.image).toBe('s.webp');
	});
	it('analyzeTags expone la imagen propia', () => {
		const src = SRC.replace("{ id: 'suelta' }", "{ id: 'suelta', image: 's.webp' }");
		const a = analyzeTags(load(src), {});
		expect(a.nodes.find((x) => x.id === 'suelta')?.image).toBe('s.webp');
		expect(a.nodes.find((x) => x.id === 'impacto')?.image).toBeUndefined();
	});
});

describe('addTagToPost', () => {
	const POST = [
		'---',
		'title: Fauna',
		'tags:',
		'  - español',
		'  # - KinkyVibe # etiqueta especial #',
		'  - pago # pago | gratis #',
		'  - shibari',
		'layout: calendario',
		'---',
		'Texto con tags: - nada',
		''
	].join('\n');

	it('agrega un ítem después del último, con la misma sangría, sin tocar nada más', () => {
		const out = addTagToPost(POST, 'Fauna Grotesca');
		expect(out).toBe(POST.replace('  - shibari\n', '  - shibari\n  - Fauna Grotesca\n'));
	});
	it('no cambia nada si ya la tiene o si no hay `tags:`', () => {
		expect(addTagToPost(POST, 'pago')).toBe(POST);
		const sinTags = '---\ntitle: X\n---\nhola\n';
		expect(addTagToPost(sinTags, 'Serie')).toBe(sinTags);
		expect(addTagToPost('sin frontmatter', 'Serie')).toBe('sin frontmatter');
	});
	it('comillas cuando hacen falta y lista entre corchetes', () => {
		expect(addTagToPost(POST, '¿Qué?: sí')).toContain("  - shibari\n  - '¿Qué?: sí'\n");
		expect(addTagToPost('---\ntags: [a, b] # nota\n---\n', 'Serie A')).toBe(
			'---\ntags: [a, b, Serie A] # nota\n---\n'
		);
	});
	it('`tags:` vacío: el primer ítem', () => {
		expect(addTagToPost('---\ntags:\nlayout: x\n---\n', 'Serie')).toBe(
			'---\ntags:\n  - Serie\nlayout: x\n---\n'
		);
	});
	it('respeta CRLF', () => {
		expect(addTagToPost('---\r\ntags:\r\n  - a\r\n---\r\n', 'b')).toBe(
			'---\r\ntags:\r\n  - a\r\n  - b\r\n---\r\n'
		);
	});
});
