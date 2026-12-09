#!/usr/bin/env node
// Arma las tablas de operadores de docs/buscar.md desde el registro de búsqueda
// (`OPERATORS` y `HELP_ROWS` en src/lib/utils/searchSyntax.js), así nadie las escribe a mano.
//
// Uso:
//   node scripts/buscar-doc.js          reescribe las tablas en docs/buscar.md (npm run buscar:doc)
//   node scripts/buscar-doc.js --check  sale con 1 si docs/buscar.md no coincide con el registro
//                                       (lo corre la CI en el job `plan`)
//
// Cada tabla vive entre `<!-- registro: <grupo> -->` y `<!-- /registro -->`; lo de afuera (las
// explicaciones) sigue escrito a mano. Sin dependencias (la CI lo corre sin npm ci): la tabla sale
// ya con el formato de Prettier (columnas parejas), así `npm run format:check` no la cambia.
//
// La guía visible (sitio, bot, panel y /ayuda/buscar) no se arma acá: sale del mismo registro en
// el momento, con `searchHelp(buscador)`.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HELP_ROWS, OPERATORS } from '../src/lib/utils/searchSyntax.js';

const ENGINES = /** @type {const} */ (['sitio', 'bot', 'panel']);

/** Los grupos (una tabla cada uno) y sus columnas. El panel no lleva «Dónde» (es solo del panel). */
export const GROUPS = /** @type {const} */ (['texto', 'etiquetas', 'tipo', 'fechas', 'panel']);

/** En qué grupo va cada operador, por su `kind`. Lo que no es público o es solo del panel, a `panel`. */
const GROUP_BY_KIND = {
	type: 'tipo',
	tag: 'etiquetas',
	person: 'etiquetas',
	place: 'fechas',
	when: 'fechas',
	since: 'fechas',
	until: 'fechas',
	extra: 'panel'
};

/** En qué grupo va cada línea de `HELP_ROWS` que no es solo del panel. */
const GROUP_BY_HELP_ROW = { frase: 'texto', sin: 'texto', fechas: 'fechas' };

/** @param {readonly string[]} engines */
const panelOnly = (engines) => engines.length === 1 && engines[0] === 'panel';

/** @param {string} s */
const code = (s) => (s.includes('`') ? `\`\` ${s} \`\`` : `\`${s}\``);

/** Escapa `\` y `|` (el `|` cortaría la celda). @param {string} s */
const cell = (s) => s.replace(/[\\|]/g, '\\$&');

/**
 * Las filas de cada grupo, en el orden de la guía: las de `HELP_ROWS` que van antes, los
 * operadores y las que van después.
 * @param {typeof OPERATORS} operators
 * @param {typeof HELP_ROWS} helpRows
 * @returns {Record<string, { forms: string, help: string, example: string, engines: string }[]>}
 */
export function registryRows(operators = OPERATORS, helpRows = HELP_ROWS) {
	/** @type {Record<string, { forms: string, help: string, example: string, engines: string }[]>} */
	const rows = Object.fromEntries(GROUPS.map((g) => [g, []]));
	/** @param {(typeof HELP_ROWS)[number]} r */
	const helpRow = (r) => {
		const group = panelOnly(r.engines) ? 'panel' : GROUP_BY_HELP_ROW[r.id];
		if (!group) {
			throw new Error(
				`HELP_ROWS «${r.id}»: no sé en qué tabla va; sumalo a GROUP_BY_HELP_ROW en scripts/buscar-doc.js`
			);
		}
		const label = 'label' in r && r.label ? r.label : null;
		rows[group].push({
			forms: label ? label.split(' · ').map(code).join(' · ') : code(r.example),
			help: r.help,
			example: label ? code(r.example) : '',
			engines: r.engines.join(', ')
		});
	};
	for (const r of helpRows.filter((r) => r.place === 'before')) helpRow(r);
	for (const op of operators) {
		const engines = op.engines.filter((e) => op.public || e === 'panel');
		const group = !op.public || panelOnly(engines) ? 'panel' : GROUP_BY_KIND[op.kind];
		if (!group) {
			throw new Error(
				`OPERATORS «${op.id}»: no sé en qué tabla va el kind «${op.kind}»; sumalo a GROUP_BY_KIND en scripts/buscar-doc.js`
			);
		}
		const forms = [
			...(op.prefix ? [`${op.prefix}${op.prefix === '@' ? 'nombre' : (op.names[0] ?? '')}`] : []),
			...op.names.map((n) => `${n}:`),
			...(op.short ?? []).map((s) => `${s}:`)
		];
		const notes = ENGINES.filter((e) => engines.includes(e) && op.helpFor?.[e] !== undefined).map(
			(e) =>
				op.helpFor?.[e] === null ? `No va en la guía del ${e}.` : `En el ${e}: ${op.helpFor?.[e]}`
		);
		rows[group].push({
			forms: forms.map(code).join(' · '),
			help: [op.help, ...notes].join(' '),
			example: code(op.example),
			engines: engines.join(', ')
		});
	}
	for (const r of helpRows.filter((r) => r.place === 'after')) helpRow(r);
	return rows;
}

/**
 * Una tabla de Markdown con las columnas parejas, como la deja Prettier.
 * @param {string[]} header
 * @param {string[][]} body
 */
export function markdownTable(header, body) {
	const all = [header, ...body].map((r) => r.map(cell));
	const widths = header.map((_, i) => Math.max(3, ...all.map((r) => [...r[i]].length)));
	const line = (/** @type {string[]} */ r) =>
		`| ${r.map((c, i) => c + ' '.repeat(widths[i] - [...c].length)).join(' | ')} |`;
	return [line(all[0]), line(widths.map((w) => '-'.repeat(w))), ...all.slice(1).map(line)].join(
		'\n'
	);
}

/**
 * La tabla de un grupo.
 * @param {string} group
 * @param {ReturnType<typeof registryRows>} rows
 */
export function groupTable(group, rows = registryRows()) {
	const list = rows[group];
	if (!list?.length) throw new Error(`El grupo «${group}» no tiene filas en el registro.`);
	if (group === 'panel') {
		return markdownTable(
			['Escribís', 'Qué hace', 'Ejemplo'],
			list.map((r) => [r.forms, r.help, r.example])
		);
	}
	return markdownTable(
		['Escribís', 'Qué hace', 'Ejemplo', 'Dónde'],
		list.map((r) => [r.forms, r.help, r.example, r.engines])
	);
}

const BLOCK_RE = /(<!-- registro: ([a-z]+) -->\n)([\s\S]*?)(<!-- \/registro -->)/g;

/**
 * docs/buscar.md con cada tabla del registro vuelta a armar.
 * @param {string} doc
 * @param {ReturnType<typeof registryRows>} rows
 */
export function renderDoc(doc, rows = registryRows()) {
	/** @type {string[]} */
	const seen = [];
	const out = doc.replace(BLOCK_RE, (_, open, group, _old, close) => {
		if (!GROUPS.includes(group)) throw new Error(`docs/buscar.md: grupo desconocido «${group}».`);
		seen.push(group);
		return `${open}\n${groupTable(group, rows)}\n\n${close}`;
	});
	for (const g of GROUPS) {
		const n = seen.filter((s) => s === g).length;
		if (n !== 1) {
			throw new Error(
				`docs/buscar.md: la tabla «${g}» tiene que estar una vez (<!-- registro: ${g} --> … <!-- /registro -->), está ${n}.`
			);
		}
	}
	return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	const root = join(dirname(fileURLToPath(import.meta.url)), '..');
	const file = join(root, 'docs/buscar.md');
	const doc = readFileSync(file, 'utf8');
	let next;
	try {
		next = renderDoc(doc);
	} catch (e) {
		console.error(/** @type {Error} */ (e).message);
		process.exit(1);
	}
	if (process.argv.includes('--check')) {
		if (next !== doc) {
			console.error(
				'docs/buscar.md no coincide con el registro de búsqueda (src/lib/utils/searchSyntax.js).\n' +
					'Corré `npm run buscar:doc` y commiteá el cambio.'
			);
			process.exit(1);
		}
		console.log('docs/buscar.md coincide con el registro de búsqueda.');
	} else if (next !== doc) {
		writeFileSync(file, next);
		console.log('docs/buscar.md: tablas armadas desde el registro.');
	} else {
		console.log('docs/buscar.md ya estaba al día.');
	}
}
