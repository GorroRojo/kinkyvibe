/**
 * «Dirección de la página» en el editor de un material, un perfil o un evento (ítem `url-cambiar`):
 * lo que necesita el formulario (`SlugChange.svelte`) y su acción `?/direccion`. El cambio mismo y
 * sus reglas están en src/lib/server/objects/slugChange.js.
 */

import { fail, redirect } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { getDB } from '$lib/server/db';
import { logAdminAction } from './audit.js';
import { ObjectError } from '$lib/server/objects/errors.js';
import {
	SLUG_CHANGE_TYPES,
	changeObjectSlug,
	findByUrl,
	slugChangeBlock
} from '$lib/server/objects/slugChange.js';

/** @typedef {{ slug: string, base: string, blocked: string | null }} SlugChangeState */

/**
 * Lo que muestra el formulario: la dirección de hoy y, si no se puede cambiar, por qué. Sin base
 * (o si el objeto no está), `null`: no se muestra.
 *
 * @param {App.Platform | undefined} platform
 * @param {string} type
 * @param {string} urlSlug la dirección de la página del panel (`params.slug`)
 * @returns {Promise<SlugChangeState | null>}
 */
export async function slugChangeState(platform, type, urlSlug) {
	const db = getDB(platform);
	const def = SLUG_CHANGE_TYPES[type];
	if (!db || !def) return null;
	try {
		const object = await findByUrl(db, type, urlSlug);
		if (!object) return null;
		return { slug: urlSlug, base: def.base, blocked: await slugChangeBlock(db, object) };
	} catch (e) {
		// Sin la migración 0088 todavía, el editor sigue igual, sin el formulario.
		console.error('[direcciones viejas] no se pudo leer:', e);
		return null;
	}
}

/**
 * La acción `?/direccion`: cambia la dirección y vuelve al editor en la dirección nueva.
 *
 * @param {string} type
 * @param {(slug: string) => string} adminPath la página del panel de ese objeto con esa dirección
 * @returns {import('@sveltejs/kit').Action<{ slug: string }>}
 */
export function slugChangeAction(type, adminPath) {
	return async ({ locals, url, platform, request, params }) => {
		const user = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { direccion: { message: 'No hay base de datos disponible.' } });
		const newSlug = String((await request.formData()).get('slug') ?? '').trim();
		const object = await findByUrl(db, type, params.slug);
		if (!object) return fail(404, { direccion: { message: 'Ese objeto ya no existe.' } });
		let result;
		try {
			result = await changeObjectSlug(db, { type, id: object.id, newSlug, actor: user.login });
		} catch (e) {
			if (!(e instanceof ObjectError)) throw e;
			return fail(e.status, {
				direccion: { message: e.errors[0]?.message ?? e.message, value: newSlug }
			});
		}
		if (!result.changed) return { direccion: { message: 'Es la misma dirección.' } };
		await logAdminAction(db, locals, {
			action: 'object.slug_change',
			targetType: type,
			targetId: object.id,
			summary: `Cambió la dirección de ${SLUG_CHANGE_TYPES[type].base}${object.slug} a ${result.path}`
		});
		redirect(303, `${adminPath(result.slug)}?direccion=cambiada`);
	};
}
