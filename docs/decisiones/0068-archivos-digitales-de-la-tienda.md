# 0068. Archivos digitales de la tienda por mail, con links de Drive y entregada solo si todo es digital

- Fecha: 2026-12-16
- Estado: Aceptada. Plan aprobado por gorrite el 16/12 (tarjeta de la Mesa
  `tienda-archivos-digitales`). Sigue a [0066](0066-espejo-de-la-tienda.md) y
  [0067](0067-avisos-de-la-tienda.md).

## Contexto

Los fanzines digitales de la tienda (Tiendanube) se mandaban a mano: alguien veía la venta, buscaba
el PDF en Google Drive y le escribía a quien compró. Son pocas órdenes (unas 100 por año), pero
cada una esperaba a que alguien estuviera atento. Algunos productos son combos: la preventa de un
fanzine trae el PDF ahora y el impreso se manda semanas después.

## Decisión

- Los archivos **siguen en Google Drive**. En el panel (Ventas › Tienda › Archivos) cada producto
  (o variante) tiene uno o más links de Drive, con un nombre y un orden, y una nota opcional para
  el mail. Sin R2, sin links que vencen y sin límite de descargas.
- Cuando se paga una orden con productos que tienen links, le llega a quien compró **un mail con
  esos links, una sola vez por orden** (un paso más de `onTiendaOrderPaid`, decisión 0067). Los
  avisos repetidos o desordenados no mandan dos; lo que se perdió lo busca el cron de cada 15
  minutos (las últimas 72 horas, sin cron nuevo).
- Después del mail, la orden se marca **entregada en la tienda**, pero solo los envíos («fulfillment
  orders») en los que **todo** es digital: con archivos, digital en la tienda y sin parte física.
  Un combo con algo impreso nunca se marca. Se hace como recomienda la documentación de la tienda:
  un evento de seguimiento `delivered` (antes, el envío pasa a «despachado», que lo pide la API).
- Una orden cancelada, reembolsada o con el pago anulado queda anotada como cancelada y no manda
  nada más. Los links ya mandados no se pueden revocar: solo queda anotado.
- Se guarda **solo el mail y el nombre** de quien compró, en `tienda_entregas`, sin borrarlos (para
  «Reenviar» y «Cambiar el mail»). Nada más de la orden: ni teléfono, ni documento, ni dirección,
  ni datos del pago.
- Si un mail no sale, les admins de «Ventas de la tienda» reciben un aviso por Telegram (una vez por
  orden, sin datos de quien compró).
- Todo detrás del interruptor `tienda_archivos`, apagado por defecto (además de `tienda`). Una orden
  pagada antes de prenderlo no recibe el mail sola.

## Descartado

- **Subir los archivos a R2 con links que vencen o con tope de descargas**: más trabajo y más cosas
  que se rompen para muy pocas órdenes; Drive ya anda.
- **Marcar entregada cualquier orden con archivos**: la preventa con impreso quedaría entregada
  antes de mandar el papel.
- **Cambiar el estado del envío directo a «entregado»**: la documentación lo desaconseja; el evento
  de seguimiento deja la fecha y el historial bien.
- **Borrar el mail de quien compró después de mandar**: sin él no se puede reenviar.

## Consecuencias

- Migración 0093: `tienda_archivos`, `tienda_archivos_productos`, `tienda_entregas` y la columna
  `requires_shipping` del espejo.
- La app de la tienda necesita los permisos `read_fulfillment_orders` y `write_fulfillment_orders`;
  es lo primero que **escribe** en la tienda (solo el estado de esos envíos, y solo desde
  producción).
- [tienda.md](../tienda.md) («Archivos digitales») lo explica; [mails.md](../mails.md) suma el tipo
  `tienda-archivos`.
