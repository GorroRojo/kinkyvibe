/**
 * «Donar al Fondo» (decisión 0071, docs/tickets.md «Donar una entrada al Fondo»): una compra
 * pagada que se dona al Fondo Kinky Vibe en vez de reembolsarse. La orden queda `refunded` (las
 * entradas anuladas, el cupo libre), sin devolver nada, con `donated_at`, `donated_by` y
 * `donated_amount` (migración 0098).
 *
 * Lo donado (`donated_amount`) es lo pagado (entradas y extras, menos un reembolso parcial:
 * `LEFT_TO_REFUND_SQL`; más una diferencia cobrada aparte, `charged_amount`) menos la comisión de
 * Mercado Pago o PayPal de todo eso (`MP_FEE_SQL`): la plata que de verdad quedó. Sale de los ingresos y de la ganancia del evento
 * (no está aprobada) y cuenta como aporte al Fondo donde cuentan los de las entradas solidarias
 * ({@link FONDO_CONTRIBUTION_SQL} / {@link orderFondoContribution}).
 */
import { LEFT_TO_REFUND_SQL, MP_FEE_SQL, orderLeftToRefund, orderMpFee } from './salesGoal.js';

/**
 * Lo que una orden aporta al Fondo, en SQL (sobre una fila de `orders`): el aporte de la entrada
 * solidaria si está aprobada (`fondo_contribution`), lo donado si se donó (`donated_amount`), 0 si
 * no. Para sumar sobre todas las órdenes (sin filtrar por estado).
 */
export const FONDO_CONTRIBUTION_SQL = `CASE WHEN status = 'approved' THEN COALESCE(fondo_contribution, 0)
	WHEN status = 'refunded' AND donated_at IS NOT NULL THEN COALESCE(donated_amount, 0) ELSE 0 END`;

/** Lo que va al Fondo al donar una orden, en SQL (lo guarda `donateOrder`). */
export const DONATION_AMOUNT_SQL = `MAX(0, ${LEFT_TO_REFUND_SQL} + COALESCE(charged_amount, 0)
	- ${MP_FEE_SQL})`;

/**
 * ¿La orden se donó al Fondo?
 * @param {{ status: string, donated_at?: number | null }} order
 */
export function isDonated(order) {
	return order.status === 'refunded' && order.donated_at != null;
}

/**
 * Lo mismo que {@link DONATION_AMOUNT_SQL}, sobre una orden ya leída (para mostrarlo antes de
 * confirmar).
 * @param {Parameters<typeof orderLeftToRefund>[0] & Parameters<typeof orderMpFee>[0] &
 *   { charged_amount?: number | null }} order
 */
export function donationAmount(order) {
	const charged = Math.max(0, Number(order.charged_amount) || 0);
	return Math.max(0, orderLeftToRefund(order) + charged - orderMpFee(order));
}

/**
 * Lo mismo que {@link FONDO_CONTRIBUTION_SQL}, sobre una orden ya leída.
 * @param {{ status: string, fondo_contribution?: number | null, donated_at?: number | null,
 *   donated_amount?: number | null }} order
 */
export function orderFondoContribution(order) {
	if (order.status === 'approved') return Number(order.fondo_contribution) || 0;
	return isDonated(order) ? Number(order.donated_amount) || 0 : 0;
}
