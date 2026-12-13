/**
 * Lo que se le suma al HTML de las tablas y las notas al pie de Markdown (docs/enlaces.md), igual
 * en los dos caminos del cuerpo: el HTML libre (al final de sus plugins, freeHtml.js) y la lista
 * corta (después de limpiar, amigues/sanitize.js). Trabaja sobre el árbol hast, sin dependencias.
 *
 * - Cada tabla de Markdown va adentro de un `<div class="tabla-md">`: si no entra en el celu, se
 *   desliza de costado ahí adentro, nunca la página.
 * - Cada número de nota (`<sup><a data-footnote-ref>`) lleva al lado una copia de su nota,
 *   `<span class="nota-al-lado" role="note">`: en pantallas anchas se ve en el margen, al lado de
 *   su línea; en el celu está cerrada y se abre ahí mismo al tocar el número (footnotesClient.js).
 *   La lista del final queda igual (sin JS, al imprimir y como respaldo).
 */

/** Etiquetas que no pueden ir adentro de un `<p>`: una nota que las tiene no se copia. */
const BLOCK_TAGS = new Set(
	'address article aside blockquote details dialog div dl dd dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table thead tbody tfoot tr td th ul style script'.split(
		' '
	)
);

/** Lo mismo en el HTML escrito a mano que queda tal cual (nodos `raw` del camino libre). */
const BLOCK_RAW =
	/<\/?(?:address|article|aside|blockquote|details|dialog|div|dl|dd|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|t[dhr]|tbody|thead|tfoot|ul|style|script)\b/i;

/** Donde una nota al costado no tiene lugar (o rompería el HTML): ahí el número es solo un link. */
const NO_NOTE_INSIDE = new Set([
	'a',
	'table',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'pre',
	'summary',
	'figcaption',
	'dt',
	'button',
	'label'
]);

/** @param {any} node */
const classes = (node) => {
	const c = node?.properties?.className;
	return Array.isArray(c) ? c.map(String) : typeof c === 'string' ? c.split(/\s+/) : [];
};

/** @param {any} node @returns {boolean} */
const isPhrasing = (node) => {
	if (node.type === 'raw') return !BLOCK_RAW.test(String(node.value));
	if (node.type !== 'element') return true;
	return !BLOCK_TAGS.has(node.tagName) && (node.children ?? []).every(isPhrasing);
};

/** @param {any} node @returns {string} */
const textOf = (node) =>
	node.type === 'text'
		? String(node.value)
		: (node.children ?? []).map((/** @type {any} */ c) => textOf(c)).join('');

/**
 * Una copia del contenido de la nota, sin el «volver» (↩) y sin `id` (no se repiten).
 * @param {any} node
 * @returns {any}
 */
function copyNote(node) {
	if (node.type !== 'element') return { ...node };
	const properties = { ...node.properties };
	delete properties.id;
	return {
		type: 'element',
		tagName: node.tagName,
		properties,
		children: (node.children ?? [])
			.filter(
				(/** @type {any} */ c) =>
					!(
						c.type === 'element' &&
						c.tagName === 'a' &&
						'dataFootnoteBackref' in (c.properties ?? {})
					)
			)
			.map(copyNote)
	};
}

/**
 * Los párrafos de una nota, listos para ir adentro de un `<span>`; `null` si la nota tiene algo
 * que no puede ir adentro de un párrafo (una lista, un bloque de código…).
 * @param {any} li
 * @returns {any[] | null}
 */
function noteParagraphs(li) {
	const parts = (li.children ?? []).filter(
		(/** @type {any} */ c) => !(c.type === 'text' && !String(c.value).trim())
	);
	if (
		!parts.length ||
		!parts.every((/** @type {any} */ c) => c.type === 'element' && c.tagName === 'p')
	) {
		return null;
	}
	const paragraphs = parts.map((/** @type {any} */ p) => copyNote(p).children);
	if (!paragraphs.every((/** @type {any[]} */ kids) => kids.every(isPhrasing))) return null;
	// Sin los espacios que dejaban los «volver» que se sacaron.
	for (const kids of paragraphs) {
		while (kids.length && kids[kids.length - 1].type === 'text') {
			const last = kids[kids.length - 1];
			last.value = String(last.value).replace(/\s+$/, '');
			if (last.value) break;
			kids.pop();
		}
	}
	return paragraphs;
}

/**
 * Suma, al lado de cada número de nota al pie, una copia de su nota (ver arriba). Solo cuando el
 * número está en un párrafo o en un ítem de lista y la nota es texto corrido; si no, nada.
 * @param {any} tree
 */
export function addInlineNotes(tree) {
	/** @type {Map<string, any>} */
	const notes = new Map();
	/** @type {{ a: any, sup: any, parent: any, ancestors: any[] }[]} */
	const refs = [];
	/** @param {any} node @param {any[]} ancestors */
	const walk = (node, ancestors) => {
		for (const child of node.children ?? []) {
			if (child.type !== 'element') continue;
			const props = child.properties ?? {};
			if (child.tagName === 'li' && typeof props.id === 'string') notes.set(props.id, child);
			if (child.tagName === 'a' && 'dataFootnoteRef' in props && node.tagName === 'sup') {
				refs.push({ a: child, sup: node, parent: ancestors[ancestors.length - 2], ancestors });
			}
			walk(child, [...ancestors, child]);
		}
	};
	walk(tree, [tree]);
	for (const { a, sup, parent, ancestors } of refs) {
		const href = String(a.properties.href ?? '');
		const li = href.startsWith('#') ? notes.get(href.slice(1)) : undefined;
		const refId = a.properties.id;
		if (!li || typeof refId !== 'string' || !parent) continue;
		const inside = ancestors.slice(0, -1);
		if (inside.some((n) => NO_NOTE_INSIDE.has(n.tagName) || classes(n).includes('footnotes'))) {
			continue;
		}
		if (!inside.some((n) => n.tagName === 'p' || n.tagName === 'li')) continue;
		const paragraphs = noteParagraphs(li);
		if (!paragraphs) continue;
		const id = `${refId}-nota`;
		const note = {
			type: 'element',
			tagName: 'span',
			properties: { className: ['nota-al-lado'], id, role: 'note' },
			children: [
				{
					type: 'element',
					tagName: 'span',
					properties: { className: ['nota-al-lado-n'] },
					children: [{ type: 'text', value: textOf(a).trim() }]
				},
				{ type: 'text', value: ' ' },
				...paragraphs.map((children) => ({
					type: 'element',
					tagName: 'span',
					properties: { className: ['nota-al-lado-p'] },
					children
				}))
			]
		};
		parent.children.splice(parent.children.indexOf(sup) + 1, 0, note);
		a.properties.ariaControls = id;
	}
}

/**
 * Pone cada tabla sin clase (las de Markdown) adentro de un `<div class="tabla-md">`.
 * @param {any} tree
 */
export function wrapMarkdownTables(tree) {
	/** @param {any} node */
	const walk = (node) => {
		node.children = (node.children ?? []).map((/** @type {any} */ child) => {
			if (child.type !== 'element') return child;
			if (child.tagName === 'table' && !classes(child).filter(Boolean).length) {
				return {
					type: 'element',
					tagName: 'div',
					properties: { className: ['tabla-md'] },
					children: [child]
				};
			}
			walk(child);
			return child;
		});
	};
	walk(tree);
}

/** Los dos, como plugin de unified (el camino libre). */
export function rehypeMarkdownExtras() {
	return (/** @type {any} */ tree) => {
		wrapMarkdownTables(tree);
		addInlineNotes(tree);
	};
}
