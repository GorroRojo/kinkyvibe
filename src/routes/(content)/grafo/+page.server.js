import { error } from '@sveltejs/kit';
import { getDB } from '$lib/server/db';
import { grafoObjetosEnabled } from '$lib/server/flags.js';
import { graphFor } from '$lib/server/contenido/grafo.js';
import { viewerFor } from '$lib/server/amigues/profiles.js';

/**
 * /grafo: el grafo de los objetos (prototipo, interruptor `grafo_objetos`; apagado, 404). Cada
 * persona ve solo lo que puede ver (src/lib/server/contenido/grafo.js).
 *
 * @type {import('./$types').PageServerLoad}
 */
export async function load({ platform, locals, setHeaders }) {
	if (!(await grafoObjetosEnabled(platform))) error(404, 'No encontramos esta página.');
	const db = getDB(platform);
	if (!db) return { graph: { nodes: [], links: [] } };
	if (locals.member || locals.user) setHeaders({ 'cache-control': 'private, no-store' });
	return { graph: await graphFor(db, viewerFor(locals)) };
}
