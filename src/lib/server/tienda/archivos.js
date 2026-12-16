/**
 * Los archivos digitales de la tienda (docs/tienda.md «Archivos digitales», decisión 0068): cuando
 * se paga una orden con productos que tienen links de Drive cargados en el panel, le llega a quien
 * compró un mail con esos links y, si **todo** lo de un envío de la orden es digital, se marca
 * entregado en la tienda.
 *
 * - **Una vez por orden**: `tienda_entregas` tiene una fila por orden (la clave es `order_id`). Los
 *   avisos de la tienda llegan repetidos y desordenados: el mail sale solo después de «tomar» la
 *   fila (`claimed_at`, una sola sentencia), y una fila `sent` o `cancelled` no se toma nunca sola.
 *   Además el mail va con una clave de idempotencia de Resend por orden.
 * - **Reintentos**: un envío que falla queda `failed`; los avisos siguientes y el cron lo vuelven a
 *   intentar hasta {@link AUTO_ATTEMPTS} veces. Después, solo «Reenviar» desde el panel.
 * - **Cancelada o reembolsada**: la fila pasa a `cancelled` y no sale más (los links de Drive no se
 *   pueden revocar: solo queda anotado).
 * - **Entregada en la tienda**: solo los envíos («fulfillment orders») de tipo `non-shippable` cuyos
 *   productos tienen todos archivos, son digitales en el espejo (`requires_shipping = 0`) y no
 *   están marcados con parte física. Una preventa con el impreso (archivos ahora y el papel
 *   después) nunca se marca. Primero se pasa a `DISPATCHED` (lo pide la API para cargar eventos) y
 *   después se carga el evento `delivered`, que la pasa a `DELIVERED` (lo que recomienda la
 *   documentación en vez de cambiar el estado a mano). Solo desde producción (`markInStore`).
 * - **Lo personal**: solo el mail y el nombre de quien compró, en `tienda_entregas`. Nada más de la
 *   orden se guarda.
 *
 * Quien llama inyecta el envío del mail (`mailer`) y el aviso a admins (`onFailure`): este módulo
 * no sabe de Resend ni de Telegram.
 */
import { buildTiendaArchivosEmail } from './archivosMail.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./api.js').ApiOrder} ApiOrder */
/** @typedef {import('./api.js').TiendaApi} TiendaApi */
/** @typedef {import('./api.js').ApiFulfillmentOrder} ApiFulfillmentOrder */
/** @typedef {import('./archivosMail.js').DeliveryItem} DeliveryItem */

/** Cuántas veces se intenta solo (avisos y cron) antes de dejarlo para «Reenviar». */
export const AUTO_ATTEMPTS = 3;
/** Un envío «tomado» hace más que esto se da por colgado y se puede volver a tomar. */
export const CLAIM_MS = 10 * 60 * 1000;
/** La ventana del cron para las órdenes cuyo aviso se perdió. */
export const SWEEP_WINDOW_MS = 72 * 60 * 60 * 1000;
/** El tag `tipo` de Resend. */
export const MAIL_KIND = 'tienda-archivos';
/** Lo que dice el evento de entrega que se carga en la tienda. */
export const DELIVERED_DESCRIPTION = 'Archivos digitales enviados por mail';
/** Topes de lo que se carga en el panel. */
export const LIMITS = Object.freeze({ label: 120, url: 500, note: 300, perProduct: 20 });
/** Los campos de una orden que pide el cron (sin cliente, dirección ni pago). */
export const SWEEP_ORDER_FIELDS =
	'id,number,status,payment_status,paid_at,cancelled_at,products,contact_name,contact_email';

/** Los hosts de Google Drive que se aceptan en un link. */
const DRIVE_HOSTS = new Set(['drive.google.com', 'docs.google.com']);

/**
 * Un link de Drive (https, drive.google.com o docs.google.com), normalizado, o `null`.
 * @param {unknown} raw
 */
export function driveUrl(raw) {
	const v = String(raw ?? '').trim();
	if (!v || v.length > LIMITS.url) return null;
	try {
		const u = new URL(v);
		if (u.protocol !== 'https:' || !DRIVE_HOSTS.has(u.hostname) || u.username || u.password) {
			return null;
		}
		return u.href;
	} catch {
		return null;
	}
}

/** Un mail con forma de mail (lo justo para no mandar a cualquier cosa). @param {unknown} v */
export function cleanEmail(v) {
	const s = String(v ?? '')
		.trim()
		.toLowerCase();
	return s.length <= 254 && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(s) ? s : '';
}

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
function intId(v) {
	const n = Number(v);
	return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** @param {unknown} v */
function apiTime(v) {
	if (typeof v !== 'string' || !v) return null;
	const t = Date.parse(v.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
	return Number.isFinite(t) ? t : null;
}

// ---------------------------------------------------------------------------------------------
// Qué archivos lleva una orden
// ---------------------------------------------------------------------------------------------

/**
 * Las líneas de una orden: producto, variante, nombre y cantidad.
 * @param {ApiOrder} order
 */
export function orderLines(order) {
	const products = Array.isArray(order.products) ? order.products : [];
	return products
		.map((p) => ({
			product_id: intId(p?.product_id),
			variant_id: intId(p?.variant_id),
			name: localized(p?.name).trim().slice(0, 200),
			quantity: Math.max(1, Math.floor(Number(p?.quantity) || 1))
		}))
		.filter((l) => l.product_id !== null)
		.map((l) => ({ ...l, product_id: /** @type {number} */ (l.product_id) }));
}

/**
 * @typedef {{ id: number, product_id: number, variant_id: number | null, label: string,
 *   url: string, position: number }} FileRow
 * @typedef {{ product_id: number, note: string, physical: number }} ProductSettings
 * @typedef {{ files: FileRow[], settings: Map<number, ProductSettings>,
 *   shipping: Map<number, number | null> }} FileData
 */

/**
 * Los links, las notas y si son físicos (el espejo) de unos productos.
 *
 * @param {D1Database} db
 * @param {number[]} productIds
 * @returns {Promise<FileData>}
 */
export async function loadFileData(db, productIds) {
	const ids = JSON.stringify([...new Set(productIds)]);
	const [files, settings, mirror] = await db.batch([
		db
			.prepare(
				`SELECT id, product_id, variant_id, label, url, position FROM tienda_archivos
				WHERE product_id IN (SELECT value FROM json_each(?1)) ORDER BY product_id, position, id`
			)
			.bind(ids),
		db
			.prepare(
				`SELECT product_id, note, physical FROM tienda_archivos_productos
				WHERE product_id IN (SELECT value FROM json_each(?1))`
			)
			.bind(ids),
		db
			.prepare(
				`SELECT id, requires_shipping FROM tienda_productos
				WHERE id IN (SELECT value FROM json_each(?1))`
			)
			.bind(ids)
	]);
	return {
		files: /** @type {FileRow[]} */ (files.results),
		settings: new Map(
			/** @type {ProductSettings[]} */ (settings.results).map((r) => [Number(r.product_id), r])
		),
		shipping: new Map(
			/** @type {{ id: number, requires_shipping: number | null }[]} */ (mirror.results).map(
				(r) => [Number(r.id), r.requires_shipping === null ? null : Number(r.requires_shipping)]
			)
		)
	};
}

/**
 * Lo que lleva el mail: las líneas de la orden que tienen links (los de su variante y los de
 * «todas»), con la nota del producto y si tiene parte física (marcado en el panel, o el espejo no
 * dice que es digital). Pura.
 *
 * @param {{ product_id: number, variant_id: number | null, name: string, quantity: number }[]} lines
 * @param {FileData} data
 * @returns {DeliveryItem[]}
 */
export function matchItems(lines, data) {
	/** @type {DeliveryItem[]} */
	const out = [];
	for (const l of lines) {
		const files = data.files
			.filter(
				(f) =>
					Number(f.product_id) === l.product_id &&
					(f.variant_id === null || Number(f.variant_id) === l.variant_id)
			)
			.map((f) => ({ label: String(f.label ?? ''), url: String(f.url) }));
		if (!files.length) continue;
		const s = data.settings.get(l.product_id);
		out.push({
			...l,
			files,
			note: String(s?.note ?? ''),
			physical: Number(s?.physical) === 1 || data.shipping.get(l.product_id) !== 0
		});
	}
	return out;
}

/**
 * Los envíos de la orden que se pueden marcar entregados: de tipo `non-shippable`, todavía no
 * entregados y con todos sus productos entre los digitales (con archivos y sin parte física). Pura.
 *
 * @param {ApiFulfillmentOrder[]} fulfillments
 * @param {Set<number>} digitalIds
 */
export function markableFulfillments(fulfillments, digitalIds) {
	return fulfillments.filter((fo) => {
		if (fo.status === 'DELIVERED') return false;
		if (fo.shipping?.type !== 'non-shippable') return false;
		const items = Array.isArray(fo.line_items) ? fo.line_items : [];
		return (
			items.length > 0 &&
			items.every((li) => {
				const id = intId(li?.product?.product_id);
				return id !== null && digitalIds.has(id);
			})
		);
	});
}

/**
 * Marca entregados en la tienda los envíos que se pueden ({@link markableFulfillments}).
 *
 * @param {Pick<TiendaApi, 'listFulfillmentOrders' | 'setFulfillmentStatus' | 'addTrackingEvent'>} api
 * @param {number} orderId
 * @param {DeliveryItem[]} items
 * @returns {Promise<number>} cuántos se marcaron
 */
export async function markDeliveredInStore(api, orderId, items) {
	const digital = new Set(items.filter((i) => !i.physical).map((i) => i.product_id));
	if (!digital.size) return 0;
	const targets = markableFulfillments(await api.listFulfillmentOrders(orderId), digital);
	for (const fo of targets) {
		if (fo.status !== 'DISPATCHED') {
			await api.setFulfillmentStatus(orderId, fo.id, 'DISPATCHED');
		}
		await api.addTrackingEvent(orderId, fo.id, {
			status: 'delivered',
			description: DELIVERED_DESCRIPTION
		});
	}
	return targets.length;
}

// ---------------------------------------------------------------------------------------------
// La fila de cada orden
// ---------------------------------------------------------------------------------------------

/**
 * @typedef {{ order_id: number, order_number: string, email: string, name: string,
 *   status: 'pending' | 'sent' | 'failed' | 'cancelled', items: string, attempts: number,
 *   last_error: string | null, claimed_at: number | null, created_at: number, updated_at: number,
 *   sent_at: number | null, delivered_marked_at: number | null }} DeliveryRow
 */

/**
 * Crea la fila de una orden si no existe (nunca la pisa: el mail que cambió le admin queda).
 *
 * @param {D1Database} db
 * @param {{ orderId: number, number: string, email: string, name: string, items: DeliveryItem[],
 *   now: number }} input
 */
export async function ensureDelivery(db, { orderId, number, email, name, items, now }) {
	await db
		.prepare(
			`INSERT INTO tienda_entregas (order_id, order_number, email, name, status, items, created_at,
				updated_at)
			VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?6)
			ON CONFLICT (order_id) DO NOTHING`
		)
		.bind(orderId, number, email, name, JSON.stringify(items), now)
		.run();
}

/**
 * «Toma» la fila para mandar: en una sola sentencia, así dos avisos juntos no mandan dos mails.
 * Solo (`manual: false`): pendiente o fallida con menos de {@link AUTO_ATTEMPTS} intentos.
 * «Reenviar» (`manual: true`): cualquiera menos una cancelada. Nunca una que otro está mandando.
 *
 * @param {D1Database} db
 * @param {number} orderId
 * @param {{ now: number, manual?: boolean }} opts
 * @returns {Promise<DeliveryRow | null>}
 */
export async function claimDelivery(db, orderId, { now, manual = false }) {
	const which = manual
		? `status != 'cancelled'`
		: `status IN ('pending', 'failed') AND attempts < ${AUTO_ATTEMPTS}`;
	return db
		.prepare(
			`UPDATE tienda_entregas SET claimed_at = ?2, attempts = attempts + 1, updated_at = ?2
			WHERE order_id = ?1 AND ${which} AND (claimed_at IS NULL OR claimed_at < ?3)
			RETURNING *`
		)
		.bind(orderId, now, now - CLAIM_MS)
		.first();
}

/**
 * La orden se canceló, se reembolsó o se anuló: la fila queda `cancelled` (si existe) y no sale
 * más. Lo ya mandado queda mandado.
 *
 * @param {D1Database} db
 * @param {number} orderId
 * @param {number} now
 */
export async function cancelDelivery(db, orderId, now) {
	await db
		.prepare(
			`UPDATE tienda_entregas SET status = 'cancelled', claimed_at = NULL, updated_at = ?2
			WHERE order_id = ?1 AND status != 'cancelled'`
		)
		.bind(orderId, now)
		.run();
}

/** @param {unknown} error */
const errorText = (error) =>
	String(/** @type {Error} */ (error)?.message ?? error ?? 'error').slice(0, 300);

/**
 * Lo que necesita mandar: el envío del mail, si se puede marcar en la tienda, el aviso a admins
 * si falla y la API (para marcar).
 *
 * @typedef {{
 *   db: D1Database,
 *   now: number,
 *   origin?: string,
 *   mailer: (input: { to: string, message: { subject: string, html: string, text: string },
 *     idempotencyKey: string }) => Promise<'sent' | 'simulated' | 'failed'>,
 *   markInStore: boolean,
 *   api?: Pick<TiendaApi, 'listFulfillmentOrders' | 'setFulfillmentStatus' | 'addTrackingEvent'> | null,
 *   onFailure?: (row: { orderId: number, number: string }) => Promise<unknown>
 * }} SendDeps
 */

/**
 * Manda el mail de una fila ya tomada, con los links de **ahora** (si se arregló un link, el
 * reenvío lleva el nuevo), y la deja `sent` o `failed`. Si salió de verdad y todo es digital,
 * marca entregado en la tienda.
 *
 * @param {DeliveryRow} row
 * @param {SendDeps & { manual?: boolean }} deps
 * @returns {Promise<'sent' | 'failed'>}
 */
async function sendClaimed(row, deps) {
	const { db, now } = deps;
	/** @type {DeliveryItem[]} */
	const before = JSON.parse(row.items || '[]');
	// Los links de ahora (y la nota y si es físico).
	const data = await loadFileData(
		db,
		before.map((i) => i.product_id)
	);
	const items = matchItems(before, data);
	/** @type {string | null} */
	let error = null;
	/** @type {'sent' | 'simulated' | 'failed'} */
	let result = 'failed';
	if (!items.length) error = 'Ninguno de los productos tiene links cargados.';
	else if (!cleanEmail(row.email)) error = 'La orden no tiene un mail válido.';
	else {
		try {
			result = await deps.mailer({
				to: row.email,
				message: buildTiendaArchivosEmail({
					orderNumber: row.order_number || String(row.order_id),
					name: row.name,
					items,
					origin: deps.origin
				}),
				// Resend no repite un mail con la misma clave (24 horas): solo, una por orden; cada
				// «Reenviar», la suya.
				idempotencyKey: deps.manual
					? `tienda-archivos:${row.order_id}:reenvio:${row.attempts}`
					: `tienda-archivos:${row.order_id}`
			});
			if (result === 'failed') error = 'No se pudo mandar el mail (mirá los logs del Worker).';
		} catch (e) {
			error = errorText(e);
		}
	}
	if (error) {
		await db
			.prepare(
				`UPDATE tienda_entregas SET status = 'failed', last_error = ?2, claimed_at = NULL,
					updated_at = ?3
				WHERE order_id = ?1 AND status != 'cancelled'`
			)
			.bind(row.order_id, error, now)
			.run();
		await deps.onFailure?.({ orderId: row.order_id, number: row.order_number });
		return 'failed';
	}
	await db
		.prepare(
			`UPDATE tienda_entregas SET status = 'sent', items = ?2, last_error = NULL, claimed_at = NULL,
				sent_at = ?3, updated_at = ?3
			WHERE order_id = ?1`
		)
		.bind(row.order_id, JSON.stringify(items), now)
		.run();
	// En tienda solo si el mail salió de verdad (no simulado en local o en un preview) y desde
	// producción.
	if (result === 'sent' && deps.markInStore && deps.api && row.delivered_marked_at === null) {
		try {
			if ((await markDeliveredInStore(deps.api, row.order_id, items)) > 0) {
				await db
					.prepare(
						'UPDATE tienda_entregas SET delivered_marked_at = ?2, updated_at = ?2 WHERE order_id = ?1'
					)
					.bind(row.order_id, now)
					.run();
			}
		} catch (e) {
			const status = /** @type {{ status?: number }} */ (e)?.status;
			const why =
				status === 401 || status === 403
					? 'la app de la tienda no tiene el permiso write_fulfillment_orders'
					: errorText(e);
			await db
				.prepare('UPDATE tienda_entregas SET last_error = ?2 WHERE order_id = ?1')
				.bind(row.order_id, `El mail salió, pero no se pudo marcar entregada: ${why}`.slice(0, 300))
				.run();
		}
	}
	return 'sent';
}

/**
 * El paso de `onTiendaOrderPaid` (./avisos.js): si la orden lleva productos con links, crea su
 * fila (una vez) y manda el mail (una vez). Una orden pagada antes de prender el interruptor
 * (`since`) no se manda sola.
 *
 * @param {ApiOrder} order ya pedida a la API, pagada
 * @param {SendDeps & { since: number }} deps
 * @returns {Promise<'sin-archivos' | 'antes' | 'ya' | 'sent' | 'failed'>}
 */
export async function deliverOrderFiles(order, deps) {
	const orderId = intId(order.id);
	if (orderId === null) return 'sin-archivos';
	const paidAt = apiTime(order.paid_at);
	if (paidAt !== null && paidAt < deps.since) return 'antes';
	const lines = orderLines(order);
	if (!lines.length) return 'sin-archivos';
	const items = matchItems(
		lines,
		await loadFileData(
			deps.db,
			lines.map((l) => l.product_id)
		)
	);
	if (!items.length) return 'sin-archivos';
	await ensureDelivery(deps.db, {
		orderId,
		number: String(order.number ?? orderId).slice(0, 20),
		email: cleanEmail(order.contact_email),
		name: localized(order.contact_name).trim().slice(0, 200),
		items,
		now: deps.now
	});
	const row = await claimDelivery(deps.db, orderId, { now: deps.now });
	if (!row) return 'ya';
	return sendClaimed(row, deps);
}

/**
 * «Reenviar» (y «Cambiar el mail») del panel: vuelve a mandar aunque ya haya salido, salvo una
 * orden cancelada o una que se está mandando en este momento.
 *
 * @param {number} orderId
 * @param {SendDeps} deps
 * @returns {Promise<'sent' | 'failed' | 'no'>}
 */
export async function resendDelivery(orderId, deps) {
	const row = await claimDelivery(deps.db, orderId, { now: deps.now, manual: true });
	if (!row) return 'no';
	return sendClaimed(row, { ...deps, manual: true });
}

/**
 * Cambia el mail de una fila (no cancelada). Devuelve si cambió.
 *
 * @param {D1Database} db
 * @param {number} orderId
 * @param {string} email ya limpio ({@link cleanEmail})
 * @param {number} now
 */
export async function changeDeliveryEmail(db, orderId, email, now) {
	const r = await db
		.prepare(
			`UPDATE tienda_entregas SET email = ?2, updated_at = ?3
			WHERE order_id = ?1 AND status != 'cancelled'`
		)
		.bind(orderId, email, now)
		.run();
	return Number(r.meta?.changes ?? 0) > 0;
}

/**
 * El cron (cada 15 minutos): las órdenes pagadas desde `since` (como mucho las últimas 72 horas)
 * que tienen archivos y no tienen fila (o la tienen fallida con intentos de sobra). Un solo pedido
 * a la API por página de órdenes, con los campos justos; sin links cargados, ni eso.
 *
 * @param {{ api: Pick<TiendaApi, 'listOrders'>, isPaidNow: (order: ApiOrder) => boolean }
 *   & SendDeps & { since: number }} deps `isPaidNow`: pagada y no cancelada (la regla de los avisos)
 */
export async function sweepMissedDeliveries(deps) {
	const { db, now } = deps;
	const out = { checked: 0, sent: 0, failed: 0 };
	const any = await db.prepare('SELECT 1 AS x FROM tienda_archivos LIMIT 1').first();
	if (!any) return out;
	// Hasta 5 páginas de 200: sobra para ~100 órdenes por año.
	const from = Math.max(deps.since, now - SWEEP_WINDOW_MS);
	/** @type {ApiOrder[]} */
	const orders = [];
	for (let page = 1; page <= 5; page++) {
		const list = await deps.api.listOrders(
			{ status: 'any', payment_status: 'paid', updated_at_min: new Date(from).toISOString() },
			page,
			SWEEP_ORDER_FIELDS
		);
		orders.push(...list);
		if (list.length < 200) break;
	}
	const candidates = orders.filter((o) => {
		const at = apiTime(o.paid_at);
		return at !== null && at >= from && deps.isPaidNow(o);
	});
	if (!candidates.length) return out;
	const { results } = await db
		.prepare(
			`SELECT order_id, status, attempts FROM tienda_entregas
			WHERE order_id IN (SELECT value FROM json_each(?1))`
		)
		.bind(JSON.stringify(candidates.map((o) => Number(o.id))))
		.all();
	const known = new Map(results.map((r) => [Number(r.order_id), r]));
	for (const order of candidates) {
		const row = known.get(Number(order.id));
		// Con fila, solo si quedó por salir (pendiente o fallida con intentos de sobra).
		const retry =
			(row?.status === 'failed' || row?.status === 'pending') &&
			Number(row.attempts) < AUTO_ATTEMPTS;
		if (row && !retry) continue;
		out.checked += 1;
		const r = await deliverOrderFiles(order, deps);
		if (r === 'sent') out.sent += 1;
		else if (r === 'failed') out.failed += 1;
	}
	return out;
}
