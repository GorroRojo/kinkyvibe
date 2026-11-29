/**
 * Contenido › Biblioteca: todo lo de la biblioteca (imágenes, documentos y videos) con dónde se usa
 * cada cosa, para buscar, subir y sacar (docs/imagenes.md). Buscar y «Cargar más» van por
 * `/imagenes` (la misma búsqueda que los selectores); subir, por POST `/imagenes`; sacar, por
 * DELETE `/imagenes/<id>` (borrado suave, que queda en «Recuperar» de Actividad). Deshacer es
 * la acción `recuperar` de acá (el mismo camino que «Recuperar»). «Editar» en cada tarjeta es la
 * acción `editar`: el nombre y, en una imagen, el texto alternativo, con la versión que se estaba
 * viendo, al historial y a Actividad (`library.edit`).
 *
 * Solo admins (como todo el panel).
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { getDB } from '$lib/server/db';
import { LIBRARY_PAGE, browseLibrary, editLibraryItem } from '$lib/server/media/library.js';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { panelRevisionStatement } from '$lib/server/contenido/author.js';
import { undoLibraryDeletionOf } from '$lib/server/admin/deletions.js';
import { libraryKind } from '$lib/utils/libraryFiles.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, url, platform }) {
	// Los loads corren en paralelo con el del layout: se controla acá también.
	const user = requireAdmin(locals, url);
	const q = (url.searchParams.get('q') ?? '').slice(0, 200);
	const kind = libraryKind(url.searchParams.get('tipo')) ?? 'todo';
	const db = getDB(platform);
	if (!db) {
		return { q, kind, items: [], more: false, error: 'Todavía no hay base en este sitio.' };
	}
	try {
		const { items, more } = await browseLibrary(db, {
			q,
			kind,
			viewer: { role: 'admin', id: user.login },
			limit: LIBRARY_PAGE
		});
		return { q, kind, items, more, error: '' };
	} catch (e) {
		console.log('biblioteca: no se pudo leer', e);
		return { q, kind, items: [], more: false, error: 'No pudimos leer la biblioteca.' };
	}
}

/** @type {import('./$types').Actions} */
export const actions = {
	/** «Deshacer» después de sacar algo: vuelve a la biblioteca. */
	recuperar: async ({ locals, url, platform, request }) => {
		const user = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { error: 'Todavía no hay base en este sitio.' });
		const id = Number((await request.formData()).get('id'));
		if (!Number.isSafeInteger(id) || id <= 0) return fail(400, { error: 'Falta qué recuperar.' });
		// Deshace su borrado (así también sale de «Recuperar» en Actividad).
		const done = await undoLibraryDeletionOf(db, { login: user.login, locals }, id);
		if (!done) return fail(404, { error: 'Ya no está borrado (o no existe).' });
		return { restored: id };
	},

	/** «Editar» en una tarjeta: el nombre y, en una imagen, el texto alternativo. */
	editar: async ({ locals, url, platform, request }) => {
		const user = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { error: 'Todavía no hay base en este sitio.' });
		const form = await request.formData();
		const id = Number(form.get('id'));
		const version = Number(form.get('version'));
		if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(version)) {
			return fail(400, { error: 'Falta qué editar.' });
		}
		const res = await editLibraryItem(
			db,
			{ id, version, title: form.get('title'), alt: form.get('alt') },
			{ actor: user.login, also: (self) => [panelRevisionStatement(db, self, 'panel')] }
		);
		if (!res.ok) return fail(res.status, { error: res.error, id });
		if (res.changed) {
			const what = res.item.kind === 'imagen' ? 'la imagen' : 'el archivo';
			const renamed = res.before.title !== res.item.title;
			await logAdminAction(db, locals, {
				action: 'library.edit',
				targetType: 'library',
				targetId: id,
				summary: renamed
					? `Editó ${what} «${res.before.title}» de la biblioteca (ahora «${res.item.title}»)`
					: `Editó ${what} «${res.item.title}» de la biblioteca`,
				detail: {
					title: renamed ? { before: res.before.title, after: res.item.title } : undefined,
					alt:
						res.item.kind === 'imagen' &&
						res.before.kind === 'imagen' &&
						res.before.alt !== res.item.alt
							? { before: res.before.alt, after: res.item.alt }
							: undefined
				}
			});
		}
		return { edited: res.item };
	}
};
