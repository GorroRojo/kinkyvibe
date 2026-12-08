/**
 * Agenda impresa: los eventos públicos de un rango de días con lo que necesita cada fila del
 * volante (docs/panel.md#agenda-impresa). Solo lee: los eventos listados del sitio
 * (`sitePosts`), su lugar como lo ve cualquiera (`feedVenues`: nunca una dirección oculta), sus
 * tipos de entrada (`getEventTicketsMany`) y su serie (ícono y descripción de la etiqueta). Lo
 * que se arma con eso está en $lib/utils/agendaImpresa.js (puro, con pruebas). Para los posts
 * de Instagram (docs/panel.md#instagram) cada fila trae además el resumen, la imagen, si es de
 * KinkyVibe, quién organiza y la segunda línea del lugar (`placeName`): el nombre del lugar cuando
 * es público, o, en un evento online, si queda grabado.
 */
import { sitePosts } from '$lib/server/contenido/posts.js';
import { feedVenues } from '$lib/server/amigues/venues.js';
import { siteTagManager } from '$lib/server/etiquetas/source.js';
import { getEventTicketsMany } from '$lib/server/tickets/events.js';
import { getDB, logDBError } from '$lib/server/db';
import { parseSiteDate } from '$lib/utils/dates.js';
import { flyerRow, inRange } from '$lib/utils/agendaImpresa.js';
import { seriesOfTags, seriesTagIds } from '$lib/utils/series.js';
import { KINKYVIBE_TAG, isKinkyVibePost } from '$lib/utils/propinas.js';
import { isPublicMediaUrl } from '$lib/utils/media.js';
import { ONLINE_PLACE_TEXT, recordedLine } from '$lib/utils/eventPlace.js';

/**
 * Lo que suman los posts de Instagram a cada fila. `fondoPrices`: en los eventos con el Fondo, sus
 * precios y etiquetas, para que la página rehaga el precio si se cambia el porcentaje
 * (`flyerPriceText`); `null` en los demás.
 * @typedef {{ summary: string, image: string, kinkyvibe: boolean, organizer: string,
 *   placeName: string, fondoPrices: { types: import('$lib/utils/agendaImpresa.js').FlyerTicketType[],
 *   tags: string[] } | null }} InstagramExtras
 */

/** @typedef {import('$lib/server/tickets/config.js').TicketType} TicketType */
/** @typedef {import('$lib/utils/ticketTiers.js').Tier} Tier */

/** @param {unknown} v */
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * El nombre del lugar, solo si es público: el del lugar vinculado con nivel «público» (su
 * dirección se ve), o el «Nombre del lugar» en texto libre de un evento sin lugar vinculado.
 * @param {Record<string, any>} meta
 * @param {import('$lib/utils/venues.js').VenueView | null | undefined} venue
 */
function publicPlaceName(meta, venue) {
	if (venue) return venue.level === 'public' ? text(venue.name) : '';
	return text(meta?.location) ? text(meta?.location_name) : '';
}

/**
 * @param {App.Platform | undefined} platform
 * @param {{ from: string, to: string }} range días en hora de Argentina (`parseRange`)
 * @param {{ now?: number, fondoPercent?: number | null }} [opts] `fondoPercent` (los posts de
 *   Instagram): el precio de los eventos con el Fondo prendido va con su descuento, el que paga la
 *   gente
 * @returns {Promise<(import('$lib/utils/agendaImpresa.js').FlyerRow & InstagramExtras & { start: string, series: string })[]>}
 */
export async function agendaImpresaRows(
	platform,
	range,
	{ now = Date.now(), fondoPercent = null } = {}
) {
	const posts = (await sitePosts(platform))
		.filter((p) => p.meta?.layout === 'calendario' && p.meta.status !== 'cancelado')
		.filter((p) => inRange(p.meta.start, range))
		.sort((a, b) => parseSiteDate(a.meta.start).getTime() - parseSiteDate(b.meta.start).getTime());
	if (!posts.length) return [];
	const slugs = posts.map((p) => String(p.meta.postID));
	const db = getDB(platform);
	const [venues, tickets, tags] = await Promise.all([
		// Si falla, sin el lugar de nadie (mejor vacío que una dirección que debía estar oculta).
		feedVenues(db, slugs).catch((/** @type {unknown} */ e) => {
			logDBError('agenda impresa: lugares', e);
			return null;
		}),
		getEventTicketsMany(slugs).catch((/** @type {unknown} */ e) => {
			logDBError('agenda impresa: entradas', e);
			return new Map();
		}),
		siteTagManager(platform)
	]);
	const seriesIds = seriesTagIds(tags);
	return posts.map((p) => {
		const slug = String(p.meta.postID);
		const eventTags = Array.isArray(p.meta.tags) ? p.meta.tags.map(String) : [];
		// La serie más específica con ícono (una edición especial antes que su serie madre).
		const ids = seriesOfTags(eventTags, seriesIds).reverse();
		const id = ids.find((x) => tags.get(x)?.icon) ?? ids[0];
		const tag = id ? tags.get(id) : undefined;
		const linked = venues === null ? { level: /** @type {const} */ ('hidden') } : venues.get(slug);
		const config = tickets.get(slug);
		const row = flyerRow(
			{
				slug,
				title: String(p.meta.title ?? ''),
				start: p.meta.start,
				tags: eventTags,
				meta: p.meta,
				venue: linked ?? null,
				types: config?.types ?? null,
				series: tag
					? {
							name: tag.visible_name ?? id,
							icon: tag.icon ?? '',
							description: typeof tag.description === 'string' ? tag.description : ''
						}
					: null
			},
			{ now, fondoPercent: config?.fondoEnabled ? fondoPercent : null }
		);
		const featured = text(p.meta.featured);
		const authors = Array.isArray(p.meta.authors) ? p.meta.authors.map(text) : [];
		const organizers = authors.filter((a) => a && a !== KINKYVIBE_TAG);
		return {
			...row,
			start: String(p.meta.start),
			series: tag ? (tag.visible_name ?? id) : '',
			summary: text(p.meta.summary),
			// Solo imágenes del propio sitio: la página las baja para meterlas en el PNG.
			image: featured.startsWith('/') || isPublicMediaUrl(featured) ? featured : '',
			kinkyvibe: isKinkyVibePost({ tags: eventTags }),
			organizer: organizers.join(' y '),
			// Online («Actividad online sincrónica»): la segunda línea dice si queda grabado, como
			// en los posts. Se cambia a mano en la página; los volantes siguen con «Online».
			placeName:
				row.place === ONLINE_PLACE_TEXT ? recordedLine(p.meta) : publicPlaceName(p.meta, linked),
			fondoPrices:
				config?.fondoEnabled && config.types.some((/** @type {TicketType} */ t) => !t.gorra)
					? {
							types: config.types.map((/** @type {TicketType} */ t) => ({
								price: t.price,
								gorra: Boolean(t.gorra),
								tiers:
									t.tiers?.map((/** @type {Tier} */ x) => ({
										price: x.price,
										until: x.until ?? null
									})) ?? null
							})),
							tags: eventTags
						}
					: null
		};
	});
}
