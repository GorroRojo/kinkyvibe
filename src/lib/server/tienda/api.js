/**
 * Cliente mínimo de la API de Tiendanube (docs/tienda.md). Solo lo que usan el espejo, los avisos
 * a admins y los archivos digitales: leer productos y órdenes, listar o registrar los avisos
 * (webhooks) y, para marcar entregada una orden toda digital, leer sus envíos («fulfillment
 * orders») y pasarlos a despachado y entregado (./archivos.js). Nunca cambia productos ni el resto
 * de una orden.
 *
 * Según la documentación oficial (https://tiendanube.github.io/api-documentation/intro, revisada
 * el 16/12/2026):
 * - base `https://api.tiendanube.com/2025-03/{store_id}`;
 * - header `Authorization: Bearer <token>`;
 * - `User-Agent` obligatorio (sin él, 400), con el nombre de la app y un link o un mail de
 *   contacto: va uno genérico, el del sitio;
 * - `per_page` hasta 200; el header `Link` trae la página siguiente;
 * - límite de pedidos por «balde que gotea»: 40 de capacidad, se vacía a 2 por segundo; pasado el
 *   balde, 429 con `x-rate-limit-reset` (ms hasta que se vacía).
 *
 * Solo imports relativos (ninguno): se puede usar fuera de Vite.
 */

/** La tienda pública: los links de productos son `<STORE_ORIGIN>/productos/<handle>/`. */
export const STORE_ORIGIN = 'https://tienda.kinkyvibe.ar';
export const API_ORIGIN = 'https://api.tiendanube.com';
export const API_VERSION = '2025-03';
/** Genérico a propósito: el nombre del sitio y su dirección, sin mails de personas. */
export const USER_AGENT = 'kinkyvibe.ar (https://kinkyvibe.ar)';
/** El máximo que acepta la API. */
export const PER_PAGE = 200;
/** Tope de páginas de una sincronización completa (200 × 50 = 10.000 productos). */
export const MAX_PAGES = 50;
/** Los campos que usa el espejo (sin descripciones, que son lo más pesado). */
export const PRODUCT_FIELDS =
	'id,name,handle,brand,published,categories,images,variants,updated_at,requires_shipping';
/**
 * Los campos de una orden que piden los avisos a admins (./avisos.js): sin el objeto `customer`,
 * sin teléfono, documento, direcciones ni datos del pago. Lo que llega igual pasa por una lista
 * cerrada antes de llegar a un texto.
 */
export const ORDER_FIELDS = [
	'id',
	'number',
	'status',
	'payment_status',
	'shipping_status',
	'cancelled_at',
	'paid_at',
	'updated_at',
	'total',
	'currency',
	'products',
	'contact_name',
	'contact_email',
	'shipping_option'
].join(',');
/** Lo mínimo para contar órdenes en el resumen diario. */
export const ORDER_COUNT_FIELDS = 'id,status,payment_status,shipping_status,paid_at,total,currency';
/** Cuántas veces se reintenta un 429, y cuánto se espera como mucho cada vez (ms). */
const RATE_RETRIES = 3;
const MAX_WAIT_MS = 5000;

export class TiendaApiError extends Error {
	/** @param {string} message @param {number} status */
	constructor(message, status) {
		super(message);
		this.name = 'TiendaApiError';
		this.status = status;
	}
}

/**
 * @typedef {{
 *   id: number,
 *   name?: string | Record<string, string> | null,
 *   handle?: string | Record<string, string> | null,
 *   brand?: string | null,
 *   published?: boolean,
 *   categories?: ({ id: number, name?: string | Record<string, string> } | number)[],
 *   images?: { src?: string, position?: number }[],
 *   variants?: {
 *     id?: number,
 *     values?: (string | Record<string, string>)[],
 *     price?: string | number | null,
 *     promotional_price?: string | number | null,
 *     stock?: number | null,
 *     stock_management?: boolean
 *   }[],
 *   updated_at?: string,
 *   requires_shipping?: boolean
 * }} ApiProduct
 */

/**
 * Una orden, con los campos de {@link ORDER_FIELDS} (todos opcionales: la API puede no mandarlos).
 *
 * @typedef {{
 *   id: number,
 *   number?: number | string,
 *   status?: string,
 *   payment_status?: string,
 *   shipping_status?: string | null,
 *   cancelled_at?: string | null,
 *   paid_at?: string | null,
 *   updated_at?: string | null,
 *   total?: string | number,
 *   currency?: string,
 *   products?: { name?: string | Record<string, string>, quantity?: number | string,
 *     product_id?: number | string, variant_id?: number | string | null }[],
 *   contact_name?: string | null,
 *   contact_email?: string | null,
 *   shipping_option?: string | { name?: string } | null
 * } & Record<string, unknown>} ApiOrder
 */

/** @typedef {{ id: number, event: string, url: string }} ApiWebhook */

/**
 * Un envío de una orden («fulfillment order», API 2025-03), con lo que se usa.
 *
 * @typedef {{
 *   id: string,
 *   status?: string,
 *   shipping?: { type?: string } | null,
 *   line_items?: { quantity?: number, product?: { product_id?: number | string } | null,
 *     variant?: { variant_id?: number | string } | null }[]
 * } & Record<string, unknown>} ApiFulfillmentOrder
 */

/** Los ids de los envíos son ULID: solo letras y números. */
const FULFILLMENT_ID = /^[0-9A-Za-z]{10,40}$/;

/**
 * @param {{
 *   token: string,
 *   storeId: string,
 *   fetch?: typeof fetch,
 *   sleep?: (ms: number) => Promise<unknown>
 * }} opts
 */
export function createTiendaApi({
	token,
	storeId,
	fetch: fetchFn = fetch,
	sleep = (ms) => new Promise((r) => setTimeout(r, ms))
}) {
	const base = `${API_ORIGIN}/${API_VERSION}/${storeId}`;

	/**
	 * @param {string} path
	 * @param {{ method?: string, body?: unknown }} [opts]
	 */
	async function request(path, { method = 'GET', body } = {}) {
		for (let attempt = 0; ; attempt++) {
			const res = await fetchFn(`${base}${path}`, {
				method,
				headers: {
					authorization: `Bearer ${token}`,
					'user-agent': USER_AGENT,
					accept: 'application/json',
					...(body === undefined ? {} : { 'content-type': 'application/json' })
				},
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			if (res.status === 429 && attempt < RATE_RETRIES) {
				const reset = Number(res.headers.get('x-rate-limit-reset'));
				await sleep(Math.min(reset > 0 ? reset : 1000, MAX_WAIT_MS));
				continue;
			}
			return res;
		}
	}

	/** @param {Response} res @param {string} what */
	async function fail(res, what) {
		const detail = (await res.text().catch(() => '')).slice(0, 200);
		return new TiendaApiError(`Tiendanube: ${what} dio ${res.status} ${detail}`, res.status);
	}

	return {
		/**
		 * Una página de productos (todos, publicados o no). Pasada la última, `[]`.
		 * @param {number} page desde 1
		 * @returns {Promise<ApiProduct[]>}
		 */
		async listProducts(page) {
			const q = new URLSearchParams({
				page: String(page),
				per_page: String(PER_PAGE),
				fields: PRODUCT_FIELDS
			});
			const res = await request(`/products?${q}`);
			// Pasada la última página la API contesta 404 («Last page is N»).
			if (res.status === 404 && page > 1) return [];
			if (!res.ok) throw await fail(res, `la página ${page} de productos`);
			const list = await res.json();
			return Array.isArray(list) ? list : [];
		},

		/**
		 * Un producto, o `null` si ya no existe.
		 * @param {number} id
		 * @returns {Promise<ApiProduct | null>}
		 */
		async getProduct(id) {
			const res = await request(`/products/${id}?fields=${PRODUCT_FIELDS}`);
			if (res.status === 404) return null;
			if (!res.ok) throw await fail(res, `el producto ${id}`);
			return res.json();
		},

		/**
		 * Una orden, o `null` si no existe.
		 * @param {number} id
		 * @returns {Promise<ApiOrder | null>}
		 */
		async getOrder(id) {
			const res = await request(`/orders/${id}?fields=${ORDER_FIELDS}`);
			if (res.status === 404) return null;
			if (!res.ok) throw await fail(res, `la orden ${id}`);
			return res.json();
		},

		/**
		 * Una página de órdenes con filtros de la API (`status`, `payment_status`,
		 * `updated_at_min`…), con {@link ORDER_COUNT_FIELDS} (o los campos que se pidan). Pasada la
		 * última, `[]`.
		 * @param {Record<string, string>} filters
		 * @param {number} page desde 1
		 * @param {string} [fields]
		 * @returns {Promise<ApiOrder[]>}
		 */
		async listOrders(filters, page, fields = ORDER_COUNT_FIELDS) {
			const q = new URLSearchParams({
				...filters,
				page: String(page),
				per_page: String(PER_PAGE),
				fields
			});
			const res = await request(`/orders?${q}`);
			if (res.status === 404) return [];
			if (!res.ok) throw await fail(res, `la página ${page} de órdenes`);
			const list = await res.json();
			return Array.isArray(list) ? list : [];
		},

		/**
		 * Los envíos de una orden.
		 * @param {number} orderId
		 * @returns {Promise<ApiFulfillmentOrder[]>}
		 */
		async listFulfillmentOrders(orderId) {
			const res = await request(`/orders/${Number(orderId)}/fulfillment-orders`);
			if (!res.ok) throw await fail(res, `los envíos de la orden ${orderId}`);
			const list = await res.json();
			return Array.isArray(list) ? list : [];
		},

		/**
		 * Pasa un envío a otro estado (acá, solo a `DISPATCHED`: el paso previo que pide la API para
		 * cargar el evento «entregado»).
		 * @param {number} orderId
		 * @param {string} fulfillmentId
		 * @param {'DISPATCHED'} status
		 */
		async setFulfillmentStatus(orderId, fulfillmentId, status) {
			if (!FULFILLMENT_ID.test(fulfillmentId)) throw new TypeError('id de envío inválido');
			const res = await request(`/orders/${Number(orderId)}/fulfillment-orders/${fulfillmentId}`, {
				method: 'PATCH',
				body: { status }
			});
			if (!res.ok) throw await fail(res, `pasar el envío a ${status}`);
		},

		/**
		 * Carga un evento de seguimiento en un envío. Con `status: 'delivered'`, la tienda pasa el
		 * envío a `DELIVERED` (la forma que recomienda la documentación). Un evento igual a uno que
		 * ya está da 400 («must not be identical»): ya estaba cargado, no es un error.
		 * @param {number} orderId
		 * @param {string} fulfillmentId
		 * @param {{ status: 'delivered', description: string }} event
		 * @returns {Promise<'created' | 'duplicate'>}
		 */
		async addTrackingEvent(orderId, fulfillmentId, event) {
			if (!FULFILLMENT_ID.test(fulfillmentId)) throw new TypeError('id de envío inválido');
			const res = await request(
				`/orders/${Number(orderId)}/fulfillment-orders/${fulfillmentId}/tracking-events`,
				{
					method: 'POST',
					body: {
						...event,
						address: null,
						geolocation: null,
						happened_at: null,
						estimated_delivery_at: null
					}
				}
			);
			if (res.ok) return 'created';
			const error = await fail(res, 'cargar el evento de entrega');
			if (res.status === 400 && /identical/i.test(error.message)) return 'duplicate';
			throw error;
		},

		/** @returns {Promise<ApiWebhook[]>} */
		async listWebhooks() {
			const res = await request(`/webhooks?per_page=${PER_PAGE}`);
			if (!res.ok) throw await fail(res, 'la lista de avisos');
			const list = await res.json();
			return Array.isArray(list) ? list : [];
		},

		/**
		 * @param {string} event
		 * @param {string} url
		 * @returns {Promise<ApiWebhook>}
		 */
		async createWebhook(event, url) {
			const res = await request('/webhooks', { method: 'POST', body: { event, url } });
			if (!res.ok) throw await fail(res, `registrar el aviso ${event}`);
			return res.json();
		}
	};
}

/** @typedef {ReturnType<typeof createTiendaApi>} TiendaApi */
