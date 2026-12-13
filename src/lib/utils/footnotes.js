/**
 * Las notas al pie de GFM (`texto[^1]` y `[^1]: la nota`, docs/enlaces.md) en castellano, iguales
 * en los dos caminos del cuerpo (HTML libre y la lista corta) y en la vista previa del panel.
 *
 * micromark las arma como GitHub: el número en `<sup>`, y al final del texto una
 * `<section class="footnotes">` con un título solo para lectores de pantalla y la lista de notas,
 * cada una con su «volver» (↩) al lugar del texto.
 */

/** El `id` del título de las notas (micromark lo escribe así, sin prefijo). */
export const FOOTNOTE_LABEL_ID = 'footnote-label';

/**
 * ¿Es el título de las notas? (también con el prefijo `user-content-` que le pone la limpieza).
 * No lleva el ancla «Enlace a esta sección» ni entra en el índice.
 *
 * @param {unknown} id
 */
export const isFootnoteLabelId = (id) =>
	typeof id === 'string' &&
	(id === FOOTNOTE_LABEL_ID || id === `user-content-${FOOTNOTE_LABEL_ID}`);

/**
 * El texto del «volver» de cada nota, para lectores de pantalla (el de GitHub, traducido): la
 * segunda vez que se cita la misma nota, «1-2».
 *
 * @param {number} referenceIndex
 * @param {number} rereferenceIndex
 */
export const footnoteBackLabel = (referenceIndex, rereferenceIndex) =>
	`Volver a la referencia ${referenceIndex + 1}${rereferenceIndex > 1 ? `-${rereferenceIndex}` : ''}`;

/**
 * Las opciones de `gfmFootnoteHtml` (micromark-extension-gfm-footnote).
 *
 * @param {{ clobberPrefix?: string }} [opts] `clobberPrefix`: el prefijo de los `id` (por defecto
 *   `user-content-`, como GitHub). El camino que limpia el HTML pasa `''`: la limpieza ya le pone
 *   `user-content-` a cada `id`, y después se ajustan los links (`rehypeProfileLinks`).
 */
export const footnoteOptions = ({ clobberPrefix } = {}) => ({
	label: 'Notas',
	labelAttributes: 'class="visually-hidden"',
	backLabel: footnoteBackLabel,
	...(clobberPrefix === undefined ? {} : { clobberPrefix })
});
