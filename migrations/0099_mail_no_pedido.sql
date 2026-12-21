-- Migration number: 0099 	 2026-12-21T00:00:00.000Z
-- Mail de las entradas no pedido (docs/mails.md, «Reintento del mail de las entradas»).
--
-- `email_sent_at` vacío quería decir dos cosas: «el envío falló» y «nadie pidió mandarlo» (una carga
-- a mano o una venta en la puerta sin tildar «Mandarle las entradas por mail», o un link de puerta
-- que no lo manda). El cron tomaba las dos y mandaba el mail igual.
--
-- `email_skipped_at`: cuándo se anotó que el mail no se pidió (ms); NULL si se pidió. Se vacía al
-- mandarlo a mano («Reenviar mail»). Las órdenes de antes quedan en NULL: no se sabe cuáles eran.
ALTER TABLE orders ADD COLUMN email_skipped_at INTEGER;
