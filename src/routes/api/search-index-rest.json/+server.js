import { publicSearchIndex } from '$lib/server/search/publicIndex.js';
import { TAGGED_CACHE } from '$lib/server/etiquetas/cache.js';

// The second part of the search index (docs/buscar.md, «Cuerpo entero»): the rest of each body
// that /api/search-index.json cuts at `BODY_MAX`, by href. Built together with the index (same
// build, same memo, same cache headers) in $lib/server/search/publicIndex.js, so it only holds
// more of the same public docs. SearchPalette.svelte downloads it after the first search.
export const prerender = false;

/** @type {import("./$types").RequestHandler} */
export async function GET({ platform }) {
	const { restJson } = await publicSearchIndex(platform);
	return new Response(restJson, {
		headers: { 'content-type': 'application/json', ...TAGGED_CACHE }
	});
}
