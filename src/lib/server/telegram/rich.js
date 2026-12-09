/**
 * Mensajes enriquecidos del bot (Bot API 10.1–10.3, «Rich messages»; docs/telegram.md, «Mensajes
 * enriquecidos y compartir»): la tarjeta compacta de Buscar y las secciones en el chat privado
 * (compact.js: el título, qué es, la fecha y el lugar de un evento, el resumen y las etiquetas, como
 * un ítem de las listas del sitio) con la foto arriba y un pie, y «Ver en el sitio» en los botones.
 * Nunca el texto de la página (gorrite, 8/12). Detrás del interruptor `telegram_enriquecido`.
 *
 * Sin reglas propias de visibilidad: las partes salen de compact.js (el índice público de la
 * búsqueda). Se arma con el HTML de los mensajes enriquecidos (`InputRichMessage.html`): `<h3>`,
 * `<p>`, `<i>`, `<tg-time>`, `<figure><img>` y `<footer>`. Funciones puras.
 */
import { escapeHtml } from './format.js';
import { compactTypeLabel } from './compact.js';
import { botText } from './texts.js';

/** @typedef {import('$lib/utils/search').SearchDoc} SearchDoc */
/** @typedef {ReturnType<typeof import('./compact.js').compactParts>} CompactParts */
/**
 * Lo que va en `rich_message` (`InputRichMessage`, con `html`).
 *
 * @typedef {{ html: string }} RichMessage
 */

/** Los tipos que van enriquecidos (amigues sigue con la tarjeta de texto, con su foto). */
const RICH_TYPES = new Set(['wiki', 'serie', 'material', 'calendario']);

/**
 * El mensaje enriquecido de la tarjeta compacta, o `null` si no va (amigues, o algo sin resumen
 * que no es un evento: ahí alcanza la tarjeta de texto).
 *
 * @param {SearchDoc} doc
 * @param {CompactParts} parts las de compact.js (ya escapadas)
 * @param {{ photo?: string | null }} [opts] `photo`: una imagen ya achicada del sitio
 * @returns {RichMessage | null}
 */
export function richDocMessage(doc, parts, { photo = null } = {}) {
	if (!RICH_TYPES.has(doc.c)) return null;
	if (doc.c !== 'calendario' && !parts.summary) return null;
	const title = parts.title.replace(/^<b>|<\/b>$/g, '');
	/** @type {string[]} */
	const blocks = [];
	if (photo) blocks.push(`<figure><img src="${escapeHtml(photo)}"/></figure>`);
	blocks.push(`<h3>${title}</h3>`);
	for (const line of parts.meta) blocks.push(`<p>${line}</p>`);
	if (parts.summary) blocks.push(`<p><i>${parts.summary}</i></p>`);
	if (parts.tags) blocks.push(`<p>${parts.tags}</p>`);
	blocks.push(
		`<footer>${escapeHtml(botText('compartir.pie', { tipo: compactTypeLabel(doc, undefined) }))}</footer>`
	);
	return { html: blocks.join('') };
}
