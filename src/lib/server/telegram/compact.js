/**
 * La tarjeta compacta de algo del sitio, como un ítem de las listas del sitio (`PostListItem`):
 * el título, qué es (con la fecha y el lugar de un evento, o les autores y la fecha de un
 * material), el resumen, hasta 5 etiquetas y «+N» (cardTags.js), y nada del texto de la página
 * (gorrite, 8/12: «solo quiero la info como si fuera un PostListItem»). La usan el modo inline,
 * «📤 Mandar a un chat» de la Mini App y la tarjeta de Buscar y las secciones en el chat
 * (docs/telegram.md, «Modo inline»).
 *
 * Sin reglas propias de visibilidad: todo sale del índice público de la búsqueda (`SearchDoc`) y,
 * de un evento, de lo mismo que su tarjeta (el lugar como lo muestra su página y la venta).
 * Funciones puras; todo lo que viene del sitio va escapado.
 */
import { KIND_LABELS } from '$lib/utils/perfiles.js';
import { argDateList } from '$lib/utils/dates.js';
import { cardTags } from '$lib/utils/cardTags.js';
import { escapeHtml } from './format.js';
import { truncate } from './keyboards.js';
import { tgTime } from './screens.js';
import { botText } from './texts.js';

/** @typedef {import('$lib/utils/search').SearchDoc} SearchDoc */
/** @typedef {import('./inline.js').InlineExtra} InlineExtra */
/** @typedef {import('./inline.js').InlineEventInfo} InlineEventInfo */

/** El ícono de cada tipo, en la lista y en la tarjeta. @type {Readonly<Record<SearchDoc['c'], string>>} */
export const TYPE_EMOJI = Object.freeze({
	calendario: '📅',
	material: '📚',
	wiki: '📖',
	serie: '📖',
	amigues: '👥'
});

/** Largo máximo del resumen en la tarjeta (el de la lista del sitio no se corta, pero es corto). */
export const COMPACT_SUMMARY_MAX = 300;

/** Las etiquetas que el sitio no muestra como chip (PostListItem la muestra como marca). */
const HIDDEN_TAGS = new Set(['KinkyVibe']);

/**
 * El ícono de un material, como en la lista del sitio: pago, descargable, interactivo o para leer.
 *
 * @param {SearchDoc} doc
 */
function materialIcon(doc) {
	const g = doc.g ?? [];
	if (g.includes('pago')) return '🛒';
	if (g.includes('descargable')) return '⬇️';
	if (g.includes('interactivo')) return '👆';
	return TYPE_EMOJI.material;
}

/**
 * Qué es, en texto plano: «Material», «Kinkipedia», «Serie de eventos» o el tipo de perfil.
 *
 * @param {SearchDoc} doc
 * @param {InlineExtra | undefined} extra
 */
export function compactTypeLabel(doc, extra) {
	if (doc.c === 'calendario') return botText('compartir.tipo_evento');
	if (doc.c === 'serie') return botText('sitio.tipo_serie');
	if (doc.c === 'wiki') return botText('sitio.tipo_wiki');
	if (doc.c === 'amigues')
		return (
			KIND_LABELS[/** @type {keyof typeof KIND_LABELS} */ (extra?.kind ?? '')] ??
			KIND_LABELS.persona
		);
	return botText('sitio.tipo_material');
}

/**
 * Los nombres visibles de las etiquetas de la tarjeta (como la fila de chips de la lista: sin
 * «KinkyVibe» ni la etiqueta de la propia entrada de la Kinkipedia), hasta 5, y cuántas quedan.
 *
 * @param {SearchDoc} doc
 * @param {Readonly<Record<string, readonly string[]>> | undefined} tagNames id → [nombre, …alias]
 */
export function compactTags(doc, tagNames) {
	const own = doc.t.trim().toLowerCase();
	/** @type {string[]} */
	const names = [];
	for (const id of doc.g ?? []) {
		if (HIDDEN_TAGS.has(id)) continue;
		const name = (tagNames?.[id]?.[0] ?? id).trim();
		if (!name || names.includes(name)) continue;
		if ((doc.c === 'wiki' || doc.c === 'serie') && name.toLowerCase() === own) continue;
		names.push(name);
	}
	return cardTags(names);
}

/**
 * Las partes de la tarjeta, ya en HTML de Telegram (escapado): el título, las líneas de qué es
 * (en un evento: la fecha, el lugar y la venta si no se puede comprar), el resumen y las
 * etiquetas. Las dos formas (el texto y el mensaje enriquecido) salen de acá.
 *
 * @param {SearchDoc} doc
 * @param {InlineExtra | undefined} extra
 * @param {InlineEventInfo | undefined} event
 * @param {{ now: number, title: string, tagNames?: Readonly<Record<string, readonly string[]>> }} opts
 *   `title`: como lo muestra cada tarjeta (con su ícono)
 * @returns {{ title: string, meta: string[], summary: string, tags: string }}
 */
export function compactParts(doc, extra, event, { now, title, tagNames }) {
	/** @type {string[]} */
	const meta = [];
	if (doc.c === 'calendario') {
		const when = doc.d ? tgTime(doc.d, now) : '';
		meta.push(when ? `📅 ${when}` : `📅 ${escapeHtml(compactTypeLabel(doc, extra))}`);
		if (event?.place) meta.push(`📍 ${escapeHtml(truncate(event.place, 200))}`);
		if (event?.ticket?.kind === 'note') meta.push(`🎟 ${escapeHtml(event.ticket.text)}`);
	} else {
		const icon = doc.c === 'material' ? materialIcon(doc) : TYPE_EMOJI[doc.c];
		const bits = [compactTypeLabel(doc, extra)];
		if (doc.c === 'material') {
			const authors = (doc.a ?? []).filter(Boolean).join(', ');
			if (authors) bits.push(truncate(authors, 80));
			const date = doc.d ? argDateList(doc.d, { time: false, now }) : '';
			if (date) bits.push(date);
		}
		meta.push(`${icon} ${escapeHtml(bits.join(' · '))}`);
	}
	const summary = (doc.s ?? '').replace(/\s+/g, ' ').trim();
	const { shown, extra: more } = compactTags(doc, tagNames);
	const tags = shown.length
		? `🏷 ${escapeHtml(shown.join(' · '))}${more > 0 ? ` +${more}` : ''}`
		: '';
	return {
		title: `<b>${escapeHtml(truncate(title, 200))}</b>`,
		meta,
		summary: summary ? escapeHtml(truncate(summary, COMPACT_SUMMARY_MAX)) : '',
		tags
	};
}

/**
 * La tarjeta como texto (`parse_mode: HTML`): un renglón por parte, el resumen aparte.
 *
 * @param {ReturnType<typeof compactParts>} parts
 */
export function compactText({ title, meta, summary, tags }) {
	const head = [title, ...meta].join('\n');
	const rest = [summary, tags].filter(Boolean).join('\n');
	return rest ? `${head}\n\n${rest}` : head;
}
