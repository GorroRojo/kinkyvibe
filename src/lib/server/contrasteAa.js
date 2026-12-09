/**
 * Interruptor «Más contraste y toques de 24 px» (`contraste_aa`, docs/interruptores.md): prendido,
 * el `<html>` de cada página lleva la clase `kv-aa` y los estilos que cuelgan de ella oscurecen el
 * rosa de la marca hasta 4,5:1 y llevan los chips chicos a 24 px (docs/estilo.md, «Contraste AA»).
 * Apagado, el HTML sale igual que siempre.
 *
 * La clase va en el HTML que arma el servidor (no la pone el navegador después): así la página
 * nunca se ve un instante con los colores de antes.
 */
import { getDB } from '$lib/server/db';
import { isFlagOn } from '$lib/server/flags.js';

/** La clase que prende los estilos (style.scss y los componentes la miran con `html.kv-aa`). */
export const CONTRASTE_AA_CLASS = 'kv-aa';

/** La etiqueta `<html>` de `src/app.html`. */
const HTML_TAG = '<html lang="es-AR">';

/**
 * El HTML con la clase en el `<html>` (si el pedazo lo trae).
 *
 * @param {string} html
 */
export function addContrasteAaClass(html) {
	return html.replace(HTML_TAG, `<html lang="es-AR" class="${CONTRASTE_AA_CLASS}">`);
}

/** @typedef {Parameters<import('@sveltejs/kit').Handle>[0]['resolve']} Resolve */

/**
 * `resolve` que, con el interruptor prendido, le pone la clase al `<html>` de la página (respeta un
 * `transformPageChunk` que ya venga). Lee el interruptor solo si el pedazo trae el `<html>`: las
 * respuestas que no son páginas no consultan nada.
 *
 * @param {Resolve} resolve
 * @returns {Resolve}
 */
export function withContrasteAa(resolve) {
	return (event, opts) => {
		const inner = opts?.transformPageChunk;
		return resolve(event, {
			...opts,
			transformPageChunk: async (input) => {
				const html = inner ? await inner(input) : input.html;
				if (html === undefined || !html.includes(HTML_TAG)) return html;
				const on = await isFlagOn(getDB(event.platform), 'contraste_aa');
				return on ? addContrasteAaClass(html) : html;
			}
		});
	};
}
