/**
 * «Para revisar» por un pago de más de una diferencia («Cobrar la diferencia», decisión 0062;
 * `applyChargePayment` en tickets/charges.js). La marca es `needs_review = 'duplicate_payment'`
 * (un motivo nuevo pediría rehacer la tabla) y se distingue del pago duplicado de la compra por
 * `review_detail`, que dice el monto y el número del pago: no es del total de la orden.
 */
import { formatARS } from './money.js';

const PREFIX = 'Diferencia de ';

/** @param {number} amount @param {string} paymentId */
export const chargeReviewDetail = (amount, paymentId) =>
	`${PREFIX}${formatARS(amount)}, Mercado Pago n.° ${paymentId}`;

/** ¿La marca es por una diferencia? @param {string | null | undefined} detail */
export const isChargeReview = (detail) => Boolean(detail?.startsWith(PREFIX));
