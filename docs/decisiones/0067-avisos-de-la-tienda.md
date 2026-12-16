# 0067. Avisos de la tienda a admins por Telegram, con nombre, mail y envío de quien compró

- Fecha: 2026-12-16
- Estado: Aceptada. Pedido y alcance aprobados por gorrite en el chat (16/12). Extiende la
  excepción de [0058](0058-detalle-de-cada-venta.md) a la regla «sin datos de compradores» de
  [0041](0041-telegram-para-admins.md), solo para «Ventas de la tienda». Usa el espejo de
  [0066](0066-espejo-de-la-tienda.md).

## Contexto

Las ventas de la tienda online (Tiendanube) no llegaban a ningún lado: había que entrar al panel de
la tienda para enterarse de una venta, de una cancelación o de un producto que se quedó sin stock.
Les admins ya reciben por Telegram los avisos de las entradas.

## Decisión

- Dos avisos nuevos en «🔔 Mis avisos», apagados por defecto: **Ventas de la tienda** (cada orden
  pagada y las bajas de una orden pagada: cancelada, reembolsada o con el pago anulado) y **Sin
  stock en la tienda** (un producto publicado que pasa de tener stock a 0). Y un mensaje de la
  tienda en el **resumen diario** (órdenes pagadas, su total y cuántas falta enviar).
- La venta lleva productos, cantidades y total, y en un bloque que se despliega **solo el nombre,
  el mail y la forma de envío** de quien compró. Nunca el teléfono, el documento, la dirección, los
  ids ni los tokens del pago. Las bajas y el resumen, sin datos de quien compra.
- **No se guardan órdenes ni datos de compradores en D1**: cada aviso de la tienda vuelve a pedir
  la orden a la API (con los campos justos) y solo queda la marca de lo enviado
  (`telegram_admin_sent`, 30 días).
- Detrás del interruptor `tienda` y de los del bot de admins.

## Descartado

- La dirección de envío o el teléfono: no hacen falta para saber qué se vendió y están en el panel
  de la tienda.
- Guardar las órdenes para el resumen diario: se cuentan con la API una vez por día.
- Avisar las órdenes sin pagar que la tienda cancela sola: son carritos abandonados, no ventas.

## Consecuencias

- `src/lib/server/tienda/avisos.js` (`tiendaOrderSummary`, `tiendaBuyerDetail`,
  `onTiendaOrderPaid`); [tienda.md](../tienda.md) y [telegram.md](../telegram.md) lo explican.
  Sin migración.
- Lo que pase al pagarse una orden (la entrega de archivos digitales) se suma como un paso más de
  `onTiendaOrderPaid`.
