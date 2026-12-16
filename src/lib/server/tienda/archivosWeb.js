/**
 * Lo que conecta los archivos digitales (./archivos.js) con el sitio: el interruptor
 * `tienda_archivos`, el envío por `deliver()` (Resend, el filtro de los previews y el pie de los
 * ajustes) y si se puede marcar entregado en la tienda (solo producción). Lo usan los avisos de la
 * tienda (./avisos.js), el cron y el panel.
 */
import { env } from '$env/dynamic/private';
import { isFlagOn } from '$lib/server/flags.js';
import { deliverEmail } from '$lib/server/tickets/index.js';
import { PRODUCTION_BRANCH } from '../deploy.js';
import { siteOriginFrom } from '$lib/utils/site.js';
import { MAIL_KIND } from './archivos.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

/**
 * ¿Se puede marcar entregado en la tienda real? Solo desde el build de producción: en local, en
 * los tests y en un preview, nunca (aunque haya variables de Tiendanube cargadas).
 *
 * @param {string} [branch]
 */
export function canMarkInStore(branch = __DEPLOY_BRANCH__) {
	return branch === PRODUCTION_BRANCH;
}

/**
 * Desde cuándo manda solo: cuando se prendió el interruptor (así una orden pagada antes, que se
 * mandó a mano, no recibe otro mail). Prendido por variable de entorno: 0 (las últimas 72 horas,
 * como los avisos).
 *
 * @param {D1Database} db
 */
async function enabledSince(db) {
	try {
		const row = await db
			.prepare("SELECT updated_at FROM feature_flags WHERE key = 'tienda_archivos' AND enabled = 1")
			.first();
		return Number(row?.updated_at) || 0;
	} catch {
		return 0;
	}
}

/**
 * Lo que necesitan los archivos para mandar, o `null` con el interruptor apagado.
 *
 * @param {D1Database} db
 * @param {typeof fetch} [fetchFn]
 * @param {{ origin?: string }} [opts]
 */
export async function archivosDeps(db, fetchFn = fetch, { origin } = {}) {
	if (!(await isFlagOn(db, 'tienda_archivos'))) return null;
	return {
		since: await enabledSince(db),
		origin: siteOriginFrom(env.SITE_URL, origin),
		markInStore: canMarkInStore(),
		/** @type {import('./archivos.js').SendDeps['mailer']} */
		mailer: ({ to, message, idempotencyKey }) =>
			deliverEmail({ db, fetch: fetchFn, to, message, idempotencyKey, kind: MAIL_KIND })
	};
}

/** @typedef {NonNullable<Awaited<ReturnType<typeof archivosDeps>>>} ArchivosDeps */
