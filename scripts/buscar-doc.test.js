import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HELP_ROWS, OPERATORS } from '../src/lib/utils/searchSyntax.js';
import { GROUPS, groupTable, markdownTable, registryRows, renderDoc } from './buscar-doc.js';

const blocks = (fill = '') =>
	GROUPS.map((g) => `## ${g}\n\n<!-- registro: ${g} -->\n${fill}<!-- /registro -->\n`).join('\n');

describe('buscar-doc', () => {
	it('docs/buscar.md coincide con el registro', () => {
		const doc = readFileSync('docs/buscar.md', 'utf8');
		expect(renderDoc(doc)).toBe(doc);
	});

	it('cada operador y cada línea de la guía está en alguna tabla', () => {
		const rows = Object.values(registryRows()).flat();
		expect(rows).toHaveLength(OPERATORS.length + HELP_ROWS.length);
	});

	it('un operador nuevo en el registro cambia el documento (la CI falla hasta volver a armarlo)', () => {
		const doc = renderDoc(blocks());
		const extra = {
			id: 'tiene',
			names: ['tiene'],
			kind: /** @type {const} */ ('type'),
			types: /** @type {const} */ (['material']),
			engines: /** @type {const} */ (['sitio', 'bot']),
			public: true,
			example: 'tiene: pdf',
			help: 'Con ese tipo de archivo.'
		};
		const next = renderDoc(doc, registryRows([...OPERATORS, extra]));
		expect(next).not.toBe(doc);
		expect(next).toContain('| `tiene:`');
		expect(next).toContain('sitio, bot ');
	});

	it('lo que no es público va a la tabla del panel', () => {
		const rows = registryRows();
		expect(rows.panel.map((r) => r.forms)).toContain('`orden:`');
		expect(rows.tipo.map((r) => r.forms).join()).not.toContain('orden');
	});

	it('falla si falta una tabla o un kind no tiene tabla', () => {
		expect(() => renderDoc('sin tablas')).toThrow(/tiene que estar una vez/);
		const raro = { ...OPERATORS[0], id: 'x', kind: /** @type {any} */ ('raro') };
		expect(() => registryRows([raro])).toThrow(/GROUP_BY_KIND/);
	});

	it('arma tablas con columnas parejas y escapa | y \\', () => {
		expect(markdownTable(['a'], [['x\\y']])).toBe('| a    |\n| ---- |\n| x\\\\y |');
		expect(markdownTable(['a', 'bb'], [['x|y', 'z']])).toBe(
			'| a    | bb  |\n| ---- | --- |\n| x\\|y | z   |'
		);
		expect(groupTable('panel').split('\n')[0]).toMatch(
			/^\| Escribís +\| Qué hace +\| Ejemplo +\|$/
		);
	});
});
