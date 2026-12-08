/**
 * Las formas nuevas del enlace `[[…]]` de docs/enlaces.md, las de Obsidian:
 *
 * - `[[Consentimiento|lo que dijimos]]`: otro texto visible (en una tabla, `[[a\|b]]`);
 * - `[[Consentimiento#En la práctica]]`: a una sección, que se ve «Consentimiento > En la
 *   práctica» (como en Obsidian); `[[#En la práctica]]`, a una sección de la misma página;
 * - y juntas: `[[Consentimiento#En la práctica|lo que dijimos]]` (o con la forma vieja,
 *   `[[Consentimiento#En la práctica : lo que dijimos]]`).
 *
 * Los dos caminos del cuerpo (src/lib/server/contenido/freeHtml.js y
 * src/lib/utils/markdownPreview.js) mandan acá solo los `[[…]]` con `|` o `#`: los demás
 * (`[[término]]`, `[[término : texto]]`) siguen como siempre, así los textos guardados se ven igual.
 * Como hoy, un `[[…]]` lleva a la Kinkipedia (`/wiki/<término>`, sin mayúsculas y con guiones).
 * El párrafo (`#^a1b2`) es «más adelante»: por ahora lleva a la página, sin sección.
 */
import { slug } from 'github-slugger';

/** ¿Es una de las formas nuevas (con `|` o `#`)? @param {string} inner lo de adentro de `[[…]]` */
export const isNewWikiLink = (inner) => /[|#]/.test(inner);

/**
 * @param {string} inner lo de adentro de `[[…]]`
 * @returns {{ href: string, text: string } | null} `null`: no es un enlace (nada que nombrar)
 */
export function parseWikiLink(inner) {
	let target = inner;
	/** @type {string | undefined} */
	let text;
	const old = target.indexOf(' : ');
	const pipe = target.indexOf('|');
	if (old >= 0 && (pipe < 0 || old < pipe)) {
		text = target.slice(old + 3);
		target = target.slice(0, old);
	} else if (pipe >= 0) {
		text = target.slice(pipe + 1);
		// `\|` dentro de una tabla: la barra es del separador.
		target = target.slice(0, pipe).replace(/\\$/, '');
	}
	const hash = target.indexOf('#');
	const term = (hash >= 0 ? target.slice(0, hash) : target).trim();
	let section = hash >= 0 ? target.slice(hash + 1).trim() : '';
	if (section.startsWith('^')) section = '';
	if (!term && !section) return null;
	const page = term ? '/wiki/' + term.replaceAll(' ', '-').toLowerCase() : '';
	const href = page + (section ? '#' + slug(section) : '');
	const shown = text?.trim() || (term && section ? `${term} > ${section}` : term || section);
	return { href, text: shown };
}
