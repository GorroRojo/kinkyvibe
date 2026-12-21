/**
 * Reembolsos desde el panel: el de una orden («Reembolsar…» en Ventas › Órdenes) y «Reembolsar
 * todas» de un evento cancelado (decisión 0051), que usa exactamente el mismo paso por orden.
 *
 * Una orden ({@link refundFromPanel}): Mercado Pago → reembolso TOTAL por la API de MP
 * (`gateway.refundPayment`, con la clave de idempotencia `refund-<orden>`) y después se marca la
 * orden (`refundOrder`, una sola sentencia condicional); transferencia, efectivo, otro medio o sin
 * cargo → solo se marca (la plata se devuelve a mano). Si MP no acepta, la orden no cambia.
 * Lo que sigue a un reembolso hecho (`afterRefund` en eventActions.js): queda en Actividad
 * (`order.refund`), sale el mail «Reembolsamos tu compra» y la lista de espera sigue.
 *
 * «Reembolsar todas» ({@link refundAllBatch}): solo eventos cancelados, solo órdenes aprobadas de
 * Mercado Pago o de PayPal compradas online y con número de pago ({@link isMpRefundable}); de a
 * {@link REFUND_ALL_BATCH} por pedido, una después de otra, en orden de compra. Las demás
 * aprobadas (puerta, carga a mano, transferencia) se listan «para devolver a mano» y no se tocan.
 *
 * Cada monto es lo que queda por devolver de la orden: lo que se pagó (`total` más los extras,
 * `extras_amount`) menos el reembolso parcial ya hecho desde MP (`refunded_amount`;
 * `orderLeftToRefund` / `LEFT_TO_REFUND_SQL` de $lib/utils/salesGoal.js), más lo cobrado aparte
 * con «Cobrar la diferencia» al pasarla a un evento más caro (`charged_amount`; {@link leftToRefund}
 * / {@link LEFT_TO_REFUND_WITH_CHARGES_SQL}). El pedido a MP es el de siempre (reembolso TOTAL,
 * body vacío; MP no deja que lo reembolsado de un pago pase lo pagado); una orden a la que ya no le
 * queda nada no se cuenta ni se pide. Las diferencias son pagos aparte: con la orden reembolsada,
 * se devuelven por MP cada una (`refundOrderCharges` de charges.js; las pendientes se anulan), sea
 * cual sea el medio de la orden.
 */

import { getOrder, isValidOrderId, refundOrder } from '$lib/server/tickets/orders.js';
import { refundOrderCharges } from '$lib/server/tickets/charges.js';
import { LEFT_TO_REFUND_SQL, orderLeftToRefund } from '$lib/utils/salesGoal.js';
import { formatARS } from '$lib/utils/money.js';
import { isDonated } from '$lib/utils/donation.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('$lib/server/tickets/orders.js').Order} Order */
/** @typedef {import('$lib/server/tickets/index.js').Gateway} Gateway */

/**
 * Cuántas órdenes reembolsa «Reembolsar todas» por pedido: cada una es un pedido a Mercado Pago y
 * un mail, y un pedido del Worker tiene un límite de subpedidos y de tiempo. Las que faltan, con
 * «Seguir».
 */
export const REFUND_ALL_BATCH = 10;

/** Lo que hay que escribir para confirmar «Reembolsar todas». */
export const REFUND_ALL_WORD = 'REEMBOLSAR';

/**
 * @typedef {'refunded' | 'already' | 'donated' | 'not-approved' | 'no-gateway' | 'mp-failed' | 'not-marked'} RefundResult
 */

/**
 * El reembolso de una orden desde el panel, el mismo para «Reembolsar…» y para «Reembolsar
 * todas». Idempotente: una orden ya reembolsada no se vuelve a pedir a MP; dos pedidos a la vez
 * mandan la misma clave de idempotencia (`refund-<orden>`: MP devuelve el mismo reembolso) y la
 * orden se marca una sola vez (`refundOrder`: `'refunded'` le toca a uno solo de los dos).
 *
 * @param {{
 *   db: D1Database,
 *   order: Order,
 *   by: string,
 *   gateway: () => Promise<Gateway | null>,
 *   paypal?: () => Promise<import('$lib/server/paypal/gateway.js').PaypalGateway | null>
 * }} input `gateway`: se pide recién si la orden es de Mercado Pago (o tiene una diferencia
 *   cobrada); `paypal`, si es de PayPal
 * @returns {Promise<{ result: RefundResult, order: Order | null, charges?: ChargesRefund }>}
 *   `charges`: lo que pasó con sus diferencias, si la orden quedó reembolsada
 */
export async function refundFromPanel(input) {
	const r = await refundOrderPayment(input);
	if (r.result !== 'refunded' && r.result !== 'already') return r;
	// La orden ya está reembolsada: sus diferencias (pagos aparte) también. Nunca tira.
	const charges = await refundOrderCharges({
		db: input.db,
		orderId: input.order.id,
		gateway: input.gateway
	}).catch((error) => {
		console.error(`[tickets] reembolso de las diferencias de ${input.order.id}:`, error);
		return null;
	});
	return charges ? { ...r, charges } : r;
}

/** @typedef {Awaited<ReturnType<typeof refundOrderCharges>>} ChargesRefund */

/**
 * El reembolso del pago de la orden (sin sus diferencias): {@link refundFromPanel}.
 * @param {Parameters<typeof refundFromPanel>[0]} input
 * @returns {Promise<{ result: RefundResult, order: Order | null }>}
 */
async function refundOrderPayment({ db, order, by, gateway, paypal }) {
	// Donada al Fondo (decisión 0071): también es `refunded`, pero no se devolvió nada ni se devuelve.
	if (isDonated(order)) return { result: 'donated', order };
	if (order.status === 'refunded') return { result: 'already', order };
	if (order.status !== 'approved') return { result: 'not-approved', order };
	if (order.payment_method === 'paypal') {
		// PayPal (docs/paypal.md): reembolso TOTAL de la captura, con `PayPal-Request-Id`
		// `refund-<orden>` (dos pedidos a la vez dan el mismo reembolso).
		const pp = paypal ? await paypal() : null;
		if (!pp || !order.paypal_capture_id) return { result: 'no-gateway', order };
		try {
			await pp.refundCapture(order.paypal_capture_id, `refund-${order.id}`);
		} catch (error) {
			console.error(`[tickets] reembolso de ${order.id} rechazado por PayPal:`, error);
			const capture = await pp.getCapture(order.paypal_capture_id).catch(() => null);
			if (capture?.status !== 'REFUNDED') return { result: 'mp-failed', order };
		}
	}
	if (order.payment_method === 'mercadopago') {
		const gw = await gateway();
		if (!gw || !order.mp_payment_id) return { result: 'no-gateway', order };
		try {
			await gw.refundPayment(order.mp_payment_id, `refund-${order.id}`);
		} catch (error) {
			console.error(`[tickets] reembolso de ${order.id} rechazado por MP:`, error);
			// Un error o un corte del lado nuestro no quiere decir que MP no lo hizo: si el pago ya
			// figura reembolsado, se marca la orden (así nadie lo devuelve otra vez a mano).
			return (await refundedAtMp(db, gw, order, by)) ?? { result: 'mp-failed', order };
		}
	}
	const r = await refundOrder(db, { orderId: order.id, eventSlug: order.event_slug, by });
	if (r.result === 'refunded' || r.result === 'already')
		return { result: r.result, order: r.order };
	return { result: 'not-marked', order: r.order };
}

/**
 * Después de un error de `refundPayment`: ¿el reembolso salió igual? Le pregunta a MP por el pago
 * (`getPayment`); si figura `refunded`, marca la orden con el mismo `refundOrder` condicional. Si
 * no (o si MP tampoco contesta), vuelve a leer la orden: si mientras tanto quedó reembolsada (el
 * webhook de MP, otro pedido), es `'already'`. `null`: no hay señales de que haya salido.
 *
 * @param {D1Database} db
 * @param {Gateway} gw
 * @param {Order} order con `mp_payment_id`
 * @param {string} by
 * @returns {Promise<{ result: RefundResult, order: Order | null } | null>}
 */
async function refundedAtMp(db, gw, order, by) {
	try {
		const payment = await gw.getPayment(String(order.mp_payment_id));
		if (payment?.status === 'refunded') {
			console.warn(
				`[tickets] reembolso de ${order.id}: MP dio error pero el pago figura reembolsado; se marca la orden`
			);
			const r = await refundOrder(db, { orderId: order.id, eventSlug: order.event_slug, by });
			if (r.result === 'refunded' || r.result === 'already') {
				return { result: r.result, order: r.order };
			}
		}
	} catch (error) {
		console.error(`[tickets] no se pudo consultar el pago de ${order.id} en MP:`, error);
	}
	const fresh = await getOrder(db, order.id).catch(() => null);
	return fresh?.status === 'refunded' ? { result: 'already', order: fresh } : null;
}

/** Por qué no se reembolsó una orden, para el resumen. @type {Record<RefundResult, string>} */
export const REFUND_REASON = {
	refunded: 'Reembolsada.',
	already: 'Ya estaba reembolsada (no se hizo nada de nuevo).',
	donated: 'Está donada al Fondo: no se devolvió nada.',
	'not-approved': 'Ya no está aprobada: no hay nada que reembolsar.',
	'no-gateway': 'Mercado Pago no está disponible (o la orden no tiene pago).',
	'mp-failed':
		'Mercado Pago no aceptó el reembolso (¿saldo insuficiente o más de 180 días?). No se cambió nada; detalle en los logs. Antes de devolverla a mano, revisá el pago en Mercado Pago: si figura reembolsado, no la devuelvas de nuevo.',
	'not-marked':
		'No se pudo terminar de marcar como reembolsada (el pedido a Mercado Pago puede haber salido): revisá el pago en Mercado Pago y la orden antes de hacer nada a mano.'
};

/**
 * ¿«Reembolsar todas» la devuelve por Mercado Pago? Aprobada, de MP, comprada online y con número
 * de pago. Las demás (puerta, carga a mano, transferencia) se devuelven a mano.
 *
 * @param {Pick<Order, 'status' | 'payment_method' | 'mp_payment_id' | 'paypal_capture_id'> & { channel?: string | null }} o
 */
export function isMpRefundable(o) {
	if (o.status !== 'approved' || (o.channel ?? 'online') !== 'online') return false;
	// PayPal (docs/paypal.md): también se devuelve por la API, con su cobro (`paypal_capture_id`).
	if (o.payment_method === 'paypal') return Boolean(o.paypal_capture_id);
	return o.payment_method === 'mercadopago' && Boolean(o.mp_payment_id);
}

/**
 * Lo que queda por devolver de una orden con sus diferencias, en SQL: lo de su pago
 * (`LEFT_TO_REFUND_SQL`: entradas y extras menos el reembolso parcial de MP) más lo cobrado aparte
 * que no se devolvió (`charged_amount`, decisión 0062).
 */
const LEFT_TO_REFUND_WITH_CHARGES_SQL = `(${LEFT_TO_REFUND_SQL} + COALESCE(charged_amount, 0))`;

/**
 * Lo cobrado aparte con «Cobrar la diferencia» que todavía no se devolvió.
 * @param {{ charged_amount?: number | null }} o
 */
const chargedLeft = (o) => Math.max(0, Number(o.charged_amount) || 0);

/**
 * {@link LEFT_TO_REFUND_WITH_CHARGES_SQL} sobre una orden ya leída.
 * @param {Parameters<typeof orderLeftToRefund>[0] & { charged_amount?: number | null }} o
 */
export function leftToRefund(o) {
	return orderLeftToRefund(o) + chargedLeft(o);
}

/** Las de {@link isMpRefundable} en SQL (alias `o`). */
const MP_REFUNDABLE_SQL = `o.status = 'approved' AND COALESCE(o.channel, 'online') = 'online' AND (
	(o.payment_method = 'mercadopago' AND o.mp_payment_id IS NOT NULL AND o.mp_payment_id != '')
	OR (o.payment_method = 'paypal' AND o.paypal_capture_id IS NOT NULL AND o.paypal_capture_id != ''))`;

/** Las de {@link MP_REFUNDABLE_SQL} a las que les queda algo por devolver (las de «Reembolsar todas»). */
const MP_REFUND_ALL_SQL = `${MP_REFUNDABLE_SQL} AND ${LEFT_TO_REFUND_WITH_CHARGES_SQL} > 0`;

/**
 * Lo que mostraría «Reembolsar todas» de un evento: las órdenes que se devuelven por MP (cuántas y
 * el total exacto de lo que queda por devolver, descontando los reembolsos parciales ya hechos en
 * MP) y las aprobadas que hay que devolver a mano (con cuánto); las sin cargo, solo cuántas (no hay
 * plata que devolver, se anulan una por una si hace falta). Una orden de MP a la que ya no le queda
 * nada por devolver no cuenta.
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 */
export async function refundAllPreview(db, eventSlug) {
	const { results } = await db
		.prepare(
			`SELECT o.* FROM orders o WHERE o.event_slug = ?1 AND o.status = 'approved'
			ORDER BY o.created_at, o.id`
		)
		.bind(eventSlug)
		.all();
	const orders = /** @type {(Order & { channel?: string | null })[]} */ (results);
	const mp = orders.filter((o) => isMpRefundable(o) && leftToRefund(o) > 0);
	const rest = orders.filter((o) => !isMpRefundable(o));
	return {
		mp: { count: mp.length, total: mp.reduce((s, o) => s + leftToRefund(o), 0) },
		// `total`: lo que se devuelve a mano (el pago de la orden); `charged`: lo cobrado aparte con
		// una diferencia, que «Reembolsar…» devuelve por MP.
		manual: rest
			.filter((o) => leftToRefund(o) > 0)
			.map((o) => ({
				id: o.id,
				name: o.buyer_name,
				method: o.payment_method,
				channel: o.channel ?? 'online',
				total: orderLeftToRefund(o),
				charged: chargedLeft(o)
			})),
		free: rest.filter((o) => leftToRefund(o) === 0).length
	};
}

/**
 * Una tanda de «Reembolsar todas»: las próximas `limit` órdenes de {@link isMpRefundable} del
 * evento con algo por devolver después de `after` (la última de la tanda anterior; sin `after`, desde la primera), una
 * después de otra con {@link refundFromPanel}; un error en una no corta la tanda. `after` tiene que
 * ser una orden de este evento (si no, tira). Las que fallan quedan como estaban (aprobadas) para
 * hacerlas a mano; como la tanda siguiente arranca después de la última vista, no se reintentan
 * solas (volver a tocar «Reembolsar todas» desde el principio sí las reintenta, sin riesgo: lo ya
 * reembolsado no se vuelve a pedir).
 *
 * @param {{
 *   db: D1Database,
 *   eventSlug: string,
 *   by: string,
 *   gateway: () => Promise<Gateway | null>,
 *   paypal?: () => Promise<import('$lib/server/paypal/gateway.js').PaypalGateway | null>,
 *   after?: string | null,
 *   limit?: number,
 *   onRefunded?: (fresh: Order, before: Order) => Promise<void>
 * }} input `onRefunded`: lo que sigue a cada reembolso hecho (Actividad, mail, lista de espera).
 * En los resultados, `total` es lo que quedaba por devolver de la orden, con sus diferencias
 * ({@link leftToRefund}).
 * @returns {Promise<{
 *   results: { id: string, name: string, total: number, result: RefundResult,
 *     charges?: ChargesRefund }[],
 *   after: string | null,
 *   remaining: number | null
 * }>} `remaining`: `null` si no se pudo contar
 */
export async function refundAllBatch({
	db,
	eventSlug,
	by,
	gateway,
	paypal,
	after = null,
	limit = REFUND_ALL_BATCH,
	onRefunded
}) {
	const from = after ? await refundAllCursor(db, eventSlug, after) : null;
	// Un `after` que no es una orden de este evento no vuelve a empezar desde la primera (eso
	// saltearía el control de cantidad y total de la primera tanda): la acción lo rechaza antes.
	if (after && !from) throw new RangeError('«after» no es una orden de este evento');
	const { results } = await db
		.prepare(
			`SELECT o.* FROM orders o WHERE o.event_slug = ?1 AND ${MP_REFUND_ALL_SQL}
				AND (?2 IS NULL OR o.created_at > ?2 OR (o.created_at = ?2 AND o.id > ?3))
			ORDER BY o.created_at, o.id LIMIT ?4`
		)
		.bind(eventSlug, from?.created_at ?? null, from?.id ?? '', limit)
		.all();
	const batch = /** @type {Order[]} */ (results);
	const out = [];
	for (const order of batch) {
		/** @type {RefundResult} */
		let result;
		/** @type {ChargesRefund | undefined} */
		let charges;
		try {
			const r = await refundFromPanel({ db, order, by, gateway, paypal });
			result = r.result;
			charges = r.charges;
			if (r.result === 'refunded' && r.order && onRefunded) {
				// La plata ya se devolvió: un error de acá (Actividad, mail) no cambia el resultado.
				await onRefunded(r.order, order).catch((error) =>
					console.error(`[tickets] reembolsar todas: lo de después de ${order.id} falló:`, error)
				);
			}
		} catch (error) {
			// Un error después de pedirle el reembolso a MP: puede haber salido. Queda para revisar.
			console.error(`[tickets] reembolsar todas ${eventSlug}: ${order.id} falló:`, error);
			result = 'not-marked';
		}
		console.log(`[tickets] reembolsar todas ${eventSlug}: ${order.id} → ${result}`);
		out.push({
			id: order.id,
			name: order.buyer_name,
			total: leftToRefund(order),
			result,
			...(charges ? { charges } : {})
		});
	}
	const last = batch.at(-1) ?? from;
	/** @type {number | null} */
	let remaining = null;
	try {
		const rest = await db
			.prepare(
				`SELECT COUNT(*) AS n FROM orders o WHERE o.event_slug = ?1 AND ${MP_REFUND_ALL_SQL}
					AND (?2 IS NULL OR o.created_at > ?2 OR (o.created_at = ?2 AND o.id > ?3))`
			)
			.bind(eventSlug, last?.created_at ?? null, last?.id ?? '')
			.first();
		remaining = Number(rest?.n ?? 0);
	} catch (error) {
		console.error(
			`[tickets] reembolsar todas ${eventSlug}: no se pudo contar lo que falta:`,
			error
		);
	}
	return { results: out, after: last?.id ?? null, remaining };
}

/**
 * La orden de `after` («Seguir»), solo si es de este evento; `null` si no.
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 * @param {string} after
 */
export async function refundAllCursor(db, eventSlug, after) {
	if (!isValidOrderId(after)) return null;
	const order = await getOrder(db, after);
	return order && order.event_slug === eventSlug ? order : null;
}

/**
 * Lo que pasó con las diferencias de una orden reembolsada, para sumar al mensaje (empieza con un
 * espacio), o `''` si no tenía.
 * @param {ChargesRefund | null | undefined} c
 */
export function chargesRefundText(c) {
	if (!c) return '';
	const parts = [];
	if (c.refunded) {
		parts.push(
			c.refunded === 1
				? `También le devolvimos por Mercado Pago la diferencia que pagó aparte (${formatARS(c.refundedAmount)}).`
				: `También le devolvimos por Mercado Pago las ${c.refunded} diferencias que pagó aparte (${formatARS(c.refundedAmount)}).`
		);
	}
	if (c.failed) {
		parts.push(
			c.failed === 1
				? `Mercado Pago no devolvió la diferencia que pagó aparte (${formatARS(c.failedAmount)}): revisala en Mercado Pago y, si hace falta, devolvela a mano.`
				: `Mercado Pago no devolvió ${c.failed} diferencias que pagó aparte (${formatARS(c.failedAmount)}): revisalas en Mercado Pago y, si hace falta, devolvelas a mano.`
		);
	}
	if (c.cancelled) {
		parts.push(
			c.cancelled === 1
				? 'La diferencia que faltaba pagar quedó anulada.'
				: `Las ${c.cancelled} diferencias que faltaba pagar quedaron anuladas.`
		);
	}
	return parts.length ? ` ${parts.join(' ')}` : '';
}
