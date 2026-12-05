/**
 * Comunidad › Perfiles: la única lista de perfiles del panel (decisión de gorrite del 1/10; antes
 * eran "Amigues" y "Cuentas › Perfiles"). Todos los perfiles de la base (personas, proyectos y
 * lugares; también ocultos y borrados), con filtros en la URL (`?q=`, `?tipo=`, `?origen=`,
 * `?estado=`; ver src/lib/admin/perfiles.js) y los pedidos "Es mi perfil" (`?vista=pedidos`).
 * Solo la base (las fichas .md ya no existen, decisión 0032). Sin base, la lista vacía con el
 * aviso. «Invitar a manejarlo» en cada fila (src/lib/server/admin/invitarManejar.js). Solo admins:
 * el `load` y cada action llaman a `requireAdmin`.
 */
import { requireAdmin } from '$lib/server/auth';
import { getDB, logDBError } from '$lib/server/db';
import { claimDecisionAction } from '$lib/server/admin/amiguesRoutes.js';
import { listProfiles } from '$lib/server/admin/cuentas.js';
import { listClaims } from '$lib/server/amigues/claims.js';
import { parseProfileFilters } from '$lib/admin/perfiles.js';
import { inviteAction } from '$lib/server/admin/invitarManejar.js';
import { pendingManageInvites } from '$lib/server/cuentas/invitarManejar.js';

/** @type {import('./$types').PageServerLoad} */
export async function load(event) {
	requireAdmin(event.locals, event.url);
	// Lleva los mails de quienes gestionan cada perfil.
	event.setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	const db = getDB(event.platform);
	const filters = parseProfileFilters(event.url.searchParams);
	const view = filters.view === 'fichas' ? '' : filters.view;
	const empty = {
		editor: /** @type {const} */ ('db'),
		dbAvailable: false,
		filters: { ...filters, view },
		profiles: /** @type {Awaited<ReturnType<typeof listProfiles>>['profiles']} */ ([]),
		counts: { total: 0, toReview: 0, toApprove: 0, hidden: 0, deleted: 0 },
		// Hasta cuándo vale la invitación «Invitar a manejarlo» pendiente de cada perfil (por id).
		invitesUntil: /** @type {Record<number, number>} */ ({}),
		claims: /** @type {Awaited<ReturnType<typeof listClaims>>} */ ([])
	};
	if (!db) return empty;
	try {
		const [{ profiles, counts }, claims, pending] = await Promise.all([
			listProfiles(db, filters),
			listClaims(db).catch((error) => {
				logDBError('panel: pedidos de perfiles', error);
				return [];
			}),
			pendingManageInvites(db).catch((error) => {
				logDBError('panel: invitaciones a manejar perfiles', error);
				return /** @type {Map<number, number>} */ (new Map());
			})
		]);
		return {
			...empty,
			dbAvailable: true,
			profiles,
			counts,
			claims,
			invitesUntil: Object.fromEntries(pending)
		};
	} catch (error) {
		logDBError('panel: perfiles', error);
		return empty;
	}
}

/** @type {import('./$types').Actions} */
export const actions = {
	// Aprobar o rechazar un pedido "Es mi perfil".
	pedido: claimDecisionAction,
	// «Invitar a manejarlo» de una fila: manda la invitación ya.
	invitar: inviteAction
};
