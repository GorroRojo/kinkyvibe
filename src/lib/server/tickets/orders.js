/**
 * Órdenes y entradas en D1 (tablas de migrations/0002_tickets.sql).
 *
 * Reglas importantes:
 * - Cupo: cuentan las órdenes aprobadas y las que todavía tienen la reserva vigente
 *   (`pending`/`rejected`/`awaiting_transfer` con `expires_at` en el futuro: con un pago
 *   rechazado, la persona puede reintentar en el mismo checkout de Mercado Pago mientras dure
 *   la reserva; una transferencia tiene una reserva más larga).
 * - Códigos de descuento: se vuelven a validar dentro de la misma sentencia que reserva el cupo
 *   (ver discounts.js), así que tampoco pueden pasarse de `max_uses`.
 * - Datos por entrada (nombre y pronombres): viajan en `orders.holders` (JSON) hasta que se
 *   emiten las entradas; ahí se copian a `tickets` y se borran de la orden. El DNI es de quien
 *   compra (`orders.buyer_dni`), uno por compra.
 * - La reserva es un único `INSERT ... SELECT ... WHERE <cupo alcanza>`: D1 ejecuta cada
 *   sentencia de forma atómica y serializada, así que dos compras simultáneas no pueden
 *   pasarse del cupo.
 * - Los cambios de estado por pagos son idempotentes y toleran notificaciones repetidas o
 *   desordenadas (ver `nextStatus`).
 */

import { CHARGEBACK_WON_PREFIX, computePrice, remainingOf } from '$lib/utils/tickets.js';
import { tierKey } from '$lib/utils/ticketTiers.js';
import { transferDeadline } from '$lib/utils/transferDeadline.js';
import { toBase64url } from '$lib/utils/base64.js';
import { HOLDING, checkDiscountCode, discountGuardSql, usesSql } from './discounts.js';
import { capacityLimit, discountUsesLimit, tierLimit } from './overrides.js';
import { answersStatement } from './signupFields.js';
import { markPurchasedStatement } from './waitlist.js';
import { TICKET_CODE_LENGTH, normalizeTicketCode } from '$lib/utils/ticketCode.js';
import { MP_FEE_ESTIMATED_SQL, MP_FEE_SQL, REVENUE_SQL } from '$lib/utils/salesGoal.js';
import { DONATION_AMOUNT_SQL, FONDO_CONTRIBUTION_SQL } from '$lib/utils/donation.js';
import { foldText } from '$lib/utils/text.js';
import { extrasAmount, orderPaid } from '$lib/utils/extras.js';
import { estimateArs } from '$lib/utils/paypal.js';
import { extrasStatements, isExtrasStockError } from './extras.js';

// El código corto se normaliza también en el navegador (modo puerta sin conexión).
export { TICKET_CODE_LENGTH, normalizeTicketCode };

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {'pending' | 'awaiting_transfer' | 'approved' | 'rejected' | 'cancelled' | 'refunded' | 'expired'} OrderStatus */
/** @typedef {'mercadopago' | 'transferencia' | 'gratis' | 'efectivo' | 'otro' | 'paypal'} OrderPaymentMethod */
/** @typedef {import('./config.js').Holder} Holder */
/**
 * @typedef {{
 *   id: string, event_slug: string, ticket_type: string, quantity: number, unit_price: number,
 *   fondo_option: import('$lib/utils/tickets.js').PriceOption, fondo_amount: number,
 *   fondo_contribution: number, subtotal: number, discount_code: string | null, discount_amount: number,
 *   surcharge_amount: number, total: number, fondo_percent: number | null,
 *   payment_method: OrderPaymentMethod, buyer_name: string, buyer_pronouns: string | null,
 *   buyer_email: string,
 *   buyer_dni: string | null, holders: string | null, status: OrderStatus,
 *   mp_preference_id: string | null, mp_payment_id: string | null, confirmed_by: string | null,
 *   email_sent_at: number | null, created_at: number, updated_at: number, expires_at: number,
 *   email_skipped_at?: number | null,
 *   email_id?: string | null, email_problem?: 'bounced' | 'complained' | 'suppressed' | null,
 *   email_problem_at?: number | null,
 *   refunded_at?: number | null, refunded_by?: string | null,
 *   mp_fee_amount?: number | null, refunded_amount?: number | null,
 *   charged_amount?: number, charged_fee_amount?: number,
 *   client_hash?: string | null, needs_review?: 'late_payment' | 'duplicate_payment' | null,
 *   review_detail?: string | null, channel?: 'online' | 'puerta' | 'manual',
 *   admin_note?: string | null, ticket_tier?: string | null,
 *   client_sale_id?: string | null, offline_review?: string | null,
 *   door_list_price?: number | null, extras_amount?: number,
 *   invoiced_at?: number | null, invoiced_by?: string | null,
 *   paypal_order_id?: string | null, paypal_capture_id?: string | null,
 *   usd_amount_cents?: number | null, usd_fee_cents?: number | null,
 *   rate_base?: number | null, rate_adjustment_pct?: number | null,
 *   donated_at?: number | null, donated_by?: string | null, donated_amount?: number | null
 * }} Order
 * Las columnas `paypal_*`, `usd_*` y `rate_*` (migración 0082) son solo de las órdenes de PayPal
 * (docs/paypal.md): `paypal_capture_id` es el cobro, como `mp_payment_id` en las de MP.
 * Las `donated_*` (migración 0098): una compra donada al Fondo (queda `refunded`, sin devolver
 * nada; $lib/utils/donation.js).
 */
/**
 * `holder_email` y `link_version` (migración 0088): el mail de quien la tiene si se pasó a otra
 * persona («Pasar la entrada», pass.js) y cuántas veces se pasó (opcionales en el tipo: las filas
 * armadas a mano en pruebas y vistas previas no los traen).
 * @typedef {{
 *   id: string, order_id: string, event_slug: string, ticket_type: string, holder_name: string,
 *   holder_pronouns: string | null, code: string | null,
 *   token: string, checked_in_at: number | null, checked_in_by: string | null,
 *   holder_email?: string | null, link_version?: number
 * }} Ticket
 */

/** Cuánto dura la reserva de cupo mientras la persona paga con Mercado Pago. */
export const HOLD_MS = 20 * 60 * 1000;

/**
 * Topes de reservas abiertas (pendientes de pago) por evento: por email de quien compra y por
 * cliente (`client_hash`). Lo aprobado no cuenta. Un formulario completo entra holgado.
 */
export const HOLD_LIMITS = {
	/** Entradas reservadas a la vez por email. */
	perEmailQuantity: 20,
	/** Reservas (órdenes) abiertas a la vez por email. */
	perEmailOrders: 2,
	/** Entradas reservadas a la vez por cliente. */
	perClientQuantity: 40
};

const ORDER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** @param {unknown} id */
export function isValidOrderId(id) {
	return typeof id === 'string' && ORDER_ID_RE.test(id);
}

/** @param {unknown} token */
export function isValidToken(token) {
	return typeof token === 'string' && TOKEN_RE.test(token);
}

/**
 * Letras y números del código corto de una entrada: sin 0/O, 1/I/L (se confunden al dictarlos o
 * tipearlos en la puerta). 31 símbolos: 6 caracteres ≈ 887 millones de combinaciones.
 */
export const TICKET_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** Código corto aleatorio (sin sesgo: se descartan los bytes que no entran parejo). */
export function newTicketCode() {
	const n = TICKET_CODE_ALPHABET.length;
	const limit = 256 - (256 % n);
	let code = '';
	while (code.length < TICKET_CODE_LENGTH) {
		for (const b of crypto.getRandomValues(new Uint8Array(16))) {
			if (b < limit && code.length < TICKET_CODE_LENGTH) code += TICKET_CODE_ALPHABET[b % n];
		}
	}
	return code;
}

/** Token aleatorio de 256 bits en base64url (43 caracteres). */
export function newToken() {
	return toBase64url(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * Reserva cupo creando una orden, solo si alcanza el cupo del tipo de entrada y (si hay código)
 * el código sigue valiendo y le quedan usos. Todo en UNA sentencia.
 *
 * - `mercadopago` y `gratis` → `pending` (la gratis se aprueba enseguida con `approveFreeOrder`).
 * - `transferencia` → `awaiting_transfer`. Sin `holdMs`, la reserva vence según `transferDeadline`
 *   (2 días hábiles después del día de la compra; el checkout además le pasa el comienzo del
 *   evento, decisión 0031).
 *
 * El total lo calcula acá el servidor (`computePrice`): precio del frontmatter − fondo (o + aporte
 * al fondo, según `option`), menos el descuento, más el recargo de Mercado Pago si se paga con MP.
 * En un tipo "a la gorra" el precio por entrada es `unitPrice` (el monto que eligió la persona,
 * ya validado por `validatePurchase`), la opción es `gorra` y no se aplica ningún código.
 *
 * Preventas: con `type.tier` (el tramo vigente que eligió el servidor, ver `withTier` en
 * config.js), `type.price` ya es el precio del tramo, la orden guarda `ticket_tier` y la MISMA
 * sentencia controla que el tramo no se pase de su cantidad (aprobadas + reservas vigentes de ese
 * tramo). Si el tramo se llenó en el medio (otra compra simultánea) o pasó su fecha, devuelve
 * `reason: 'tier'` sin crear nada: quien llama vuelve a elegir el tramo y le avisa a la persona
 * que cambió el precio (nunca se cobra un precio distinto del que vio).
 *
 * @param {D1Database} db
 * @param {{
 *   eventSlug: string,
 *   type: { id: string, price: number, fondo?: number, capacity: number | null,
 *     gorra?: { min: number, suggested: number } | null,
 *     tier?: { id: string, quantity: number | null, until: number | null } | null },
 *   quantity: number,
 *   buyer: import('./config.js').Buyer | Omit<import('./config.js').Buyer, 'pronouns'>,
 *   holders: Holder[],
 *   option?: import('$lib/utils/tickets.js').PriceOption,
 *   unitPrice?: number,
 *   fondoPercent?: number | null,
 *   feeBasisPoints?: number,
 *   paypalFee?: import('$lib/utils/paypal.js').PaypalFee | null,
 *   method?: OrderPaymentMethod,
 *   discount?: { code: string, kind: 'percent' | 'fixed', value: number } | null,
 *   now?: number,
 *   holdMs?: number,
 *   clientHash?: string | null,
 *   limits?: typeof HOLD_LIMITS,
 *   answers?: import('$lib/utils/signupFields.js').Answer[],
 *   waitlist?: import('./waitlistPurchase.js').WaitlistGuard | null,
 *   freeOnce?: boolean,
 *   extras?: (import('$lib/utils/extras.js').ExtraLine & { capacity: number | null })[]
 * }} input
 * Con `type.capacity` `null` (sin cupo) no hay límite de entradas del tipo.
 * `extras` (decisión 0056): lo que se lleva además de las entradas, a precio
 * de lista (sin Fondo ni código). Se suma a lo que se paga y al recargo de MP (`computePrice`), va a
 * `orders.extras_amount` y a `order_extras` en la misma tanda, con el tope de cada extra controlado
 * ahí (extras.js). Si un extra no alcanza no se crea nada: `reason: 'extras'`. Sin `extras` (o
 * vacío) la sentencia es la de siempre y no nombra nada de la migración 0077.
 * `freeOnce` (entradas gratis con un mail que no es el de la cuenta con sesión): la MISMA
 * sentencia controla que ese mail no tenga otra orden gratis aprobada o reservada en el evento; si
 * la tiene, `reason: 'free'`.
 * `answers`: respuestas a las preguntas de inscripción (ya validadas), en la misma tanda.
 *
 * Lista de espera (`waitlist`, solo con el interruptor `lista_espera` prendido y el evento con
 * lista; ver `waitlistGuard` en waitlistPurchase.js): la MISMA sentencia controla que después de
 * la compra quede lugar libre (en el alcance de la lista) para la fila: las personas que esperan
 * y las que tienen un lugar guardado vigente. Con `waitlist.entryId` (compra con el link de su
 * oferta) solo cuentan los lugares guardados de otras personas, la oferta tiene que seguir
 * vigente, y en la misma tanda la anotación pasa a `purchased` con esta orden (un link no se
 * puede usar dos veces). Si no entra por la fila: `reason: 'waitlist'` (`available`: cuántas
 * podría comprar el público ahora); si la oferta ya no vale: `reason: 'offer'`. Sin `waitlist`,
 * la sentencia es la de siempre.
 *
 * @returns {Promise<{ ok: true, order: Order }
 *   | { ok: false, reason: 'soldout', available: number | null }
 *   | { ok: false, reason: 'waitlist', available: number }
 *   | { ok: false, reason: 'offer' }
 *   | { ok: false, reason: 'limit', message: string }
 *   | { ok: false, reason: 'code', message: string }
 *   | { ok: false, reason: 'tier' }
 *   | { ok: false, reason: 'free' }
 *   | { ok: false, reason: 'extras' }
 *   | { ok: false, reason: 'method' }>}
 */
export async function reserveOrder(db, input) {
	const { eventSlug, type, quantity, holders, buyer, now = Date.now() } = input;
	const gorra = Boolean(type.gorra);
	if (gorra !== (input.option === 'gorra')) {
		throw new Error('La opción "a la gorra" es solo para los tipos a la gorra');
	}
	const price = gorra ? Number(input.unitPrice) : type.price;
	if (!Number.isSafeInteger(price) || price < (gorra ? (type.gorra?.min ?? 0) : 1)) {
		throw new Error('Precio por entrada inválido');
	}
	// Los códigos de descuento no aplican a la gorra.
	const discount = gorra ? null : (input.discount ?? null);
	const method = input.method ?? 'mercadopago';
	const extraLines = (input.extras ?? []).filter((l) => l.quantity > 0);
	const prices = computePrice({
		price,
		fondo: gorra ? 0 : (type.fondo ?? 0),
		option: input.option,
		quantity,
		discount,
		method,
		feeBasisPoints: input.feeBasisPoints ?? 0,
		paypalFee: method === 'paypal' ? (input.paypalFee ?? null) : null,
		extras: extrasAmount(extraLines)
	});
	// El medio "gratis" es solo para lo pagado 0 (entradas y extras), y 0 solo puede ser "gratis".
	if ((method === 'gratis') !== (prices.paid === 0)) return { ok: false, reason: 'method' };
	if (holders.length !== quantity) throw new Error('Falta la información de alguna entrada');
	const holdMs =
		input.holdMs ?? (method === 'transferencia' ? transferDeadline(now) - now : HOLD_MS);
	const limits = input.limits ?? HOLD_LIMITS;
	const clientHash = input.clientHash ?? null;
	const status = method === 'transferencia' ? 'awaiting_transfer' : 'pending';
	const tier = gorra ? null : (type.tier ?? null);
	// La fecha del tramo se mira con el mismo `now` de la reserva (el que eligió el tramo).
	if (tier && tier.until !== null && now >= tier.until) return { ok: false, reason: 'tier' };
	const id = crypto.randomUUID();
	// Respuestas a las preguntas de inscripción: en la misma tanda, solo si la orden entró.
	const answers = input.answers?.length ? [answersStatement(db, id, input.answers, now)] : [];
	const guard = input.waitlist ?? null;
	// Compró con su oferta: la anotación pasa a `purchased` en la misma tanda (solo si la orden
	// entró y la oferta sigue vigente).
	const purchased = guard?.entryId
		? [markPurchasedStatement(db, { entryId: guard.entryId, orderId: id, now })]
		: [];
	// Los extras (si hay): la columna solo se nombra con extras, y su valor es un entero que calculó
	// `computePrice` (no viene del formulario).
	const extrasCol = extraLines.length ? ', extras_amount' : '';
	const extrasVal = extraLines.length ? `, ${prices.extras}` : '';
	const extrasRows = extraLines.length
		? extrasStatements(db, { orderId: id, eventSlug, lines: extraLines, now })
		: [];
	/** @type {import('@cloudflare/workers-types').D1Result[]} */
	let batch;
	try {
		batch = await db.batch([
			expireStatement(db, eventSlug, now),
			db
				.prepare(
					`INSERT INTO orders (id, event_slug, ticket_type, quantity, unit_price, subtotal,
					discount_code, discount_amount, total, payment_method, buyer_name, buyer_email,
					holders, status, created_at, updated_at, expires_at, fondo_amount,
					surcharge_amount, buyer_dni, fondo_option, fondo_contribution, buyer_pronouns,
					fondo_percent, client_hash, ticket_tier${extrasCol})
				SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?12, ?15, ?16, ?17, ?7, ?8, ?18, ?19, ?9, ?9, ?10,
					?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?31${extrasVal}
				WHERE ${openHoldsSql('buyer_email = ?8', 'SUM(quantity)')} + ?4 <= ?28
				AND ${openHoldsSql('buyer_email = ?8', 'COUNT(*)')} < ?29
				AND (?27 IS NULL OR ${openHoldsSql('client_hash = ?27', 'SUM(quantity)')} + ?4 <= ?30)
				AND (?11 IS NULL OR (
					SELECT COALESCE(SUM(quantity), 0) FROM orders
					WHERE event_slug = ?2 AND ticket_type = ?3
						AND (status = 'approved' OR (status IN ${HOLDING} AND expires_at > ?9))
				) + ?4 <= ?11)
				AND (?32 IS NULL OR (
					SELECT COALESCE(SUM(quantity), 0) FROM orders
					WHERE event_slug = ?2 AND ticket_type = ?3 AND ticket_tier = ?31
						AND (status = 'approved' OR (status IN ${HOLDING} AND expires_at > ?9))
				) + ?4 <= ?32)
				AND ${discountGuardSql({ code: '?12', kind: '?13', value: '?14', event: '?2', now: '?9', qty: '?4', email: '?8' })}
				${input.freeOnce ? `${FREE_ONCE_SQL}\n\t\t\t\t` : ''}${guard ? `${WAITLIST_GUARD_SQL}\n\t\t\t\t` : ''}RETURNING *`
				)
				.bind(
					id,
					eventSlug,
					type.id,
					quantity,
					price,
					prices.subtotal,
					buyer.name,
					buyer.email,
					now,
					now + holdMs,
					type.capacity,
					discount?.code ?? null,
					discount?.kind ?? null,
					discount?.value ?? null,
					prices.discount,
					prices.total,
					method,
					JSON.stringify(holders),
					status,
					prices.fondo,
					prices.surcharge,
					buyer.dni,
					prices.option,
					prices.contribution,
					'pronouns' in buyer && buyer.pronouns ? buyer.pronouns : null,
					gorra ? null : (input.fondoPercent ?? null),
					clientHash,
					limits.perEmailQuantity,
					limits.perEmailOrders,
					limits.perClientQuantity,
					tier?.id ?? null,
					tier?.quantity ?? null,
					...(guard ? [guard.entryId, JSON.stringify(guard.caps), guard.scope] : [])
				),
			...extrasRows,
			...answers,
			...purchased
		]);
	} catch (error) {
		// Un extra no alcanzó: la tanda entera (con la orden) se deshizo.
		if (isExtrasStockError(error)) return { ok: false, reason: 'extras' };
		throw error;
	}
	const inserted = batch[1];
	const order = /** @type {Order | undefined} */ (inserted.results[0]);
	if (order) return { ok: true, order };
	if (input.freeOnce && (await hasFreeOrder(db, { eventSlug, email: buyer.email, now })))
		return { ok: false, reason: 'free' };
	const limited = await holdLimitMessage(db, {
		eventSlug,
		email: buyer.email,
		clientHash,
		quantity,
		limits,
		now
	});
	if (limited) return { ok: false, reason: 'limit', message: limited };
	if (discount) {
		const check = await checkDiscountCode(db, {
			code: discount.code,
			eventSlug,
			now,
			email: buyer.email,
			quantity
		});
		if (!check.ok) return { ok: false, reason: 'code', message: check.message };
		if (check.discount.kind !== discount.kind || check.discount.value !== discount.value) {
			return { ok: false, reason: 'code', message: 'El código cambió: aplicalo de nuevo.' };
		}
	}
	if (guard?.entryId && !(await offerStillValid(db, { guard, eventSlug, typeId: type.id, now })))
		return { ok: false, reason: 'offer' };
	const counts = await getCounts(db, eventSlug, now);
	const available = remainingOf(type, counts.get(type.id));
	if (tier && tier.quantity !== null && available !== 0) {
		// Hay cupo: lo que se llenó fue el tramo.
		const taken = await tierTaken(db, { eventSlug, typeId: type.id, tierId: tier.id, now });
		if (taken + quantity > tier.quantity) return { ok: false, reason: 'tier' };
	}
	if (guard && (available === null || available >= quantity)) {
		// Había lugar en el tipo: lo que frenó la compra fue la fila.
		const share = await waitlistShare(db, { guard, eventSlug, now });
		if (share < quantity) return { ok: false, reason: 'waitlist', available: Math.max(0, share) };
	}
	// `null`: sin cupo (no se agotó; algo cambió en el medio, se puede reintentar).
	return { ok: false, reason: 'soldout', available };
}

/**
 * @typedef {{ event: string, now: string, entry: string, caps: string, scope: string }} WaitlistParams
 * Los números de parámetro de cada dato en la sentencia (`?2`…).
 */

/**
 * Lugar libre del alcance de la lista: por cada tipo de `caps` (JSON `{ tipo: cap }`), `cap` menos
 * lo tomado en vivo (aprobadas + reservas vigentes, como el cupo), nunca menos de 0.
 * @param {WaitlistParams} p
 */
const waitlistFreeSql = (p) => `(SELECT COALESCE(SUM(MAX(0, CAST(j.value AS INTEGER) - (
		SELECT COALESCE(SUM(o.quantity), 0) FROM orders o
		WHERE o.event_slug = ${p.event} AND o.ticket_type = j.key
			AND (o.status = 'approved' OR (o.status IN ${HOLDING} AND o.expires_at > ${p.now}))
	))), 0) FROM json_each(${p.caps}) j)`;

/**
 * Lugares que guarda la fila del alcance (`scope`: '' = todo el evento) para quien compra: sin
 * oferta (`entry` NULL), las personas que esperan y los lugares guardados vigentes; con su
 * oferta, solo los lugares guardados vigentes de otras personas.
 * @param {WaitlistParams} p
 */
const waitlistHeldSql = (p) => `(SELECT COUNT(*) FROM waitlist_entries w
	WHERE w.event_slug = ${p.event} AND COALESCE(w.ticket_type, '') = ${p.scope}
		AND w.id IS NOT ${p.entry}
		AND ((${p.entry} IS NULL AND w.status = 'waiting')
			OR (w.status = 'offered' AND w.hold_until > ${p.now})))`;

/** Los parámetros de la lista en la sentencia de `reserveOrder`. @type {WaitlistParams} */
const RESERVE_PARAMS = { event: '?2', now: '?9', entry: '?33', caps: '?34', scope: '?35' };

/**
 * La condición de la lista de espera en la sentencia de `reserveOrder` (solo con `waitlist`):
 * después de la compra (`?4`) tiene que quedar lugar para la fila y, con oferta, la oferta tiene
 * que seguir vigente y ser de este evento (y de este tipo, en la lista por tipo).
 */
const WAITLIST_GUARD_SQL = `AND ${waitlistFreeSql(RESERVE_PARAMS)} - ?4 >= ${waitlistHeldSql(RESERVE_PARAMS)}
				AND (?33 IS NULL OR EXISTS (SELECT 1 FROM waitlist_entries w
					WHERE w.id = ?33 AND w.status = 'offered' AND w.event_slug = ?2
						AND (w.hold_until IS NULL OR w.hold_until > ?9)
						AND (w.ticket_type IS NULL OR w.ticket_type = ?3)))`;

/**
 * La condición de `freeOnce` en la sentencia de `reserveOrder`: el mail (`?8`) no tiene otra orden
 * gratis aprobada o reservada vigente en el evento (`?2`, ahora `?9`). En la misma sentencia, así
 * dos pedidos a la vez no sacan dos.
 */
const FREE_ONCE_SQL = `AND NOT EXISTS (SELECT 1 FROM orders o
					WHERE o.event_slug = ?2 AND o.buyer_email = ?8 AND o.payment_method = 'gratis'
						AND (o.status = 'approved' OR (o.status IN ${HOLDING} AND o.expires_at > ?9)))`;

/**
 * Cuántas podría comprar ahora quien compra en el alcance de la lista: el lugar libre menos la
 * fila (puede dar negativo si la fila ya ocupa más de lo libre).
 *
 * @param {D1Database} db
 * @param {{ guard: import('./waitlistPurchase.js').WaitlistGuard, eventSlug: string,
 *   now: number }} input
 */
async function waitlistShare(db, { guard, eventSlug, now }) {
	/** @type {WaitlistParams} */
	const p = { event: '?1', now: '?2', entry: '?3', caps: '?4', scope: '?5' };
	const row = await db
		.prepare(`SELECT ${waitlistFreeSql(p)} - ${waitlistHeldSql(p)} AS share`)
		.bind(eventSlug, now, guard.entryId, JSON.stringify(guard.caps), guard.scope)
		.first();
	return Number(row?.share ?? 0);
}

/**
 * ¿La oferta de `guard.entryId` sigue vigente para este evento y tipo?
 *
 * @param {D1Database} db
 * @param {{ guard: import('./waitlistPurchase.js').WaitlistGuard, eventSlug: string,
 *   typeId: string, now: number }} input
 */
async function offerStillValid(db, { guard, eventSlug, typeId, now }) {
	const row = await db
		.prepare(
			`SELECT 1 AS ok FROM waitlist_entries
			WHERE id = ?1 AND status = 'offered' AND event_slug = ?2
				AND (hold_until IS NULL OR hold_until > ?4)
				AND (ticket_type IS NULL OR ticket_type = ?3)`
		)
		.bind(guard.entryId, eventSlug, typeId, now)
		.first();
	return Boolean(row);
}

/**
 * Entradas tomadas (aprobadas + reservas vigentes) de un tramo, sin contar la orden `exceptId`.
 *
 * @param {D1Database} db
 * @param {{ eventSlug: string, typeId: string, tierId: string, exceptId?: string | null,
 *   now?: number }} input
 */
export function tierTaken(db, { eventSlug, typeId, tierId, exceptId = null, now = Date.now() }) {
	return takenPlaces(db, { eventSlug, typeId, tierId, exceptId, now });
}

/**
 * Lo tomado (aprobadas + reservas vigentes) por tipo y por tramo, para elegir el tramo vigente y
 * saber si un tipo encadenado ya se habilitó (ver $lib/utils/ticketTiers.js).
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 * @param {number} [now]
 * @returns {Promise<import('$lib/utils/ticketTiers.js').TakenCounts>}
 */
export async function getTaken(db, eventSlug, now = Date.now()) {
	return (await getTakenMany(db, [eventSlug], now)).get(eventSlug) ?? emptyTakenCounts();
}

const TAKEN_CHUNK = 90;

/** @returns {import('$lib/utils/ticketTiers.js').TakenCounts} */
const emptyTakenCounts = () => ({ types: new Map(), tiers: new Map() });

/**
 * Lo mismo que `getTaken` para varios eventos en UNA consulta (las listas de eventos: ver
 * listStates.js). Los eventos sin órdenes no aparecen en el resultado.
 *
 * @param {D1Database} db
 * @param {string[]} eventSlugs
 * @param {number} [now]
 * @returns {Promise<Map<string, import('$lib/utils/ticketTiers.js').TakenCounts>>}
 */
export async function getTakenMany(db, eventSlugs, now = Date.now()) {
	/** @type {Map<string, import('$lib/utils/ticketTiers.js').TakenCounts>} */
	const out = new Map();
	const slugs = [...new Set(eventSlugs)];
	/** @type {Record<string, unknown>[]} */
	const results = [];
	// D1 acepta hasta 100 parámetros por consulta: en la práctica es una sola (las listas tienen
	// pocos eventos con entradas a la vez).
	for (let i = 0; i < slugs.length; i += TAKEN_CHUNK) {
		const chunk = slugs.slice(i, i + TAKEN_CHUNK);
		// ?1 es `now`; los slugs van de ?2 en adelante.
		const marks = chunk.map((_, j) => `?${j + 2}`).join(', ');
		const res = await db
			.prepare(
				`SELECT event_slug, ticket_type, ticket_tier, COALESCE(SUM(quantity), 0) AS n FROM orders
				WHERE event_slug IN (${marks})
					AND (status = 'approved' OR (status IN ${HOLDING} AND expires_at > ?1))
				GROUP BY event_slug, ticket_type, ticket_tier`
			)
			.bind(now, ...chunk)
			.all();
		results.push(...res.results);
	}
	for (const r of results) {
		const slug = String(r.event_slug);
		let taken = out.get(slug);
		if (!taken) out.set(slug, (taken = emptyTakenCounts()));
		const type = String(r.ticket_type);
		const n = Number(r.n ?? 0);
		taken.types.set(type, (taken.types.get(type) ?? 0) + n);
		if (r.ticket_tier !== null && r.ticket_tier !== undefined) {
			taken.tiers.set(tierKey(type, String(r.ticket_tier)), n);
		}
	}
	return out;
}

/**
 * Subconsulta: cantidad (o número) de reservas abiertas del evento `?2` que cumplen `where`.
 * @param {string} where
 * @param {'SUM(quantity)' | 'COUNT(*)'} what
 */
function openHoldsSql(where, what) {
	return `(SELECT COALESCE(${what}, 0) FROM orders
		WHERE event_slug = ?2 AND ${where} AND status IN ${HOLDING} AND expires_at > ?9)`;
}

/**
 * ¿Este mail ya tiene una orden gratis aprobada o reservada en el evento? Lo mismo que mira
 * {@link FREE_ONCE_SQL} (para decir por qué no entró la reserva).
 *
 * @param {D1Database} db
 * @param {{ eventSlug: string, email: string, now: number }} input
 */
async function hasFreeOrder(db, { eventSlug, email, now }) {
	const row = await db
		.prepare(
			`SELECT 1 AS x FROM orders
			WHERE event_slug = ?1 AND buyer_email = ?2 AND payment_method = 'gratis'
				AND (status = 'approved' OR (status IN ${HOLDING} AND expires_at > ?3))
			LIMIT 1`
		)
		.bind(eventSlug, email, now)
		.first();
	return Boolean(row);
}

/**
 * Si una reserva no entró por los topes de `HOLD_LIMITS`, el mensaje para quien compra.
 *
 * @param {D1Database} db
 * @param {{ eventSlug: string, email: string, clientHash: string | null, quantity: number,
 *   limits: typeof HOLD_LIMITS, now: number }} input
 * @returns {Promise<string | null>}
 */
async function holdLimitMessage(db, { eventSlug, email, clientHash, quantity, limits, now }) {
	const row = /** @type {{ q: number, n: number, c: number } | null} */ (
		await db
			.prepare(
				`SELECT
					COALESCE(SUM(CASE WHEN buyer_email = ?2 THEN quantity END), 0) AS q,
					COUNT(CASE WHEN buyer_email = ?2 THEN 1 END) AS n,
					COALESCE(SUM(CASE WHEN ?3 IS NOT NULL AND client_hash = ?3 THEN quantity END), 0) AS c
				FROM orders
				WHERE event_slug = ?1 AND status IN ${HOLDING} AND expires_at > ?4`
			)
			.bind(eventSlug, email, clientHash, now)
			.first()
	);
	if (!row) return null;
	const pending =
		'Ya tenés reservas sin pagar para este evento: terminá esas compras (o esperá a que se liberen) antes de reservar más.';
	if (Number(row.n) >= limits.perEmailOrders) return pending;
	if (Number(row.q) + quantity > limits.perEmailQuantity) return pending;
	if (clientHash && Number(row.c) + quantity > limits.perClientQuantity)
		return 'Hay demasiadas entradas reservadas sin pagar desde esta conexión. Probá de nuevo más tarde.';
	return null;
}

/**
 * Datos por entrada guardados en la orden (o, para órdenes viejas sin ese dato, el nombre de
 * quien compró en todas).
 *
 * @param {Pick<Order, 'holders' | 'buyer_name' | 'quantity'>} order
 * @returns {Holder[]}
 */
export function orderHolders(order) {
	/** @type {Holder[]} */
	let list = [];
	try {
		const parsed = order.holders ? JSON.parse(order.holders) : [];
		if (Array.isArray(parsed)) list = parsed;
	} catch {
		// JSON roto: usamos el nombre de quien compró.
	}
	return Array.from({ length: order.quantity }, (_, i) => ({
		name: String(list[i]?.name ?? order.buyer_name),
		pronouns: String(list[i]?.pronouns ?? '')
	}));
}

/**
 * Sentencias que emiten las entradas de una orden ya aprobada (en el mismo batch que la
 * aprobación). Cada INSERT agrega la entrada n solo si ya hay exactamente n: repetir el batch
 * (webhooks duplicados, doble click en "Confirmar pago") nunca duplica. Al final se borran los
 * datos por entrada de la orden (ya quedaron en `tickets`).
 *
 * Exportada para la venta en la puerta (door.js), que emite en el mismo batch que crea la orden.
 *
 * @param {D1Database} db
 * @param {Pick<Order, 'id' | 'holders' | 'buyer_name' | 'quantity'>} order
 */
export function issueTicketsStatements(db, order) {
	const holders = orderHolders(order);
	// Código corto: el primero de tres candidatos al azar que no esté usado en el evento (una
	// colisión no puede hacer fallar la aprobación de un pago; con tres, que choquen todos es
	// prácticamente imposible, y en ese caso la entrada queda sin código y sigue valiendo el QR).
	const inserts = holders.map((h, i) =>
		db
			.prepare(
				`INSERT INTO tickets (id, order_id, event_slug, ticket_type, holder_name,
					holder_pronouns, token, code)
				SELECT ?1, o.id, o.event_slug, o.ticket_type, ?4, ?5, ?2, (
					SELECT c.column1 FROM (VALUES (?7), (?8), (?9)) c
					WHERE c.column1 NOT IN (
						SELECT code FROM tickets WHERE event_slug = o.event_slug AND code IS NOT NULL
					) LIMIT 1
				) FROM orders o
				WHERE o.id = ?3 AND o.status = 'approved'
					AND (SELECT COUNT(*) FROM tickets WHERE order_id = ?3) = ?6`
			)
			.bind(
				crypto.randomUUID(),
				newToken(),
				order.id,
				h.name,
				h.pronouns || null,
				i,
				newTicketCode(),
				newTicketCode(),
				newTicketCode()
			)
	);
	const clear = db
		.prepare(
			`UPDATE orders SET holders = NULL WHERE id = ?1 AND status = 'approved'
				AND (SELECT COUNT(*) FROM tickets WHERE order_id = ?1) >= quantity`
		)
		.bind(order.id);
	return [...inserts, clear];
}

/**
 * Marca como `expired` las reservas vencidas (solo cosmético: el conteo ya las ignora).
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 * @param {number} now
 */
function expireStatement(db, eventSlug, now) {
	return db
		.prepare(
			`UPDATE orders SET status = 'expired', updated_at = ?2
			WHERE event_slug = ?1 AND status IN ${HOLDING} AND expires_at <= ?2`
		)
		.bind(eventSlug, now);
}

/**
 * Por tipo de entrada: vendidas, reservadas, lo cobrado (con descuentos y recargo de MP), lo
 * que cubrió el Fondo Kinky Vibe, lo que se aportó al fondo (entradas solidarias) y el recargo de
 * MP (que se va en la comisión). Solo cuentan las órdenes aprobadas (salvo `held`); los aportes
 * suman también lo donado al Fondo (`FONDO_CONTRIBUTION_SQL`, decisión 0071).
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 * @param {number} [now]
 * `mpFee`: la comisión de Mercado Pago de las órdenes aprobadas (MP_FEE_SQL en
 * $lib/utils/salesGoal.js), para lo neto de la meta de venta.
 *
 * `revenue`: lo cobrado menos los reembolsos parciales hechos en MP (REVENUE_SQL);
 * `mpFeeEstimated`: la parte de `mpFee` que es estimada (MP no informó la comisión).
 *
 * @returns {Promise<Map<string, { sold: number, held: number, revenue: number, fondo: number, contribution: number, surcharge: number, mpFee: number, mpFeeEstimated: number }>>}
 */
export async function getCounts(db, eventSlug, now = Date.now()) {
	const { results } = await db
		.prepare(
			`SELECT ticket_type,
				SUM(CASE WHEN status = 'approved' THEN quantity ELSE 0 END) AS sold,
				SUM(CASE WHEN status IN ${HOLDING} AND expires_at > ?2 THEN quantity ELSE 0 END) AS held,
				SUM(CASE WHEN status = 'approved' THEN ${REVENUE_SQL} ELSE 0 END) AS revenue,
				SUM(CASE WHEN status = 'approved' THEN fondo_amount ELSE 0 END) AS fondo,
				SUM(${FONDO_CONTRIBUTION_SQL}) AS contribution,
				SUM(CASE WHEN status = 'approved' THEN surcharge_amount ELSE 0 END) AS surcharge,
				SUM(CASE WHEN status = 'approved' THEN ${MP_FEE_SQL} ELSE 0 END) AS mp_fee,
				SUM(CASE WHEN status = 'approved' THEN ${MP_FEE_ESTIMATED_SQL} ELSE 0 END) AS mp_fee_estimated
			FROM orders WHERE event_slug = ?1 GROUP BY ticket_type`
		)
		.bind(eventSlug, now)
		.all();
	return new Map(
		results.map((r) => [
			String(r.ticket_type),
			{
				sold: Number(r.sold ?? 0),
				held: Number(r.held ?? 0),
				revenue: Number(r.revenue ?? 0),
				fondo: Number(r.fondo ?? 0),
				contribution: Number(r.contribution ?? 0),
				surcharge: Number(r.surcharge ?? 0),
				mpFee: Number(r.mp_fee ?? 0),
				mpFeeEstimated: Number(r.mp_fee_estimated ?? 0)
			}
		])
	);
}

/**
 * @param {D1Database} db
 * @param {string} id
 * @returns {Promise<Order | null>}
 */
export async function getOrder(db, id) {
	if (!isValidOrderId(id)) return null;
	return /** @type {Order | null} */ (
		await db.prepare('SELECT * FROM orders WHERE id = ?1').bind(id).first()
	);
}

/**
 * @param {D1Database} db
 * @param {string} id
 * @param {string} preferenceId
 */
export async function setPreference(db, id, preferenceId) {
	await db
		.prepare('UPDATE orders SET mp_preference_id = ?2, updated_at = ?3 WHERE id = ?1')
		.bind(id, preferenceId, Date.now())
		.run();
}

/**
 * Guarda en una orden de PayPal recién reservada lo que se va a cobrar: los dólares, la cotización
 * base y el ajuste con que se calcularon (docs/paypal.md).
 *
 * @param {D1Database} db
 * @param {string} id
 * @param {{ usdCents: number, base: number, adjustmentPct: number }} charge
 */
export async function setPaypalCharge(db, id, { usdCents, base, adjustmentPct }) {
	await db
		.prepare(
			`UPDATE orders SET usd_amount_cents = ?2, rate_base = ?3, rate_adjustment_pct = ?4
			WHERE id = ?1 AND payment_method = 'paypal' AND status = 'pending'`
		)
		.bind(id, usdCents, base, adjustmentPct)
		.run();
}

/**
 * @param {D1Database} db
 * @param {string} id
 * @param {string} paypalOrderId
 */
export async function setPaypalOrder(db, id, paypalOrderId) {
	await db
		.prepare('UPDATE orders SET paypal_order_id = ?2, updated_at = ?3 WHERE id = ?1')
		.bind(id, paypalOrderId, Date.now())
		.run();
}

/**
 * Quien compraba canceló en PayPal (la `cancel_url`): se cancela la orden pendiente de esa orden de
 * PayPal, si todavía no se cobró nada, y se libera el lugar. Devuelve si cambió.
 *
 * @param {D1Database} db
 * @param {string} id
 * @param {string} paypalOrderId
 */
export async function cancelPaypalOrder(db, id, paypalOrderId) {
	const res = await db
		.prepare(
			`UPDATE orders SET status = 'cancelled', updated_at = ?3 WHERE id = ?1
				AND payment_method = 'paypal' AND paypal_order_id = ?2 AND status = 'pending'
				AND paypal_capture_id IS NULL`
		)
		.bind(id, paypalOrderId, Date.now())
		.run();
	return res.meta.changes === 1;
}

/**
 * Libera la reserva de una orden que nunca llegó a Mercado Pago o a PayPal (p. ej. falló la
 * preferencia o la orden de PayPal).
 *
 * @param {D1Database} db
 * @param {string} id
 */
export async function cancelPendingOrder(db, id) {
	await db
		.prepare(
			`UPDATE orders SET status = 'cancelled', updated_at = ?2 WHERE id = ?1 AND status = 'pending'
				AND mp_payment_id IS NULL AND paypal_capture_id IS NULL`
		)
		.bind(id, Date.now())
		.run();
}

/**
 * Estado de un pago de MP → estado de orden. `null` para estados que no cambian nada.
 * https://www.mercadopago.com.ar/developers/es/reference/payments/_payments_id/get
 *
 * Un contracargo resuelto a favor de la organización (`charged_back` con `status_detail`
 * `reimbursed`: «el monto fue acreditado al vendedor», documentación de MP de los estados de la
 * transacción, consultada el 18/12/2026) cuenta como aprobado: la plata volvió. Sin
 * `statusDetail` (propinas, diferencias) un `charged_back` es siempre reembolsado, como antes.
 *
 * @param {unknown} mpStatus
 * @param {unknown} [statusDetail]
 * @returns {OrderStatus | null}
 */
export function mapPaymentStatus(mpStatus, statusDetail) {
	switch (mpStatus) {
		case 'approved':
			return 'approved';
		case 'charged_back':
			return statusDetail === 'reimbursed' ? 'approved' : 'refunded';
		case 'rejected':
			return 'rejected';
		case 'cancelled':
			return 'cancelled';
		case 'refunded':
			return 'refunded';
		case 'pending':
		case 'in_process':
		case 'authorized':
		case 'in_mediation':
			return 'pending';
		default:
			return null;
	}
}

/**
 * Máquina de estados de una orden frente a un pago. Devuelve el nuevo estado o `null` si la
 * notificación no cambia nada (repetida, vieja o de otro intento de pago).
 *
 * - `approved` gana sobre todo menos `refunded`: si la plata entró, la entrada vale, aunque la
 *   reserva haya vencido o antes haya llegado un rechazo de otro intento.
 * - Una orden aprobada solo pasa a `refunded`, y solo por el MISMO pago que la aprobó.
 * - `refunded` es final.
 *
 * @param {OrderStatus} current
 * @param {string | null} currentPaymentId
 * @param {OrderStatus} incoming
 * @param {string} paymentId
 * @returns {OrderStatus | null}
 */
export function nextStatus(current, currentPaymentId, incoming, paymentId) {
	if (current === 'refunded') return null;
	if (current === 'approved') {
		return incoming === 'refunded' && paymentId === currentPaymentId ? 'refunded' : null;
	}
	switch (incoming) {
		case 'approved':
		case 'refunded':
			return incoming;
		case 'rejected':
			return current === 'pending' ? 'rejected' : null;
		case 'cancelled':
			return current === 'pending' || current === 'rejected' ? 'cancelled' : null;
		default:
			return null;
	}
}

/**
 * @typedef {{
 *   id: string | number,
 *   status: string,
 *   status_detail?: string | null,
 *   external_reference?: string | null,
 *   transaction_amount?: number,
 *   currency_id?: string | null,
 *   transaction_amount_refunded?: number,
 *   fee_details?: { type?: string, fee_payer?: string, amount?: number }[],
 *   provider?: 'paypal', amountCents?: number | null, feeCents?: number | null,
 *   netCents?: number | null, paypalOrderId?: string, captureId?: string | null
 * }} MPPayment
 *
 * Un pago de PayPal (`provider: 'paypal'`, `paymentFromPaypalOrder` en
 * $lib/server/paypal/payments.js) entra por el mismo camino: `id` es la captura, el monto se
 * compara en centavos de dólar (`amountCents` contra `usd_amount_cents`) y el cobro se guarda en
 * `paypal_capture_id` en lugar de `mp_payment_id`.
 *
 * `transaction_amount_refunded` y `fee_details` son campos del pago de `GET /v1/payments/{id}`
 * (verificados en la documentación de MP con su búsqueda de documentación, 2026-10-26: ejemplo de
 * respuesta con `transaction_amount_refunded`, `transaction_details.net_received_amount` y
 * `fee_details: [{ type: 'mercadopago_fee', fee_payer: 'collector', amount }]`). Solo se usan
 * para los reportes del panel ({@link paymentAmounts}).
 */

/**
 * Lo que dice un pago de MP para los reportes del panel, en pesos enteros (redondeados):
 * - `fee`: la comisión que cobró MP a la cuenta (la suma de `fee_details[].amount` con
 *   `fee_payer = 'collector'`; las que paga quien compra, como la financiación de las cuotas, no
 *   son nuestras), o `null` si el pago no trae `fee_details` (entonces el panel la estima);
 * - `refunded`: lo reembolsado (`transaction_amount_refunded`), o `null` si no viene.
 * Valores raros (negativos, no numéricos) cuentan como que no vinieron.
 *
 * @param {MPPayment} payment
 * @returns {{ fee: number | null, refunded: number | null }}
 */
export function paymentAmounts(payment) {
	/** @type {number | null} */
	let fee = null;
	if (Array.isArray(payment.fee_details)) {
		let sum = 0;
		let valid = true;
		for (const f of payment.fee_details) {
			if (!f || f.fee_payer !== 'collector') continue;
			const amount = Number(f.amount);
			if (!Number.isFinite(amount) || amount < 0) valid = false;
			else sum += amount;
		}
		fee = valid ? Math.round(sum) : null;
	}
	const raw = payment.transaction_amount_refunded;
	const refundedNumber = raw === undefined || raw === null ? NaN : Number(raw);
	const refunded =
		Number.isFinite(refundedNumber) && refundedNumber >= 0 ? Math.round(refundedNumber) : null;
	return { fee, refunded };
}

/**
 * Guarda en la orden la comisión real de MP y el reembolso parcial de un pago (solo reportes:
 * no cambia el estado, ni las entradas, ni manda nada). Solo si el pago es el de la orden
 * (`mp_payment_id`) y la orden está aprobada; el reembolso parcial solo mientras el pago sigue
 * aprobado (un reembolso total pasa la orden a `refunded`, como siempre, y no se anota acá).
 * Idempotente: si ya estaba igual no escribe. Nunca tira: si falla (por ejemplo, sin la migración
 * 0069) se loguea y el pago sigue su curso.
 *
 * @param {D1Database} db
 * @param {string} orderId
 * @param {MPPayment} payment
 * @returns {Promise<boolean>} si cambió algo
 */
export async function recordPaymentAmounts(db, orderId, payment) {
	try {
		const { fee, refunded } = paymentAmounts(payment);
		const partial = payment.status === 'approved' && refunded !== null ? refunded : null;
		if (fee === null && partial === null) return false;
		const res = await db
			.prepare(
				`UPDATE orders SET mp_fee_amount = COALESCE(?3, mp_fee_amount),
					refunded_amount = CASE WHEN ?4 IS NULL THEN refunded_amount
						WHEN ?4 > 0 THEN MIN(?4, total) ELSE NULL END
				WHERE id = ?1 AND mp_payment_id = ?2 AND status = 'approved'
					AND payment_method = 'mercadopago'
					AND (mp_fee_amount IS NOT COALESCE(?3, mp_fee_amount)
						OR refunded_amount IS NOT (CASE WHEN ?4 IS NULL THEN refunded_amount
							WHEN ?4 > 0 THEN MIN(?4, total) ELSE NULL END))`
			)
			.bind(orderId, String(payment.id), fee, partial)
			.run();
		return res.meta.changes === 1;
	} catch (error) {
		console.error(
			`[tickets] no se pudo guardar la comisión o el reembolso parcial del pago ${payment.id} (orden ${orderId}):`,
			error
		);
		return false;
	}
}

/**
 * Guarda en una orden de PayPal aprobada la comisión que informó PayPal: en dólares
 * (`usd_fee_cents`) y en pesos estimados con la cotización de la orden (`mp_fee_amount`, la columna
 * que suman los reportes como comisión del medio de pago). Solo reportes; idempotente; nunca tira.
 *
 * @param {D1Database} db
 * @param {Order} order
 * @param {MPPayment} payment
 */
export async function recordPaypalFee(db, order, payment) {
	try {
		const fee = payment.feeCents;
		if (fee === null || fee === undefined || !order.rate_base) return false;
		const ars = estimateArs(fee, Number(order.rate_base), Number(order.rate_adjustment_pct ?? 0));
		const res = await db
			.prepare(
				`UPDATE orders SET usd_fee_cents = ?3, mp_fee_amount = ?4
				WHERE id = ?1 AND paypal_capture_id = ?2 AND status = 'approved'
					AND payment_method = 'paypal'
					AND (usd_fee_cents IS NOT ?3 OR mp_fee_amount IS NOT ?4)`
			)
			.bind(order.id, String(payment.id), fee, ars)
			.run();
		return res.meta.changes === 1;
	} catch (error) {
		console.error(`[tickets] no se pudo guardar la comisión de PayPal de ${order.id}:`, error);
		return false;
	}
}

/**
 * Aplica un pago (ya obtenido de la API de MP, nunca del body del webhook) a su orden.
 *
 * Casos para revisar a mano (quedan marcados en `needs_review` y se ven en el admin):
 * - un pago aprobado para una orden cuya reserva ya había vencido o se había cancelado se acepta
 *   (la plata entró), pero si con eso el tipo de entrada pasa su cupo queda como `late_payment`
 *   (`capacityOf` dice el cupo; si no se sabe, también se marca);
 * - otro pago aprobado para una orden ya aprobada queda como `duplicate_payment`;
 * - un contracargo que MP resolvió a favor (el mismo pago en `charged_back` / `reimbursed`) sobre
 *   la orden que ese contracargo dejó reembolsada: vuelve a estar pagada, con sus entradas, y
 *   queda marcada (`reinstated`; {@link reinstateAfterChargeback}). Un `approved` a secas sobre
 *   una orden reembolsada no la revive (puede ser una lectura vieja del pago).
 *
 * Después, solo para los reportes, guarda la comisión que cobró MP y lo reembolsado en un pago que
 * sigue aprobado (reembolso parcial hecho desde MP): {@link recordPaymentAmounts}.
 *
 * @param {D1Database} db
 * @param {MPPayment} payment
 * @param {{ now?: number, capacityOf?: (order: Order) => Promise<number | null> }} [options]
 * @returns {Promise<{
 *   outcome: 'unknown-order' | 'mismatch' | 'unchanged' | 'updated' | 'flagged',
 *   order: Order | null,
 *   newlyApproved: boolean,
 *   tickets: Ticket[],
 *   reinstated?: boolean,
 *   donationRestored?: boolean
 * }>}
 */
export async function applyPayment(db, payment, options = {}) {
	const result = await applyPaymentStatus(db, payment, options);
	// Solo reportes (comisión real y reembolso parcial): no cambia el resultado ni el estado.
	if (result.order && (result.outcome === 'updated' || result.outcome === 'unchanged')) {
		if (payment.provider === 'paypal') await recordPaypalFee(db, result.order, payment);
		else await recordPaymentAmounts(db, result.order.id, payment);
	}
	return result;
}

/**
 * El estado de {@link applyPayment} (todo lo que decide la orden y las entradas).
 * @param {D1Database} db
 * @param {MPPayment} payment
 * @param {{ now?: number, capacityOf?: (order: Order) => Promise<number | null> }} [options]
 * @returns {ReturnType<typeof applyPayment>}
 */
async function applyPaymentStatus(db, payment, { now = Date.now(), capacityOf } = {}) {
	const paymentId = String(payment.id);
	const order = await getOrder(db, String(payment.external_reference ?? ''));
	if (!order) return { outcome: 'unknown-order', order: null, newlyApproved: false, tickets: [] };
	const paypal = payment.provider === 'paypal';
	// El cobro de la orden: `mp_payment_id` (MP) o `paypal_capture_id` (PayPal, migración 0082).
	const idCol = paypal ? 'paypal_capture_id' : 'mp_payment_id';
	/** @param {Order} o */
	const paidWith = (o) => (paypal ? (o.paypal_capture_id ?? null) : o.mp_payment_id);
	if (order.payment_method !== (paypal ? 'paypal' : 'mercadopago')) {
		console.error(
			`[tickets] pago ${paymentId} para la orden ${order.id}, que no es de ${paypal ? 'PayPal' : 'Mercado Pago'}`
		);
		return { outcome: 'mismatch', order, newlyApproved: false, tickets: [] };
	}

	if (paypal) {
		// La orden de PayPal tiene que ser la de esta orden, y los dólares los que calculamos al
		// reservar (`usd_amount_cents`).
		if (
			payment.paypalOrderId !== order.paypal_order_id ||
			payment.currency_id !== 'USD' ||
			!order.usd_amount_cents ||
			payment.amountCents !== order.usd_amount_cents
		) {
			console.error(
				`[tickets] pago de PayPal ${paymentId} no coincide con la orden ${order.id}: ` +
					`${payment.amountCents} ${payment.currency_id} ≠ ${order.usd_amount_cents} USD (centavos)`
			);
			return { outcome: 'mismatch', order, newlyApproved: false, tickets: [] };
		}
		// Sin captura todavía (aprobada pero sin cobrar, o creada): nada que aplicar.
		if (!payment.captureId) {
			return { outcome: 'unchanged', order, newlyApproved: false, tickets: [] };
		}
	} else {
		// El monto y la moneda tienen que coincidir con lo que calculamos nosotres al crear la
		// orden. Con extras (migración 0077), lo que se paga es `total + extras_amount` (`orderPaid`).
		const due = orderPaid(order);
		if (payment.currency_id !== 'ARS' || Number(payment.transaction_amount) !== due) {
			console.error(
				`[tickets] pago ${paymentId} no coincide con la orden ${order.id}: ` +
					`${payment.transaction_amount} ${payment.currency_id} ≠ ${due} ARS`
			);
			return { outcome: 'mismatch', order, newlyApproved: false, tickets: [] };
		}
	}

	const incoming = mapPaymentStatus(payment.status, paypal ? null : payment.status_detail);
	if (order.donated_at && order.status === 'refunded' && paidWith(order) === paymentId) {
		return adjustDonation(db, order, payment, incoming, idCol);
	}
	if (
		!paypal &&
		payment.status === 'charged_back' &&
		incoming === 'approved' &&
		order.status === 'refunded' &&
		!order.refunded_by &&
		order.mp_payment_id === paymentId
	) {
		return reinstateAfterChargeback(db, order, paymentId);
	}
	if (
		incoming === 'approved' &&
		order.status === 'approved' &&
		paidWith(order) &&
		paidWith(order) !== paymentId
	) {
		// Un segundo cobro para la misma orden: no se toca la orden, se marca para revisar.
		console.error(
			`[tickets] otro pago aprobado (${paymentId}) para la orden ${order.id}, ya pagada con ${paidWith(order)}: revisar posible cobro doble`
		);
		const flagged = await flagOrder(db, order.id, 'duplicate_payment', paymentId, now);
		return {
			outcome: flagged ? 'flagged' : 'unchanged',
			order: (await getOrder(db, order.id)) ?? order,
			newlyApproved: false,
			tickets: []
		};
	}
	let current = order;
	// Reintento corto por si otra notificación del mismo pago cambia la orden en paralelo.
	for (let attempt = 0; attempt < 3; attempt++) {
		const next = incoming && nextStatus(current.status, paidWith(current), incoming, paymentId);
		if (!next) return { outcome: 'unchanged', order: current, newlyApproved: false, tickets: [] };

		const update = db
			.prepare(
				`UPDATE orders SET status = ?3, ${idCol} = ?4, updated_at = ?5
				WHERE id = ?1 AND status = ?2`
			)
			.bind(order.id, current.status, next, paymentId, now);

		if (next !== 'approved') {
			// Un reembolso que llega por el webhook también registra cuándo (quién: NULL = MP) y anula
			// en la misma tanda una diferencia sin pagar, como «Reembolsar…» (charges.js).
			const [res] = await db.batch(
				next === 'refunded'
					? [
							db
								.prepare(
									`UPDATE orders SET status = ?3, ${idCol} = ?4, updated_at = ?5,
									refunded_at = COALESCE(refunded_at, ?5) WHERE id = ?1 AND status = ?2`
								)
								.bind(order.id, current.status, next, paymentId, now),
							db
								.prepare(
									`UPDATE order_charges SET status = 'cancelled', pay_url = NULL, updated_at = ?2
									WHERE order_id = ?1 AND status IN ('pending', 'rejected')
										AND EXISTS (SELECT 1 FROM orders WHERE id = ?1 AND status = 'refunded')`
								)
								.bind(order.id, now)
						]
					: [update]
			);
			if (res.meta.changes === 1) {
				const updated = /** @type {Order} */ (await getOrder(db, order.id));
				return { outcome: 'updated', order: updated, newlyApproved: false, tickets: [] };
			}
		} else {
			// Aprobar y emitir las entradas en la misma transacción.
			const [res] = await db.batch([update, ...issueTicketsStatements(db, order)]);
			if (res.meta.changes === 1) {
				return afterApproval(db, current, { paymentId, now, capacityOf, idCol });
			}
		}
		const fresh = await getOrder(db, order.id);
		if (!fresh) break;
		current = fresh;
	}
	return { outcome: 'unchanged', order: current, newlyApproved: false, tickets: [] };
}

/**
 * Una compra donada al Fondo ({@link donateOrder}) cuyo pago se revierte: la orden no cambia (sigue
 * donada, con las entradas anuladas), pero lo donado (`donated_amount`) es la plata que de verdad
 * quedó. Con un contracargo o un reembolso hecho en el medio de pago baja a lo que quede de una
 * diferencia cobrada aparte (casi siempre, 0) y con un contracargo resuelto a favor vuelve a ser
 * lo de antes. Un `approved` a secas no cambia nada (puede ser una lectura vieja). Idempotente:
 * `updated` solo si cambió.
 *
 * @param {D1Database} db
 * @param {Order} order
 * @param {MPPayment} payment
 * @param {OrderStatus | null} incoming
 * @param {'mp_payment_id' | 'paypal_capture_id'} idCol
 * @returns {ReturnType<typeof applyPayment>}
 */
async function adjustDonation(db, order, payment, incoming, idCol) {
	const won = incoming === 'approved' && payment.status === 'charged_back';
	const amount = won
		? DONATION_AMOUNT_SQL
		: incoming === 'refunded'
			? 'MAX(0, COALESCE(charged_amount, 0) - COALESCE(charged_fee_amount, 0))'
			: null;
	if (!amount) return { outcome: 'unchanged', order, newlyApproved: false, tickets: [] };
	const res = await db
		.prepare(
			`UPDATE orders SET donated_amount = ${amount}
			WHERE id = ?1 AND status = 'refunded' AND donated_at IS NOT NULL AND ${idCol} = ?2
				AND donated_amount IS NOT ${amount}`
		)
		.bind(order.id, String(payment.id))
		.run();
	const fresh = (await getOrder(db, order.id)) ?? order;
	const changed = res.meta.changes === 1;
	if (changed) {
		console.warn(
			`[tickets] pago ${payment.id} de la orden donada ${order.id} ${won ? 'recuperado' : 'revertido'}: el Fondo cuenta ${fresh.donated_amount}`
		);
	}
	return {
		outcome: changed ? 'updated' : 'unchanged',
		order: fresh,
		newlyApproved: false,
		tickets: [],
		donationRestored: changed && won
	};
}

/**
 * Un contracargo que MP resolvió a favor de la organización: la orden de Mercado Pago que el
 * webhook dejó reembolsada (`refunded_by` NULL: la reembolsó MP, no une admin) vuelve a estar
 * pagada con el mismo pago, que MP informa `charged_back` / `reimbursed`. Un reembolso hecho en
 * MP (desde el panel de MP o el nuestro) deja el pago en `refunded`, así que solo un contracargo
 * revertido llega acá. Una compra donada al Fondo ({@link donateOrder}) también está `refunded` sin
 * `refunded_by`: sigue donada ({@link adjustDonation}).
 *
 * En una sola transacción: vuelve a `approved`, borra `refunded_at`, emite las entradas que falten
 * (si ya estaban, no hace nada) y la marca «para revisar» (`late_payment` con
 * `contracargo:<pago>` en el detalle, sin pisar otra marca): mientras estuvo reembolsada su lugar
 * quedó libre y se pudo vender de nuevo. No toca `updated_at` (el momento de la venta, como
 * {@link flagOrder}) ni manda mails; el aviso a les admins lo manda processPayment. Idempotente:
 * con la orden ya aprobada, un reintento no cambia nada (`unchanged`).
 *
 * @param {D1Database} db
 * @param {Order} order la orden reembolsada
 * @param {string} paymentId
 * @returns {ReturnType<typeof applyPayment>}
 */
async function reinstateAfterChargeback(db, order, paymentId) {
	const [res] = await db.batch([
		db
			.prepare(
				`UPDATE orders SET status = 'approved', refunded_at = NULL,
					needs_review = COALESCE(needs_review, 'late_payment'),
					review_detail = CASE WHEN needs_review IS NULL THEN ?3 ELSE review_detail END
				WHERE id = ?1 AND status = 'refunded' AND refunded_by IS NULL AND donated_at IS NULL
					AND mp_payment_id = ?2
					AND payment_method = 'mercadopago'`
			)
			.bind(order.id, paymentId, `${CHARGEBACK_WON_PREFIX}${paymentId}`),
		...issueTicketsStatements(db, order)
	]);
	const fresh = (await getOrder(db, order.id)) ?? order;
	if (res.meta.changes !== 1) {
		return { outcome: 'unchanged', order: fresh, newlyApproved: false, tickets: [] };
	}
	console.warn(
		`[tickets] contracargo del pago ${paymentId} resuelto a favor: la orden ${order.id} vuelve a estar pagada y queda para revisar`
	);
	return { outcome: 'updated', order: fresh, newlyApproved: false, tickets: [], reinstated: true };
}

/**
 * Lo que sigue a aprobar una orden en {@link applyPayment}: releerla, revisar el cupo si el pago
 * llegó tarde y leer las entradas. La orden ya quedó aprobada y con sus entradas (en la misma
 * transacción), así que si una de estas lecturas falla se loguea y se devuelve igual el resultado
 * de la aprobación: el webhook contesta 2xx y Mercado Pago no reintenta algo que ya se hizo. Sin
 * la orden releída, va la de antes con el estado nuevo; sin las entradas, `[]` (el mail las lee
 * solo, y si tampoco puede, lo reintenta el cron: unsentOrders.js). Si no se pudo revisar el cupo
 * de un pago tardío, se marca para revisar (como cuando no se sabe el cupo).
 *
 * @param {D1Database} db
 * @param {Order} previous la orden como estaba antes de aprobarla
 * @param {{ paymentId: string, now: number, capacityOf?: (order: Order) => Promise<number | null>, idCol?: 'mp_payment_id' | 'paypal_capture_id' }} options
 * @returns {Promise<{ outcome: 'updated', order: Order, newlyApproved: true, tickets: Ticket[] }>}
 */
async function afterApproval(
	db,
	previous,
	{ paymentId, now, capacityOf, idCol = 'mp_payment_id' }
) {
	const id = previous.id;
	/** @type {Order} */
	let updated = { ...previous, status: 'approved', [idCol]: paymentId, updated_at: now };
	try {
		updated = (await getOrder(db, id)) ?? updated;
	} catch (error) {
		console.error(`[tickets] la orden ${id} quedó aprobada pero no se pudo releer:`, error);
	}
	const late =
		previous.status === 'expired' ||
		previous.status === 'cancelled' ||
		(previous.status !== 'approved' && previous.expires_at <= now);
	if (late) {
		let flag = false;
		try {
			flag = await overCapacity(db, updated, capacityOf, now);
			if (flag) {
				console.error(
					`[tickets] la orden ${id} se pagó con la reserva vencida y ya no había cupo: queda para revisar`
				);
			}
		} catch (error) {
			console.error(
				`[tickets] la orden ${id} se pagó con la reserva vencida y no se pudo revisar el cupo: queda para revisar`,
				error
			);
			flag = true;
		}
		if (flag) {
			try {
				await flagOrder(db, id, 'late_payment', paymentId, now);
				updated = (await getOrder(db, id)) ?? updated;
			} catch (error) {
				console.error(`[tickets] no se pudo marcar la orden ${id} para revisar:`, error);
			}
		}
	}
	/** @type {Ticket[]} */
	let tickets = [];
	try {
		tickets = await getOrderTickets(db, id);
	} catch (error) {
		console.error(
			`[tickets] la orden ${id} quedó aprobada pero no se pudieron leer las entradas:`,
			error
		);
	}
	return { outcome: 'updated', order: updated, newlyApproved: true, tickets };
}

/**
 * ¿Con esta orden (ya aprobada) su tipo de entrada pasa el cupo? Sin forma de saber el cupo
 * (`capacityOf` da `null`), se toma como que sí (mejor revisar de más). Un tipo sin cupo (sin
 * límite) tiene que dar `Infinity`.
 *
 * @param {D1Database} db
 * @param {Order} order
 * @param {((order: Order) => Promise<number | null>) | undefined} capacityOf
 * @param {number} now
 */
async function overCapacity(db, order, capacityOf, now) {
	let capacity = null;
	try {
		capacity = capacityOf ? await capacityOf(order) : null;
	} catch (error) {
		console.error('[tickets] no se pudo leer el cupo del evento:', error);
	}
	if (capacity === null) return true;
	const c = (await getCounts(db, order.event_slug, now)).get(order.ticket_type);
	return (c ? c.sold + c.held : 0) > capacity;
}

/**
 * Marca una orden para revisar a mano (no pisa una marca que ya tenga). No toca `updated_at`: es el
 * momento de la venta para el panel y el bot, y un cobro doble que llega días después no es una
 * venta nueva (auditoría de plata 2026-12, R3). `now` queda por compatibilidad.
 *
 * @param {D1Database} db
 * @param {string} orderId
 * @param {'late_payment' | 'duplicate_payment'} reason
 * @param {string} detail id del pago
 * @param {number} now
 * @returns {Promise<boolean>} si se marcó ahora
 */
export async function flagOrder(db, orderId, reason, detail, now = Date.now()) {
	const res = await db
		.prepare(
			`UPDATE orders SET needs_review = ?2, review_detail = ?3
			WHERE id = ?1 AND needs_review IS NULL`
		)
		.bind(orderId, reason, detail)
		.run();
	return res.meta.changes === 1;
}

/**
 * Órdenes marcadas para revisar (todas o de un evento).
 *
 * @param {D1Database} db
 * @param {string} [eventSlug]
 * @returns {Promise<Order[]>}
 */
export async function ordersNeedingReview(db, eventSlug) {
	const { results } = await (
		eventSlug
			? db
					.prepare(
						'SELECT * FROM orders WHERE needs_review IS NOT NULL AND event_slug = ?1 ORDER BY updated_at DESC'
					)
					.bind(eventSlug)
			: db.prepare('SELECT * FROM orders WHERE needs_review IS NOT NULL ORDER BY updated_at DESC')
	).all();
	return /** @type {Order[]} */ (results);
}

/**
 * Une admin ya revisó la orden: se saca la marca (también la de una venta sin conexión que pasó
 * un límite, `offline_review`, migración 0051). Como {@link flagOrder}, no toca `updated_at`.
 *
 * @param {D1Database} db
 * @param {string} orderId
 * @param {number} [now]
 */
export async function clearReview(db, orderId, now = Date.now()) {
	const res = await db
		.prepare(
			`UPDATE orders SET needs_review = NULL, review_detail = NULL, offline_review = NULL
			WHERE id = ?1 AND (needs_review IS NOT NULL OR offline_review IS NOT NULL)`
		)
		.bind(orderId)
		.run();
	return res.meta.changes === 1;
}

/**
 * @param {D1Database} db
 * @param {string} orderId
 * @returns {Promise<Ticket[]>}
 */
export async function getOrderTickets(db, orderId) {
	const { results } = await db
		.prepare('SELECT * FROM tickets WHERE order_id = ?1 ORDER BY rowid')
		.bind(orderId)
		.all();
	return /** @type {Ticket[]} */ (results);
}

/**
 * Las entradas que siguen siendo de quien compró: sin las que se pasaron a otra persona
 * (`holder_email`, «Pasar la entrada», pass.js). Los mails y las páginas de quien compró muestran
 * solo estas: el QR de una entrada pasada es de quien la recibió.
 *
 * @template {{ holder_email?: string | null }} T
 * @param {readonly T[]} tickets
 * @returns {T[]}
 */
export function buyerTickets(tickets) {
	return tickets.filter((t) => !t.holder_email);
}

/**
 * Marca que salió el mail de las entradas. Guarda el id de Resend de ese envío (o `null` si no
 * salió de verdad: simulado) y limpia el rebote o la queja del envío anterior: si el nuevo también
 * rebota, el webhook de Resend lo vuelve a marcar (docs/mails.md, «Rebotes y quejas»).
 *
 * @param {D1Database} db
 * @param {string} orderId
 * @param {number} [now]
 * @param {string | null} [emailId] el id que devolvió Resend
 */
export async function markEmailSent(db, orderId, now = Date.now(), emailId = null) {
	await db
		.prepare(
			`UPDATE orders SET email_sent_at = ?2, email_id = ?3, email_problem = NULL,
				email_problem_at = NULL
			WHERE id = ?1`
		)
		.bind(orderId, now, emailId)
		.run();
}

/**
 * El mail de las entradas no se pidió: quien cargó la venta (a mano o en la puerta) no tildó
 * «Mandarle las entradas por mail», o el link de la puerta no lo manda (llegó a su tope por hora, o
 * la venta se sincronizó después). Sin esta marca, `email_sent_at` vacío se lee como un envío que
 * falló y el cron lo manda solo (`unsentEmailSql`, mailAddress.js). La saca el próximo envío pedido
 * a mano (`sendOrderEmailResult`). Nunca tira: la venta ya está hecha.
 *
 * @param {D1Database} db
 * @param {string} orderId
 * @param {number} [now]
 */
export async function markEmailSkipped(db, orderId, now = Date.now()) {
	try {
		await db
			.prepare('UPDATE orders SET email_skipped_at = ?2 WHERE id = ?1')
			.bind(orderId, now)
			.run();
	} catch (error) {
		console.error(`[tickets] no se pudo anotar el mail no pedido de la orden ${orderId}:`, error);
	}
}

/**
 * Se pidió mandar las entradas de una orden que tenía el mail no pedido: desde acá, si falla, el
 * cron lo reintenta como cualquier otro.
 *
 * @param {D1Database} db
 * @param {string} orderId
 */
export async function clearEmailSkipped(db, orderId) {
	await db.prepare('UPDATE orders SET email_skipped_at = NULL WHERE id = ?1').bind(orderId).run();
}

/**
 * El mail de las entradas no se mandó porque el dominio de la dirección no recibe correo
 * (`domainAcceptsMail`, email/mx.js): la orden queda como si Resend hubiera avisado un rebote
 * (`email_problem = 'bounced'`, sin id de Resend). Queda como enviada para que el reintento del cron
 * no la vuelva a tomar; «Corregir el mail…» limpia la marca y la manda a la dirección nueva.
 *
 * @param {D1Database} db
 * @param {string} orderId
 * @param {number} [now]
 */
export async function markEmailUndeliverable(db, orderId, now = Date.now()) {
	await db
		.prepare(
			`UPDATE orders SET email_sent_at = ?2, email_id = NULL, email_problem = 'bounced',
				email_problem_at = ?2
			WHERE id = ?1`
		)
		.bind(orderId, now)
		.run();
}

/**
 * Corrige el mail de quien compró una orden aprobada de un evento (Órdenes → «Corregir el mail y
 * reenviar»). El mail queda como no enviado hasta que salga a la dirección nueva. `false` si la
 * orden no es de ese evento, no está aprobada o ya tenía esa dirección. Los códigos combo de la
 * orden (combos.js, atados al mail de quien compró) pasan a la dirección nueva, que es la que los
 * recibe. Limpia el id de Resend y el rebote o la queja (`email_problem`, webhook de Resend): eran
 * de la dirección vieja, y un aviso tardío de aquel envío no tiene que marcar la nueva. No toca
 * `updated_at` (es la hora de la aprobación para el reintento del cron y el Inicio).
 *
 * @param {D1Database} db
 * @param {{ orderId: string, eventSlug: string, email: string }} input `email` ya normalizado
 * @returns {Promise<boolean>}
 */
export async function updateBuyerEmail(db, { orderId, eventSlug, email }) {
	const [r] = await db.batch([
		db
			.prepare(
				`UPDATE orders SET buyer_email = ?3, email_sent_at = NULL, email_id = NULL,
					email_problem = NULL, email_problem_at = NULL
				WHERE id = ?1 AND event_slug = ?2 AND status = 'approved' AND buyer_email != ?3`
			)
			.bind(orderId, eventSlug, email),
		db
			.prepare(
				`UPDATE discount_codes SET buyer_email = ?2
				WHERE source_order_id = ?1
					AND EXISTS (SELECT 1 FROM orders WHERE id = ?1 AND buyer_email = ?2)`
			)
			.bind(orderId, email)
	]);
	return (r.meta?.changes ?? 0) > 0;
}

/**
 * @typedef {Ticket & { order_status: OrderStatus, buyer_name: string, buyer_dni: string | null,
 *   order_quantity: number, order_total: number, order_extras_amount: number | null,
 *   order_refunded_amount: number | null, order_payment_method: OrderPaymentMethod,
 *   order_mp_fee_amount: number | null, order_surcharge_amount: number | null,
 *   order_donated_at: number | null, order_charged_amount: number | null,
 *   order_charged_fee_amount: number | null, order_checked_in: number,
 *   order_passed: number }} TicketWithOrder
 */

/**
 * Entrada + estado de su orden, para la página de la entrada y el check-in.
 *
 * @param {D1Database} db
 * @param {string} token
 * Incluye nombre y DNI de quien compró: solo para el admin (la página pública no los usa).
 * Las `order_*` (lo pagado, la comisión, si se donó y cuántas entradas ya ingresaron o se pasaron)
 * son para «No puedo ir: donala al Fondo» ($lib/server/tickets/donation.js), sin otra consulta.
 *
 * @returns {Promise<TicketWithOrder | null>}
 */
export async function getTicketByToken(db, token) {
	if (!isValidToken(token)) return null;
	return /** @type {TicketWithOrder | null} */ (
		await db
			.prepare(
				`SELECT t.*, o.status AS order_status, o.buyer_name, o.buyer_dni,
					o.quantity AS order_quantity, o.total AS order_total,
					o.extras_amount AS order_extras_amount, o.refunded_amount AS order_refunded_amount,
					o.payment_method AS order_payment_method, o.mp_fee_amount AS order_mp_fee_amount,
					o.surcharge_amount AS order_surcharge_amount, o.donated_at AS order_donated_at,
					o.charged_amount AS order_charged_amount,
					o.charged_fee_amount AS order_charged_fee_amount,
					(SELECT COUNT(*) FROM tickets c WHERE c.order_id = t.order_id
						AND c.checked_in_at IS NOT NULL) AS order_checked_in,
					(SELECT COUNT(*) FROM tickets p WHERE p.order_id = t.order_id
						AND p.holder_email IS NOT NULL) AS order_passed
				FROM tickets t JOIN orders o ON o.id = t.order_id WHERE t.token = ?1`
			)
			.bind(token)
			.first()
	);
}

/**
 * Marca el ingreso de una entrada. Una sola sentencia condicional: si dos personas escanean la
 * misma entrada a la vez, solo una gana.
 *
 * @param {D1Database} db
 * @param {{ token: string, eventSlug: string, by: string, now?: number }} input
 * @returns {Promise<{
 *   result: 'ok' | 'already' | 'wrong-event' | 'void' | 'invalid',
 *   ticket: (Ticket & { order_status?: OrderStatus }) | null
 * }>}
 */
export async function checkIn(db, { token, eventSlug, by, now = Date.now() }) {
	if (!isValidToken(token)) return { result: 'invalid', ticket: null };
	const updated = /** @type {Ticket | null} */ (
		await db
			.prepare(
				`UPDATE tickets SET checked_in_at = ?3, checked_in_by = ?4
				WHERE token = ?1 AND event_slug = ?2 AND checked_in_at IS NULL
					AND (SELECT status FROM orders WHERE id = tickets.order_id) = 'approved'
				RETURNING *`
			)
			.bind(token, eventSlug, now, by)
			.first()
	);
	if (updated) return { result: 'ok', ticket: updated };
	const ticket = await getTicketByToken(db, token);
	if (!ticket) return { result: 'invalid', ticket: null };
	if (ticket.event_slug !== eventSlug) return { result: 'wrong-event', ticket };
	if (ticket.order_status !== 'approved') return { result: 'void', ticket };
	return { result: 'already', ticket };
}

/**
 * Deshace un ingreso marcado por error.
 *
 * @param {D1Database} db
 * @param {{ ticketId: string, eventSlug: string }} input
 */
export async function undoCheckIn(db, { ticketId, eventSlug }) {
	const res = await db
		.prepare(
			'UPDATE tickets SET checked_in_at = NULL, checked_in_by = NULL WHERE id = ?1 AND event_slug = ?2'
		)
		.bind(ticketId, eventSlug)
		.run();
	return res.meta.changes === 1;
}

/**
 * Órdenes de un evento (más nuevas primero), con cuántas entradas ya ingresaron.
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 * @returns {Promise<(Order & { checked_in: number })[]>}
 */
export async function listOrders(db, eventSlug) {
	const { results } = await db
		.prepare(
			`SELECT o.*, (SELECT COUNT(*) FROM tickets t
				WHERE t.order_id = o.id AND t.checked_in_at IS NOT NULL) AS checked_in
			FROM orders o WHERE o.event_slug = ?1 ORDER BY o.created_at DESC`
		)
		.bind(eventSlug)
		.all();
	return /** @type {(Order & { checked_in: number })[]} */ (results);
}

/** Texto para comparar sin distinguir mayúsculas ni tildes: la receta única de $lib/utils/text.js. */
export { foldText };

/** @typedef {'code' | 'holder' | 'pronouns' | 'buyer' | 'email' | 'dni'} SearchField */

/** Nombre de cada campo para mostrar "coincide con …" en el buscador del control de ingreso. */
export const SEARCH_FIELD_LABELS = /** @type {const} */ ({
	code: 'código',
	holder: 'nombre de la entrada',
	pronouns: 'pronombres',
	buyer: 'quien compró',
	email: 'email',
	dni: 'DNI'
});

/**
 * @typedef {Ticket & { buyer_email: string, buyer_name: string, buyer_dni: string | null,
 *   buyer_account_id?: string | null }} SearchableTicket `buyer_account_id`: solo para los avisos de
 *   puerta (doorNotices.js); nunca va a la pantalla.
 * @typedef {SearchableTicket & { match: { field: SearchField, value: string } | null }} TicketSearchResult
 */

/**
 * Busca entradas válidas (de órdenes aprobadas) de un evento por código, nombre y pronombres de
 * la entrada, y nombre, email y DNI de quien compró. Sin distinguir mayúsculas ni tildes; el
 * DNI y el código, sin puntos ni espacios. Cada resultado dice con qué campo coincidió (el
 * primero en este orden: código, nombre, pronombres, quien compró, email, DNI). Primero las
 * coincidencias al comienzo del campo o de una palabra.
 *
 * Se filtra en el servidor (SQLite no ignora tildes): un evento tiene a lo sumo unos miles de
 * entradas, así que alcanza con traerlas y comparar acá. Solo lo usan admins.
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 * @param {string} [query]
 * @param {{ limit?: number, tokenPrefix?: boolean, partialDni?: boolean }} [options] `tokenPrefix: false`: no buscar
 *   por el comienzo del token; `partialDni: false`: el DNI, solo entero o por sus últimos 3 (los dos,
 *   la puerta con un link)
 * @returns {Promise<TicketSearchResult[]>}
 */
export async function searchTickets(
	db,
	eventSlug,
	query = '',
	{ limit = 50, tokenPrefix = true, partialDni = true } = {}
) {
	const q = foldText(query.slice(0, 80));
	if (!q) return [];
	const digits = q.replace(/[.\s]/g, '');
	const code = normalizeTicketCode(query);
	// Comienzo de un código (desde 3 caracteres), con las mismas equivalencias que el código entero.
	const codeish = q
		.replace(/[\s\-_.]/g, '')
		.toUpperCase()
		.replace(/^KV(?=.{3})/, '')
		.replaceAll('O', '0')
		.replaceAll('I', '1')
		.replaceAll('L', '1');
	const { results } = await db
		.prepare(
			`SELECT t.*, o.buyer_email, o.buyer_name, o.buyer_dni, o.account_id AS buyer_account_id
			FROM tickets t JOIN orders o ON o.id = t.order_id
			WHERE t.event_slug = ?1 AND o.status = 'approved'`
		)
		.bind(eventSlug)
		.all();
	/** @type {{ r: TicketSearchResult, rank: number }[]} */
	const found = [];
	for (const row of /** @type {SearchableTicket[]} */ (results)) {
		/** @type {[SearchField, string, string][]} */
		const fields = [
			['holder', row.holder_name, foldText(row.holder_name)],
			['pronouns', row.holder_pronouns ?? '', foldText(row.holder_pronouns)],
			['buyer', row.buyer_name, foldText(row.buyer_name)],
			['email', row.buyer_email, foldText(row.buyer_email)]
		];
		/** @type {{ field: SearchField, value: string } | null} */
		let match = null;
		let rank = 9;
		const rowCode = row.code ?? '';
		if (
			rowCode &&
			((code && rowCode === code) ||
				(/^[0-9A-Z]{3,6}$/.test(codeish) && rowCode.startsWith(codeish)))
		) {
			match = { field: 'code', value: rowCode };
			rank = rowCode === code ? 0 : 1;
		} else if (tokenPrefix && query.trim().length >= 8 && row.token.startsWith(query.trim())) {
			// Comienzo del token (el link del QR), por si alguien lo copia a mano.
			match = { field: 'code', value: rowCode };
			rank = 1;
		} else {
			for (const [field, value, folded] of fields) {
				const at = folded.indexOf(q);
				if (at === -1) continue;
				const wordStart = at === 0 || /[\s@._-]/.test(folded[at - 1]);
				match = { field, value };
				rank = at === 0 ? 2 : wordStart ? 3 : 4;
				break;
			}
			if (
				!match &&
				row.buyer_dni &&
				digits.length >= 3 &&
				/^\d+$/.test(digits) &&
				(partialDni
					? row.buyer_dni.includes(digits)
					: row.buyer_dni === digits || row.buyer_dni.slice(-3) === digits)
			) {
				match = { field: 'dni', value: row.buyer_dni };
				rank = row.buyer_dni.startsWith(digits) ? 2 : 4;
			}
		}
		if (match) found.push({ r: { ...row, match }, rank });
	}
	found.sort(
		(a, b) =>
			a.rank - b.rank ||
			a.r.holder_name.localeCompare(b.r.holder_name, 'es', { sensitivity: 'base' })
	);
	return found.slice(0, limit).map((f) => f.r);
}

/**
 * Token de la entrada de un evento con ese código corto (o `null`).
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 * @param {string} code ya normalizado con `normalizeTicketCode`
 */
export async function tokenByCode(db, eventSlug, code) {
	const row = await db
		.prepare('SELECT token FROM tickets WHERE event_slug = ?1 AND code = ?2')
		.bind(eventSlug, code)
		.first();
	return row ? String(row.token) : null;
}

/**
 * Entradas emitidas de un evento (para la lista de órdenes y el CSV del admin).
 *
 * @param {D1Database} db
 * @param {string} eventSlug
 * @returns {Promise<Ticket[]>}
 */
export async function listEventTickets(db, eventSlug) {
	const { results } = await db
		.prepare('SELECT * FROM tickets WHERE event_slug = ?1 ORDER BY order_id, rowid')
		.bind(eventSlug)
		.all();
	return /** @type {Ticket[]} */ (results);
}

/**
 * Aprueba y emite las entradas de una orden con total 0 (código de 100%): no pasa por Mercado
 * Pago. Idempotente.
 *
 * @param {D1Database} db
 * @param {Order} order
 * @param {{ now?: number }} [options]
 * @returns {Promise<{ newlyApproved: boolean, order: Order | null, tickets: Ticket[] }>}
 */
export async function approveFreeOrder(db, order, { now = Date.now() } = {}) {
	const update = db
		.prepare(
			`UPDATE orders SET status = 'approved', updated_at = ?2
			WHERE id = ?1 AND payment_method = 'gratis' AND total = 0 AND status = 'pending'`
		)
		.bind(order.id, now);
	const [res] = await db.batch([update, ...issueTicketsStatements(db, order)]);
	return {
		newlyApproved: res.meta.changes === 1,
		order: await getOrder(db, order.id),
		tickets: await getOrderTickets(db, order.id)
	};
}

/**
 * Confirma a mano (admin) que llegó una transferencia: aprueba la orden y emite las entradas,
 * en una sola transacción e idempotente (dos clicks en "Confirmar pago" emiten una vez).
 *
 * Si la reserva ya venció, solo se confirma si todavía hay cupo (comprobado en la misma
 * sentencia), para no sobrevender. En ese caso no se vuelve a mirar `max_uses` del código:
 * quien confirma decide.
 *
 * Con `override: true` (solo desde el panel, después de que une admin confirmó en el diálogo que
 * se pasa del cupo; ver overrides.js y `transferLimits`) se confirma igual aunque no haya cupo.
 *
 * @param {D1Database} db
 * `capacity` `null`: el tipo no tiene cupo (se confirma siempre).
 *
 * Con preventas: si la orden es de un tramo con cantidad (`tierQuantity`) y la reserva venció,
 * tampoco se confirma si el tramo ya se llenó (se puede pasar con `override`, igual que el cupo).
 *
 * @param {{ orderId: string, eventSlug: string, capacity: number | null, by: string, now?: number,
 *   override?: boolean, tierQuantity?: number | null }} input
 * @returns {Promise<{
 *   result: 'confirmed' | 'already' | 'no-capacity' | 'not-transfer' | 'not-found' | 'cancelled',
 *   order: Order | null,
 *   tickets: Ticket[]
 * }>}
 */
export async function confirmTransfer(
	db,
	{ orderId, eventSlug, capacity, by, now = Date.now(), override = false, tierQuantity = null }
) {
	const order = await getOrder(db, orderId);
	if (!order || order.event_slug !== eventSlug)
		return { result: 'not-found', order: null, tickets: [] };
	if (order.payment_method !== 'transferencia')
		return { result: 'not-transfer', order, tickets: [] };
	const update = db
		.prepare(
			`UPDATE orders SET status = 'approved', confirmed_by = ?3, updated_at = ?2
			WHERE id = ?1 AND payment_method = 'transferencia' AND (
				(?5 = 1 AND status IN ('awaiting_transfer', 'expired'))
				OR (status = 'awaiting_transfer' AND expires_at > ?2)
				OR (status IN ('awaiting_transfer', 'expired') AND (?4 IS NULL OR (
					SELECT COALESCE(SUM(o2.quantity), 0) FROM orders o2
					WHERE o2.event_slug = orders.event_slug AND o2.ticket_type = orders.ticket_type
						AND o2.id != orders.id
						AND (o2.status = 'approved' OR (o2.status IN ${HOLDING} AND o2.expires_at > ?2))
				) + orders.quantity <= ?4) AND (?6 IS NULL OR orders.ticket_tier IS NULL OR (
					SELECT COALESCE(SUM(o3.quantity), 0) FROM orders o3
					WHERE o3.event_slug = orders.event_slug AND o3.ticket_type = orders.ticket_type
						AND o3.ticket_tier = orders.ticket_tier AND o3.id != orders.id
						AND (o3.status = 'approved' OR (o3.status IN ${HOLDING} AND o3.expires_at > ?2))
				) + orders.quantity <= ?6))
			)`
		)
		.bind(order.id, now, by, capacity, override ? 1 : 0, tierQuantity);
	const [res] = await db.batch([update, ...issueTicketsStatements(db, order)]);
	const fresh = await getOrder(db, order.id);
	if (res.meta.changes === 1) {
		return { result: 'confirmed', order: fresh, tickets: await getOrderTickets(db, order.id) };
	}
	if (fresh?.status === 'approved') return { result: 'already', order: fresh, tickets: [] };
	if (fresh?.status === 'cancelled') return { result: 'cancelled', order: fresh, tickets: [] };
	return { result: 'no-capacity', order: fresh, tickets: [] };
}

/**
 * Cuántas entradas del tipo cuentan para el cupo (aprobadas y reservas vigentes), sin contar
 * la orden `exceptId` (la que se está por confirmar). Con `tierId`, solo las de ese tramo.
 *
 * @param {D1Database} db
 * @param {{ eventSlug: string, typeId: string, tierId?: string | null, exceptId?: string | null,
 *   now?: number }} input
 */
export async function takenPlaces(
	db,
	{ eventSlug, typeId, tierId = null, exceptId = null, now = Date.now() }
) {
	const row = await db
		.prepare(
			`SELECT COALESCE(SUM(quantity), 0) AS n FROM orders
			WHERE event_slug = ?1 AND ticket_type = ?2 AND (?4 IS NULL OR id != ?4)
				AND (?5 IS NULL OR ticket_tier = ?5)
				AND (status = 'approved' OR (status IN ${HOLDING} AND expires_at > ?3))`
		)
		.bind(eventSlug, typeId, now, exceptId, tierId)
		.first();
	return Number(row?.n ?? 0);
}

/**
 * Qué límites se pasarían al confirmar esta transferencia. Una reserva vigente ya tiene su
 * lugar (nada que pasar); una vencida (llegó tarde) solo entra si hay cupo: si no, se pasa del
 * cupo del tipo. Las canceladas, aprobadas o que no son transferencias no se confirman (las
 * rechaza `confirmTransfer`), así que acá dan `[]`.
 *
 * Con preventas, además, el tramo de la orden: si se llenó mientras la reserva estaba vencida, se
 * pasaría de su cantidad (el precio ya quedó fijo en la orden).
 *
 * @param {D1Database} db
 * @param {{ order: Order, type: { id: string, name: string, capacity: number | null,
 *   tiers?: import('$lib/utils/ticketTiers.js').Tier[] | null }, now?: number }} input
 * @returns {Promise<import('./overrides.js').ExceededLimit[]>}
 */
export async function transferLimits(db, { order, type, now = Date.now() }) {
	if (order.payment_method !== 'transferencia') return [];
	if (order.status !== 'awaiting_transfer' && order.status !== 'expired') return [];
	if (order.status === 'awaiting_transfer' && order.expires_at > now) return [];
	return placeLimits(db, { order, type, now });
}

/**
 * Qué límites se pasarían al deshacer el rechazo de una transferencia (volverla a "esperando
 * comprobante"): mientras estuvo cancelada no ocupaba lugar, así que vuelve a entrar solo si hay
 * cupo en su tipo y en su tramo. Mismos límites que `transferLimits` para una vencida. Tampoco
 * usaba su código de descuento: si mientras tanto se usaron los que quedaban, volver se pasaría
 * de `max_uses` (se puede pasar desde el diálogo, como el cupo). Una orden que no es una
 * transferencia cancelada da `[]` (la rechaza `reopenTransfer`).
 *
 * @param {D1Database} db
 * @param {Parameters<typeof transferLimits>[1]} input
 * @returns {Promise<import('./overrides.js').ExceededLimit[]>}
 */
export async function reopenLimits(db, { order, type, now = Date.now() }) {
	if (order.payment_method !== 'transferencia' || order.status !== 'cancelled') return [];
	const limits = await placeLimits(db, { order, type, now });
	if (order.discount_code) {
		const code = /** @type {{ max_uses: number | null, uses: number } | null} */ (
			await db
				.prepare(
					`SELECT d.max_uses, ${usesSql('d.code', '?2')} AS uses FROM discount_codes d
					WHERE d.code = ?1 COLLATE NOCASE AND d.max_uses IS NOT NULL`
				)
				.bind(order.discount_code, now)
				.first()
		);
		const limit = code && discountUsesLimit(order.discount_code, code.max_uses, code.uses);
		if (limit) limits.push(limit);
	}
	return limits;
}

/**
 * Cupo del tipo y del tramo para una orden que hoy no ocupa lugar.
 *
 * @param {D1Database} db
 * @param {Parameters<typeof transferLimits>[1]} input
 */
async function placeLimits(db, { order, type, now = Date.now() }) {
	const taken = await takenPlaces(db, {
		eventSlug: order.event_slug,
		typeId: order.ticket_type,
		exceptId: order.id,
		now
	});
	const limits = [capacityLimit(type, taken, order.quantity)];
	const tier = orderTier(order, type);
	if (tier && tier.quantity !== null) {
		const inTier = await tierTaken(db, {
			eventSlug: order.event_slug,
			typeId: order.ticket_type,
			tierId: tier.id,
			exceptId: order.id,
			now
		});
		limits.push(tierLimit(type, tier, inTier, order.quantity));
	}
	return /** @type {import('./overrides.js').ExceededLimit[]} */ (limits.filter(Boolean));
}

/**
 * El tramo (del frontmatter de hoy) con el que se compró una orden, o `null`.
 *
 * @param {Pick<Order, 'ticket_tier'>} order
 * @param {{ tiers?: import('$lib/utils/ticketTiers.js').Tier[] | null }} type
 */
export function orderTier(order, type) {
	if (!order.ticket_tier) return null;
	return type.tiers?.find((t) => t.id === order.ticket_tier) ?? null;
}

/**
 * Marca una orden aprobada como reembolsada (admin): la de Mercado Pago después de que MP
 * aceptó el reembolso, o una transferencia / sin cargo devuelta a mano. Una sola sentencia
 * condicional: dos clicks (o el webhook de MP llegando a la vez) la cambian una sola vez.
 * Libera el cupo y el uso del código (solo cuentan aprobadas y reservas vigentes), sale de los
 * totales del fondo y anula sus entradas en el control de ingreso.
 *
 * @param {D1Database} db
 * @param {{ orderId: string, eventSlug: string, by: string, now?: number }} input
 * @returns {Promise<{ result: 'refunded' | 'already' | 'not-approved' | 'not-found', order: Order | null }>}
 */
export async function refundOrder(db, { orderId, eventSlug, by, now = Date.now() }) {
	const order = await getOrder(db, orderId);
	if (!order || order.event_slug !== eventSlug) return { result: 'not-found', order: null };
	const res = await db
		.prepare(
			`UPDATE orders SET status = 'refunded', refunded_at = ?2, refunded_by = ?3, updated_at = ?2
			WHERE id = ?1 AND status = 'approved'`
		)
		.bind(orderId, now, by)
		.run();
	const fresh = await getOrder(db, orderId);
	if (res.meta.changes === 1) return { result: 'refunded', order: fresh };
	return { result: fresh?.status === 'refunded' ? 'already' : 'not-approved', order: fresh };
}

/**
 * Dona una compra aprobada al Fondo Kinky Vibe («Donar al Fondo», decisión 0071): como un
 * reembolso (`refunded`: las entradas quedan anuladas y el cupo y el uso del código se liberan),
 * pero sin devolver nada; lo pagado, sin la comisión del medio de pago, queda como aporte al Fondo
 * (`donated_amount`, `DONATION_AMOUNT_SQL`). Una sentencia condicional (si dos pedidos llegan a la
 * vez, uno solo gana) y, en la misma tanda, se anulan las diferencias sin pagar. `by`: le admin, o
 * `null` si la donó quien compró: entonces, solo si ninguna de sus entradas se pasó a otra persona
 * ni ingresó (se mira en la misma sentencia).
 *
 * @param {D1Database} db
 * @param {{ orderId: string, eventSlug: string, by: string | null, now?: number }} input
 * @returns {Promise<{ result: 'donated' | 'already' | 'not-approved' | 'not-found', order: Order | null }>}
 */
export async function donateOrder(db, { orderId, eventSlug, by, now = Date.now() }) {
	const order = isValidOrderId(orderId) ? await getOrder(db, orderId) : null;
	if (!order || order.event_slug !== eventSlug) return { result: 'not-found', order: null };
	const [res] = await db.batch([
		db
			.prepare(
				`UPDATE orders SET status = 'refunded', donated_at = ?2, donated_by = ?3,
					donated_amount = ${DONATION_AMOUNT_SQL}, updated_at = ?2
				WHERE id = ?1 AND status = 'approved'
					AND (?3 IS NOT NULL OR NOT EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = ?1
						AND (t.holder_email IS NOT NULL OR t.checked_in_at IS NOT NULL)))`
			)
			.bind(orderId, now, by),
		// Una diferencia sin pagar de «Cobrar la diferencia» (decisión 0062) se anula en la misma
		// tanda, como al reembolsar (`refundOrderCharges` en charges.js): si el link se paga tarde,
		// sigue el camino de un cobro de una orden reembolsada. Solo si esta tanda donó la orden. Las
		// aprobadas no cambian, así que `charged_amount` (ya en `donated_amount`) queda igual.
		db
			.prepare(
				`UPDATE order_charges SET status = 'cancelled', pay_url = NULL, updated_at = ?2
				WHERE order_id = ?1 AND status IN ('pending', 'rejected')
					AND EXISTS (SELECT 1 FROM orders WHERE id = ?1 AND donated_at = ?2)`
			)
			.bind(orderId, now)
	]);
	const fresh = await getOrder(db, orderId);
	if (res.meta.changes === 1) return { result: 'donated', order: fresh };
	return { result: fresh?.donated_at ? 'already' : 'not-approved', order: fresh };
}

/**
 * Cancela (admin) una transferencia que no llegó: libera el cupo y el uso del código.
 *
 * @param {D1Database} db
 * @param {{ orderId: string, eventSlug: string, by: string, now?: number }} input
 */
export async function cancelTransfer(db, { orderId, eventSlug, by, now = Date.now() }) {
	if (!isValidOrderId(orderId)) return false;
	const res = await db
		.prepare(
			`UPDATE orders SET status = 'cancelled', confirmed_by = ?3, updated_at = ?4
			WHERE id = ?1 AND event_slug = ?2 AND payment_method = 'transferencia'
				AND status IN ('awaiting_transfer', 'expired')`
		)
		.bind(orderId, eventSlug, by, now)
		.run();
	return res.meta.changes === 1;
}

/**
 * Deshace el rechazo (admin) de una transferencia cancelada: vuelve a "esperando comprobante"
 * con una reserva nueva de `holdMs` desde ahora (la vieja ya no sirve: mientras estuvo cancelada
 * el lugar quedó libre). Una sola sentencia condicional, como `confirmTransfer`: solo vuelve si
 * todavía hay cupo en el tipo (`capacity`) y en el tramo de la orden (`tierQuantity`), y si a su
 * código de descuento le queda un uso (`max_uses`, como `discountGuardSql`), salvo
 * `override: true` (le admin confirmó en el diálogo que se pasa; ver `reopenLimits`).
 *
 * @param {D1Database} db
 * @param {{ orderId: string, eventSlug: string, capacity: number | null, by: string,
 *   holdMs: number, now?: number, override?: boolean, tierQuantity?: number | null }} input
 * @returns {Promise<{
 *   result: 'reopened' | 'already' | 'no-capacity' | 'not-transfer' | 'not-found' | 'not-cancelled',
 *   order: Order | null
 * }>}
 */
export async function reopenTransfer(
	db,
	{
		orderId,
		eventSlug,
		capacity,
		by,
		holdMs,
		now = Date.now(),
		override = false,
		tierQuantity = null
	}
) {
	const order = isValidOrderId(orderId) ? await getOrder(db, orderId) : null;
	if (!order || order.event_slug !== eventSlug) return { result: 'not-found', order: null };
	if (order.payment_method !== 'transferencia') return { result: 'not-transfer', order };
	const res = await db
		.prepare(
			`UPDATE orders SET status = 'awaiting_transfer', expires_at = ?3, confirmed_by = NULL,
				updated_at = ?2
			WHERE id = ?1 AND payment_method = 'transferencia' AND status = 'cancelled' AND (
				?5 = 1 OR ((?4 IS NULL OR (
					SELECT COALESCE(SUM(o2.quantity), 0) FROM orders o2
					WHERE o2.event_slug = orders.event_slug AND o2.ticket_type = orders.ticket_type
						AND o2.id != orders.id
						AND (o2.status = 'approved' OR (o2.status IN ${HOLDING} AND o2.expires_at > ?2))
				) + orders.quantity <= ?4) AND (?6 IS NULL OR orders.ticket_tier IS NULL OR (
					SELECT COALESCE(SUM(o3.quantity), 0) FROM orders o3
					WHERE o3.event_slug = orders.event_slug AND o3.ticket_type = orders.ticket_type
						AND o3.ticket_tier = orders.ticket_tier AND o3.id != orders.id
						AND (o3.status = 'approved' OR (o3.status IN ${HOLDING} AND o3.expires_at > ?2))
				) + orders.quantity <= ?6) AND (orders.discount_code IS NULL OR NOT EXISTS (
					SELECT 1 FROM discount_codes d
					WHERE d.code = orders.discount_code COLLATE NOCASE AND d.max_uses IS NOT NULL
						AND ${usesSql('d.code', '?2')} >= d.max_uses
				)))
			)`
		)
		.bind(order.id, now, now + holdMs, capacity, override ? 1 : 0, tierQuantity)
		.run();
	const fresh = await getOrder(db, order.id);
	if (res.meta.changes === 1) return { result: 'reopened', order: fresh };
	if (fresh?.status === 'awaiting_transfer' && fresh.expires_at > now) {
		return { result: 'already', order: fresh };
	}
	if (fresh?.status !== 'cancelled') return { result: 'not-cancelled', order: fresh };
	return { result: 'no-capacity', order: fresh };
}
