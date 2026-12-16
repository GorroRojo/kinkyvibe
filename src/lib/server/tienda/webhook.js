/**
 * Los avisos (webhooks) de la tienda: `POST /api/tienda/webhook` (docs/tienda.md, decisión 0066).
 *
 * El cuerpo es chico (`{ store_id, event, id }`) y se usa SOLO como «este producto cambió»: se
 * controla que `store_id` sea el de `TIENDANUBE_STORE_ID` y se vuelve a pedir ese producto a la
 * API (si ya no existe, se borra del espejo). Nunca se guarda nada del cuerpo, ni siquiera en
 * `product/deleted`: también se pregunta a la API, así un aviso falso no puede borrar nada.
 *
 * Si existe `TIENDANUBE_APP_SECRET`, además se verifica la firma: el header
 * `x-linkedstore-hmac-sha256` (en minúsculas) es el HMAC-SHA256 del cuerpo crudo con ese secreto.
 * Sin el secreto, lo que lo mantiene seguro es volver a pedir el producto.
 *
 * Contra las ráfagas: si ese producto se sincronizó hace menos de {@link RECENT_SYNC_MS}, no se
 * vuelve a pedir (la sincronización de cada noche corrige lo que se pierda).
 *
 * Los avisos de órdenes ({@link ORDER_EVENTS}) son lo mismo, «esta orden cambió»: el cuerpo solo
 * da el id y `onOrder` vuelve a pedir la orden a la API en segundo plano (./avisos.js), así la
 * respuesta sale enseguida (la tienda espera 3 segundos).
 *
 * Solo imports relativos.
 */
import { timingSafeEqual } from '../hash.js';
import { toHex } from '../../utils/base64.js';

/** Los avisos que se atienden; el resto se contesta 200 sin hacer nada. */
export const PRODUCT_EVENTS = new Set(['product/created', 'product/updated', 'product/deleted']);
/** Los avisos de órdenes: los avisos a admins por Telegram (./avisos.js). */
export const ORDER_EVENTS = new Set(['order/paid', 'order/cancelled', 'order/updated']);
/** Un producto sincronizado hace menos que esto no se vuelve a pedir (ms). */
export const RECENT_SYNC_MS = 5000;
/** El header de la firma, como lo escribe la documentación (los headers no distinguen mayúsculas). */
export const SIGNATURE_HEADER = 'x-linkedstore-hmac-sha256';

/**
 * @param {string} secret
 * @param {string} message
 */
async function hmacSha256Hex(secret, message) {
	const key = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

/**
 * ¿La firma es la del cuerpo? La documentación la compara con `hash_hmac` de PHP (hexadecimal);
 * por las dudas se acepta también en base64.
 *
 * @param {string} rawBody
 * @param {string | null} signature
 * @param {string} secret
 */
export async function validSignature(rawBody, signature, secret) {
	const given = (signature ?? '').trim();
	if (!given) return false;
	const hex = await hmacSha256Hex(secret, rawBody);
	if (timingSafeEqual(given.toLowerCase(), hex)) return true;
	const bytes = hex.match(/../g)?.map((h) => Number.parseInt(h, 16)) ?? [];
	return timingSafeEqual(given, btoa(String.fromCharCode(...bytes)));
}

/**
 * @typedef {{
 *   status: number,
 *   outcome:
 *     | 'firma-invalida'
 *     | 'cuerpo-invalido'
 *     | 'otra-tienda'
 *     | 'otro-aviso'
 *     | 'reciente'
 *     | 'no-estaba'
 *     | 'guardado'
 *     | 'borrado'
 *     | 'orden'
 *     | 'error'
 * }} WebhookResult
 */

/**
 * Atiende un aviso. Las dependencias van aparte para poder probarlo sin base ni API.
 *
 * @param {{
 *   rawBody: string,
 *   signature: string | null,
 *   config: { storeId: string, appSecret: string | null },
 *   lastSyncedAt: (id: number) => Promise<number | null>,
 *   syncOne: (id: number) => Promise<'guardado' | 'borrado'>,
 *   onOrder?: (id: number, event: string) => void,
 *   now?: number
 * }} input `onOrder`: para los avisos de órdenes; no se espera (lo pone en segundo plano quien
 *   llama). Sin él, esos avisos se contestan 200 sin hacer nada.
 * @returns {Promise<WebhookResult>}
 */
export async function handleTiendaWebhook({
	rawBody,
	signature,
	config,
	lastSyncedAt,
	syncOne,
	onOrder,
	now = Date.now()
}) {
	if (config.appSecret && !(await validSignature(rawBody, signature, config.appSecret))) {
		return { status: 401, outcome: 'firma-invalida' };
	}
	/** @type {any} */
	let body;
	try {
		body = JSON.parse(rawBody);
	} catch {
		return { status: 400, outcome: 'cuerpo-invalido' };
	}
	if (!body || typeof body !== 'object') return { status: 400, outcome: 'cuerpo-invalido' };
	// De otra tienda: 200 para que no reintente, sin hacer nada.
	if (String(body.store_id ?? '') !== config.storeId)
		return { status: 200, outcome: 'otra-tienda' };
	const isOrder = ORDER_EVENTS.has(body.event);
	if (!PRODUCT_EVENTS.has(body.event) && !(isOrder && onOrder)) {
		return { status: 200, outcome: 'otro-aviso' };
	}
	const id = Number(body.id);
	if (!Number.isSafeInteger(id) || id <= 0) return { status: 400, outcome: 'cuerpo-invalido' };
	if (isOrder && onOrder) {
		onOrder(id, body.event);
		return { status: 200, outcome: 'orden' };
	}

	const synced = await lastSyncedAt(id);
	if (synced !== null && now - synced < RECENT_SYNC_MS) return { status: 200, outcome: 'reciente' };
	// Un «borrado» de algo que no está en el espejo no necesita preguntarle nada a la API.
	if (body.event === 'product/deleted' && synced === null) {
		return { status: 200, outcome: 'no-estaba' };
	}
	try {
		return { status: 200, outcome: await syncOne(id) };
	} catch (error) {
		console.error(`[tienda] aviso ${body.event} del producto ${id}: no se pudo sincronizar`, error);
		// 5xx: la tienda reintenta (a los 5, 10 y 15 minutos, y después cada vez más espaciado).
		return { status: 502, outcome: 'error' };
	}
}
