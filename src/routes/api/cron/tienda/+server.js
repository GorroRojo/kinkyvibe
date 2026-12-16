/**
 * POST /api/cron/tienda: la sincronización completa del espejo de la tienda (docs/tienda.md). La
 * llama el cron de las 06:00 UTC (src/lib/server/scheduled.js, `runTiendaSync`), después del
 * backup. Los productos que se quedaron sin stock desde la última vez salen en el aviso «Sin stock
 * en la tienda» de admins (src/lib/server/tienda/avisos.js). Con el interruptor `tienda` apagado o sin TIENDANUBE_TOKEN / TIENDANUBE_STORE_ID, no hace
 * nada y lo dice (`skipped`).
 *
 * Protegido igual que /api/cron/recordatorios: header `x-cron-secret` = CRON_SECRET.
 */
import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { getDB } from '$lib/server/db';
import { MIN_CRON_SECRET_LENGTH, isValidCronSecret } from '$lib/server/cron.js';
import { tiendaEnabled } from '$lib/server/flags.js';
import { tiendaApi, tiendaConfig } from '$lib/server/tienda/config.js';
import { stockOutNotifier } from '$lib/server/tienda/avisos.js';
import { fullSync } from '$lib/server/tienda/sync.js';
import { siteOriginFrom } from '$lib/utils/site.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ request, platform, fetch, url }) {
	const secret = env.CRON_SECRET;
	if (!secret || secret.length < MIN_CRON_SECRET_LENGTH) {
		return json({ error: 'CRON_SECRET no está configurado' }, { status: 503 });
	}
	if (!(await isValidCronSecret(request.headers.get('x-cron-secret'), secret))) {
		return json({ error: 'unauthorized' }, { status: 401 });
	}
	if (!(await tiendaEnabled(platform))) return json({ skipped: 'interruptor apagado' });
	const config = tiendaConfig();
	if (!config) return json({ skipped: 'sin TIENDANUBE_TOKEN o TIENDANUBE_STORE_ID' });
	const db = getDB(platform);
	if (!db) return json({ error: 'sin base de datos' }, { status: 503 });
	try {
		// Lo que se quedó sin stock desde la última vez: «Sin stock en la tienda» (docs/tienda.md).
		const onStockOut = stockOutNotifier(platform, db, siteOriginFrom(env.SITE_URL, url.origin));
		return json(await fullSync(db, tiendaApi(config, fetch), { onStockOut }));
	} catch (error) {
		console.error('[tienda] la sincronización completa falló', error);
		return json({ error: String(error).slice(0, 200) }, { status: 502 });
	}
}
