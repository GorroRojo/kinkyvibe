/**
 * «Avisame cuando haya otra edición» (docs/formularios.md, «Avisar de la próxima edición»): un
 * ajuste de un formulario de un evento que es parte de una serie. Prendido, al final del formulario
 * va una casilla fija (`seriesQuestion`, src/lib/utils/formularios.js); si quien responde la marca,
 * queda en «Avisame si se repite» de esa serie (src/lib/server/series/subscriptions.js), sin mail
 * de confirmar, porque ya sabemos que el mail es suyo:
 *
 * - «quienes tenían entrada», entrada 1: el mail de la compra (el link personal le llegó ahí);
 * - «con cuenta», o con sesión de cuenta en la entrada 2, 3…: la cuenta (`subscribeAccount`);
 * - la entrada 2, 3… sin sesión: no hay un mail suyo; la página dice dónde anotarse.
 *
 * La respuesta a la casilla se guarda como cualquier otra; la suscripción no dice de qué formulario
 * vino.
 */
import { siteTags, seriesPage } from '$lib/server/series/index.js';
import { markEditionsSeen } from '$lib/server/series/notify.js';
import { subscribeAccount, subscribeKnownEmail } from '$lib/server/series/subscriptions.js';
import { getEventMeta, listEventMetas } from '$lib/server/tickets/events.js';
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
 * Si no se puede leer, ninguno (el ajuste no se ofrece).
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
 * @typedef {{ state: 'confirmed' | 'none' | 'error', series: { name: string, href: string }[],
 *   message?: string }} SeriesSignup Lo que ve quien respondió: `confirmed`, quedó anotade;
 *   `none`, no tenemos un mail suyo (la página dice dónde anotarse); `error`, el mensaje.
 */

/**
 * Anota en las series del evento a quien marcó la casilla. Nunca tira: si algo falla, `error` (la
 * respuesta ya se guardó).
 *
 * @param {import('@sveltejs/kit').RequestEvent} event
 * @param {D1Database} db
 * @param {{ eventSlug: string | null }} form
 * @param {{ email: string | null, accountId: string | null }} who `email`: uno que sabemos que es
 *   de quien respondió (el de la compra, respondiendo con el link de la entrada 1); si no,
 *   `accountId`: su cuenta
 * @returns {Promise<SeriesSignup | null>} `null` si el evento no es de una serie
 */
export async function signUpForSeries(event, db, form, { email, accountId }) {
	/** @type {SeriesSignup['series']} */
	let shown = [];
	try {
		const found = await formEventSeries(form.eventSlug);
		if (!found.length) return null;
		shown = found.map(({ name, href }) => ({ name, href }));
		if (!email && !accountId) return { state: 'none', series: shown };
		const now = Date.now();
		for (const s of found) {
			// Como «Avisame»: las ediciones ya anunciadas no le llegan como nuevas.
			const page = await seriesPage(s.id, { tags: siteTags(), platform: event.platform, now });
			await markEditionsSeen(
				db,
				(page?.upcoming ?? []).map((e) => ({ series: s.id, slug: e.slug })),
				now
			);
			const r = email
				? await subscribeKnownEmail({ db, seriesTag: s.id, email, now })
				: await subscribeAccount({ db, seriesTag: s.id, accountId: String(accountId), now });
			if (!r.ok) return { state: 'error', series: shown, message: r.message };
		}
		return { state: 'confirmed', series: shown };
	} catch (e) {
		console.error('[formularios] anotar en la serie:', e);
		return {
			state: 'error',
			series: shown,
			message: 'No pudimos anotarte. Probá desde la página de la serie.'
		};
	}
}
