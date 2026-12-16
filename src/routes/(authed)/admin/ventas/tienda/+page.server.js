/**
 * Ventas › Tienda: el informe del espejo de la tienda (docs/tienda.md). Solo admins (el `load` y
 * cada action llaman a `requireAdmin`: las actions no pasan por el layout). Solo lee la tienda:
 * «Sincronizar ahora» trae los productos y «Conectar avisos de la tienda» registra los avisos de
 * productos y de órdenes (solo desde producción). Nada de esto cambia productos en la tienda.
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { getDB, isMissingTableError, logDBError } from '$lib/server/db';
import { tiendaEnabled } from '$lib/server/flags.js';
import {
	missingTiendaVars,
	productionWebhookUrl,
	tiendaApi,
	tiendaConfig
} from '$lib/server/tienda/config.js';
import { stockOutNotifier } from '$lib/server/tienda/avisos.js';
import { buildReport, loadReportInput } from '$lib/server/tienda/reporte.js';
import { fullSync, registerWebhooks } from '$lib/server/tienda/sync.js';
import { linkProfileBrand } from '$lib/server/tienda/vincular.js';
import { plural } from '$lib/utils/plural.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, url, platform, setHeaders }) {
	requireAdmin(locals, url);
	setHeaders({ 'cache-control': 'private, no-store' });
	const config = tiendaConfig();
	const db = getDB(platform);
	const base = {
		enabled: await tiendaEnabled(platform),
		configured: Boolean(config),
		missingVars: missingTiendaVars(),
		signed: Boolean(config?.appSecret),
		canConnect: productionWebhookUrl(url.origin) !== null,
		dbAvailable: Boolean(db),
		missingTable: false,
		lastSync: /** @type {number | null} */ (null),
		report: /** @type {ReturnType<typeof buildReport> | null} */ (null)
	};
	if (!db) return base;
	try {
		const input = await loadReportInput(db);
		return { ...base, lastSync: input.lastSync, report: buildReport(input) };
	} catch (error) {
		if (isMissingTableError(error)) return { ...base, missingTable: true };
		logDBError('tienda: informe', error);
		return base;
	}
}

/**
 * Lo que tiene que estar para tocar la tienda, o el error para el formulario.
 *
 * @param {App.Platform | undefined} platform
 */
async function ready(platform) {
	const db = getDB(platform);
	if (!db) return { error: 'No hay base de datos disponible.' };
	if (!(await tiendaEnabled(platform))) {
		return { error: 'El interruptor «Tienda: espejo de productos» está apagado.' };
	}
	const config = tiendaConfig();
	if (!config) {
		return { error: 'Faltan TIENDANUBE_TOKEN o TIENDANUBE_STORE_ID en las variables del Worker.' };
	}
	return { db, config };
}

/** @type {import('./$types').Actions} */
export const actions = {
	// «Vincular»: suma la marca a «Marcas en la tienda» del perfil (su página muestra «En la tienda»).
	vincular: async ({ locals, url, platform, request }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { link: { ok: false, message: 'No hay base de datos disponible.' } });
		const form = await request.formData();
		const brand = String(form.get('marca') ?? '');
		const result = await linkProfileBrand(db, {
			slug: String(form.get('perfil') ?? ''),
			brand,
			actor: admin.login
		});
		if (!result.ok) return fail(result.status, { link: { ok: false, message: result.message } });
		if (result.changed) {
			await logAdminAction(db, locals, {
				action: 'profile.update',
				targetType: 'profile',
				targetId: result.id,
				summary: `Vinculó la marca «${brand.trim()}» de la tienda al perfil «${result.title}»`
			});
		}
		return {
			link: {
				ok: true,
				message: `Listo: «${result.title}» muestra los productos de «${brand.trim()}».`
			}
		};
	},
	sincronizar: async ({ locals, url, platform, fetch }) => {
		requireAdmin(locals, url);
		const r = await ready(platform);
		if (!r.db || !r.config) return fail(400, { sync: { ok: false, message: r.error } });
		try {
			const result = await fullSync(r.db, tiendaApi(r.config, fetch), {
				onStockOut: stockOutNotifier(platform, r.db, url.origin)
			});
			await logAdminAction(r.db, locals, {
				action: 'tienda.sync',
				targetType: 'tienda',
				summary: `Sincronizó la tienda: ${plural(result.count, 'producto', 'productos')}`,
				detail: result
			});
			const removed = result.removed
				? ` y se sacaron ${plural(result.removed, 'producto que ya no está', 'productos que ya no están')}`
				: '';
			return {
				sync: {
					ok: true,
					message: `Listo: se copiaron ${plural(result.count, 'producto', 'productos')}${removed}.`
				}
			};
		} catch (error) {
			if (isMissingTableError(error)) {
				return fail(503, {
					sync: { ok: false, message: 'Falta aplicar la migración 0092 (tienda_productos).' }
				});
			}
			console.error('[tienda] «Sincronizar ahora» falló', error);
			return fail(502, {
				sync: { ok: false, message: 'No se pudo leer la tienda. Probá de nuevo en un rato.' }
			});
		}
	},
	conectar: async ({ locals, url, platform, fetch }) => {
		requireAdmin(locals, url);
		const target = productionWebhookUrl(url.origin);
		if (!target) {
			return fail(400, {
				connect: {
					ok: false,
					message:
						'Los avisos se conectan solo desde kinkyvibe.ar, no desde un preview ni en local.'
				}
			});
		}
		const r = await ready(platform);
		if (!r.db || !r.config) return fail(400, { connect: { ok: false, message: r.error } });
		try {
			const result = await registerWebhooks(tiendaApi(r.config, fetch), target);
			await logAdminAction(r.db, locals, {
				action: 'tienda.webhooks',
				targetType: 'tienda',
				summary: `Conectó los avisos de la tienda (${result.created.length} nuevos)`,
				detail: result
			});
			return {
				connect: {
					ok: true,
					message: result.created.length
						? `Listo: la tienda avisa cuando se crea, cambia o borra un producto y cuando se paga, cambia o cancela una orden (${plural(result.created.length, 'aviso nuevo', 'avisos nuevos')}).`
						: 'Ya estaban conectados: no hizo falta cambiar nada.'
				}
			};
		} catch (error) {
			console.error('[tienda] «Conectar avisos de la tienda» falló', error);
			return fail(502, {
				connect: {
					ok: false,
					message: 'La tienda no aceptó los avisos. Probá de nuevo en un rato.'
				}
			});
		}
	}
};
