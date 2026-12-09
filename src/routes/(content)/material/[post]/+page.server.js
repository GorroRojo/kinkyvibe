import { currentRelated, relatedPostsFor } from '$lib/utils';
import { mentionPronouns } from '$lib/server/pronouns';
import { error, redirect } from '@sveltejs/kit';
import { siteContent, sitePosts } from '$lib/server/contenido/posts.js';
import { viewerFor } from '$lib/server/amigues/profiles.js';
import { personasForPage } from '$lib/server/personas/index.js';
import { getDB } from '$lib/server/db';
import { relatedWithVenuePlaces } from '$lib/server/amigues/venues.js';
import { ticketStatesFor } from '$lib/server/tickets/listStates.js';
import { askPostPageEarly } from '$lib/server/contenido/adelantar.js';
import { authorLinksFrom } from '$lib/utils/jsonLd.js';
import { wikiLinkedTags } from '$lib/server/wiki/site.js';
import { linksHere } from '$lib/server/contenido/loQueEnlaza.js';
import { materialCard } from '$lib/server/ogObjeto.js';
import { noaiPorPostEnabled } from '$lib/server/flags.js';

/** @type {import("./$types").PageServerLoad} */
export async function load({ params, platform, locals, setHeaders }) {
	// La lista de publicaciones (para "Más cosas de…" y los pronombres) se lee a la par del post: la
	// base está lejos y cada consulta que espera a otra es una ida y vuelta más. Con un 404 o una
	// redirección nadie la espera: que un error suyo no quede sin atender (más abajo se espera la
	// original, que sigue tirando como antes).
	const postsP = sitePosts(platform);
	postsP.catch(() => {});
	// Los lugares de «Más cosas de…» y las personas, adelantados con lo que saben las listas
	// (src/lib/server/contenido/adelantar.js): en la misma ida que el post.
	askPostPageEarly(platform, locals, 'material', params.post);
	// «Lo que enlaza acá» (interruptor `lo_que_enlaza`), por la dirección: en la misma ida que el
	// post. Nunca tira; con un 404 se descarta.
	const linksHereP = linksHere(platform, locals, { category: 'material', slug: params.post });
	// El post de la base (con su texto ya armado); si la base no lo tiene, o quien mira no lo puede
	// ver, 404. Si redirige (a la tienda, por ejemplo), la redirección sale apenas leído el objeto
	// (`followRedirect`), sin leer ni armar lo demás.
	const found = await siteContent(platform, 'material', params.post, {
		viewer: viewerFor(locals),
		followRedirect: true
	});
	if (!found) error(404, 'Not found');
	if (found.meta.force_unpublished) setHeaders({ 'cache-control': 'private, no-store' });
	const { html, css, parts, ...post } = found;
	if (post.meta?.redirect) {
		redirect(307, post.meta.link);
	}
	const posts = await postsP;
	const related = currentRelated(relatedPostsFor(post.meta, posts));
	// Lo demás, a la par. La venta mira solo qué eventos son y cuándo empiezan (el lugar vinculado
	// cambia el «Dónde», nada más): no espera a los lugares.
	// Prototipo «noai» por publicación: `noai: true` en los datos del material (va a `extra`).
	const noaiValue = /** @type {{ noai?: unknown }} */ (post.meta).noai;
	const noaiAsked =
		noaiValue === true ||
		(typeof noaiValue === 'string' && ['true', 'sí', 'si', 'yes', '1'].includes(noaiValue));
	const [withPlaces, ticketStates, pronouns, personas, wikiTags, linksHereList, noaiOn] =
		await Promise.all([
			// Un lugar vinculado manda sobre el «Dónde» del .md de cada evento.
			relatedWithVenuePlaces(getDB(platform), related),
			// «Comprar entradas» / «Agotadas» en las tarjetas de "Más cosas de…".
			ticketStatesFor(platform, related.relatedPosts),
			mentionPronouns(platform, posts),
			// Personas con su rol (`null` si no hay nada que mostrar).
			personasForPage(platform, post.meta),
			// Las etiquetas cuyo chip lleva a la Kinkipedia.
			wikiLinkedTags(platform, post.meta?.tags).catch(() => []),
			linksHereP,
			// Prototipo «noai» por publicación (interruptor `noai_por_post`, apagado).
			noaiAsked ? noaiPorPostEnabled(platform) : false
		]);
	// Sin portada, la vista previa propia del material (docs/compartir.md); si falla, la por defecto.
	const ogCard = await materialCard(platform, params.post, { meta: post.meta, wikiTags }).catch(
		(e) => {
			console.error('[og] tarjeta del material:', e);
			return null;
		}
	);
	return {
		...post,
		ogCard,
		html,
		css,
		parts: parts ?? null,
		...withPlaces,
		ticketStates,
		pronouns,
		personas,
		// Los perfiles públicos de les autores para los datos estructurados (`url` del author):
		// de la lista que ve cualquiera, nunca de lo que ve quien tiene sesión.
		authorLinks: authorLinksFrom(post.meta.authors, posts, post.meta.postID),
		wikiTags,
		linksHere: linksHereList,
		noai: noaiAsked && Boolean(noaiOn)
	};
}
