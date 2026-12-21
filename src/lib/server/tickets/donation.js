/**
 * «Donar al Fondo» (decisión 0071, docs/tickets.md «Donar una entrada al Fondo»): quien pagó y no
 * puede ir dona su compra al Fondo Kinky Vibe en vez de pedir la devolución. Desde el panel
 * (Ventas › Órdenes, «Donar al Fondo…», solo admins) o desde la página de la entrada («No puedo
 * ir: donala al Fondo», solo quien compró). El paso de la orden es `donateOrder` (orders.js); la
 * cuenta de la plata, $lib/utils/donation.js.
 *
 * Desde la página de la entrada ({@link buyerDonation}): la misma llave que muestra la entrada (el
 * link con el token), y solo si ninguna entrada de la compra se pasó a otra persona
 * (`holder_email`). Una compra de varias entradas pide además que este navegador sea el
 * de la compra (la cookie firmada de órdenes, `rememberedOrders`): el link de una sola entrada no
 * alcanza para anular las de les demás. Solo compras aprobadas y pagadas, de un evento que todavía
 * no empezó y sin ninguna entrada que ya haya ingresado.
 */
import { logAdminAction } from '$lib/server/admin/audit.js';
import { donationAmount } from '$lib/utils/donation.js';
import { orderLeftToRefund } from '$lib/utils/salesGoal.js';
import { orderReference } from '$lib/utils/tickets.js';
import { inBackground, sendDonationEmail, siteOrigin } from './index.js';
import { queueWaitlistAdvance } from './waitlistEngine.js';

/** @typedef {import('./orders.js').Order} Order */
/** @typedef {import('./orders.js').TicketWithOrder} TicketWithOrder */

/** Quién figura en Actividad cuando la dona quien compró (no hay admin). */
export const BUYER_ACTOR = 'quien compró';

/**
 * Si quien tiene esta entrada puede donar la compra al Fondo desde la página de la entrada:
 * `{ amount, quantity, needsCookie }` o `null`. `needsCookie`: la compra tiene varias entradas y
 * hay que mirar la cookie de órdenes (la página lo hace solo en ese caso).
 *
 * @param {TicketWithOrder} ticket la de `getTicketByToken`
 * @param {{ start?: string | null } | null | undefined} config la venta del evento
 * @param {number} [now]
 * @returns {{ amount: number, quantity: number, needsCookie: boolean } | null}
 */
export function buyerDonation(ticket, config, now = Date.now()) {
	if (ticket.order_status !== 'approved' || ticket.order_donated_at) return null;
	// Pasada a otra persona: es de quien la recibió. Con una sola pasada, quien compró tampoco dona
	// las demás: donar anula todas las de la compra.
	if (ticket.holder_email || Number(ticket.order_passed) > 0) return null;
	if (Number(ticket.order_checked_in) > 0) return null;
	const start = config?.start ? Date.parse(config.start) : NaN;
	if (!(start > now)) return null;
	const order = {
		total: ticket.order_total,
		extras_amount: ticket.order_extras_amount,
		refunded_amount: ticket.order_refunded_amount,
		payment_method: ticket.order_payment_method,
		mp_fee_amount: ticket.order_mp_fee_amount,
		surcharge_amount: ticket.order_surcharge_amount,
		charged_amount: ticket.order_charged_amount,
		charged_fee_amount: ticket.order_charged_fee_amount
	};
	// Solo compras pagadas: una sin cargo no tiene nada para donar.
	if (orderLeftToRefund(order) <= 0) return null;
	const quantity = Number(ticket.order_quantity) || 1;
	return { amount: donationAmount(order), quantity, needsCookie: quantity > 1 };
}

/**
 * Lo que sigue a una donación hecha (desde el panel o desde la entrada): queda en Actividad
 * (`order.donate`), le sale el mail a quien compró y la lista de espera pasa a la próxima persona
 * (se liberó el lugar). Cada paso por su lado: si falla uno, los otros siguen.
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   locals: App.Locals | { user: { login: string } },
 *   platform: Readonly<App.Platform> | undefined,
 *   url: URL,
 *   fetch: typeof fetch,
 *   order: Order
 * }} input `order`: ya donada; `locals`: le admin, o {@link BUYER_ACTOR} si la donó quien compró
 */
export async function afterDonation({ db, locals, platform, url, fetch, order }) {
	try {
		await logAdminAction(db, /** @type {App.Locals} */ (locals), {
			action: 'order.donate',
			targetType: 'order',
			targetId: order.id,
			summary: `Donó al Fondo ${orderReference(order.id)}`,
			detail: {
				event: order.event_slug,
				method: order.payment_method,
				total: order.total,
				donated: order.donated_amount
			}
		});
	} catch (error) {
		console.error(`[tickets] no se pudo anotar la donación de ${order.id}:`, error);
	}
	try {
		await inBackground(sendDonationEmail({ db, order, fetch }), platform);
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el aviso de la donación de ${order.id}:`, error);
	}
	queueWaitlistAdvance({
		platform,
		db,
		eventSlug: order.event_slug,
		fetch,
		origin: siteOrigin(url)
	});
}
