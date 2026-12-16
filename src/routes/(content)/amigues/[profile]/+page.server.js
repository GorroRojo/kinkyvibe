import { error, fail, redirect } from '@sveltejs/kit';
import { sitePosts } from '$lib/server/contenido/posts.js';
import { getDB } from '$lib/server/db';
import { batchesReads } from '$lib/server/db/autoBatch.js';
import {
	askProfilePageEarly,
	findProfileForPage,
	profilePageFrom,
	rememberProfilePage
} from '$lib/server/amigues/pages.js';
import { createClaim } from '$lib/server/amigues/claims.js';
import { resolveProfileSlug } from '$lib/server/amigues/profiles.js';
import { clientAddress, clientHash } from '$lib/server/tickets/safeguards.js';
import { contentForProfilePage } from '$lib/server/personas/index.js';
import { siteWikiPosts, wikiLinkedTags } from '$lib/server/wiki/site.js';
import { mentionPronouns } from '$lib/server/pronouns';
import { followButtonState } from '$lib/server/sigo/button.js';
import { askVenuePlacesEarly } from '$lib/server/amigues/venues.js';
import { linksHere } from '$lib/server/contenido/loQueEnlaza.js';
import { profileCard } from '$lib/server/ogObjeto.js';
import { redirectPath } from '$lib/server/objects/slugChange.js';
import { tiendaEnabled } from '$lib/server/flags.js';
import { brandShowcase, showcaseOrNull, textList } from '$lib/server/tienda/vidriera.js';

/**
 * La página de un perfil, solo desde la base («solo base»), con la misma dirección que tenía la
 * ficha .md (/amigues/<slug viejo>). Si la base no tiene un perfil con esa dirección, o quien mira
 * no lo puede ver (oculto, sin aprobar, borrado), 404, aunque el .md siga en el repo (las fichas
 * sin importar se importan primero). Ver docs/amigues.md.
 *
 * El botón «Seguir» viene con la página (`follow`), así no se pide al cargar; si falla, sale sin
 * eso (`undefined`) y el botón lo pide como antes.
 *
 * @type {import("./$types").PageServerLoad}
 */
export async function load({ params, platform, locals, setHeaders }) {
	const db = getDB(platform);
	if (!db) error(404, 'Not found');
	// Una sola lectura de las publicaciones para toda la página (nadie las modifica), a la par del
	// perfil: la base está lejos y cada consulta que espera a otra es una ida y vuelta más. Si
	// falla, la página falla como antes (también antes de un 404).
	const postsP = sitePosts(platform);
	postsP.catch(() => {});
	const loadPosts = async () => [...(await postsP), ...(await siteWikiPosts(platform))];
	// Lo que se lee después de encontrar el perfil, adelantado con lo que encontró el pedido
	// anterior sin sesión (en la misma ida que la búsqueda; las de después reciben lo ya leído).
	const guess = askProfilePageEarly(db, params.profile, locals, postsP);
	// Los lugares de los eventos de «Más cosas de…», a la par (con lo que ya tiene el isolate).
	askVenuePlacesEarly(db);
	// «Participa en»: con la dirección del perfil adivinado o, si este isolate todavía no lo vio, con
	// la de la página (casi siempre la misma que la del objeto; si no, se pregunta aparte después).
	if (guess || (batchesReads(db) && !locals.user && !locals.member))
		contentForProfilePage(platform, guess?.object.slug ?? params.profile, loadPosts).catch(
			() => {}
		);
	// «Lo que enlaza acá» (interruptor `lo_que_enlaza`), por la dirección: en la misma ida que la
	// búsqueda del perfil. Nunca tira; con un 404 se descarta.
	const linksHereP = linksHere(platform, locals, { profile: params.profile });
	const found = await findProfileForPage(db, params.profile, locals);
	rememberProfilePage(params.profile, found, locals);
	if (!found) {
		// Una dirección que se cambió desde el panel lleva a la de hoy (url-cambiar).
		const moved = await redirectPath(db, 'perfil', params.profile);
		if (moved) redirect(301, moved);
		await postsP;
		error(404, 'Not found');
	}
	// «En la tienda» (interruptor `tienda`): los productos con stock de sus marcas, del espejo (una
	// consulta, en la misma ida que lo de abajo). Sin marcas, nada.
	const brands = textList(found.object.data.tienda_marcas);
	const tiendaP = brands.length
		? showcaseOrNull(tiendaEnabled(platform), () => brandShowcase(db, brands))
		: null;
	const [page, pronouns, participa, follow, linksHereList, tienda] = await Promise.all([
		profilePageFrom(db, found, locals, { posts: postsP }),
		// Los pronombres de las @menciones del texto.
		postsP.then((posts) => mentionPronouns(platform, posts)),
		// Eventos y publicaciones que nombran al perfil (por la dirección del objeto), por rol
		// (solo si el perfil es público; si no, `null`).
		contentForProfilePage(platform, found.object.slug, loadPosts),
		// «Seguir» (interruptor `lo_que_sigo`).
		followButtonState({ platform, locals }, 'perfil', String(found.object.id)).catch((e) => {
			console.error('[amigues] sigo:', e);
			return undefined;
		}),
		linksHereP,
		tiendaP
	]);
	if (page.private) setHeaders({ 'cache-control': 'private, no-store' });
	// No listado o «No aparecer en buscadores»: además del meta `robots`, la cabecera (la leen
	// también los buscadores que no miran el HTML, docs/seo.md).
	if (page.unlisted || page.noindex) setHeaders({ 'x-robots-tag': 'noindex' });
	// Las etiquetas cuyo chip lleva a la Kinkipedia (el árbol ya está leído: no suma consultas).
	const wikiTags = await wikiLinkedTags(platform, page.profile?.tags).catch(() => []);
	// Sin imagen, la vista previa propia del perfil (docs/compartir.md); fuera de los buscadores, no
	// (sigue la tarjeta del sitio). Si falla, la por defecto.
	const ogCard = await profileCard(platform, params.profile, {
		profile: page.profile,
		noindex: page.noindex,
		wikiTags
	}).catch((e) => {
		console.error('[og] tarjeta del perfil:', e);
		return null;
	});
	return {
		...page,
		pronouns,
		participa,
		follow,
		wikiTags,
		ogCard,
		linksHere: linksHereList,
		tienda
	};
}

/** @type {import("./$types").Actions} */
export const actions = {
	// "Es mi perfil": una cuenta con el permiso de perfiles pide hacerse cargo (lo aprueba une
	// admin). Sin base, como si no existiera; sin sesión, pide ingresar.
	esMiPerfil: async (event) => {
		const { params, platform, locals, request } = event;
		const db = getDB(platform);
		if (!db) error(404, 'Not found');
		if (!locals.member) return fail(401, { claim: { ok: false, message: 'Entrá para pedirlo.' } });
		const ref = await resolveProfileSlug(db, params.profile);
		const form = await request.formData();
		const message = form.get('mensaje');
		const result = await createClaim(db, {
			accountId: locals.member.id,
			profileId: ref?.id ?? 0,
			message: typeof message === 'string' ? message : '',
			connection: await clientHash(clientAddress(event))
		});
		if (!result.ok) {
			if (result.status === 404) error(404, 'Not found');
			return fail(result.status, { claim: { ok: false, message: result.message } });
		}
		return { claim: { ok: true, message: result.message } };
	}
};
