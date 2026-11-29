/**
 * «Anotar en la serie» (docs/formularios.md): una «Casilla» de un formulario de un evento que es
 * parte de una serie puede anotar a quien la marca en «Avisame si se repite» de esa serie, con el
 * mecanismo de siempre (src/lib/server/series/subscriptions.js):
 *
 * - con sesión de cuenta, la cuenta (`subscribeAccount`, como «Avisame» con cuenta);
 * - si no, un mail con el link de confirmar (`subscribeEmail`: nunca se anota un mail sin
 *   confirmar, con los mismos límites y el mismo tiempo de respuesta), al mail de la compra en la
 *   entrada 1 de un link personal, o al que escribió la persona en uno «Con nombre»;
 * - en la entrada 2, 3… de un link personal sin sesión, no: el único mail es el de quien compró,
 *   que no lo pidió. La página dice dónde anotarse.
 *
 * La respuesta a la casilla no se guarda (`validateFormAnswers`) y la suscripción no dice de qué
 * formulario vino: en un formulario anónimo, nada une la respuesta con quien se anotó.
 */
import { dev } from '$app/environment';
import { clientOf } from '$lib/server/cuentas/web.js';
import { siteTags, seriesPage } from '$lib/server/series/index.js';
import { markEditionsSeen } from '$lib/server/series/notify.js';
import {
	SUBSCRIBE_MIN_MS,
	subscribeAccount,
	subscribeEmail
} from '$lib/server/series/subscriptions.js';
import { seriesSender } from '$lib/server/series/web.js';
import { getEventMeta, listEventMetas } from '$lib/server/tickets/events.js';
import { siteOrigin } from '$lib/server/tickets/index.js';
import { eventSeriesTags, tagPagePath } from '$lib/utils/series.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

/**
 * Las series de un evento: id, nombre y página. Ninguna si no existe o no es de una serie.
 *
 * @param {Record<string, any> | null | undefined} meta el frontmatter del evento
 * @param {TagManager} [tags]
 */
export function seriesOfEventMeta(meta, tags = siteTags()) {
	return eventSeriesTags(meta?.tags).map((id) => ({
		id,
		name: tags.get(id)?.visible_name ?? id,
		href: tagPagePath(id)
	}));
}

/**
 * Las series del evento de un formulario (ninguna si no tiene evento).
 *
 * @param {string | null} eventSlug
 */
export async function formEventSeries(eventSlug) {
	if (!eventSlug) return [];
	return seriesOfEventMeta(await getEventMeta(eventSlug));
}

/**
 * Para el editor: dirección de cada evento → los nombres de sus series (solo los que tienen).
 * Si no se puede leer, ninguno (el editor dice que hace falta una serie).
 *
 * @param {readonly string[]} slugs
 * @returns {Promise<Record<string, string[]>>}
 */
export async function seriesNamesByEvent(slugs) {
	const wanted = new Set(slugs);
	/** @type {Record<string, string[]>} */
	const out = {};
	try {
		const tags = siteTags();
		for (const { slug, meta } of await listEventMetas()) {
			if (!wanted.has(slug)) continue;
			const names = seriesOfEventMeta(meta, tags).map((s) => s.name);
			if (names.length) out[slug] = names;
		}
	} catch (e) {
		console.error('[formularios] series de los eventos:', e);
	}
	return out;
}

/**
 * @typedef {{ state: 'pending' | 'confirmed' | 'none' | 'error', series: { name: string,
 *   href: string }[], message?: string }} SeriesSignup Lo que ve quien respondió: `pending`,
 *   le mandamos el mail de confirmar; `confirmed`, quedó anotade (con cuenta); `none`, no
 *   sabemos su mail (la página dice dónde anotarse); `error`, el mensaje de las series.
 */

/**
 * Anota en las series del evento del formulario a quien marcó la casilla. Nunca tira: si algo
 * falla, `error` (la respuesta ya se guardó).
 *
 * @param {import('@sveltejs/kit').RequestEvent} event
 * @param {D1Database} db
 * @param {{ eventSlug: string | null }} form
 * @param {{ email: string | null }} who `email`: el mail que se puede confirmar (el de la compra en
 *   la entrada 1 o el escrito en uno «Con nombre»); con sesión de cuenta se usa la cuenta
 * @returns {Promise<SeriesSignup | null>} `null` si el evento no es de una serie
 */
export async function signUpForSeries(event, db, form, { email }) {
	/** @type {SeriesSignup['series']} */
	let shown = [];
	try {
		const found = await formEventSeries(form.eventSlug);
		if (!found.length) return null;
		shown = found.map(({ name, href }) => ({ name, href }));
		const member = event.locals.member;
		if (!member && !email) return { state: 'none', series: shown };
		const now = Date.now();
		/** @type {SeriesSignup['state']} */
		let state = 'confirmed';
		for (const s of found) {
			// Como «Avisame»: las ediciones ya anunciadas no le llegan como nuevas.
			const page = await seriesPage(s.id, { tags: siteTags(), platform: event.platform, now });
			await markEditionsSeen(
				db,
				(page?.upcoming ?? []).map((e) => ({ series: s.id, slug: e.slug })),
				now
			);
			const r = member
				? await subscribeAccount({ db, seriesTag: s.id, accountId: member.id, now })
				: await subscribeEmail({
						db,
						seriesTag: s.id,
						seriesName: s.name,
						email,
						client: await clientOf(event),
						send: seriesSender(db, event.fetch),
						origin: siteOrigin(event.url),
						now,
						// El mismo tiempo de respuesta esté o no suscripte (en dev y tests, sin espera).
						minDurationMs: dev ? 0 : SUBSCRIBE_MIN_MS
					});
			if (!r.ok) return { state: 'error', series: shown, message: r.message };
			if (r.status === 'pending') state = 'pending';
		}
		return { state, series: shown };
	} catch (e) {
		console.error('[formularios] anotar en la serie:', e);
		return {
			state: 'error',
			series: shown,
			message: 'No pudimos anotarte en la serie. Probá desde la página del evento.'
		};
	}
}
