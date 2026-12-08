# 0061. La diferencia al pasar una compra a otro evento: devolverla o cobrarla

- Fecha: 2026-12-08
- Estado: Aceptada. Decidido por gorrite en la Mesa (8/12), opción (b). Cambia
  [0060](0060-pasar-una-compra-a-otro-evento.md) en lo que había descartado: cobrar o devolver la
  diferencia y pasar compras con extras.

## Contexto

Con 0060, al pasar una compra a otro evento la plata quedaba como se pagó: si el evento nuevo
salía más barato no se devolvía nada, y si salía más caro no se cobraba. Las compras con extras no
se podían pasar. En la práctica hace falta devolver o cobrar la diferencia según el caso.

## Decisión

- **La confirmación muestra lo pagado y lo que costaría en el evento nuevo.** La diferencia es el
  precio de lista de las entradas en el evento nuevo menos el que se pagó (el Fondo, el aporte, el
  descuento y el recargo quedan como se pagaron), menos los extras sin entregar que no pasan.
- **Más barato**: «Devolver la diferencia» o «No devolver».
  - Mercado Pago: un reembolso **parcial** por la API, con clave de idempotencia, **antes** de pasar
    la compra. Si MP no acepta, no cambia nada. A quien compró le llega un mail con lo devuelto.
  - Transferencia, efectivo, PayPal u otro medio: el panel dice cuánto devolver a mano y lo anota.
  - En los dos casos queda en la orden (`refunded_amount`, lo devuelto de una compra que sigue
    aprobada) y en su historial, y nunca se devuelve más de lo que queda de la compra.
- **Más caro**: «Pasar igual, sin cobrar la diferencia» (lo de 0060) o «Cobrar la diferencia», con
  un link de pago de Mercado Pago por exactamente la diferencia, atado a la orden; la orden muestra
  la diferencia pendiente hasta que se pague, y si no se paga no cambia nada más.
- **Extras**: los que el evento nuevo también tiene (y le alcanza el tope) pasan con la compra; los
  demás quedan en el evento de antes (ya no se canjean) y lo que no se entregó entra en la
  diferencia.
- **Deshacer**: sigue andando si no se movió plata. Un pase en el que se devolvió o se pidió
  cobrar la diferencia no se deshace: el historial lo dice y, si hace falta, se pasa de nuevo a
  mano.
- Todo queda en Actividad y en el historial de la compra, como el pase.

## A CONFIRMAR

- Cómo se calcula la diferencia: por ahora es la del precio de lista (más los extras que no pasan)
  y no recalcula la compra entera en el evento nuevo (Fondo, descuento, recargo de MP). Los extras
  que pasan quedan con el precio que se pagó.
- Cuánto vale el link para pagar la diferencia: por ahora 14 días («Reenviar link» lo renueva).

## Consecuencias

- Código en `src/lib/server/admin/orderMove.js` (`movePlan`, `moveOrder`, `refundAtMp`), el
  reembolso parcial en `refundPayment` (mercadopago.js), el cobro en
  `src/lib/server/tickets/charges.js` y los mails en `buildDifferenceRefundEmail` y
  `buildDifferenceChargeEmail`.
  Detalle en [tickets.md](../tickets.md#pasar-una-compra-a-otro-evento). Plan:
  `mover-compra-diferencia`.
- Devolver no necesita migración (usa `orders.refunded_amount`, 0069, y `order_edits`); cobrar usa
  la tabla `order_charges` (migración 0090). Lo cobrado todavía no suma en los reportes (plan
  `mover-compra-diferencia-reportes`).
