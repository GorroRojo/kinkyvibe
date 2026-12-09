import { error } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import {
	NOT_IN_DB,
	confirmKindAction,
	editorPageData,
	saveProfileAction
} from '$lib/server/admin/amiguesRoutes.js';
import { objectPageVisits } from '$lib/server/admin/pageVisits.js';
import { slugChangeAction, slugChangeState } from '$lib/server/admin/slugChangeRoutes.js';

/**
 * El editor de un perfil, solo en la base («solo base»: publica al toque, con control de versión):
 * los creados en el panel, los de las cuentas, los lugares y las fichas importadas. Un perfil que
 * la base no tiene (una ficha del repo sin importar) da 404 con el aviso de importarla primero. La tarjeta «Visitas» de su página va
 * sin esperar (docs/analiticas.md, «Visitas de una página»).
 *
 * @type {import('./$types').PageServerLoad}
 */
export async function load(event) {
	requireAdmin(event.locals, event.url);
	const data = await editorPageData(event.platform, event.params.slug, event.locals);
	if (!data) error(404, NOT_IN_DB);
	return {
		...data,
		visits: objectPageVisits(event.platform, {
			kind: 'perfil',
			slugs: [data.profile.urlSlug, data.profile.slug, event.params.slug]
		}),
		// El formulario «Dirección de la página», sin esperar.
		direccion: slugChangeState(event.platform, 'perfil', data.profile.urlSlug)
	};
}

/** @type {import('./$types').Actions} */
export const actions = {
	guardarPerfil: saveProfileAction,
	confirmarTipo: confirmKindAction,
	direccion: slugChangeAction('perfil', (slug) => `/admin/comunidad/perfiles/${slug}`)
};
