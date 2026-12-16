/**
 * Ventas › Tienda › Ventas: lo vendido en la tienda por mes, los productos y las marcas que más se
 * vendieron (src/lib/server/tienda/ventas.js), del espejo de órdenes (docs/tienda.md «Pedidos»).
 * Solo admins (el `load` y la action llaman a `requireAdmin`). «Traer pedidos» trae todas las
 * órdenes de la tienda al espejo (solo lee la tienda).
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { getDB, isMissingTableError, logDBError } from '$lib/server/db';
import { tiendaEnabled } from '$lib/server/flags.js';
import { missingTiendaVars, tiendaApi, tiendaConfig } from '$lib/server/tienda/config.js';
import { backfillOrders, mirrorStatus } from '$lib/server/tienda/pedidos.js';
import { loadStoreSales } from '$lib/server/tienda/ventas.js';
import { plural } from '$lib/utils/plural.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, url, platform, setHeaders }) {
	requireAdmin(locals, url);
	setHeaders({ 'cache-control': 'private, no-store' });
	const db = getDB(platform);
	const base = {
		enabled: await tiendaEnabled(platform),
		configured: Boolean(tiendaConfig()),
		missingVars: missingTiendaVars(),
		dbAvailable: Boolean(db),
		missingTable: false,
		mirror: { count: 0, lastSync: /** @type {number | null} */ (null) },
		sales: /** @type {Awaited<ReturnType<typeof loadStoreSales>> | null} */ (null)
	};
	if (!db) return base;
	try {
		const [mirror, sales] = await Promise.all([
			mirrorStatus(db),
			loadStoreSales(db, url.searchParams.get('periodo'))
		]);
		return { ...base, mirror, sales };
	} catch (error) {
		if (isMissingTableError(error)) return { ...base, missingTable: true };
		logDBError('tienda: ventas', error);
		return base;
	}
}

/** @type {import('./$types').Actions} */
export const actions = {
	traer: async ({ locals, url, platform, fetch }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { ok: false, message: 'No hay base de datos disponible.' });
		if (!(await tiendaEnabled(platform))) {
			return fail(400, {
				ok: false,
				message: 'El interruptor «Tienda: espejo de productos» está apagado.'
			});
		}
		const config = tiendaConfig();
		if (!config) {
			return fail(400, {
				ok: false,
				message: 'Faltan TIENDANUBE_TOKEN o TIENDANUBE_STORE_ID en las variables del Worker.'
			});
		}
		try {
			const result = await backfillOrders(db, tiendaApi(config, fetch));
			await logAdminAction(db, locals, {
				action: 'tienda.pedidos',
				targetType: 'tienda',
				summary: `Trajo los pedidos de la tienda: ${plural(result.count, 'orden', 'órdenes')}`,
				detail: result
			});
			return {
				ok: true,
				message: result.complete
					? `Listo: se copiaron ${plural(result.count, 'orden', 'órdenes')}.`
					: `Se copiaron ${plural(result.count, 'orden', 'órdenes')}, pero hay más de las que entran en una vez: avisale a quien maneja el sitio.`
			};
		} catch (error) {
			if (isMissingTableError(error)) {
				return fail(503, {
					ok: false,
					message: 'Falta aplicar la migración 0095 (tienda_pedidos).'
				});
			}
			console.error('[tienda] «Traer pedidos» falló', error);
			return fail(502, {
				ok: false,
				message: 'No se pudo leer la tienda. Probá de nuevo en un rato: lo que ya se copió queda.'
			});
		}
	}
};
