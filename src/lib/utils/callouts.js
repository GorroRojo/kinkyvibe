/**
 * Los avisos de Obsidian (docs/enlaces.md): una cita cuya primera línea es `[!tipo] Título`.
 *
 * ```md
 * > [!aviso] Antes de empezar
 * > Tené a mano una tijera de seguridad.
 * ```
 *
 * Se dibuja como `<div class="callout callout-aviso" role="note">` con su título
 * (`<p class="callout-title">`) y el resto de la cita adentro. Sin título, el del tipo («Aviso»).
 * Con `+` o `-` después del tipo (`[!aviso]-`), se puede plegar, como en Obsidian: un `<details>`
 * (`-` cerrado, `+` abierto).
 *
 * Los tipos conocidos ({@link CALLOUT_TYPES}) llevan su color; uno que el sitio no conoce se dibuja
 * igual, con el aspecto común y su título (no se pierde nada). Corre sobre el árbol ya limpio en la
 * lista corta (después de `rehype-sanitize`): solo suma clases y etiquetas propias, y el tipo solo
 * entra en una clase si es uno conocido.
 *
 * El título empieza con el ícono del tipo (decorativo: `aria-hidden`), dibujado con el color del
 * título (`currentColor`).
 */
import { s } from 'hastscript';

/** Los tipos con color propio y su título por defecto. */
export const CALLOUT_TYPES = /** @type {const} */ ({
	aviso: 'Aviso',
	nota: 'Nota',
	idea: 'Idea'
});

/**
 * Los íconos (Lucide, los mismos de `@lucide/svelte` que usan el sitio y `Notice`, licencia ISC),
 * copiados como datos porque esto corre sin componentes de Svelte. callouts.test.js los compara con
 * los del paquete: si se actualiza, se regeneran copiando los `node` de
 * `node_modules/@lucide/svelte/dist/icons/<nombre>.svelte`.
 * @type {Readonly<Record<string, Array<[string, Record<string, string>]>>>}
 */
export const CALLOUT_ICONS = Object.freeze({
	'triangle-alert': [
		['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }],
		['path', { d: 'M12 9v4' }],
		['path', { d: 'M12 17h.01' }]
	],
	info: [
		['circle', { cx: '12', cy: '12', r: '10' }],
		['path', { d: 'M12 16v-4' }],
		['path', { d: 'M12 8h.01' }]
	],
	lightbulb: [
		[
			'path',
			{
				d: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5'
			}
		],
		['path', { d: 'M9 18h6' }],
		['path', { d: 'M10 22h4' }]
	],
	'message-square-text': [
		[
			'path',
			{
				d: 'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z'
			}
		],
		['path', { d: 'M7 11h10' }],
		['path', { d: 'M7 15h6' }],
		['path', { d: 'M7 7h8' }]
	]
});

/** El ícono de cada tipo conocido; los demás, un globo de texto neutro. */
export const CALLOUT_TYPE_ICONS = /** @type {const} */ ({
	aviso: 'triangle-alert',
	nota: 'info',
	idea: 'lightbulb'
});
const OTHER_ICON = 'message-square-text';

/**
 * El ícono como `<svg>` (el trazo de Lucide, del alto de la letra del título).
 * @param {string} name
 */
const icon = (name) =>
	s(
		'svg',
		{
			className: ['callout-icon'],
			xmlns: 'http://www.w3.org/2000/svg',
			width: '1.2em',
			height: '1.2em',
			viewBox: '0 0 24 24',
			fill: 'none',
			stroke: 'currentColor',
			strokeWidth: '2',
			strokeLinecap: 'round',
			strokeLinejoin: 'round',
			ariaHidden: 'true',
			focusable: 'false'
		},
		CALLOUT_ICONS[name].map(([tag, attrs]) => s(tag, { ...attrs }))
	);

const MARKER = /^\[!([\p{L}\p{N}_-]+)\]([+-]?)[ \t]*/u;

/**
 * @param {any} node
 * @returns {any | null} el primer `<p>` de la cita, si es lo primero que tiene (sin contar espacios)
 */
function firstParagraph(node) {
	for (const child of node.children ?? []) {
		if (child.type === 'text' && !child.value.trim()) continue;
		return child.type === 'element' && child.tagName === 'p' ? child : null;
	}
	return null;
}

/**
 * Parte los hijos de un `<p>` en la primera línea (el título) y el resto.
 * @param {any[]} children
 * @returns {[any[], any[]]}
 */
function splitFirstLine(children) {
	/** @type {any[]} */
	const title = [];
	for (let i = 0; i < children.length; i++) {
		const child = children[i];
		if (child.type === 'element' && child.tagName === 'br') {
			return [title, children.slice(i + 1)];
		}
		if (child.type === 'text' && child.value.includes('\n')) {
			const at = child.value.indexOf('\n');
			const before = child.value.slice(0, at);
			const after = child.value.slice(at + 1);
			if (before) title.push({ type: 'text', value: before });
			const rest = children.slice(i + 1);
			return [title, after ? [{ type: 'text', value: after }, ...rest] : rest];
		}
		title.push(child);
	}
	return [title, []];
}

/** @param {string} tagName @param {Record<string, unknown>} properties @param {any[]} children */
const el = (tagName, properties, children) => ({ type: 'element', tagName, properties, children });

/**
 * Plugin de rehype.
 * @returns {(tree: any) => void}
 */
export default function rehypeCallouts() {
	return (tree) => {
		/** @param {any} node */
		const walk = (node) => {
			for (const [i, child] of (node.children ?? []).entries()) {
				if (child.type !== 'element') continue;
				walk(child);
				if (child.tagName !== 'blockquote') continue;
				const p = firstParagraph(child);
				const first = p?.children?.[0];
				if (first?.type !== 'text') continue;
				const m = MARKER.exec(first.value);
				if (!m) continue;
				const type = m[1].toLowerCase();
				const known = Object.hasOwn(CALLOUT_TYPES, type);
				const fold = m[2];
				const [titleNodes, rest] = splitFirstLine([
					{ type: 'text', value: first.value.slice(m[0].length) },
					...p.children.slice(1)
				]);
				const hasTitle = titleNodes.some((n) => n.type !== 'text' || n.value.trim());
				const fallback = known
					? CALLOUT_TYPES[/** @type {keyof typeof CALLOUT_TYPES} */ (type)]
					: m[1];
				const title = [
					icon(
						known
							? CALLOUT_TYPE_ICONS[/** @type {keyof typeof CALLOUT_TYPE_ICONS} */ (type)]
							: OTHER_ICON
					),
					...(hasTitle ? titleNodes : [{ type: 'text', value: fallback }])
				];
				const body = [
					...(rest.some((n) => n.type !== 'text' || n.value.trim()) ? [el('p', {}, rest)] : []),
					...child.children.slice(child.children.indexOf(p) + 1)
				];
				const className = ['callout', ...(known ? [`callout-${type}`] : [])];
				node.children[i] = fold
					? el('details', { className, ...(fold === '+' ? { open: true } : {}) }, [
							el('summary', { className: ['callout-title'] }, title),
							...body
						])
					: el('div', { className, role: 'note' }, [
							el('p', { className: ['callout-title'] }, title),
							...body
						]);
			}
		};
		walk(tree);
	};
}
