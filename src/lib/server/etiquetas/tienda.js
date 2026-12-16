/**
 * Las categorías de la tienda vinculadas a una etiqueta (`data.tienda_categorias`, los ids de
 * Tiendanube como texto): la página de la Kinkipedia muestra «En la tienda» con sus productos con
 * stock (docs/tienda.md, src/lib/server/tienda/vidriera.js). Se eligen en Etiquetas › «Entrada de
 * la Kinkipedia», entre las que tiene el espejo.
 */
import { VersionConflictError, ObjectError } from '$lib/server/objects/errors.js';
import { saveObject } from '$lib/server/objects/save.js';
import { TAG_TYPE } from '$lib/server/objects/types/etiqueta.js';
import { panelSource } from '$lib/server/contenido/author.js';
import { isMissingTableError } from '$lib/server/db';
import { SHOWCASE_KEYS_MAX, storeCategories, textList } from '$lib/server/tienda/vidriera.js';
import { clearTagSourceCache } from './source.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('$lib/server/objects/read.js').StoredObject} StoredObject */

/**
 * Para el editor: las categorías del espejo (con las vinculadas que ya no están) y cuáles están
 * vinculadas. Sin la tabla del espejo, ninguna.
 *
 * @param {D1Database} db
 * @param {StoredObject} tag
 */
export async function tagStoreCategories(db, tag) {
	const linked = textList(tag.data.tienda_categorias);
	/** @type {Awaited<ReturnType<typeof storeCategories>>} */
	let all = [];
	try {
		all = await storeCategories(db);
	} catch (e) {
		if (!isMissingTableError(e)) throw e;
	}
	const known = new Set(all.map((c) => c.id));
	const gone = linked
		.filter((id) => !known.has(id))
		.map((id) => ({ id, name: `#${id} (ya no está en la tienda)`, visible: 0 }));
	return { categories: [...all, ...gone], linked, version: tag.version };
}

/**
 * Guarda las categorías vinculadas (reemplaza las que había; ninguna las saca). Lo demás de la
 * etiqueta queda como estaba.
 *
 * @param {D1Database} db
 * @param {StoredObject} tag
 * @param {string[]} ids
 * @param {{ version: number, actor: string }} opts
 * @returns {Promise<{ ok: true, count: number } | { ok: false, status: number, message: string }>}
 */
export async function saveTagStoreCategories(db, tag, ids, { version, actor }) {
	const list = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
	if (list.length > SHOWCASE_KEYS_MAX) {
		return {
			ok: false,
			status: 400,
			message: `Elegí ${SHOWCASE_KEYS_MAX} categorías como mucho.`
		};
	}
	/** @type {Record<string, unknown>} */
	const data = { ...tag.data };
	if (list.length) data.tienda_categorias = list;
	else delete data.tienda_categorias;
	try {
		await saveObject(
			db,
			{ id: tag.id, type: TAG_TYPE, version, title: tag.title, data },
			{ actor, ...panelSource('panel') }
		);
		return { ok: true, count: list.length };
	} catch (e) {
		if (e instanceof VersionConflictError) {
			return {
				ok: false,
				status: 409,
				message:
					'Alguien más guardó cambios en esta etiqueta mientras tanto, así que no guardamos esto. Recargá la página y volvé a elegir.'
			};
		}
		if (e instanceof ObjectError) {
			const details = e.errors.map((x) => x.message).join(' ');
			return { ok: false, status: 400, message: details ? `${e.message} ${details}` : e.message };
		}
		throw e;
	} finally {
		clearTagSourceCache();
	}
}
