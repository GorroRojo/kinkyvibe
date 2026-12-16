/**
 * Los avisos de la tienda (Tiendanube) a admins por Telegram (docs/tienda.md «Avisos a admins»,
 * docs/telegram.md). Siguen las reglas de los demás avisos de admins (decisiones 0041 y 0058,
 * ../telegram/adminNotify.js):
 *
 * - **A quién**: les admins que prendieron el aviso en «🔔 Mis avisos» (apagado por defecto), con el
 *   Telegram vinculado y todavía en `ADMINS` (`noticeRecipients`, mirado en cada envío).
 * - **Interruptores**: el de la tienda (`tienda`) y los del bot de admins (`telegram_bot` y
 *   `telegram_admin`), más `TELEGRAM_BOT_TOKEN` y las variables de Tiendanube.
 * - **Qué avisa**:
 *   - «Ventas de la tienda» (`tienda_ventas`): cada orden pagada ({@link onTiendaOrderPaid}): los
 *     productos, las cantidades y el total, y abajo, en un bloque que se despliega, el nombre, el
 *     mail y la forma de envío de quien compró (aprobado por gorrite el 16/12). Y las bajas: una
 *     orden pagada que se canceló, se reembolsó (todo o una parte) o cuyo pago se anuló.
 *   - «Sin stock en la tienda» (`tienda_sin_stock`): un producto publicado que pasó de tener stock
 *     a 0 (lo ve el espejo, ./sync.js).
 *   - En el resumen diario (`resumen_diario`): un mensaje de la tienda con las órdenes pagadas
 *     desde ayer a las 9 y su total, y cuántas pagadas falta enviar.
 * - **Lista cerrada**: los textos nunca reciben la orden. Les llega lo que copian
 *   {@link tiendaOrderSummary} (número, total, productos y cantidades) y {@link tiendaBuyerDetail}
 *   (nombre, mail y forma de envío). Nunca el teléfono, el documento, la dirección, los ids o
 *   tokens del pago. Además la orden se pide a la API solo con esos campos (`ORDER_FIELDS`).
 * - **Nada se guarda de la orden**: solo la marca de lo ya enviado en `telegram_admin_sent`
 *   (`tienda-venta:<id>`, `tienda-baja:<id>`, `tienda-reembolso-parcial:<id>`,
 *   `tienda-sin-stock:<día>:<id del producto>`, `resumen:<día>:tienda`), que se borra a los 30
 *   días. Los avisos de la tienda se repiten y llegan desordenados: cada uno vuelve a pedir la
 *   orden y decide por cómo está **ahora** (no por el nombre del aviso), y la marca hace que cada
 *   cosa salga una vez.
 */
import { env } from '$env/dynamic/private';
import { isFlagOn } from '$lib/server/flags.js';
import { adminBotEnabled, noticeRecipients } from '$lib/server/telegram/adminData.js';
import {
	ADMIN_DAILY_HOUR,
	adminSender,
	claimNotice,
	dailyWindow,
	deliverOnce,
	isDailyTime,
	notSentYet
} from '$lib/server/telegram/adminNotify.js';
import { isHttps } from '$lib/server/telegram/screens.js';
import { isQuietHour } from '$lib/server/telegram/quiet.js';
import { botText, botTextOverrides } from '$lib/server/telegram/texts.js';
import { arDayKey } from '$lib/utils/dates.js';
import { formatARS } from '$lib/utils/money.js';
import { PER_PAGE } from './api.js';
import { cancelDelivery, deliverOrderFiles, sweepMissedDeliveries } from './archivos.js';
import { archivosDeps } from './archivosWeb.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./api.js').ApiOrder} ApiOrder */
/** @typedef {import('./api.js').TiendaApi} TiendaApi */
/** @typedef {import('./sync.js').StockOut} StockOut */
/** @typedef {import('$lib/server/telegram/adminNotify.js').AdminSend} AdminSend */
/** @typedef {import('$lib/utils/botTexts.js').BotTexts} BotTexts */
/** @typedef {import('./archivosWeb.js').ArchivosDeps} ArchivosDeps */

/** Los tipos de aviso de «🔔 Mis avisos». */
export const SALES_KIND = 'tienda_ventas';
export const STOCK_KIND = 'tienda_sin_stock';

/**
 * Una venta se avisa solo si se pagó hace menos que esto: un `order/updated` de una orden vieja
 * (o una pagada antes de prender el aviso) no la avisa de nuevo.
 */
export const SALE_RECENT_MS = 72 * 60 * 60 * 1000;
/** Hasta cuántos productos lista un aviso (el resto, «y N más»). */
export const PRODUCTS_MAX = 20;
/** Hasta cuántos caracteres de un nombre de producto, de comprador o de envío. */
const NAME_MAX = 200;
/** Hasta cuántas páginas de órdenes lee el resumen diario por consulta. */
const ORDER_PAGES_MAX = 5;
/** Los `shipping_status` de una orden que todavía no salió. */
const UNSHIPPED = new Set(['unpacked', 'unfulfilled', 'unshipped', 'packed', 'in_preparation']);

// ---------------------------------------------------------------------------------------------
// Lo que copia de la orden (lista cerrada) y los textos (puros)
// ---------------------------------------------------------------------------------------------

/** @param {unknown} v */
function localized(v) {
	if (typeof v === 'string') return v;
	if (v && typeof v === 'object') {
		const o = /** @type {Record<string, unknown>} */ (v);
		const first = o.es ?? Object.values(o).find((x) => typeof x === 'string' && x);
		return typeof first === 'string' ? first : '';
	}
	return '';
}

/** @param {unknown} v */
const short = (v) => localized(v).trim().slice(0, NAME_MAX);

/** @param {unknown} v */
function amount(v) {
	const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''));
	return Number.isFinite(n) ? n : null;
}

/**
 * Las fechas de la API vienen como `2026-12-02T17:38:27+0000`.
 * @param {unknown} v
 */
export function parseApiDate(v) {
	if (typeof v !== 'string' || !v) return null;
	const t = Date.parse(v.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
	return Number.isFinite(t) ? t : null;
}

/**
 * Lo único de una orden que llega a un aviso de la tienda: el número, el total y los productos con
 * sus cantidades. Nada de quien compra.
 *
 * @typedef {{ number: string, total: number | null, currency: string,
 *   products: { name: string, quantity: number }[] }} TiendaOrderSummary
 */

/**
 * @param {ApiOrder} order
 * @returns {TiendaOrderSummary}
 */
export function tiendaOrderSummary(order) {
	const products = Array.isArray(order.products) ? order.products : [];
	return {
		number: String(order.number ?? order.id ?? '').slice(0, 20),
		total: amount(order.total),
		currency: String(order.currency ?? 'ARS').slice(0, 3),
		products: products.map((p) => ({
			name: short(p?.name),
			quantity: Math.max(1, Math.floor(Number(p?.quantity) || 1))
		}))
	};
}

/**
 * El detalle de quien compró que va en el bloque que se despliega (aprobado por gorrite, 16/12):
 * nombre, mail y forma de envío. Nada más: ni teléfono, ni documento, ni dirección, ni datos del
 * pago.
 *
 * @typedef {{ name: string, email: string, shipping: string }} TiendaBuyerDetail
 */

/**
 * @param {ApiOrder} order
 * @returns {TiendaBuyerDetail}
 */
export function tiendaBuyerDetail(order) {
	const option = order.shipping_option;
	return {
		name: short(order.contact_name),
		email: short(order.contact_email),
		shipping: short(option && typeof option === 'object' ? option.name : option)
	};
}

/** @param {TiendaOrderSummary} s */
const totalOf = (s) =>
	s.total === null
		? ''
		: s.currency === 'ARS'
			? formatARS(s.total)
			: `${s.currency} ${s.total.toFixed(2)}`;

/**
 * El aviso «Ventas de la tienda»: «🛍 Venta en la tienda: orden #123 · $ 23.000», una línea por
 * producto y, si hay detalle, el bloque que se despliega con el nombre, el mail y el envío.
 *
 * @param {TiendaOrderSummary} summary
 * @param {TiendaBuyerDetail | null} detail
 * @param {BotTexts | null} [overrides]
 */
export function tiendaSaleText(summary, detail, overrides = null) {
	const shown = summary.products.slice(0, PRODUCTS_MAX);
	const rest = summary.products.length - shown.length;
	const lines = [
		botText('admin.tienda_venta', { orden: summary.number, total: totalOf(summary) }, overrides),
		...shown.map((p) =>
			botText('admin.tienda_producto', { cantidad: p.quantity, producto: p.name }, overrides)
		),
		...(rest > 0 ? [botText('admin.tienda_productos_mas', { cantidad: rest }, overrides)] : [])
	];
	const buyer = detail
		? [
				...(detail.name
					? [botText('admin.tienda_comprador', { nombre: detail.name }, overrides)]
					: []),
				...(detail.email ? [botText('admin.tienda_mail', { mail: detail.email }, overrides)] : []),
				...(detail.shipping
					? [botText('admin.tienda_envio', { envio: detail.shipping }, overrides)]
					: [])
			]
		: [];
	const head = lines.join('\n');
	return buyer.length ? `${head}\n<blockquote expandable>${buyer.join('\n')}</blockquote>` : head;
}

/** @typedef {'cancelada' | 'reembolsada' | 'reembolso_parcial' | 'anulada'} BajaReason */

/**
 * Una baja: «❌ Se canceló la orden #123 de la tienda ($ 23.000).» Solo el número y el total.
 *
 * @param {{ summary: TiendaOrderSummary, reason: BajaReason }} input
 * @param {BotTexts | null} [overrides]
 */
export function tiendaBajaText({ summary, reason }, overrides = null) {
	return botText(
		`admin.tienda_${reason}`,
		{ orden: summary.number, total: totalOf(summary) },
		overrides
	);
}

/**
 * «Sin stock en la tienda»: uno o varios productos, cada uno con su nombre (hasta
 * {@link PRODUCTS_MAX}; el resto, «y N más»).
 *
 * @param {StockOut[]} products
 * @param {BotTexts | null} [overrides]
 */
export function stockOutText(products, overrides = null) {
	const shown = products.slice(0, PRODUCTS_MAX);
	const rest = products.length - shown.length;
	return [
		botText('admin.tienda_sin_stock', {}, overrides),
		...shown.map((p) =>
			botText('admin.tienda_sin_stock_producto', { producto: short(p.name) }, overrides)
		),
		...(rest > 0 ? [botText('admin.tienda_productos_mas', { cantidad: rest }, overrides)] : [])
	].join('\n');
}

/**
 * La parte de la tienda del resumen diario.
 *
 * @param {{ paid: number, total: number, unshipped: number }} input
 * @param {BotTexts | null} [overrides]
 */
export function tiendaDailyText({ paid, total, unshipped }, overrides = null) {
	return [
		botText(
			'admin.tienda_resumen',
			{ hora: `${ADMIN_DAILY_HOUR}:00`, ventas: paid, total: formatARS(total) },
			overrides
		),
		...(unshipped > 0
			? [botText('admin.tienda_sin_enviar', { cantidad: unshipped }, overrides)]
			: [])
	].join('\n');
}

/**
 * Qué toca avisar de una orden **según cómo está ahora** (no según el aviso que llegó: llegan
 * repetidos y desordenados). Una baja solo si la orden se había pagado (una orden sin pagar que la
 * tienda cancela sola no se avisa). Pura.
 *
 * @param {ApiOrder} order
 * @param {string} event el aviso que llegó (`order/paid`, …)
 * @param {number} now
 * @returns {{ kind: 'venta' } | { kind: 'baja', reason: BajaReason } | null}
 */
export function orderNoticeOf(order, event, now) {
	const payment = String(order.payment_status ?? '');
	const paidAt = parseApiDate(order.paid_at);
	if (payment === 'refunded') return { kind: 'baja', reason: 'reembolsada' };
	if (payment === 'voided' && paidAt !== null) return { kind: 'baja', reason: 'anulada' };
	if (order.status === 'cancelled' || order.cancelled_at) {
		return paidAt !== null || payment === 'paid' || payment === 'partially_refunded'
			? { kind: 'baja', reason: 'cancelada' }
			: null;
	}
	if (payment === 'partially_refunded') return { kind: 'baja', reason: 'reembolso_parcial' };
	if (payment !== 'paid') return null;
	// Pagada: la venta, si es reciente (sin `paid_at`, solo con el aviso `order/paid`).
	const recent = paidAt === null ? event === 'order/paid' : now - paidAt < SALE_RECENT_MS;
	return recent ? { kind: 'venta' } : null;
}

/** La marca de lo enviado de una baja: una sola por orden (salvo el reembolso parcial). */
const bajaKey = (/** @type {BajaReason} */ reason, /** @type {number} */ id) =>
	reason === 'reembolso_parcial' ? `tienda-reembolso-parcial:${id}` : `tienda-baja:${id}`;

// ---------------------------------------------------------------------------------------------
// Mandar
// ---------------------------------------------------------------------------------------------

/**
 * Lo que necesitan los pasos de una orden pagada. `send: null`: el bot de admins está apagado (o
 * falta el token): los avisos no salen, pero los demás pasos sí. `archivos: null` (o sin poner):
 * el interruptor `tienda_archivos` está apagado. `api`: la de la tienda (para marcar entregado).
 *
 * @typedef {{ db: D1Database, send: AdminSend | null, now: number,
 *   overrides: BotTexts | null, archivos?: ArchivosDeps | null,
 *   api?: import('./archivos.js').SendDeps['api'] }} TiendaCtx
 */

/**
 * El aviso «Ventas de la tienda» de una orden pagada, una sola vez por orden y admin.
 *
 * @param {ApiOrder} order
 * @param {TiendaCtx} ctx
 */
export async function notifyTiendaSale(order, { db, send, now, overrides }) {
	if (!send) return null;
	const recipients = await noticeRecipients(db, SALES_KIND);
	if (!recipients.length) return null;
	const text = tiendaSaleText(tiendaOrderSummary(order), tiendaBuyerDetail(order), overrides);
	return deliverOnce({
		db,
		send,
		key: `tienda-venta:${Number(order.id)}`,
		message: { text, panelUrl: null, silent: isQuietHour(now) },
		now,
		recipients
	});
}

/**
 * «No salió el mail con los archivos»: a les admins de «Ventas de la tienda», una vez por orden
 * (`tienda-archivos-error:<id>`). Sin datos de quien compró: solo el número de la orden y el link
 * al panel, donde está el error.
 *
 * @param {{ orderId: number, number: string }} order
 * @param {TiendaCtx} ctx
 */
export async function notifyArchivosFailed(
	{ orderId, number },
	{ db, send, now, overrides, archivos }
) {
	if (!send) return null;
	const recipients = await noticeRecipients(db, SALES_KIND);
	if (!recipients.length) return null;
	const origin = archivos?.origin ?? '';
	return deliverOnce({
		db,
		send,
		key: `tienda-archivos-error:${orderId}`,
		message: {
			text: botText('admin.tienda_archivos_error', { orden: number || String(orderId) }, overrides),
			panelUrl: isHttps(origin) ? `${origin}/admin/ventas/tienda/envios` : null,
			silent: isQuietHour(now)
		},
		now,
		recipients
	});
}

/**
 * El paso de los archivos digitales (./archivos.js): con el interruptor `tienda_archivos`, manda
 * los links de Drive de lo que se compró, una vez por orden.
 *
 * @param {ApiOrder} order
 * @param {TiendaCtx} ctx
 */
export async function deliverTiendaFiles(order, ctx) {
	if (!ctx.archivos) return null;
	return deliverOrderFiles(order, {
		...ctx.archivos,
		db: ctx.db,
		now: ctx.now,
		api: ctx.api ?? null,
		onFailure: (o) => notifyArchivosFailed(o, ctx)
	});
}

/**
 * Lo que pasa cuando se paga una orden de la tienda: el aviso a admins y los archivos digitales.
 * Cada paso va por su cuenta: si uno falla, los demás siguen (y queda en el log). Lo llaman los avisos de la tienda ya con la orden pedida a la
 * API y solo para una orden pagada hace poco ({@link orderNoticeOf}); puede llegar más de una vez
 * por la misma orden, así que cada paso tiene que ser idempotente.
 *
 * @param {ApiOrder} order
 * @param {TiendaCtx} ctx
 */
export async function onTiendaOrderPaid(order, ctx) {
	/** @type {Record<string, 'ok' | 'error'>} */
	const out = {};
	const steps = /** @type {[string, (o: ApiOrder, c: TiendaCtx) => Promise<unknown>][]} */ ([
		['aviso', notifyTiendaSale],
		['archivos', deliverTiendaFiles]
	]);
	for (const [name, step] of steps) {
		try {
			await step(order, ctx);
			out[name] = 'ok';
		} catch (error) {
			out[name] = 'error';
			console.error(`[tienda] orden pagada, paso «${name}»:`, /** @type {Error} */ (error)?.name);
		}
	}
	return out;
}

/**
 * Un aviso de orden: vuelve a pedir la orden a la API y hace lo que toque según cómo está.
 *
 * @param {{ api: Pick<TiendaApi, 'getOrder'> & Partial<TiendaApi>, id: number, event: string,
 *   ctx: TiendaCtx }} input
 * @returns {Promise<'apagado' | 'no-existe' | 'nada' | 'venta' | 'baja'>}
 */
export async function handleTiendaOrderEvent({ api, id, event, ctx }) {
	// Sin bot de admins y sin archivos digitales no hace falta ni pedir la orden.
	if (!ctx.send && !ctx.archivos) return 'apagado';
	const order = await api.getOrder(id);
	if (!order || Number(order.id) !== id) return 'no-existe';
	const notice = orderNoticeOf(order, event, ctx.now);
	if (!notice) return 'nada';
	if (notice.kind === 'venta') {
		const full = /** @type {TiendaApi} */ (api);
		await onTiendaOrderPaid(order, { ...ctx, api: ctx.api ?? full });
		return 'venta';
	}
	// Cancelada, reembolsada o anulada: el mail de los archivos no sale más (un reembolso parcial
	// no cambia nada).
	if (ctx.archivos && notice.reason !== 'reembolso_parcial') {
		try {
			await cancelDelivery(ctx.db, id, ctx.now);
		} catch (error) {
			console.error(
				'[tienda] archivos: no se pudo anotar la baja',
				/** @type {Error} */ (error)?.name
			);
		}
	}
	if (!ctx.send) return 'baja';
	const recipients = await noticeRecipients(ctx.db, SALES_KIND);
	if (recipients.length) {
		await deliverOnce({
			db: ctx.db,
			send: ctx.send,
			key: bajaKey(notice.reason, id),
			message: {
				text: tiendaBajaText(
					{ summary: tiendaOrderSummary(order), reason: notice.reason },
					ctx.overrides
				),
				panelUrl: null,
				silent: isQuietHour(ctx.now)
			},
			now: ctx.now,
			recipients
		});
	}
	return 'baja';
}

/**
 * «Sin stock en la tienda»: a cada admin que lo prendió, un mensaje con los productos que todavía
 * no le avisó hoy (marca `tienda-sin-stock:<día>:<id>`). Si Telegram falla no se reintenta: el
 * paso a 0 se ve una sola vez y el informe del panel lo muestra igual.
 *
 * @param {{ db: D1Database, send: AdminSend, products: StockOut[], origin: string, now?: number,
 *   overrides?: BotTexts | null }} input
 */
export async function notifyStockOut({
	db,
	send,
	products,
	origin,
	now = Date.now(),
	overrides = null
}) {
	const out = { sent: 0, failed: 0, skipped: 0 };
	if (!products.length) return out;
	const recipients = await noticeRecipients(db, STOCK_KIND);
	const day = arDayKey(now);
	for (const r of recipients) {
		/** @type {StockOut[]} */
		const mine = [];
		for (const p of products) {
			if (await claimNotice(db, r.githubId, `tienda-sin-stock:${day}:${p.id}`, now)) mine.push(p);
		}
		if (!mine.length) {
			out.skipped += 1;
			continue;
		}
		const result = await send(r.telegramUserId, {
			text: stockOutText(mine, overrides),
			panelUrl: isHttps(origin) ? `${origin}/admin/ventas/tienda` : null,
			silent: isQuietHour(now)
		});
		if (result === 'sent') out.sent += 1;
		else out.failed += 1;
	}
	return out;
}

// ---------------------------------------------------------------------------------------------
// Resumen diario
// ---------------------------------------------------------------------------------------------

/**
 * Todas las órdenes de una consulta (hasta {@link ORDER_PAGES_MAX} páginas).
 *
 * @param {Pick<TiendaApi, 'listOrders'>} api
 * @param {Record<string, string>} filters
 */
async function allOrders(api, filters) {
	/** @type {ApiOrder[]} */
	const out = [];
	for (let page = 1; page <= ORDER_PAGES_MAX; page++) {
		const list = await api.listOrders(filters, page);
		out.push(...list);
		if (list.length < PER_PAGE) break;
	}
	return out;
}

/**
 * Lo de la tienda para el resumen diario: las órdenes pagadas en la ventana (por `paid_at`) y su
 * total, y las pagadas abiertas que todavía no salieron. Solo cuentas.
 *
 * @param {Pick<TiendaApi, 'listOrders'>} api
 * @param {{ from: number, to: number }} window
 */
export async function tiendaDailyActivity(api, { from, to }) {
	const recent = await allOrders(api, {
		status: 'any',
		payment_status: 'paid',
		updated_at_min: new Date(from).toISOString()
	});
	let paid = 0;
	let total = 0;
	for (const o of recent) {
		const at = parseApiDate(o.paid_at);
		if (o.payment_status !== 'paid' || at === null || at < from || at >= to) continue;
		paid += 1;
		total += amount(o.total) ?? 0;
	}
	const open = await allOrders(api, { status: 'open', payment_status: 'paid' });
	const unshipped = open.filter(
		(o) => o.payment_status === 'paid' && UNSHIPPED.has(String(o.shipping_status ?? ''))
	).length;
	return { paid, total, unshipped };
}

/**
 * Lo del cron (cada 15 minutos, con el resumen diario): desde las 9 (hora de Argentina), un
 * mensaje de la tienda a quien prendió «Resumen diario», una vez por día (`resumen:<día>:tienda`).
 * Sin órdenes pagadas ni pendientes de envío no sale nada, pero el día queda marcado igual (así no
 * se le vuelve a preguntar a la API cada 15 minutos).
 *
 * @param {{ db: D1Database, api: Pick<TiendaApi, 'listOrders'>, origin: string,
 *   token: string | undefined, fetch?: typeof fetch, now?: number, send?: AdminSend }} input
 */
export async function runTiendaDailySummary({
	db,
	api,
	origin,
	token,
	fetch: fetchFn = fetch,
	now = Date.now(),
	send
}) {
	if (!(await isFlagOn(db, 'tienda'))) return { skipped: 'tienda' };
	if (!(await adminBotEnabled(db))) return { skipped: 'off' };
	if (!token && !send) return { skipped: 'token' };
	if (!isDailyTime(now)) return { skipped: 'hour' };
	const window = dailyWindow(now);
	const key = `resumen:${window.date}:tienda`;
	const pendingFor = await notSentYet(db, await noticeRecipients(db, 'resumen_diario'), key);
	if (!pendingFor.length) return { skipped: 'nobody' };
	const activity = await tiendaDailyActivity(api, window);
	if (activity.paid === 0 && activity.unshipped === 0) {
		for (const r of pendingFor) await claimNotice(db, r.githubId, key, now);
		return { sent: 0, failed: 0, empty: true };
	}
	const overrides = await botTextOverrides(db);
	return deliverOnce({
		db,
		send: send ?? adminSender(/** @type {string} */ (token), fetchFn, overrides),
		key,
		message: {
			text: tiendaDailyText(activity, overrides),
			panelUrl: isHttps(origin) ? `${origin}/admin/ventas/tienda` : null
		},
		now,
		recipients: pendingFor
	});
}

// ---------------------------------------------------------------------------------------------
// Para las rutas: en segundo plano y sin tirar nunca
// ---------------------------------------------------------------------------------------------

/**
 * El contexto de los avisos: `send` solo con el bot de admins prendido y el token.
 *
 * @param {D1Database} db
 * @param {typeof fetch} fetchFn
 * @returns {Promise<TiendaCtx>}
 */
export async function tiendaCtx(db, fetchFn = fetch) {
	const token = env.TELEGRAM_BOT_TOKEN;
	const on = Boolean(token) && (await adminBotEnabled(db));
	const overrides = on ? await botTextOverrides(db) : null;
	return {
		db,
		now: Date.now(),
		overrides,
		send: on ? adminSender(/** @type {string} */ (token), fetchFn, overrides) : null,
		archivos: await archivosDeps(db, fetchFn)
	};
}

/**
 * Lo del cron (cada 15 minutos) para los archivos digitales: las órdenes pagadas en las últimas 72
 * horas con archivos y sin mail (el aviso de la tienda se perdió o falló). Con los interruptores
 * `tienda` y `tienda_archivos`.
 *
 * @param {{ db: D1Database, api: TiendaApi, fetch?: typeof fetch }} input
 */
export async function runTiendaArchivosSweep({ db, api, fetch: fetchFn = fetch }) {
	if (!(await isFlagOn(db, 'tienda'))) return { skipped: 'tienda' };
	const ctx = await tiendaCtx(db, fetchFn);
	if (!ctx.archivos) return { skipped: 'archivos' };
	return sweepMissedDeliveries({
		...ctx.archivos,
		db,
		now: ctx.now,
		api,
		isPaidNow: (o) => orderNoticeOf(o, 'cron', ctx.now)?.kind === 'venta',
		onFailure: (o) => notifyArchivosFailed(o, ctx)
	});
}

/**
 * Corre `task` con `waitUntil` si la plataforma lo tiene (si no, lo espera) y nunca tira: un
 * problema con Telegram o la API no puede cambiar la respuesta a la tienda.
 *
 * @param {App.Platform | undefined} platform
 * @param {string} what para el log
 * @param {() => Promise<unknown>} task
 */
export async function inBackground(platform, what, task) {
	const run = (async () => {
		try {
			await task();
		} catch (error) {
			console.error(`[tienda] ${what}:`, /** @type {Error} */ (error)?.name);
		}
	})();
	const ctx = platform?.ctx;
	if (ctx?.waitUntil) ctx.waitUntil(run);
	else await run;
}

/**
 * El `onStockOut` de las sincronizaciones (./sync.js): manda «Sin stock en la tienda» en segundo
 * plano. Sin el bot de admins prendido o sin token, nada.
 *
 * @param {App.Platform | undefined} platform
 * @param {D1Database} db
 * @param {string} origin el del sitio (para «Ver en el panel ↗»)
 * @returns {(products: StockOut[]) => Promise<void>}
 */
export const stockOutNotifier = (platform, db, origin) => (products) =>
	inBackground(platform, 'aviso «Sin stock en la tienda»', async () => {
		const ctx = await tiendaCtx(db);
		if (!ctx.send) return;
		await notifyStockOut({
			db,
			send: ctx.send,
			products,
			origin,
			now: ctx.now,
			overrides: ctx.overrides
		});
	});

/**
 * El `onOrder` del webhook (./webhook.js): vuelve a pedir la orden y avisa lo que toque, en
 * segundo plano (la tienda espera la respuesta 3 segundos).
 *
 * @param {App.Platform | undefined} platform
 * @param {D1Database} db
 * @param {Pick<TiendaApi, 'getOrder'>} api
 * @returns {(id: number, event: string) => void}
 */
export const orderEventHandler = (platform, db, api) => (id, event) => {
	void inBackground(platform, `aviso ${event} de una orden`, async () => {
		await handleTiendaOrderEvent({ api, id, event, ctx: await tiendaCtx(db) });
	});
};
