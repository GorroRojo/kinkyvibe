/**
 * Etiquetas en direcciones: la forma "slug" de una etiqueta (espacios → guiones, como en
 * /wiki/Cine-para-Sucixs) y el camino de vuelta, de un segmento de URL a la etiqueta.
 *
 * Todo lo que recibe una etiqueta por la URL (/wiki/<término>, /api/series/<etiqueta>,
 * /ics/etiqueta/<etiqueta>.ics) la resuelve con `resolveTagSlug`, y todo lo que arma un link a
 * una etiqueta usa `tagSlug`. Así una etiqueta de varias palabras («Rancheadita Kinky») se
 * encuentra igual con «Rancheadita-Kinky», «Rancheadita Kinky» o «rancheadita-kinky», y los
 * alias (`aka`) llevan a la etiqueta de la que son alias.
 *
 * Funciones puras: andan en el navegador, en el servidor y en vitest.
 */

/**
 * La forma de una etiqueta en las direcciones: espacios → guiones. (Sin codificar: quien arma el
 * link usa encodeURIComponent.)
 *
 * @param {string} id
 */
export function tagSlug(id) {
	return String(id).replaceAll(' ', '-');
}

/** @param {string} s */
const fold = (s) => tagSlug(s).toLocaleLowerCase('es');

/**
 * El id cuya forma slug, sin mayúsculas, coincide con `key`. Si dos etiquetas solo difieren en
 * mayúsculas, gana la primera declarada.
 *
 * @param {TagManager} tagManager
 * @param {string} key
 */
function findFolded(tagManager, key) {
	return tagManager.tagIDs().find((id) => fold(id) === key);
}

/**
 * Sin tildes ni diéresis, para encontrar «dominacion» donde la etiqueta es «dominación». La eñe
 * se queda como está («ano» no lleva a «año»).
 *
 * @param {string} s
 */
const unaccent = (s) =>
	s
		.normalize('NFD')
		.replace(/(?<![nN])[\u0300-\u036f]|(?<=[nN])[\u0300-\u0302\u0304-\u036f]/g, '')
		.normalize('NFC');

/**
 * El único id que coincide sin tildes (ni mayúsculas) con `key`. Con dos o más, ninguno: un
 * link ambiguo no adivina.
 *
 * @param {TagManager} tagManager
 * @param {string} key
 */
function findUnaccented(tagManager, key) {
	const wanted = unaccent(key);
	const found = tagManager.tagIDs().filter((id) => unaccent(fold(id)) === wanted);
	return found.length === 1 ? found[0] : undefined;
}

/**
 * La etiqueta (ya resuelta si es un alias) que nombra un segmento de URL, o `undefined` si no
 * existe en el árbol. Prueba, en orden: tal cual (etiquetas con guiones propios, como
 * «Risk-Aware…»), con los guiones como espacios, comparando las formas slug sin mayúsculas y, si
 * nada coincide, sin tildes (un `[[dominacion]]` escrito sin tilde llega a «dominación»).
 *
 * @param {TagManager} tagManager
 * @param {string | undefined | null} segment ya decodificado (como `params` de SvelteKit)
 * @returns {ProcessedTag | undefined}
 */
export function resolveTagSlug(tagManager, segment) {
	const raw = String(segment ?? '').trim();
	if (!raw) return undefined;
	/** @param {string | undefined} id */
	const known = (id) => {
		if (!id) return undefined; // (el árbol tiene una etiqueta con id vacío)
		const t = tagManager.get(id);
		return t && !t.orphan ? t : undefined;
	};
	return (
		known(raw) ??
		known(raw.replaceAll('-', ' ')) ??
		known(findFolded(tagManager, fold(raw))) ??
		known(findUnaccented(tagManager, fold(raw)))
	);
}

/**
 * El id canónico de la etiqueta que nombra un segmento de URL, o `null` si no existe.
 *
 * @param {TagManager} tagManager
 * @param {string | undefined | null} segment
 */
export function tagIdFromSlug(tagManager, segment) {
	return resolveTagSlug(tagManager, segment)?.id ?? null;
}
