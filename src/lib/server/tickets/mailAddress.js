/**
 * ¿La orden tiene a quién mandarle el mail con las entradas? Una venta en la puerta sin mail (o una
 * carga a mano sin mail) no tiene dirección: no hay mail que haya fallado, así que no cuenta como
 * «no salió» en ningún lado (el Inicio y «Para revisar», el reintento del cron, el aviso del cupo
 * de Resend por el bot y el conector), ni le toca un recordatorio, el link de la transmisión o un
 * «Mail a compradores», ni es una «persona» en el buscador del panel. Una sola definición para que no se separen (gorrite, 8/12).
 */

/**
 * La condición en SQL sobre `orders` (o un alias: `hasBuyerEmailSql('o')`). `COALESCE` para que
 * un `NULL` también cuente como «sin mail».
 * @param {string} [alias]
 */
export const hasBuyerEmailSql = (alias = '') =>
	`TRIM(COALESCE(${alias ? `${alias}.` : ''}buyer_email, '')) != ''`;

/**
 * La misma condición en JS.
 * @param {{ buyer_email?: string | null } | null | undefined} order
 */
export const hasBuyerEmail = (order) => String(order?.buyer_email ?? '').trim() !== '';

/**
 * Órdenes con un mail de las entradas que tendría que haber salido y no salió: con dirección y
 * pedido. Sin `email_skipped_at` (migración 0099: nadie tildó «Mandarle las entradas por mail»), que
 * no es un envío que falló. Falta sumar el estado `approved` y la ventana de cada lugar. La usan el
 * reintento del cron, el Inicio, el aviso del cupo por el bot y el conector.
 * @param {string} [alias]
 */
export const unsentEmailSql = (alias = '') => {
	const a = alias ? `${alias}.` : '';
	return `${a}email_sent_at IS NULL AND ${a}email_skipped_at IS NULL AND ${hasBuyerEmailSql(alias)}`;
};
