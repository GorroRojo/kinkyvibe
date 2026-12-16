/**
 * POST /api/tienda/webhook: los avisos de la tienda (Tiendanube; docs/tienda.md).
 * Cada aviso de producto es solo «este producto cambió»: se vuelve a pedir el producto a la API y
 * nunca se guarda lo que trae el cuerpo (src/lib/server/tienda/webhook.js). Si se quedó sin stock,
 * sale «Sin stock en la tienda». Los de órdenes también: se contesta enseguida y, en segundo
 * plano, se vuelve a pedir la orden para los avisos a admins (src/lib/server/tienda/avisos.js).
 *
 * Con el interruptor `tienda` apagado o sin TIENDANUBE_TOKEN / TIENDANUBE_STORE_ID, contesta 200
 * sin hacer nada (así la tienda no reintenta).
 */
import { text } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { getDB, logDBError } from '$lib/server/db';
import { tiendaEnabled } from '$lib/server/flags.js';
import { readTextCapped } from '$lib/server/http/body.js';
import { orderEventHandler, stockOutNotifier } from '$lib/server/tienda/avisos.js';
import { tiendaApi, tiendaConfig } from '$lib/server/tienda/config.js';
import { lastSyncedAt, syncOne } from '$lib/server/tienda/sync.js';
import { SIGNATURE_HEADER, handleTiendaWebhook } from '$lib/server/tienda/webhook.js';
import { siteOriginFrom } from '$lib/utils/site.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ request, platform, fetch, url }) {
	const config = tiendaConfig();
	if (!config || !(await tiendaEnabled(platform))) return text('ignored', { status: 200 });
	const db = getDB(platform);
	if (!db) return text('not configured', { status: 503 });
	// El aviso es chico ({ store_id, event, id }): tope de 16 KB.
	const rawBody = await readTextCapped(request, 16 * 1024);
	if (rawBody === null) return text('too large', { status: 413 });
	const api = tiendaApi(config, fetch);
	const onStockOut = stockOutNotifier(platform, db, siteOriginFrom(env.SITE_URL, url.origin));
	try {
		const result = await handleTiendaWebhook({
			rawBody,
			signature: request.headers.get(SIGNATURE_HEADER),
			config,
			lastSyncedAt: (id) => lastSyncedAt(db, id),
			syncOne: (id) => syncOne(db, api, id, { onStockOut }),
			// En segundo plano: con el fetch global (el del pedido puede no servir después de la
			// respuesta).
			onOrder: orderEventHandler(platform, db, tiendaApi(config))
		});
		return text(result.outcome, { status: result.status });
	} catch (error) {
		// La base (por ejemplo, la migración 0092 sin aplicar): 503 para que la tienda reintente.
		logDBError('tienda: aviso de producto', error);
		return text('unavailable', { status: 503 });
	}
}
