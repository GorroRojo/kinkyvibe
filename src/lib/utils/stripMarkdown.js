/**
 * El texto plano de un markdown. Va aparte de `search.js`, que lo reexporta: lo usa el tiempo de
 * lectura (readingTime.js) en todas las páginas públicas, y desde el buscador traía consigo todo el
 * motor de búsqueda.
 */

/** @type {Record<string, string>} */
const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", hellip: '…' };

/**
 * Convierte el markdown crudo de un post (con frontmatter, HTML y Svelte) en texto plano.
 * @param {string} md
 * @returns {string}
 */
export function stripMarkdown(md) {
	return (
		(md ?? '')
			.replace(/\r\n?/g, '\n')
			// frontmatter
			.replace(/^\uFEFF?---\n[\s\S]*?\n---[^\n]*(\n|$)/, '')
			// bloques que no son texto
			.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
			.replace(/<!--[\s\S]*?-->/g, ' ')
			// bloques y expresiones de Svelte: {#if ...} {/each} {@html ...} {variable}
			.replace(/\{[#:/@][^}]*\}/g, ' ')
			.replace(/\{[^{}\n]*\}/g, ' ')
			// cercas de código
			.replace(/^\s*(```|~~~).*$/gm, ' ')
			// imágenes, links y wikilinks
			.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
			.replace(/\[\[([^\]]*)\]\]/g, (_, inner) => {
				const i = inner.indexOf(':');
				return i >= 0 ? inner.slice(i + 1) : inner;
			})
			.replace(/\[\^[^\]]*\]:?/g, ' ')
			.replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, ' ')
			.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
			.replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
			// etiquetas HTML (el texto de adentro se conserva)
			.replace(/<\/?[A-Za-z][^>]*>/g, ' ')
			// URLs sueltas
			.replace(/\bhttps?:\/\/[^\s)>\]]+/g, ' ')
			// sintaxis de bloque: títulos, citas, listas, reglas, tablas
			.replace(/^\s{0,3}#{1,6}\s+(.*?)(\s+#+)?\s*$/gm, '$1')
			.replace(/^\s*>+\s?/gm, '')
			.replace(/^\s*([-*+]|\d+[.)])\s+/gm, '')
			.replace(/^\s*([-*_]\s*){3,}$/gm, ' ')
			.replace(/^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/gm, ' ')
			.replace(/\|/g, ' ')
			// énfasis y código en línea
			.replace(/\*+|~~|`+/g, '')
			.replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '')
			.replace(/\\(.)/g, '$1')
			.replace(/\\/g, '')
			// entidades HTML
			.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
				if (e[0] === '#') {
					const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1));
					return Number.isFinite(n) ? String.fromCodePoint(n) : ' ';
				}
				return ENTITIES[e.toLowerCase()] ?? m;
			})
			.replace(/\s+/g, ' ')
			.trim()
			.normalize('NFC')
	);
}
