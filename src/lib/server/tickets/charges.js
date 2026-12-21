/**
 * «Cobrar la diferencia» al pasar una compra a un evento más caro (decisión 0062, orderMove.js):
 * un link de pago de Mercado Pago por exactamente la diferencia, atado a la orden (tabla
 * `order_charges`, migración 0090).
 *
 * Usa la MISMA integración que las entradas y las propinas: el cliente (`getGateway`), la
 * preferencia de Checkout Pro (`checkoutProPreference`), el webhook firmado (que reconoce estos
 * pagos por el prefijo `diferencia:` del `external_reference`, como `propina:`) y la máquina de
 * estados de los pagos (`mapPaymentStatus` / `nextStatus`). El pago nunca toca la orden: la compra
 * ya está aprobada en el evento nuevo y, si no se paga, no cambia nada (la tarjeta lo muestra
 * pendiente). Pagada, queda en el historial de la compra y en Actividad.
 *
 * Las cuentas (decisión 0062, «Las cuentas de una diferencia cobrada»): lo cobrado es plata de la
 * orden, del evento en el que está (`orders.event_slug`), como el resto de su plata. Cada cambio de
 * un cobro va en la misma tanda que {@link syncOrderChargesStatement}, que deja sumado en la orden
 * lo cobrado (`charged_amount`, menos lo devuelto) y la comisión de MP (`charged_fee_amount`): así
 * «Recaudado» (`REVENUE_SQL`), la comisión (`MP_FEE_SQL`), Gastos y reparto, la ganancia, el CSV y
 * el conector lo cuentan como el resto. Es un pago aparte: se factura aparte (invoiced.js) y
 * «Reembolsar…» lo devuelve aparte ({@link refundOrderCharges}).
 *
 * Pagos de más: un cobro anulado que se paga igual (su link de MP sigue sirviendo), el mismo link
 * pagado dos veces o un pago de una compra que ya no está aprobada. No se devuelven solos: la compra
 * queda «para revisar» y sale el aviso de Telegram ({@link applyChargePayment}, `extra`), para que
 * decida una persona. En `charged_amount` cada pago de MP entra a lo sumo una vez, el que tiene
 * guardado su cobro: el de un cobro anulado suma (la plata está) hasta que se devuelva en MP; un
 * segundo pago del mismo cobro no suma nunca (como el pago duplicado de una compra).
 */
import { checkoutProPreference } from './mercadopago.js';
import { flagOrder, getOrder, mapPaymentStatus, nextStatus, paymentAmounts } from './orders.js';
import { chargeReviewDetail } from '$lib/utils/chargeReview.js';
import { formatARS } from '$lib/utils/money.js';
import { logDBError } from '$lib/server/db';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {'pending' | 'approved' | 'rejected' | 'refunded' | 'cancelled'} ChargeStatus */
/**
 * @typedef {{ id: string, order_id: string, amount: number, status: ChargeStatus,
 *   edit_id: number | null, mp_preference_id: string | null, pay_url: string | null,
 *   mp_payment_id: string | null, created_by: string, created_at: number, updated_at: number,
 *   expires_at: number, approved_at: number | null, mp_fee_amount?: number | null,
 *   refunded_amount?: number | null, invoiced_at?: number | null,
 *   invoiced_by?: string | null }} Charge
 */

/** Prefijo del `external_reference` de MP: así el webhook distingue estos pagos. */
export const CHARGE_REF_PREFIX = 'diferencia:';

/** Cuánto vale el link de pago (A CONFIRMAR con gorrite). */
export const CHARGE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** La clave del historial cuando se paga. */
export const CHARGE_PAID_KEY = 'move.charge_paid';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** @param {string} id */
export const chargeReference = (id) => CHARGE_REF_PREFIX + id;

/** @param {unknown} ref */
export const isChargeReference = (ref) =>
	typeof ref === 'string' && ref.startsWith(CHARGE_REF_PREFIX);

/**
 * El id del cobro de un `external_reference`, o `null`.
 * @param {unknown} ref
 */
export function chargeIdFromReference(ref) {
	if (!isChargeReference(ref)) return null;
	const id = /** @type {string} */ (ref).slice(CHARGE_REF_PREFIX.length);
	return ID_RE.test(id) ? id : null;
}

/**
 * @param {D1Database} db
 * @param {string} id
 * @returns {Promise<Charge | null>}
 */
export async function getCharge(db, id) {
	if (!ID_RE.test(id)) return null;
	return /** @type {Charge | null} */ (
		(await db.prepare('SELECT * FROM order_charges WHERE id = ?1').bind(id).first()) ?? null
	);
}

/**
 * La sentencia que crea el cobro, para la misma tanda que el pase (`when`: la condición SQL que la
 * ata al pase; usa `?1` = orden, `?2` = evento nuevo, `?3` = momento).
 * @param {D1Database} db
 * @param {{ id: string, orderId: string, slug: string, amount: number, by: string, now: number,
 *   when: string }} input
 */
export function chargeStatement(db, { id, orderId, slug, amount, by, now, when }) {
	return db
		.prepare(
			`INSERT INTO order_charges (id, order_id, amount, created_by, created_at, updated_at,
				expires_at)
			SELECT ?4, ?1, ?5, ?6, ?3, ?3, ?7 WHERE ${when}`
		)
		.bind(orderId, slug, now, id, amount, by, now + CHARGE_TTL_MS);
}

/**
 * Lo cobrado de un cobro aprobado, en SQL (sobre una fila de `order_charges`): su monto menos lo
 * devuelto de ese pago en MP (reembolso parcial), nunca menos de 0.
 */
export const CHARGE_REVENUE_SQL = `MAX(0, amount - COALESCE(refunded_amount, 0))`;

/**
 * Lo mismo que {@link CHARGE_REVENUE_SQL}, sobre un cobro ya leído.
 * @param {Pick<Charge, 'amount' | 'refunded_amount'>} c
 */
export const chargeRevenue = (c) =>
	Math.max(0, (Number(c.amount) || 0) - (Number(c.refunded_amount) || 0));

/**
 * Deja sumado en la orden lo cobrado con sus diferencias (`charged_amount`: los cobros aprobados
 * menos lo devuelto de ellos) y la comisión de MP de esos pagos (`charged_fee_amount`; si MP no la
 * informó, 0). Va en la misma tanda que cada cambio de un cobro. No toca `updated_at`.
 * @param {D1Database} db
 * @param {string} orderId
 */
export function syncOrderChargesStatement(db, orderId) {
	return db
		.prepare(
			`UPDATE orders SET
				charged_amount = (SELECT COALESCE(SUM(${CHARGE_REVENUE_SQL}), 0) FROM order_charges
					WHERE order_id = ?1 AND status = 'approved'),
				charged_fee_amount = (SELECT COALESCE(SUM(COALESCE(mp_fee_amount, 0)), 0)
					FROM order_charges WHERE order_id = ?1 AND status = 'approved')
			WHERE id = ?1`
		)
		.bind(orderId);
}

/**
 * La preferencia de Checkout Pro de un cobro: un ítem por la diferencia, con quien compró y la
 * vuelta a la página de su compra.
 * @param {{ charge: Pick<Charge, 'id' | 'amount' | 'created_at' | 'expires_at'>,
 *   order: { id: string, buyer_email: string, buyer_name: string }, eventTitle: string,
 *   origin: string }} input
 */
export function buildChargePreference({ charge, order, eventTitle, origin }) {
	return checkoutProPreference({
		items: [
			{
				id: 'diferencia',
				title: `Diferencia de tu compra · ${eventTitle}`,
				quantity: 1,
				unit_price: charge.amount,
				currency_id: 'ARS'
			}
		],
		payer: { email: order.buyer_email, name: order.buyer_name },
		externalReference: chargeReference(charge.id),
		backUrl: `${origin}/entradas/${order.id}/estado`,
		from: charge.created_at,
		to: charge.expires_at
	});
}

/**
 * Crea (si falta o venció) el link de pago de un cobro pendiente y lo guarda. Con la clave de
 * idempotencia `charge-<id>-<vence>`, dos pedidos a la vez dan la misma preferencia.
 *
 * @param {{ db: D1Database, charge: Charge, order: { id: string, buyer_email: string,
 *   buyer_name: string }, eventTitle: string, origin: string,
 *   gateway: import('./index.js').Gateway | null, now?: number }} input
 * @returns {Promise<Charge | null>} el cobro con su link, o `null` si no se pudo
 */
export async function ensureChargeLink({
	db,
	charge,
	order,
	eventTitle,
	origin,
	gateway,
	now = Date.now()
}) {
	if (charge.status !== 'pending') return null;
	if (charge.pay_url && charge.expires_at > now) return charge;
	if (!gateway) return null;
	try {
		// Un link vencido se renueva: otro plazo y otra preferencia (con otra clave).
		if (charge.expires_at <= now) {
			await db
				.prepare(
					`UPDATE order_charges SET expires_at = ?3, pay_url = NULL, mp_preference_id = NULL,
						updated_at = ?2
					WHERE id = ?1 AND status = 'pending' AND expires_at <= ?2`
				)
				.bind(charge.id, now, now + CHARGE_TTL_MS)
				.run();
			const fresh = await getCharge(db, charge.id);
			if (!fresh || fresh.status !== 'pending') return null;
			if (fresh.pay_url) return fresh;
			charge = fresh;
		}
		const pref = await gateway.createPreference(
			buildChargePreference({ charge, order, eventTitle, origin }),
			`charge-${charge.id}-${charge.expires_at}`
		);
		await db
			.prepare(
				`UPDATE order_charges SET mp_preference_id = ?2, pay_url = ?3, updated_at = ?4
				WHERE id = ?1 AND pay_url IS NULL`
			)
			.bind(charge.id, pref.id, pref.init_point, Date.now())
			.run();
		return await getCharge(db, charge.id);
	} catch (error) {
		console.error(`[tickets] no se pudo crear el link de la diferencia ${charge.id}:`, error);
		return null;
	}
}

/**
 * Los cobros de las órdenes de un evento, por orden (Órdenes). Sin la migración, vacío.
 * @param {D1Database} db
 * @param {string} slug
 * @returns {Promise<Map<string, Charge[]>>}
 */
export async function chargesByOrder(db, slug) {
	/** @type {Map<string, Charge[]>} */
	const out = new Map();
	try {
		const { results } = await db
			.prepare(
				`SELECT c.* FROM order_charges c JOIN orders o ON o.id = c.order_id
				WHERE o.event_slug = ?1 ORDER BY c.created_at`
			)
			.bind(slug)
			.all();
		for (const r of /** @type {Charge[]} */ (results)) {
			out.set(r.order_id, [...(out.get(r.order_id) ?? []), r]);
		}
	} catch (error) {
		logDBError('cobros de diferencias', error);
	}
	return out;
}

/**
 * Aplica un pago (pedido a la API de MP, nunca tomado del webhook) a su cobro. Idempotente, con las
 * reglas de las órdenes (`nextStatus`). Al aprobarse, deja una fila en el historial de la compra
 * («Diferencia cobrada»). Nunca cambia la compra: solo deja sumado en la orden lo cobrado
 * ({@link syncOrderChargesStatement}, en la misma tanda). También guarda, como el aviso de las
 * órdenes (`recordPaymentAmounts`), la comisión que cobró MP y un reembolso parcial hecho en MP
 * mientras el pago sigue aprobado; un reembolso total o un contracargo lo pasan a `refunded` y deja
 * de sumar.
 *
 * Un pago de más (`extra`) marca la compra «para revisar» (`flagOrder`: no pisa otra marca), sin
 * devolver nada: el de un cobro anulado o de una compra que ya no está aprobada, al aprobarse, y
 * otro pago aprobado de un cobro ya pagado o reembolsado (`flagged`), la primera vez que llega.
 *
 * @param {D1Database} db
 * @param {import('./orders.js').MPPayment} payment
 * @param {{ now?: number }} [opts]
 * @returns {Promise<{ outcome: 'unknown-charge' | 'mismatch' | 'unchanged' | 'updated' | 'flagged',
 *   charge: Charge | null, newlyApproved: boolean, extra: boolean }>}
 */
export async function applyChargePayment(db, payment, { now = Date.now() } = {}) {
	const paymentId = String(payment.id);
	const id = chargeIdFromReference(payment.external_reference);
	const charge = id ? await getCharge(db, id) : null;
	if (!charge)
		return { outcome: 'unknown-charge', charge: null, newlyApproved: false, extra: false };
	if (payment.currency_id !== 'ARS' || Number(payment.transaction_amount) !== charge.amount) {
		console.error(
			`[tickets] pago ${paymentId} no coincide con la diferencia ${charge.id}: ` +
				`${payment.transaction_amount} ${payment.currency_id} ≠ ${charge.amount} ARS`
		);
		return { outcome: 'mismatch', charge, newlyApproved: false, extra: false };
	}
	const { fee, refunded } = paymentAmounts(payment);
	// Un reembolso parcial solo mientras el pago sigue aprobado (como en las órdenes).
	const partial = payment.status === 'approved' && refunded !== null ? refunded : null;
	const s = mapPaymentStatus(payment.status);
	const incoming = s === 'cancelled' ? 'rejected' : s === 'pending' ? null : s;
	const detail = chargeReviewDetail(charge.amount, paymentId);
	let current = charge;
	for (let attempt = 0; attempt < 3; attempt++) {
		const next =
			incoming &&
			/** @type {ChargeStatus | null} */ (
				nextStatus(current.status, current.mp_payment_id, incoming, paymentId)
			);
		if (
			!next &&
			incoming === 'approved' &&
			current.mp_payment_id &&
			current.mp_payment_id !== paymentId
		) {
			console.error(
				`[tickets] otro pago aprobado (${paymentId}) para la diferencia ${charge.id}, ya pagada con ${current.mp_payment_id}: revisar`
			);
			// Con otra marca puesta, igual se avisa (salvo que ya sea la de este pago).
			const flagged =
				(await flagOrder(db, charge.order_id, 'duplicate_payment', detail, now)) ||
				(await getOrder(db, charge.order_id))?.review_detail !== detail;
			return {
				outcome: flagged ? 'flagged' : 'unchanged',
				charge: current,
				newlyApproved: false,
				extra: flagged
			};
		}
		if (!next) {
			const recorded = await recordChargeAmounts(db, current, paymentId, fee, partial);
			return {
				outcome: recorded ? 'updated' : 'unchanged',
				charge: recorded ? await getCharge(db, charge.id) : current,
				newlyApproved: false,
				extra: false
			};
		}
		const approving = next === 'approved';
		const change = JSON.stringify([
			{
				key: CHARGE_PAID_KEY,
				label: 'Diferencia cobrada',
				before: 'pendiente',
				after: `${formatARS(charge.amount)} por Mercado Pago`
			}
		]);
		const results = await db.batch([
			db
				.prepare(
					`UPDATE order_charges SET status = ?3, mp_payment_id = ?4, updated_at = ?5,
						approved_at = CASE WHEN ?3 = 'approved' THEN ?5 ELSE approved_at END,
						mp_fee_amount = COALESCE(?6, mp_fee_amount),
						refunded_amount = CASE WHEN ?3 != 'approved' OR ?7 IS NULL THEN refunded_amount
							WHEN ?7 > 0 THEN MIN(?7, amount) ELSE NULL END
					WHERE id = ?1 AND status = ?2`
				)
				.bind(charge.id, current.status, next, paymentId, now, fee, partial),
			// El historial va con el evento en el que está la compra ahora.
			db
				.prepare(
					`INSERT INTO order_edits (order_id, event_slug, at, by, changes)
					SELECT o.id, o.event_slug, ?3, 'Mercado Pago', ?4 FROM orders o
					WHERE o.id = ?1 AND ?5 = 1
						AND EXISTS (SELECT 1 FROM order_charges WHERE id = ?2 AND status = 'approved'
							AND updated_at = ?3)`
				)
				.bind(charge.order_id, charge.id, now, change, approving ? 1 : 0),
			// Un pago que ya no correspondía: la marca va en la misma tanda, así no se pierde.
			db
				.prepare(
					`UPDATE orders SET needs_review = 'duplicate_payment', review_detail = ?4
					WHERE id = ?1 AND needs_review IS NULL AND (?5 = 1 OR status != 'approved')
						AND EXISTS (SELECT 1 FROM order_charges WHERE id = ?2 AND status = 'approved'
							AND updated_at = ?3)`
				)
				.bind(charge.order_id, charge.id, now, detail, current.status === 'cancelled' ? 1 : 0),
			syncOrderChargesStatement(db, charge.order_id)
		]);
		const fresh = /** @type {Charge} */ (await getCharge(db, charge.id));
		if (results[0].meta.changes === 1) {
			const extra =
				approving &&
				(current.status === 'cancelled' ||
					(await getOrder(db, charge.order_id))?.status !== 'approved');
			return { outcome: 'updated', charge: fresh, newlyApproved: approving, extra };
		}
		current = fresh;
	}
	return { outcome: 'unchanged', charge: current, newlyApproved: false, extra: false };
}

/**
 * Guarda la comisión de MP y el reembolso parcial de un cobro aprobado (sin cambiar su estado) y
 * deja sumada la orden. Solo si el pago es el del cobro. Idempotente: si ya estaba igual, no
 * escribe.
 *
 * @param {D1Database} db
 * @param {Charge} charge
 * @param {string} paymentId
 * @param {number | null} fee
 * @param {number | null} partial
 * @returns {Promise<boolean>} si cambió algo
 */
async function recordChargeAmounts(db, charge, paymentId, fee, partial) {
	if (charge.status !== 'approved' || charge.mp_payment_id !== paymentId) return false;
	if (fee === null && partial === null) return false;
	const refundedSql = `CASE WHEN ?3 IS NULL THEN refunded_amount
		WHEN ?3 > 0 THEN MIN(?3, amount) ELSE NULL END`;
	const [res] = await db.batch([
		db
			.prepare(
				`UPDATE order_charges SET mp_fee_amount = COALESCE(?2, mp_fee_amount),
					refunded_amount = ${refundedSql}
				WHERE id = ?1 AND status = 'approved' AND mp_payment_id = ?4
					AND (mp_fee_amount IS NOT COALESCE(?2, mp_fee_amount)
						OR refunded_amount IS NOT (${refundedSql}))`
			)
			.bind(charge.id, fee, partial, paymentId),
		syncOrderChargesStatement(db, charge.order_id)
	]);
	return res.meta.changes === 1;
}

/**
 * Las diferencias de una orden que se reembolsa entera («Reembolsar…» y «Reembolsar todas»,
 * refunds.js): las pendientes se anulan (el link deja de servir en el panel y «Reenviar link» no lo
 * renueva) y las cobradas se devuelven por Mercado Pago, cada una con su reembolso TOTAL (clave
 * `refund-charge-<id>`: dos pedidos a la vez dan el mismo reembolso). Si MP no acepta, ese cobro
 * queda como estaba (cobrado) y va en `failed` para hacerlo a mano. Cada cambio deja sumada la orden.
 *
 * @param {{ db: D1Database, orderId: string, gateway: () => Promise<import('./index.js').Gateway | null>,
 *   now?: number }} input
 * @returns {Promise<{ refunded: number, refundedAmount: number, failed: number,
 *   failedAmount: number, cancelled: number }>}
 */
export async function refundOrderCharges({ db, orderId, gateway, now = Date.now() }) {
	const out = { refunded: 0, refundedAmount: 0, failed: 0, failedAmount: 0, cancelled: 0 };
	/** @type {Charge[]} */
	let charges;
	try {
		const { results } = await db
			.prepare(
				`SELECT * FROM order_charges WHERE order_id = ?1
					AND status IN ('pending', 'rejected', 'approved') ORDER BY created_at`
			)
			.bind(orderId)
			.all();
		charges = /** @type {Charge[]} */ (results);
	} catch (error) {
		// Sin la migración 0090 no hay cobros.
		logDBError('cobros de una orden reembolsada', error);
		return out;
	}
	if (charges.some((c) => c.status !== 'approved')) {
		const [res] = await db.batch([
			db
				.prepare(
					`UPDATE order_charges SET status = 'cancelled', pay_url = NULL, updated_at = ?2
					WHERE order_id = ?1 AND status IN ('pending', 'rejected')`
				)
				.bind(orderId, now),
			syncOrderChargesStatement(db, orderId)
		]);
		out.cancelled = res.meta.changes;
	}
	const paid = charges.filter((c) => c.status === 'approved');
	if (!paid.length) return out;
	const gw = await gateway();
	for (const c of paid) {
		const amount = chargeRevenue(c);
		let done = false;
		if (gw && c.mp_payment_id) {
			try {
				await gw.refundPayment(c.mp_payment_id, `refund-charge-${c.id}`);
				done = true;
			} catch (error) {
				console.error(`[tickets] reembolso de la diferencia ${c.id} rechazado por MP:`, error);
				// Un error de nuestro lado no quiere decir que MP no lo hizo.
				const payment = await gw.getPayment(c.mp_payment_id).catch(() => null);
				done = payment?.status === 'refunded';
			}
		}
		if (!done) {
			out.failed += 1;
			out.failedAmount += amount;
			continue;
		}
		await db.batch([
			db
				.prepare(
					`UPDATE order_charges SET status = 'refunded', updated_at = ?2
					WHERE id = ?1 AND status = 'approved'`
				)
				.bind(c.id, now),
			syncOrderChargesStatement(db, orderId)
		]);
		out.refunded += 1;
		out.refundedAmount += amount;
	}
	return out;
}
