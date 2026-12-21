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
