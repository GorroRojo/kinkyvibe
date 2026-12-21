/**
 * «Pasar a otro evento…» en Ventas › Órdenes (solo admins; decisión 0060): una compra aprobada
 * pasa a otro evento (tipo y tramo a elección) sin reembolsar ni cobrar nada. Nada de esto es
 * público: ni el sitio ni los mails ni las políticas lo ofrecen.
 *
 * - La plata: por defecto queda como se pagó (`orders` no toca montos). Si el evento nuevo sale
 *   más barato, une admin puede elegir «Devolver la diferencia» (decisión 0062): con Mercado Pago,
 *   un reembolso PARCIAL por la API (antes de pasarla; si MP no acepta, no cambia nada); con
 *   transferencia, efectivo u otro medio, el panel dice cuánto devolver a mano. En los dos casos
 *   queda en `orders.refunded_amount` (lo reembolsado de una orden que sigue aprobada, el mismo
 *   campo de los reembolsos parciales de MP) y en el historial. Como Gastos y reparto y la ganancia
 *   suman por `orders.event_slug`, la plata pasa entera al evento nuevo. Por eso no se puede si la
 *   cuenta de alguno de los dos eventos está cerrada (`event_account_closings`).
 * - La diferencia ({@link movePlan}): precio de lista de las entradas en el evento nuevo menos el
 *   que se pagó (Fondo, aporte, descuento y recargo quedan como se pagaron), menos los extras sin
 *   entregar que no pasan, contando lo cobrado y lo devuelto en los pases de antes
 *   ({@link moveRefunds}): pasarla dos veces da lo mismo que pasarla directo. Nunca se devuelve más
 *   de lo que queda de la compra.
 * - Cupo: el del tipo y el del tramo del evento nuevo, en la MISMA sentencia que pasa la orden (como
 *   `reserveOrder`). Si no alcanza, se puede pasar igual con «Pasar límites» (overrides.js), que
 *   queda en Actividad (`tickets.override`). Moverla libera un lugar en el evento de antes: quien
 *   llama empuja su lista de espera.
 * - Las entradas guardan su id y su token (el QR sigue siendo el mismo); el código corto se
 *   cambia solo si ya lo usa otra entrada del evento nuevo (es único por evento). Si una entrada
 *   ya había ingresado (también a una parte de un taller), el ingreso se borra para que pueda
 *   entrar al evento nuevo, y queda en el historial de la compra.
 * - Se borran los recordatorios y avisos de cambio de fecha ya mandados a la orden
 *   (`reminder_sends`, `date_change_sends`): si no, el evento nuevo no le mandaría los suyos. Los que
 *   ya habían vencido o son de un cambio de antes del pase no le llegan (`JOINED_EVENT_SQL`).
 * - Extras: los que el evento nuevo también tiene (mismo id) y le alcanza el tope, pasan con la
 *   compra (`order_extras.event_slug`, con lo entregado). Los demás quedan en el evento de antes
 *   (ya no se pueden canjear: la entrada es de otro evento) y lo que no se entregó entra en la
 *   diferencia. Deshacer los vuelve.
 * - Las respuestas a las preguntas de inscripción quedan como estaban; los reembolsos de MP van
 *   por el id de la orden y siguen andando.
 * - El historial es el de «Editar» (`order_edits`, sin migración): una fila con el evento, el
 *   tipo, los códigos cambiados y los ingresos borrados (lo que hace falta para volver va en
 *   `move`, que el historial no muestra). Las filas de la orden pasan al evento nuevo, así la
 *   tarjeta las sigue mostrando. «Deshacer» la vuelve al evento de antes con los mismos controles
 *   y devuelve los ingresos y códigos que tenía (si el código sigue libre). Un pase en el que se
 *   devolvió la diferencia NO se deshace (la plata ya salió): se pasa de nuevo a mano.
 */
import { getEventTickets, listTicketedEvents } from '$lib/server/tickets/events.js';
import {
	getOrderTickets,
	newTicketCode,
	takenPlaces,
	tierTaken
} from '$lib/server/tickets/orders.js';
import {
	cancelledLimit,
	capacityLimit,
	checkOverride,
	limitMessage,
	tierLimit
} from '$lib/server/tickets/overrides.js';
import { withTier } from '$lib/server/tickets/config.js';
import { HOLDING } from '$lib/server/tickets/holding.js';
import { extrasTaken } from '$lib/server/tickets/extras.js';
import { shortTime } from '$lib/admin/orderFormat.js';
import { orderReference } from '$lib/utils/tickets.js';
import { orderPaid } from '$lib/utils/extras.js';
import { formatARS } from '$lib/utils/money.js';
import { CHARGE_PAID_KEY, chargeStatement } from '$lib/server/tickets/charges.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('$lib/server/tickets/orders.js').Order} Order */
/** @typedef {import('$lib/server/tickets/overrides.js').ExceededLimit} ExceededLimit */
/** @typedef {import('./orderEdits.js').Change} Change */

/** La clave del primer cambio de un pase en `order_edits` (lleva `move` con lo de volver). */
export const MOVE_KEY = 'move.event';

/** La clave del cambio «Diferencia devuelta» de un pase (lleva `refund`: monto, clave, medio). */
export const REFUND_KEY = 'move.refund';

/**
 * La clave de un reembolso de la diferencia que salió pero la compra no se pudo pasar (otra cosa
 * cambió en el medio): queda anotado en la orden y en su historial, así no se devuelve dos veces.
 */
export const REFUND_ONLY_KEY = 'move.refund_only';

/** La clave del cambio «Diferencia a cobrar» de un pase (lleva `charge`: id y monto). */
export const CHARGE_KEY = 'move.charge';

/**
 * La clave del cambio «Diferencia a cobrar anulada» de un pase: la compra tenía una diferencia sin
 * pagar de un pase anterior; este pase la anula y la cuenta en su diferencia (lleva `charge`: el
 * monto).
 */
export const CHARGE_CANCEL_KEY = 'move.charge_cancelled';

/** Las claves del historial con plata: esas filas no se deshacen. */
export const MONEY_KEYS = [
	REFUND_KEY,
	REFUND_ONLY_KEY,
	CHARGE_KEY,
	CHARGE_PAID_KEY,
	CHARGE_CANCEL_KEY
];

/**
 * Lo que falta pagar de las diferencias de una orden (cobros pendientes o con un intento
 * rechazado), en SQL con `?1` = la orden.
 */
const OWED_SQL = `(SELECT COALESCE(SUM(amount), 0) FROM order_charges
	WHERE order_id = ?1 AND status IN ('pending', 'rejected'))`;

/**
 * Qué hacer con la diferencia: `none` (queda lo que se pagó, lo de siempre), `refund` (devolverla;
 * solo si el evento nuevo sale más barato) o `charge` (cobrarla con un link de pago de MP; solo si
 * sale más caro).
 * @typedef {'none' | 'refund' | 'charge'} MoveDifference
 */

/**
 * Un extra de la compra en el pase. `travels`: pasa al evento nuevo; si no, queda en el de antes y
 * lo que no se entregó (`quantity − delivered`) entra en la diferencia.
 * @typedef {{ id: string, name: string, unit: number, quantity: number, delivered: number,
 *   travels: boolean }} MoveExtra
 */

/**
 * Adónde va (o de dónde viene) una compra: evento, tipo y tramo (`''` sin tramo).
 * @typedef {{ slug: string, type: string, tier: string }} MoveSpot
 */

/**
 * Lo que guarda un pase para poder volver: de dónde y adónde, los códigos de antes (por id de
 * entrada), los ingresos que se borraron y `versions`: el `link_version` de cada entrada (cuántas
 * veces se pasó a otra persona, src/lib/server/tickets/pass.js). Al volver, una entrada que se
 * pasó a otra persona después no recupera el código ni los ingresos de antes (eran de la persona
 * de antes). Un pase guardado sin `versions` cuenta como 0.
 * @typedef {{ from: MoveSpot, to: MoveSpot, codes: Record<string, string | null>,
 *   checkins: { ticket: string, at: number, by: string }[],
 *   parts: { ticket: string, part: string, at: number, by: string }[],
 *   versions?: Record<string, number> }} MoveRecord
 */

/**
 * Un lado del pase, para la confirmación. `unit`: el precio de lista por entrada (`null` a la
 * gorra, sin precio fijo).
 * @typedef {{ slug: string, title: string, typeId: string, typeName: string, tierId: string,
 *   tierName: string, unit: number | null }} MoveSide
 */

/**
 * Lo que muestra la confirmación. `paid`: lo que se pagó (entradas y extras) y `refunded` lo que
 * ya se le devolvió. `before` / `after`: el precio de lista de las entradas en cada evento
 * (`after` `null` a la gorra). `extras`: los de la compra (los que pasan y los que no) y
 * `extrasBack` lo que no se entregó de los que no pasan. `diff`: cuánto más (o menos, negativo)
 * costaría la compra en el evento nuevo: `after − before − extrasBack − lo cobrado aparte +
 * returned` (`null` si no se puede calcular). `returned`: las diferencias ya devueltas en pases
 * anteriores que cuenta `diff` (parte de `refunded`, que también suma los reembolsos parciales
 * hechos en MP). `refund`: lo que devolvería «Devolver la diferencia» (0 si no hay nada que devolver;
 * nunca más que lo que queda, `paid − refunded`) y `refundVia` cómo (`mercadopago`: por la API;
 * `manual`: a mano; `null` sin nada que devolver). `refundPending`: lo ya devuelto por MP en un
 * pase que no salió (ya sumado en `refunded`; «Devolver» solo lo anota). `charge`: lo que pediría
 * «Cobrar la diferencia» (la diferencia si sale más caro, si no 0). Lo pagado aparte por la
 * diferencia de un pase anterior (`charged_amount`) está en `paid` y se resta de `diff`. `owed`:
 * lo que falta pagar de la diferencia de un pase anterior (cobro pendiente): la de este pase la
 * reemplaza, así que el pase anula ese cobro (decisión 0062). `capacity`: cuántas cuentan en el tipo (y el
 * tramo) del evento nuevo y su cupo (`null` sin cupo). `limits`: lo que se pasaría (vacío si nada).
 * @typedef {{ from: MoveSide, to: MoveSide, quantity: number, paid: number, refunded: number,
 *   method: string, before: number, after: number | null, diff: number | null,
 *   returned: number, extras: MoveExtra[], extrasBack: number, refund: number,
 *   refundPending: number, charge: number, owed: number, refundVia: 'mercadopago' | 'manual' | null,
 *   capacity: { taken: number, capacity: number | null,
 *     tier: { name: string, taken: number, quantity: number | null } | null },
 *   limits: ExceededLimit[] }} MovePlan
 */

/**
 * @typedef {{ ok: false, status: number, message: string }} MoveRefusal
 */

/**
 * Los eventos con entradas a los que se puede pasar una compra (todos, sin límite de fecha;
 * gorrite): primero los próximos (del más cercano al más lejano), después los que ya pasaron (del
 * más nuevo al más viejo). Sin el evento de la compra.
 *
 * @param {{ except?: string, now?: number }} [input]
 */
export async function moveTargets({ except = '', now = Date.now() } = {}) {
	const list = (await listTicketedEvents({ now }))
		.filter((e) => e.slug !== except)
		.map(({ slug, config }) => {
			const end = Date.parse(String(config.end ?? config.start ?? ''));
			return {
				slug,
				title: config.title || slug,
				start: String(config.start ?? ''),
				cancelled: config.status === 'cancelado',
				past: Number.isFinite(end) && end < now,
				types: config.types.map((t) => ({
					id: t.id,
					name: t.name,
					price: t.gorra ? null : t.price,
					tiers: (t.tiers ?? []).map((x) => ({ id: x.id, name: x.name, price: x.price }))
				}))
			};
		});
	const upcoming = list.filter((e) => !e.past).sort((a, b) => a.start.localeCompare(b.start));
	const past = list.filter((e) => e.past).sort((a, b) => b.start.localeCompare(a.start));
	return [...upcoming, ...past];
}

/**
 * Lee del formulario adónde pasar la compra.
 * @param {FormData} form
 * @returns {MoveSpot}
 */
export function readMoveTarget(form) {
	/** @param {string} k */
	const get = (k) => String(form.get(k) ?? '').slice(0, 200);
	return { slug: get('to'), type: get('type'), tier: get('tier') };
}

/**
 * Lee del formulario qué hacer con la diferencia (`difference`): `refund` o, si no, `none`.
 * @param {FormData} form
 * @returns {MoveDifference}
 */
export function readMoveDifference(form) {
	const v = form.get('difference');
	return v === 'refund' || v === 'charge' ? v : 'none';
}

/**
 * ¿Están cerradas las cuentas (Gastos y reparto) de estos eventos? Los títulos de las cerradas.
 * @param {D1Database} db
 * @param {string[]} slugs
 */
async function closedAccounts(db, slugs) {
	const { results } = await db
		.prepare(
			`SELECT event_slug, event_title FROM event_account_closings WHERE event_slug IN (?1, ?2)`
		)
		.bind(slugs[0], slugs[1] ?? slugs[0])
		.all();
	return results.map((r) => ({ slug: String(r.event_slug), title: String(r.event_title ?? '') }));
}

/**
 * Lo que pasaría al pasar la compra a `to`, o por qué no se puede. No cambia nada.
 *
 * @param {D1Database} db
 * @param {{ order: Order, to: MoveSpot, now?: number }} input
 * @returns {Promise<{ ok: true, plan: MovePlan } | MoveRefusal>}
 */
export async function movePlan(db, { order, to, now = Date.now() }) {
	const ref = orderReference(order.id);
	if (order.status !== 'approved') {
		return {
			ok: false,
			status: 409,
			message: `${ref} no está aprobada: solo se puede pasar a otro evento una compra aprobada.`
		};
	}
	if (!to.slug || to.slug === order.event_slug) {
		return { ok: false, status: 400, message: 'Elegí otro evento.' };
	}
	const [fromConfig, toConfig] = await Promise.all([
		getEventTickets(order.event_slug),
		getEventTickets(to.slug)
	]);
	if (!toConfig) return { ok: false, status: 404, message: 'Ese evento no vende entradas.' };
	const type = toConfig.types.find((t) => t.id === to.type);
	if (!type) return { ok: false, status: 400, message: 'Elegí un tipo de entrada de ese evento.' };
	const tiers = type.tiers ?? [];
	const tier = tiers.find((t) => t.id === to.tier) ?? null;
	if (tiers.length ? !tier : to.tier) {
		return { ok: false, status: 400, message: 'Elegí un tramo de ese tipo de entrada.' };
	}
	const closed = await closedAccounts(db, [order.event_slug, to.slug]);
	if (closed.length) {
		const titles = closed.map((c) =>
			c.slug === to.slug ? toConfig.title || c.slug : fromConfig?.title || c.title || c.slug
		);
		return {
			ok: false,
			status: 409,
			message: `La cuenta de ${titles.map((t) => `«${t}»`).join(' y de ')} ya está cerrada en Gastos y reparto: reabrila antes de pasar la compra.`
		};
	}
	const fromType = fromConfig?.types.find((t) => t.id === order.ticket_type);
	const fromTier = fromType?.tiers?.find((t) => t.id === order.ticket_tier) ?? null;
	const effective = withTier(type, tier);
	const quantity = order.quantity;
	const [taken, inTier] = await Promise.all([
		takenPlaces(db, { eventSlug: to.slug, typeId: type.id, now }),
		tier ? tierTaken(db, { eventSlug: to.slug, typeId: type.id, tierId: tier.id, now }) : 0
	]);
	const limits = /** @type {ExceededLimit[]} */ (
		[
			capacityLimit(type, taken, quantity),
			tier ? tierLimit(type, tier, inTier, quantity) : null,
			cancelledLimit(toConfig)
		].filter(Boolean)
	);
	const unit = type.gorra ? null : effective.price;
	const before = order.unit_price * quantity;
	const after = unit === null ? null : unit * quantity;
	const extras = await moveExtras(db, { order, to: to.slug, config: toConfig.extras ?? [], now });
	const extrasBack = extras
		.filter((e) => !e.travels)
		.reduce((s, e) => s + (e.quantity - e.delivered) * e.unit, 0);
	// Lo que de verdad se pagó por las entradas: sin el recargo (de MP) ni el aporte (es del Fondo).
	// Con un código o el descuento del Fondo puede ser menos que la diferencia de lista: la parte de
	// las entradas nunca devuelve más que eso (ni el aporte al Fondo, ni el recargo).
	const ticketsPaid = Math.max(
		0,
		Number(order.total) -
			Number(order.surcharge_amount ?? 0) -
			Number(order.fondo_contribution ?? 0)
	);
	// `before` es el precio de lista con el que se compró (no cambia al pasarla). Lo pagado aparte
	// por la diferencia de un pase anterior (`charged_amount`) ya cubre parte de `after`; una
	// diferencia de un pase anterior sin pagar (`owed`) queda reemplazada por la de este pase: se
	// anula y no cuenta.
	const charged = Math.max(0, Number(order.charged_amount ?? 0));
	const owed = Number((await db.prepare(`SELECT ${OWED_SQL} AS n`).bind(order.id).first())?.n ?? 0);
	// Lo ya devuelto en pases anteriores vuelve a faltar: pasarla otra vez no lo devuelve de nuevo y,
	// si vuelve a uno más caro, se puede cobrar. Solo lo de los pases (del historial), nunca
	// `refunded_amount`: ahí también van los reembolsos parciales hechos a mano en MP.
	const refunds = await moveRefunds(db, order.id);
	// Una diferencia ya devuelta por MP en un pase que no salió (misma clave): ya está en `refunded`
	// y «Devolver» solo la anota en este pase. Si este pase no sale más barato, cuenta en `diff`.
	const pending = refunds.get(await refundKeyFor(db, order.id));
	const refundPending = pending?.amount ?? 0;
	const earlier = [...refunds.values()].reduce((s, r) => s + r.amount, 0) - refundPending;
	const base =
		after === null ? null : Math.max(after - before, -ticketsPaid) - extrasBack - charged + earlier;
	const returned = earlier + (base !== null && base >= 0 ? refundPending : 0);
	const diff = base === null ? null : base + returned - earlier;
	// Lo pagado, con lo pagado aparte por la diferencia de un pase anterior.
	const paid = orderPaid(order) + charged;
	const refunded = Number(order.refunded_amount ?? 0);
	// Nunca más de lo que se puede anotar: `refunded_amount` tiene tope en `total` (como el aviso de
	// MP, `recordPaymentAmounts`), así no sale plata que las cuentas no ven.
	const refund =
		diff !== null && diff < 0
			? Math.max(0, Math.min(-diff, Number(order.total) - refunded + refundPending))
			: 0;
	return {
		ok: true,
		plan: {
			from: {
				slug: order.event_slug,
				title: fromConfig?.title || order.event_slug,
				typeId: order.ticket_type,
				typeName: fromType?.name ?? order.ticket_type,
				tierId: order.ticket_tier ?? '',
				tierName: fromTier?.name ?? order.ticket_tier ?? '',
				unit: order.unit_price
			},
			to: {
				slug: to.slug,
				title: toConfig.title || to.slug,
				typeId: type.id,
				typeName: type.name,
				tierId: tier?.id ?? '',
				tierName: tier?.name ?? '',
				unit
			},
			quantity,
			paid,
			refunded,
			method: order.payment_method,
			before,
			after,
			diff,
			returned,
			extras,
			extrasBack,
			refund,
			refundPending,
			charge: diff !== null && diff > 0 ? diff : 0,
			owed,
			refundVia: !refund
				? null
				: (pending?.via ??
					(order.payment_method === 'mercadopago' && order.mp_payment_id
						? 'mercadopago'
						: 'manual')),
			capacity: {
				taken,
				capacity: type.capacity ?? null,
				tier: tier ? { name: tier.name, taken: inTier, quantity: tier.quantity } : null
			},
			limits
		}
	};
}

/**
 * Los extras de la compra y si pasan al evento `to`: pasan si ese evento tiene un extra con el
 * mismo id y le alcanza el tope (aprobadas + reservas vigentes, como al comprar). Los que ya son de
 * `to` (al deshacer, los que se habían quedado) cuentan como que pasan: no se tocan.
 *
 * @param {D1Database} db
 * @param {{ order: Order, to: string, config: import('$lib/utils/extras.js').Extra[], now: number }} input
 * @returns {Promise<MoveExtra[]>}
 */
async function moveExtras(db, { order, to, config, now }) {
	const { results } = await db
		.prepare(
			`SELECT extra_id, name, unit_price, quantity, delivered, event_slug FROM order_extras
			WHERE order_id = ?1 ORDER BY rowid`
		)
		.bind(order.id)
		.all();
	if (!results.length) return [];
	const taken = config.some((e) => e.capacity !== null)
		? await extrasTaken(db, to, now)
		: new Map();
	return results.map((r) => {
		const id = String(r.extra_id);
		const quantity = Number(r.quantity);
		const there = config.find((e) => e.id === id);
		const fits =
			!!there && (there.capacity === null || (taken.get(id) ?? 0) + quantity <= there.capacity);
		return {
			id,
			name: String(r.name),
			unit: Number(r.unit_price),
			quantity,
			delivered: Number(r.delivered),
			travels: String(r.event_slug) === to || fits
		};
	});
}

/**
 * La confirmación para la página: el plan con el texto de cada límite y la clave para pasarlos
 * (`key`, vacía si no hay ninguno).
 * @param {MovePlan} plan
 */
export function movePreview(plan) {
	const check = checkOverride(plan.limits, '');
	return {
		...plan,
		limits: plan.limits.map((l) => ({ ...l, message: limitMessage(l) })),
		key: check.ok ? '' : check.needsConfirmation.key
	};
}

/** «General · Preventa 1». @param {{ typeName: string, tierName: string }} side */
const typeLabel = (side) => (side.tierName ? `${side.typeName} · ${side.tierName}` : side.typeName);

/** Cómo se lee un ingreso en el historial. @param {number} at @param {string} by */
const checkinText = (at, by) => `${shortTime(at)} · ${by}`;

/**
 * Pasa la compra a `to`: controla todo de nuevo (`movePlan`), pide confirmar si pasa un límite y,
 * si `override` es la clave de exactamente esos límites, la pasa en una sola tanda (la orden, sus
 * entradas, los ingresos, los recordatorios, el historial). Si algo cambió en el medio (otra
 * compra ocupó el lugar, otre admin la pasó), no cambia nada.
 *
 * `restore` (solo al deshacer un pase): los códigos y los ingresos que tenía en este evento.
 *
 * `difference: 'refund'` («Devolver la diferencia», solo si `plan.refund > 0`): con Mercado Pago,
 * primero el reembolso parcial por la API (clave de idempotencia {@link refundKeyFor}: la misma
 * hasta que el pase sale, así reintentar no devuelve dos veces); si MP no acepta, no cambia nada.
 * Después, la tanda de siempre, que además suma la diferencia a `refunded_amount`. Si la tanda no
 * pasa (algo cambió en el medio) con la plata ya devuelta, se anota igual en la orden y en su
 * historial ({@link REFUND_ONLY_KEY}) y se avisa: la compra queda donde estaba. A mano
 * (transferencia, efectivo, otro), solo se anota en la misma tanda.
 *
 * @param {D1Database} db
 * @param {{ order: Order, to: MoveSpot, by: string, override?: string, now?: number,
 *   undoes?: number | null, restore?: MoveRecord | null, difference?: MoveDifference,
 *   gateway?: () => Promise<import('$lib/server/tickets/index.js').Gateway | null> }} input
 * @returns {Promise<{ ok: true, order: Order, plan: MovePlan, editId: number, changes: Change[],
 *     limits: ExceededLimit[], cleared: number, refunded: MoveRefund | null,
 *     charge: { id: string, amount: number } | null }
 *   | { ok: false, status: 409, message: string, needsConfirmation: import('$lib/server/tickets/overrides.js').NeedsConfirmation, plan: MovePlan }
 *   | (MoveRefusal & { refundedOnly?: MoveRefund })>}
 */
export async function moveOrder(
	db,
	{
		order,
		to,
		by,
		override = '',
		now = Date.now(),
		undoes = null,
		restore = null,
		difference = 'none',
		gateway
	}
) {
	const ref = orderReference(order.id);
	const planned = await movePlan(db, { order, to, now });
	if (!planned.ok) return planned;
	const { plan } = planned;
	const check = checkOverride(plan.limits, override);
	if (!check.ok) {
		return {
			ok: false,
			status: 409,
			message: `Para pasar ${ref} hay que pasar un límite: confirmalo.`,
			needsConfirmation: check.needsConfirmation,
			plan
		};
	}
	/** @type {{ id: string, amount: number } | null} */
	let charge = null;
	if (difference === 'charge') {
		if (undoes !== null || !plan.charge) {
			return { ok: false, status: 400, message: 'No hay diferencia para cobrar: revisá de nuevo.' };
		}
		if (!order.buyer_email) {
			return {
				ok: false,
				status: 409,
				message: `${ref} no tiene mail: no hay a quién mandarle el link de pago.`
			};
		}
		charge = { id: crypto.randomUUID(), amount: plan.charge };
	}
	/** @type {MoveRefund | null} */
	let refunded = null;
	if (difference === 'refund') {
		const key = undoes === null ? await refundKeyFor(db, order.id) : '';
		const before = key ? ((await moveRefunds(db, order.id)).get(key) ?? null) : null;
		const amount = plan.refund;
		if (!key || !amount || !plan.refundVia) {
			return {
				ok: false,
				status: 400,
				message: 'No hay diferencia para devolver: revisá de nuevo.'
			};
		}
		if (before && before.amount !== amount) {
			return {
				ok: false,
				status: 409,
				message: `Ya se devolvieron ${formatARS(before.amount)} de ${ref} en un pase que no salió: pasala a un evento con esa misma diferencia o sin devolver nada.`
			};
		}
		const via = plan.refundVia;
		refunded = { amount, key, via, method: order.payment_method };
		if (via === 'mercadopago' && !before) {
			const done = await refundAtMp({ order, amount, key, gateway });
			if (!done.ok) return { ok: false, status: 502, message: done.message };
		}
		// Si ya estaba anotado (un pase anterior que no salió), la plata no se vuelve a sumar.
		if (before) refunded = { ...refunded, recorded: true };
	}
	// Pasar el cupo solo si lo confirmado incluía un límite de lugar (confirmar «evento cancelado»
	// no saltea el control del cupo).
	const placeOverride =
		check.override && check.limits.some((l) => l.kind === 'capacity' || l.kind === 'tier');
	const tickets = await getOrderTickets(db, order.id);
	const [{ results: partRows }, { results: codeRows }] = await Promise.all([
		db
			.prepare(
				`SELECT p.ticket_id, p.part_slug, p.checked_in_at, p.checked_in_by
				FROM ticket_part_checkins p JOIN tickets t ON t.id = p.ticket_id
				WHERE t.order_id = ?1 ORDER BY p.part_slug`
			)
			.bind(order.id)
			.all(),
		db
			.prepare('SELECT code FROM tickets WHERE event_slug = ?1 AND code IS NOT NULL')
			.bind(to.slug)
			.all()
	]);
	const used = new Set(codeRows.map((r) => String(r.code)));
	/** @param {string | null} wanted */
	const freeCode = (wanted) => {
		if (wanted && !used.has(wanted)) return wanted;
		for (let i = 0; i < 20; i++) {
			const c = newTicketCode();
			if (!used.has(c)) return c;
		}
		return null;
	};
	/** @type {MoveRecord} */
	const record = {
		from: { slug: order.event_slug, type: order.ticket_type, tier: order.ticket_tier ?? '' },
		to: { slug: to.slug, type: to.type, tier: to.tier },
		codes: {},
		checkins: [],
		parts: [],
		versions: {}
	};
	const back = restore && restore.from.slug === to.slug ? restore : null;
	/** ¿La entrada sigue en manos de quien la tenía cuando se pasó la compra? */
	const sameHolder = (/** @type {{ id: string, link_version?: number }} */ t) =>
		Number(t.link_version ?? 0) === Number(back?.versions?.[t.id] ?? 0);
	/** @type {Change[]} */
	const changes = [
		{ key: MOVE_KEY, label: 'Evento', before: plan.from.title, after: plan.to.title },
		{ key: 'move.type', label: 'Entrada', before: typeLabel(plan.from), after: typeLabel(plan.to) }
	];
	// Los extras que pasan (los que ya eran del evento nuevo no cambian) y los que se quedan.
	const travel = plan.extras.filter((e) => e.travels).map((e) => e.id);
	for (const e of plan.extras) {
		const pending = e.quantity - e.delivered;
		changes.push({
			key: `move.extra.${e.id}`,
			label: `Extra «${e.name}» (${e.quantity}${e.delivered ? `, ${e.delivered} entregado${e.delivered === 1 ? '' : 's'}` : ''})`,
			before: plan.from.title,
			after: e.travels
				? plan.to.title
				: `se queda en «${plan.from.title}»${pending ? ` (${pending} sin entregar: ${formatARS(pending * e.unit)})` : ''}`
		});
	}
	if (refunded) changes.push(refundChange(refunded, REFUND_KEY));
	if (plan.owed > 0) {
		changes.push({
			key: CHARGE_CANCEL_KEY,
			label: 'Diferencia a cobrar anulada',
			before: `${formatARS(plan.owed)} sin pagar`,
			after: 'la reemplaza la de este pase'
		});
	}
	if (charge) {
		changes.push({
			key: CHARGE_KEY,
			label: 'Diferencia a cobrar',
			before: '',
			after: `${formatARS(charge.amount)} (link de pago de Mercado Pago)`
		});
	}
	const updates = tickets.map((t, i) => {
		const n = i + 1;
		record.codes[t.id] = t.code ?? null;
		/** @type {Record<string, number>} */ (record.versions)[t.id] = Number(t.link_version ?? 0);
		const code = freeCode(back && sameHolder(t) ? (back.codes[t.id] ?? t.code) : t.code);
		if (code) used.add(code);
		if (code !== (t.code ?? null)) {
			changes.push({
				key: `move.code.${n}`,
				label: `Código de la entrada ${n}`,
				before: t.code ?? '',
				after: code ?? ''
			});
		}
		if (t.checked_in_at) {
			const at = Number(t.checked_in_at);
			const who = String(t.checked_in_by ?? '');
			record.checkins.push({ ticket: t.id, at, by: who });
			changes.push({
				key: `move.checkin.${n}`,
				label: `Ingreso de la entrada ${n} (${plan.from.title})`,
				before: checkinText(at, who),
				after: ''
			});
		}
		const again =
			back && sameHolder(t) ? (back.checkins.find((c) => c.ticket === t.id) ?? null) : null;
		if (again) {
			changes.push({
				key: `move.checkin_back.${n}`,
				label: `Ingreso de la entrada ${n} (${plan.to.title})`,
				before: '',
				after: checkinText(again.at, again.by)
			});
		}
		return db
			.prepare(
				`UPDATE tickets SET event_slug = ?2, ticket_type = ?4, code = ?5, checked_in_at = ?6,
					checked_in_by = ?7
				WHERE id = ?8 AND order_id = ?1 AND event_slug = ?9 AND ${MOVED_SQL}`
			)
			.bind(
				order.id,
				to.slug,
				now,
				to.type,
				code,
				again?.at ?? null,
				again?.by ?? null,
				t.id,
				order.event_slug
			);
	});
	for (const p of partRows) {
		const n = tickets.findIndex((t) => t.id === p.ticket_id) + 1;
		const at = Number(p.checked_in_at);
		const who = String(p.checked_in_by ?? '');
		record.parts.push({ ticket: String(p.ticket_id), part: String(p.part_slug), at, by: who });
		changes.push({
			key: `move.part.${n}.${p.part_slug}`,
			label: `Ingreso de la entrada ${n} a ${p.part_slug}`,
			before: checkinText(at, who),
			after: ''
		});
	}
	const partsBack = (back?.parts ?? []).filter((p) =>
		tickets.some((t) => t.id === p.ticket && sameHolder(t))
	);
	for (const p of partsBack) {
		const n = tickets.findIndex((t) => t.id === p.ticket) + 1;
		changes.push({
			key: `move.part_back.${n}.${p.part}`,
			label: `Ingreso de la entrada ${n} a ${p.part}`,
			before: '',
			after: checkinText(p.at, p.by)
		});
	}
	// Lo que hace falta para volver, en el primer cambio (el historial no lo muestra).
	const stored = [
		{ ...changes[0], move: record },
		...changes
			.slice(1)
			.map((c) =>
				c.key === REFUND_KEY && refunded
					? { ...c, refund: refunded }
					: c.key === CHARGE_KEY && charge
						? { ...c, charge }
						: c.key === CHARGE_CANCEL_KEY
							? { ...c, charge: { amount: plan.owed } }
							: c
			)
	];
	const addRefund = refunded && !refunded.recorded ? refunded.amount : 0;
	const deliveredNow = plan.extras.reduce((s, e) => s + e.delivered, 0);
	/** @type {import('@cloudflare/workers-types').D1PreparedStatement[]} */
	const statements = [
		db
			.prepare(
				`UPDATE orders SET event_slug = ?2, ticket_type = ?3, ticket_tier = ?4, updated_at = ?5,
					refunded_amount = CASE WHEN ?12 > 0 THEN MIN(?13 + ?12, total) ELSE refunded_amount END
				WHERE id = ?1 AND status = 'approved' AND event_slug = ?6 AND ticket_type = ?7
					AND ticket_tier IS ?8
					AND COALESCE(refunded_amount, 0) IN (?13, MIN(?13 + ?12, total))
					AND (SELECT COALESCE(SUM(delivered), 0) FROM order_extras WHERE order_id = ?1) = ?14
					AND (SELECT COUNT(*) FROM order_extras WHERE order_id = ?1) = ?15
					AND ${OWED_SQL} = ?16
					AND NOT EXISTS (SELECT 1 FROM event_account_closings WHERE event_slug IN (?2, ?6))
					AND (?9 = 1 OR (
						(?10 IS NULL OR (
							SELECT COALESCE(SUM(o2.quantity), 0) FROM orders o2
							WHERE o2.event_slug = ?2 AND o2.ticket_type = ?3 AND o2.id != ?1
								AND (o2.status = 'approved' OR (o2.status IN ${HOLDING} AND o2.expires_at > ?5))
						) + orders.quantity <= ?10)
						AND (?11 IS NULL OR (
							SELECT COALESCE(SUM(o3.quantity), 0) FROM orders o3
							WHERE o3.event_slug = ?2 AND o3.ticket_type = ?3 AND o3.ticket_tier = ?4
								AND o3.id != ?1
								AND (o3.status = 'approved' OR (o3.status IN ${HOLDING} AND o3.expires_at > ?5))
						) + orders.quantity <= ?11)
					))`
			)
			.bind(
				order.id,
				to.slug,
				to.type,
				to.tier || null,
				now,
				order.event_slug,
				order.ticket_type,
				order.ticket_tier ?? null,
				placeOverride ? 1 : 0,
				plan.capacity.capacity,
				plan.capacity.tier?.quantity ?? null,
				addRefund,
				// Lo que se vio al revisar: si cambió (otro reembolso, una entrega), no se pasa. Con lo
				// devuelto ya sumado también vale: el aviso de MP del reembolso parcial
				// (`recordPaymentAmounts`) puede llegar antes que esta tanda y anota el total de MP. Por
				// eso `refunded_amount` queda en lo visto + la diferencia (no se suma dos veces).
				plan.refunded,
				deliveredNow,
				plan.extras.length,
				// Si mientras tanto se pagó (o se anuló) una diferencia pendiente, no se pasa.
				plan.owed
			),
		...updates,
		db
			.prepare(
				`UPDATE order_extras SET event_slug = ?2, updated_at = ?3
				WHERE order_id = ?1 AND event_slug != ?2 AND extra_id IN (SELECT value FROM json_each(?4))
					AND ${MOVED_SQL}`
			)
			.bind(order.id, to.slug, now, JSON.stringify(travel)),
		db
			.prepare(
				`DELETE FROM ticket_part_checkins
				WHERE ticket_id IN (SELECT id FROM tickets WHERE order_id = ?1) AND ${MOVED_SQL}`
			)
			.bind(order.id, to.slug, now),
		...partsBack.map((p) =>
			db
				.prepare(
					`INSERT OR IGNORE INTO ticket_part_checkins (ticket_id, part_slug, checked_in_at,
						checked_in_by)
					SELECT ?4, ?5, ?6, ?7 WHERE ${MOVED_SQL}`
				)
				.bind(order.id, to.slug, now, p.ticket, p.part, p.at, p.by)
		),
		db
			.prepare(`DELETE FROM reminder_sends WHERE order_id = ?1 AND ${MOVED_SQL}`)
			.bind(order.id, to.slug, now),
		db
			.prepare(`DELETE FROM date_change_sends WHERE order_id = ?1 AND ${MOVED_SQL}`)
			.bind(order.id, to.slug, now),
		// La diferencia pendiente de un pase anterior ya entró en la de este: se anula.
		...(plan.owed > 0
			? [
					db
						.prepare(
							`UPDATE order_charges SET status = 'cancelled', pay_url = NULL, updated_at = ?3
							WHERE order_id = ?1 AND status IN ('pending', 'rejected') AND ${MOVED_SQL}`
						)
						.bind(order.id, to.slug, now)
				]
			: []),
		...(charge
			? [
					chargeStatement(db, {
						id: charge.id,
						orderId: order.id,
						slug: to.slug,
						amount: charge.amount,
						by,
						now,
						when: MOVED_SQL
					})
				]
			: []),
		// El historial de la compra la sigue al evento nuevo (Órdenes lo lee por evento).
		db
			.prepare(`UPDATE order_edits SET event_slug = ?2 WHERE order_id = ?1 AND ${MOVED_SQL}`)
			.bind(order.id, to.slug, now),
		db
			.prepare(
				`INSERT INTO order_edits (order_id, event_slug, at, by, changes, undoes)
				SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE ${MOVED_SQL} RETURNING id`
			)
			.bind(order.id, to.slug, now, by, JSON.stringify(stored), undoes)
	];
	/** @type {import('@cloudflare/workers-types').D1Result[]} */
	let results;
	try {
		results = await db.batch(statements);
	} catch (error) {
		const text = String(error);
		if (/order_edits_undoes|undoes/i.test(text) && undoes !== null) {
			return { ok: false, status: 409, message: 'Ese cambio ya se deshizo.' };
		}
		if (/UNIQUE/i.test(text)) {
			return {
				ok: false,
				status: 409,
				message: 'Otra entrada tomó el mismo código a la vez: probá de nuevo.'
			};
		}
		throw error;
	}
	const fresh = /** @type {Order | null} */ (
		await db.prepare('SELECT * FROM orders WHERE id = ?1').bind(order.id).first()
	);
	if (results[0].meta.changes !== 1 || !fresh) {
		// La plata ya salió por MP y el pase no: se anota igual (una sola vez), así no se devuelve
		// de nuevo y la orden muestra lo devuelto.
		const only =
			refunded && refunded.via === 'mercadopago' && !refunded.recorded
				? await recordRefundOnly(db, { order, refunded, base: plan.refunded, by, now })
				: null;
		const money = only
			? ` Ojo: la diferencia (${formatARS(only.amount)}) ya se devolvió por Mercado Pago y quedó anotada en la compra.`
			: '';
		if (fresh?.event_slug === to.slug) {
			return {
				ok: false,
				status: 409,
				message: `${ref} ya está en «${plan.to.title}».${money}`,
				...(only ? { refundedOnly: only } : {})
			};
		}
		return {
			ok: false,
			status: 409,
			message: `Algo cambió mientras tanto (el cupo, el estado, la cuenta, un reembolso o un extra entregado): revisá de nuevo antes de pasar ${ref}.${money}`,
			...(only ? { refundedOnly: only } : {})
		};
	}
	const editId = Number(/** @type {any} */ (results.at(-1))?.results?.[0]?.id ?? 0);
	if (charge && editId) {
		await db
			.prepare('UPDATE order_charges SET edit_id = ?2 WHERE id = ?1')
			.bind(charge.id, editId)
			.run();
	}
	return {
		ok: true,
		order: fresh,
		plan,
		editId,
		changes,
		limits: check.limits,
		cleared: record.checkins.length + record.parts.length,
		refunded,
		charge
	};
}

/**
 * Una diferencia devuelta: `amount` (pesos), `key` (la clave de idempotencia del reembolso de MP,
 * que también marca la fila del historial), `via` (`mercadopago` o `manual`), `method` (el medio de
 * pago de la orden). `recorded`: ya estaba anotada de un pase anterior que no salió.
 * @typedef {{ amount: number, key: string, via: 'mercadopago' | 'manual', method: string,
 *   recorded?: boolean }} MoveRefund
 */

/** Cómo se lee el medio de pago en el historial. @type {Record<string, string>} */
const METHOD_TEXT = {
	transferencia: 'transferencia',
	efectivo: 'efectivo',
	paypal: 'PayPal',
	otro: 'otro medio',
	gratis: 'sin cargo'
};

/**
 * El cambio «Diferencia devuelta» del historial.
 * @param {MoveRefund} r
 * @param {string} key
 * @returns {Change}
 */
function refundChange(r, key) {
	return {
		key,
		// A mano, el panel solo lo anota: se debe hasta que le admin lo devuelve, y así lo dice.
		label:
			key !== REFUND_KEY
				? 'Diferencia devuelta (el pase no salió)'
				: r.via === 'mercadopago'
					? 'Diferencia devuelta'
					: 'Diferencia para devolver a mano',
		before: '',
		after:
			r.via === 'mercadopago'
				? `${formatARS(r.amount)} por Mercado Pago`
				: `${formatARS(r.amount)} (${METHOD_TEXT[r.method] ?? r.method})`
	};
}

/**
 * La clave de idempotencia del reembolso de la diferencia: la orden y cuántos pases tuvo. Es la
 * misma mientras el pase no salga (reintentar con MP da el mismo reembolso) y cambia después.
 * @param {D1Database} db
 * @param {string} orderId
 */
export async function refundKeyFor(db, orderId) {
	const row = await db
		.prepare(
			`SELECT COUNT(*) AS n FROM order_edits
			WHERE order_id = ?1 AND json_extract(changes, '$[0].key') = ?2`
		)
		.bind(orderId, MOVE_KEY)
		.first();
	return `move-diff-${orderId}-${Number(row?.n ?? 0)}`;
}

/**
 * Las diferencias devueltas (o anotadas para devolver a mano) en los pases de una orden, por clave:
 * las de los pases que salieron ({@link REFUND_KEY}) y las de los que no ({@link REFUND_ONLY_KEY}).
 * Un pase reintentado deja las dos filas con la misma clave: es la misma plata y cuenta una vez.
 * @param {D1Database} db
 * @param {string} orderId
 * @returns {Promise<Map<string, MoveRefund>>}
 */
async function moveRefunds(db, orderId) {
	const { results } = await db
		.prepare(
			`SELECT json_extract(j.value, '$.refund') AS refund
			FROM order_edits e, json_each(e.changes) j
			WHERE e.order_id = ?1 AND json_extract(j.value, '$.key') IN (?2, ?3)`
		)
		.bind(orderId, REFUND_KEY, REFUND_ONLY_KEY)
		.all();
	return new Map(
		results.map((row) => {
			const r = JSON.parse(String(row.refund));
			return [String(r.key), { ...r, amount: Number(r.amount) }];
		})
	);
}

/**
 * Anota en la orden una diferencia devuelta por MP cuyo pase no salió: suma a `refunded_amount` y
 * deja una fila en el historial, en una tanda y una sola vez por clave (si el pase de otre admin
 * con la misma clave salió, ya está anotada ahí y no se hace nada). `null` si no anotó nada.
 * @param {D1Database} db
 * `base`: lo devuelto que se vio al revisar. Queda `base + amount` (o lo que ya hubiera, si es más):
 * el aviso de MP del reembolso parcial puede haberlo anotado antes, y no se suma dos veces.
 * @param {{ order: Order, refunded: MoveRefund, base: number, by: string, now: number }} input
 * @returns {Promise<MoveRefund | null>}
 */
async function recordRefundOnly(db, { order, refunded, base, by, now }) {
	const change = { ...refundChange(refunded, REFUND_ONLY_KEY), refund: refunded };
	const fresh = /** @type {Order | null} */ (
		await db.prepare('SELECT * FROM orders WHERE id = ?1').bind(order.id).first()
	);
	if (!fresh) return null;
	// Las filas del historial de la orden con esta clave (la del pase que salió o la de acá).
	const WITH_KEY = `(SELECT COUNT(*) FROM order_edits e, json_each(e.changes) j
		WHERE e.order_id = ?1 AND json_extract(j.value, '$.refund.key') = ?2)`;
	try {
		const results = await db.batch([
			db
				.prepare(
					`INSERT INTO order_edits (order_id, event_slug, at, by, changes)
					SELECT ?1, ?3, ?4, ?5, ?6 WHERE ${WITH_KEY} = 0`
				)
				.bind(order.id, refunded.key, fresh.event_slug, now, by, JSON.stringify([change])),
			db
				.prepare(
					`UPDATE orders SET refunded_amount = MAX(COALESCE(refunded_amount, 0), MIN(?7 + ?3, total))
					WHERE id = ?1 AND ${WITH_KEY} = 1 AND EXISTS (SELECT 1 FROM order_edits
						WHERE order_id = ?1 AND at = ?4 AND by = ?5
							AND json_extract(changes, '$[0].key') = ?6
							AND json_extract(changes, '$[0].refund.key') = ?2)`
				)
				.bind(order.id, refunded.key, refunded.amount, now, by, REFUND_ONLY_KEY, base)
		]);
		return results[0].meta.changes === 1 ? refunded : null;
	} catch (error) {
		console.error(
			`[tickets] se devolvió la diferencia de ${order.id} por MP pero no se pudo anotar:`,
			error
		);
		return null;
	}
}

/**
 * El reembolso parcial de la diferencia por Mercado Pago, con la clave de idempotencia. Si MP da
 * error, le pregunta por el pago: si lo reembolsado ya incluye este monto (el pedido salió aunque
 * la respuesta no llegó), cuenta como hecho.
 *
 * @param {{ order: Order, amount: number, key: string,
 *   gateway?: () => Promise<import('$lib/server/tickets/index.js').Gateway | null> }} input
 * @returns {Promise<{ ok: true } | { ok: false, message: string }>}
 */
async function refundAtMp({ order, amount, key, gateway }) {
	const ref = orderReference(order.id);
	const gw = gateway ? await gateway() : null;
	if (!gw || !order.mp_payment_id) {
		return {
			ok: false,
			message: `Mercado Pago no está disponible (o ${ref} no tiene pago): no se cambió nada.`
		};
	}
	const id = String(order.mp_payment_id);
	/** @param {any} p */
	const refundedOf = (p) => Number(p?.transaction_amount_refunded ?? 0) || 0;
	let base = null;
	try {
		base = refundedOf(await gw.getPayment(id));
	} catch (error) {
		console.error(`[tickets] no se pudo consultar el pago de ${order.id} en MP:`, error);
	}
	try {
		await gw.refundPayment(id, key, amount);
		return { ok: true };
	} catch (error) {
		console.error(`[tickets] reembolso de la diferencia de ${order.id} rechazado por MP:`, error);
		if (base !== null) {
			const after = await gw.getPayment(id).catch(() => null);
			if (after && refundedOf(after) >= base + amount) return { ok: true };
		}
		return {
			ok: false,
			message: `Mercado Pago no aceptó devolver la diferencia (${formatARS(amount)}): no se cambió nada y la compra sigue en su evento. Antes de devolverla a mano, revisá el pago en Mercado Pago.`
		};
	}
}

/**
 * La condición que ata cada paso de la tanda al pase: la orden quedó en el evento nuevo (`?2`) en
 * este mismo momento (`?3`). Si el primer UPDATE no la pasó (sin cupo, ya pasada), nada más cambia.
 */
const MOVED_SQL = `EXISTS (SELECT 1 FROM orders WHERE id = ?1 AND event_slug = ?2 AND updated_at = ?3)`;

/**
 * Lo guardado de un pase en el historial (`move` del primer cambio), o `null` si la fila no es un
 * pase.
 * @param {unknown} json
 * @returns {MoveRecord | null}
 */
export function moveRecordOf(json) {
	let list;
	try {
		list = typeof json === 'string' ? JSON.parse(json) : json;
	} catch {
		return null;
	}
	const first = Array.isArray(list) ? list[0] : null;
	const m = first?.key === MOVE_KEY ? first.move : null;
	if (!m || typeof m !== 'object' || !m.from?.slug || !m.to?.slug) return null;
	/** @param {any} s @returns {MoveSpot} */
	const spot = (s) => ({
		slug: String(s.slug),
		type: String(s.type ?? ''),
		tier: String(s.tier ?? '')
	});
	return {
		from: spot(m.from),
		to: spot(m.to),
		codes: m.codes && typeof m.codes === 'object' ? m.codes : {},
		checkins: Array.isArray(m.checkins) ? m.checkins : [],
		parts: Array.isArray(m.parts) ? m.parts : [],
		versions: m.versions && typeof m.versions === 'object' ? m.versions : {}
	};
}

/**
 * La plata de una fila del historial (un pase con «Devolver la diferencia» o «Cobrar la
 * diferencia», un reembolso cuyo pase no salió, una diferencia cobrada), o `null`. Esas filas no se
 * deshacen. `charged`: es un cobro (no una devolución); `cancelled`: anuló una diferencia sin
 * pagar de un pase anterior.
 * @param {unknown} json
 * @returns {{ amount: number, charged: boolean, cancelled: boolean } | null}
 */
export function refundOf(json) {
	let list;
	try {
		list = typeof json === 'string' ? JSON.parse(json) : json;
	} catch {
		return null;
	}
	const c = Array.isArray(list) ? list.find((x) => MONEY_KEYS.includes(x?.key)) : null;
	if (!c) return null;
	const charged = c.key === CHARGE_KEY || c.key === CHARGE_PAID_KEY;
	const amount = Number(c.refund?.amount ?? c.charge?.amount ?? 0) || 0;
	return { amount, charged, cancelled: c.key === CHARGE_CANCEL_KEY };
}

/**
 * «Deshacer» un pase: lo vuelve al evento, tipo y tramo de antes con los mismos controles que
 * `moveOrder` (cupo, cuentas cerradas, extras) y le devuelve los ingresos y los códigos que tenía.
 * `null` si esa fila del historial no es un pase (quien llama sigue con `undoOrderEdit`).
 *
 * @param {D1Database} db
 * @param {{ order: Order, editId: number, by: string, override?: string, now?: number }} input
 * @returns {Promise<null | Awaited<ReturnType<typeof moveOrder>>>}
 */
export async function undoMove(db, { order, editId, by, override = '', now = Date.now() }) {
	if (!Number.isSafeInteger(editId)) return null;
	const row = await db
		.prepare(
			`SELECT e.changes, (SELECT 1 FROM order_edits u WHERE u.undoes = e.id) AS undone
			FROM order_edits e WHERE e.id = ?1 AND e.order_id = ?2 AND e.event_slug = ?3`
		)
		.bind(editId, order.id, order.event_slug)
		.first();
	const money = row ? refundOf(row.changes) : null;
	if (money) {
		return {
			ok: false,
			status: 409,
			message: money.cancelled
				? `Este cambio no se puede deshacer: anuló una diferencia sin pagar (${formatARS(money.amount)}). Si hace falta, pasala de nuevo con «Pasar a otro evento…».`
				: money.charged
					? `Este cambio no se puede deshacer: se cobra una diferencia (${formatARS(money.amount)}). Si hace falta, pasala de nuevo con «Pasar a otro evento…».`
					: `Este cambio no se puede deshacer: se devolvió plata (${formatARS(money.amount)}). Si hace falta, pasala de nuevo con «Pasar a otro evento…».`
		};
	}
	const record = row ? moveRecordOf(row.changes) : null;
	if (!row || !record) return null;
	if (row.undone) return { ok: false, status: 409, message: 'Ese cambio ya se deshizo.' };
	const here = record.to;
	if (
		order.event_slug !== here.slug ||
		order.ticket_type !== here.type ||
		(order.ticket_tier ?? '') !== here.tier
	) {
		return { ok: false, status: 409, message: 'Eso cambió después: deshacé primero lo más nuevo.' };
	}
	return moveOrder(db, {
		order,
		to: record.from,
		by,
		override,
		now,
		undoes: editId,
		restore: record
	});
}
