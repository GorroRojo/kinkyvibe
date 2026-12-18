/**
 * Configuración del espejo de la tienda (docs/tienda.md): las variables del Worker. Sin
 * `TIENDANUBE_TOKEN` o sin `TIENDANUBE_STORE_ID` (o con un id que no es un número) no hay
 * configuración y todo lo de la tienda se apaga solo: el panel lo dice, el cron no hace nada y los
 * avisos se ignoran.
 */
import { env } from '$env/dynamic/private';
import { createTiendaApi } from './api.js';
import { PRODUCTION_BRANCH } from '../deploy.js';
import { SITE_URL } from '../../utils/site.js';

/** @typedef {{ token: string, storeId: string, appSecret: string | null }} TiendaConfig */

/**
 * @param {Record<string, string | undefined>} vars
 * @returns {TiendaConfig | null}
 */
export function tiendaConfigFrom(vars) {
	const token = (vars.TIENDANUBE_TOKEN ?? '').trim();
	const storeId = (vars.TIENDANUBE_STORE_ID ?? '').trim();
	if (!token || !/^\d{1,20}$/.test(storeId)) return null;
	const appSecret = (vars.TIENDANUBE_APP_SECRET ?? '').trim() || null;
	return { token, storeId, appSecret };
}

/**
 * Qué falta para tener configuración (para el aviso del panel; nunca los valores).
 *
 * @param {Record<string, string | undefined>} vars
 * @returns {string[]}
 */
export function missingTiendaVars(vars = env) {
	const out = [];
	if (!(vars.TIENDANUBE_TOKEN ?? '').trim()) out.push('TIENDANUBE_TOKEN');
	const storeId = (vars.TIENDANUBE_STORE_ID ?? '').trim();
	if (!storeId) out.push('TIENDANUBE_STORE_ID');
	else if (!/^\d{1,20}$/.test(storeId)) out.push('TIENDANUBE_STORE_ID (tiene que ser un número)');
	return out;
}

/** La configuración de este Worker, o `null`. */
export function tiendaConfig() {
	return tiendaConfigFrom(env);
}

/**
 * @param {TiendaConfig} config
 * @param {typeof fetch} [fetchFn]
 */
export function tiendaApi(config, fetchFn) {
	return createTiendaApi({ token: config.token, storeId: config.storeId, fetch: fetchFn });
}

/**
 * Adónde apuntan los avisos de la tienda: solo desde producción (la rama `main` y la dirección del
 * sitio). Desde un preview o en local, `null`: registrarlos ahí mandaría los avisos de la tienda
 * real a un deploy de prueba.
 *
 * @param {string} origin el origen del pedido del panel
 * @param {string} [branch] la rama del build (`__DEPLOY_BRANCH__`, ../deploy.js)
 */
export function productionWebhookUrl(origin, branch = __DEPLOY_BRANCH__) {
	if (branch !== PRODUCTION_BRANCH || origin !== SITE_URL) return null;
	return `${SITE_URL}/api/tienda/webhook`;
}

/**
 * Si desde acá se puede escribir en la tienda (cambiar marcas): solo desde producción, con la
 * misma condición que {@link productionWebhookUrl}. Un preview o el local usan la tienda real:
 * ahí solo se mira la vista previa.
 *
 * @param {string} origin
 * @param {string} [branch]
 */
export function canWriteStore(origin, branch = __DEPLOY_BRANCH__) {
	return productionWebhookUrl(origin, branch) !== null;
}
