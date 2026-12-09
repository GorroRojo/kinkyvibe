/**
 * Limpieza del HTML de los textos de perfiles guardados en la base (el cuerpo de una ficha de
 * amigues), en el servidor, antes de `{@html}`. Es el ÚNICO lugar que decide qué HTML pasa: si
 * cambia la librería, cambia acá y nada más.
 *
 * La limpieza la hace `rehype-sanitize` (hast-util-sanitize, el mismo esquema que usa GitHub para
 * el markdown), partiendo de su `defaultSchema`, con estos cambios para lo que usan las fichas
 * (decisión P6.6: "lista corta de HTML para todes"):
 * - se suman `<u>` y los links `tel:`; las clases permitidas son solo las que usa el sitio
 *   (`wikilink` y `mention` en links, `p-pronouns` en `<small>`);
 * - las notas al pie de Markdown ($lib/utils/footnotes.js): `<section class="footnotes">`, su
 *   título `<h2 class="visually-hidden">` y las marcas `data-footnote-ref`/`-backref` de los links
 *   (sin otros atributos ni clases);
 * - se sacan CON su contenido: script, style, template, noscript, iframe, object, svg y math;
 * - todo lo demás que no está en el esquema se saca (las etiquetas desconocidas dejan su texto).
 *   Nada de `style`, `on…`, `srcdoc`, `javascript:` ni `data:`, ni `accessKey`/`tabIndex`.
 *
 * Después de limpiar, {@link rehypeProfileLinks} ajusta lo que el sitio quiere en todos los textos:
 * los links a otros sitios abren aparte sin `opener`/`referrer` y con `nofollow`, las imágenes cargan
 * de a poco (salvo la primera del texto de un perfil, que se pide primero; y solo de la biblioteca propia, `/media/…`: una imagen de otro sitio pierde su `src`,
 * como las imágenes de perfil) y un `<h1>` pasa a `<h2>` (el `<h1>` de la página es el nombre del
 * perfil).
 */
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { isPublicMediaUrl } from '../../utils/media.js';
import { addInlineNotes, wrapMarkdownTables } from '$lib/utils/markdownExtras.js';

const STRIP = ['script', 'style', 'template', 'noscript', 'iframe', 'object', 'svg', 'math'];

/** Atributos globales del esquema de base que los textos no usan. */
const NO_GLOBAL = ['accessKey', 'tabIndex'];

/**
 * Una imagen de la biblioteca propia (docs/imagenes.md): la dirección del sitio (`/media/…`) o,
 * fuera de producción, la misma imagen en el sitio público (`isPublicMediaUrl`, como las imágenes
 * viejas de legacyMedia.js). Nada de otros sitios ni direcciones como `//otro.sitio/…`.
 */
const OWN_MEDIA = /^\/media\/(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9][A-Za-z0-9/_.-]*$/;

/**
 * ¿Es el `src` de una imagen que se puede dejar? Solo imágenes de la biblioteca propia.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isOwnImageSrc(value) {
	if (typeof value !== 'string') return false;
	return OWN_MEDIA.test(value) || isPublicMediaUrl(value);
}

/** El esquema de los textos de perfiles. */
export const PROFILE_SCHEMA = Object.freeze({
	...defaultSchema,
	// `section`: la de las notas al pie (docs/enlaces.md), con su clase y nada más.
	tagNames: [...(defaultSchema.tagNames ?? []), 'u', 'section'],
	strip: [...new Set([...(defaultSchema.strip ?? []), ...STRIP])],
	attributes: {
		...defaultSchema.attributes,
		// Los atributos de todas las etiquetas, sin los que cambian el teclado de la página.
		'*': (defaultSchema.attributes?.['*'] ?? []).filter((a) => !NO_GLOBAL.includes(String(a))),
		// Las notas al pie: la marca del número y del «volver» ($lib/utils/footnotes.js).
		a: [
			...(defaultSchema.attributes?.a ?? []),
			['className', 'wikilink', 'mention', 'data-footnote-backref'],
			'dataFootnoteRef',
			'dataFootnoteBackref'
		],
		small: [['className', 'p-pronouns']],
		section: [['className', 'footnotes']],
		h2: [['className', 'visually-hidden']]
	},
	protocols: {
		...defaultSchema.protocols,
		href: [...(defaultSchema.protocols?.href ?? []), 'tel']
	}
});

/** El prefijo que la limpieza le pone a cada `id` (el de hast-util-sanitize). */
const CLOBBER_PREFIX = PROFILE_SCHEMA.clobberPrefix ?? 'user-content-';

/** Origen ficticio para entender rutas relativas. */
const BASE = 'https://kinkyvibe.invalid';

/**
 * ¿Es un link o una imagen que se puede dejar? Devuelve el valor limpio o `null`. (El esquema ya
 * decide los protocolos; esto lo usa el sitio para sus propias reglas, como los links externos.)
 *
 * @param {unknown} value
 * @param {{ image?: boolean }} [opts]
 * @returns {string | null}
 */
export function safeUrl(value, { image = false } = {}) {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	// Los navegadores ignoran espacios y controles dentro del esquema ("java\tscript:").
	if (!trimmed || [...trimmed].some((c) => c.charCodeAt(0) < 0x20)) return null;
	if (trimmed.startsWith('#')) return image ? null : trimmed;
	let url;
	try {
		url = new URL(trimmed, BASE);
	} catch {
		return null;
	}
	if (url.origin === BASE) return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? null : trimmed;
	const allowed = image ? ['https:', 'http:'] : ['https:', 'http:', 'mailto:', 'tel:'];
	return allowed.includes(url.protocol) ? trimmed : null;
}

/**
 * @param {any} node
 * @param {(el: any) => void} fn
 */
function eachElement(node, fn) {
	for (const child of node.children ?? []) {
		if (child.type === 'element') {
			fn(child);
			eachElement(child, fn);
		}
	}
}

/**
 * Plugin de unified que va DESPUÉS de limpiar: links externos, imágenes y títulos.
 *
 * Con `firstImageEager` (el texto de un perfil), la primera imagen que queda con `src` no carga de
 * a poco y se pide primero (`fetchpriority="high"`): suele ser lo más grande de la página (su LCP).
 * Las demás siguen cargando de a poco. Sin la opción (eventos, material, wiki), todas de a poco:
 * en un evento lo primero es el afiche.
 *
 * @param {{ firstImageEager?: boolean }} [opts]
 * @returns {(tree: any) => void}
 */
export function rehypeProfileLinks({ firstImageEager = false } = {}) {
	return (tree) => {
		let eagerLeft = firstImageEager;
		// La limpieza le pone `user-content-` a cada `id`, pero no a los links que lo nombran. En
		// las notas al pie (las que arma el markdown, con su marca `data-footnote-…`), un link a
		// `#x` que no existe y cuyo `#user-content-x` sí, va ahí. Los links a `#x` escritos a mano
		// quedan como estaban (así se dibujaban los textos guardados).
		/** @type {Set<string>} */
		const ids = new Set();
		eachElement(tree, (el) => {
			if (typeof el.properties?.id === 'string') ids.add(el.properties.id);
		});
		/** @param {string} id */
		const inPage = (id) =>
			!ids.has(id) && ids.has(`${CLOBBER_PREFIX}${id}`) ? `${CLOBBER_PREFIX}${id}` : id;
		eachElement(tree, (el) => {
			const props = (el.properties ??= {});
			if (el.tagName === 'h1') el.tagName = 'h2';
			if (el.tagName === 'a') {
				const footnote = 'dataFootnoteRef' in props || 'dataFootnoteBackref' in props;
				if (footnote && typeof props.href === 'string' && props.href.startsWith('#')) {
					props.href = `#${inPage(props.href.slice(1))}`;
				}
				if (footnote && Array.isArray(props.ariaDescribedBy)) {
					props.ariaDescribedBy = props.ariaDescribedBy.map((/** @type {unknown} */ id) =>
						inPage(String(id))
					);
				}
				const href = typeof props.href === 'string' ? props.href : '';
				delete props.target;
				delete props.rel;
				if (/^(https?:)?\/\//i.test(href)) {
					props.target = '_blank';
					props.rel = ['noopener', 'noreferrer', 'nofollow'];
				}
			}
			if (el.tagName === 'img') {
				if (!isOwnImageSrc(props.src)) delete props.src;
				if (eagerLeft && props.src) {
					eagerLeft = false;
					delete props.loading;
					props.fetchPriority = 'high';
				} else {
					props.loading = 'lazy';
				}
			}
		});
		// Tablas en su caja que se desliza y notas al pie al lado de su número (docs/enlaces.md):
		// después de limpiar, como en el camino libre.
		wrapMarkdownTables(tree);
		addInlineNotes(tree);
	};
}

/**
 * Los dos pasos juntos, como preset de unified: `processor.use(rehypeProfileHtml)`.
 * `any`: `rehype-sanitize` 5 está tipado contra unified 10 y `rehype` 13 trae unified 11 (el mismo
 * árbol hast; los tipos no se llevan). Volver a `import('unified').Preset` al subir rehype-sanitize.
 * @type {any}
 */
export const rehypeProfileHtml = {
	plugins: [[rehypeSanitize, PROFILE_SCHEMA], rehypeProfileLinks]
};

/**
 * Lo mismo para el texto de un perfil: la primera imagen se pide primero (ver
 * {@link rehypeProfileLinks}).
 * @type {any}
 */
export const rehypeProfilePageHtml = {
	plugins: [
		[rehypeSanitize, PROFILE_SCHEMA],
		[rehypeProfileLinks, { firstImageEager: true }]
	]
};
