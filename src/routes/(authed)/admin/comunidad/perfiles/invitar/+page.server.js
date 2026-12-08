/**
 * Comunidad › Perfiles › Invitar en tanda: los perfiles de Amigues con mail y sin nadie que los
 * maneje (`listBatchCandidates`, src/lib/server/cuentas/invitarManejar.js), con su mail a la vista.
 * Le admin desmarca los que no van y toca «Mandar»: nada sale solo. Solo admins: el `load` y la
 * action llaman a `requireAdmin`.
 */
import { error } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { getDB } from '$lib/server/db';
import { batchInviteAction } from '$lib/server/admin/invitarManejar.js';
import { listBatchCandidates } from '$lib/server/cuentas/invitarManejar.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, url, platform, setHeaders }) {
	requireAdmin(locals, url);
	// Lleva los mails de los perfiles.
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	const db = getDB(platform);
	if (!db) error(503, 'No hay base de datos disponible.');
	return { candidates: await listBatchCandidates(db) };
}

/** @type {import('./$types').Actions} */
export const actions = {
	mandar: batchInviteAction
};
