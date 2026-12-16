/**
 * «Vincular» en Ventas › Tienda (docs/tienda.md): suma una marca de la tienda a «Marcas en la
 * tienda» de un perfil (`data.tienda_marcas`), con saveObject (historial y control de versión),
 * como si se escribiera en el editor del perfil. Si el perfil ya tiene esa marca (la misma clave
 * normalizada), no cambia nada.
 */
import {
	ObjectError,
	VersionConflictError,
	getObject,
	saveObject
} from '$lib/server/objects/index.js';
import { PROFILE_TYPE } from '$lib/server/cuentas/perfiles.js';
import { panelSource } from '$lib/server/contenido/author.js';
import { brandKey } from './marcas.js';
import { SHOWCASE_KEYS_MAX, textList } from './vidriera.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

const ADMIN_VIEWER = /** @type {const} */ ({ role: 'admin', id: 'panel' });

/**
 * @param {D1Database} db
 * @param {{ slug: string, brand: string, actor: string }} input
 * @returns {Promise<{ ok: true, title: string, id: number, changed: boolean } | { ok: false, status: number, message: string }>}
 */
export async function linkProfileBrand(db, { slug, brand, actor }) {
	const name = brand.trim();
	if (!slug || !brandKey(name))
		return { ok: false, status: 400, message: 'Falta la marca o el perfil.' };
	const profile = await getObject(db, { type: PROFILE_TYPE, slug }, ADMIN_VIEWER);
	if (!profile) return { ok: false, status: 404, message: 'Ese perfil ya no existe.' };
	const current = textList(profile.data.tienda_marcas);
	if (current.some((b) => brandKey(b) === brandKey(name))) {
		return { ok: true, title: profile.title, id: profile.id, changed: false };
	}
	if (current.length >= SHOWCASE_KEYS_MAX) {
		return {
			ok: false,
			status: 400,
			message: `«${profile.title}» ya tiene ${SHOWCASE_KEYS_MAX} marcas: sacá alguna en su editor.`
		};
	}
	try {
		await saveObject(
			db,
			{
				id: profile.id,
				type: PROFILE_TYPE,
				version: profile.version,
				title: profile.title,
				data: { ...profile.data, tienda_marcas: [...current, name] }
			},
			{ actor, ...panelSource('panel') }
		);
		return { ok: true, title: profile.title, id: profile.id, changed: true };
	} catch (e) {
		if (e instanceof VersionConflictError) {
			return { ok: false, status: 409, message: 'El perfil cambió recién: probá de nuevo.' };
		}
		if (e instanceof ObjectError) return { ok: false, status: 400, message: e.message };
		throw e;
	}
}
