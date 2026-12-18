# 0062. La diferencia al pasar una compra a otro evento: devolverla o cobrarla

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
  - Lo que se devuelve por las entradas nunca pasa de lo que de verdad se pagó por ellas (`total`
    sin el recargo ni el aporte al Fondo): con un código o el descuento del Fondo, la diferencia de
    lista puede ser más que eso. El aporte al Fondo y el recargo no se devuelven. Y nunca más de lo
    que `refunded_amount` puede anotar (su tope es `total`, como el aviso de MP).
  - A mano, el historial dice «Diferencia para devolver a mano»: el panel lo anota (y lo resta de
    lo cobrado), pero devolverlo lo hace le admin.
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
- **Las cuentas** (revisión de gorrite antes del merge, 9/12): toda la plata de la orden (entradas,
  extras, también los que se quedan en el evento de antes, y lo devuelto) es del evento de la
  orden (`orders.event_slug`), o sea del evento nuevo: Ventas, Estadísticas (por fecha de compra),
  «Entradas este mes» (el mes del evento nuevo), Gastos y reparto y la ganancia, el conector y el
  CSV. Lo devuelto se resta en todos (`REVENUE_SQL` y, desde esta revisión, también en Gastos y
  reparto y la ganancia, que antes no restaban los reembolsos parciales de MP). Los extras se
  listan por el evento de la orden en Órdenes, el CSV, Gastos y Ventas › Totales; la barra sigue
  mirando el evento del extra (lo que se entrega).
- **Sin contar dos veces**: el aviso de MP del reembolso parcial anota el total reembolsado del
  pago; el pase anota lo visto al revisar más la diferencia (no lo suma a lo que haya), así que da
  lo mismo cuál llega primero.
- **Las cuentas de una diferencia cobrada** (misma revisión): lo cobrado es plata de la orden,
  del evento en el que está, como el resto. Se guarda sumado en la orden (`charged_amount`: los
  cobros aprobados menos lo devuelto de ellos; `charged_fee_amount`: la comisión que cobró MP por
  esos pagos), en la misma tanda que cada cambio de un cobro, así lo cuentan sin otra consulta
  «Recaudado» (`REVENUE_SQL`), lo neto y la meta (`MP_FEE_SQL`), Estadísticas, «Entradas este
  mes», Gastos y reparto y la ganancia (una fila propia, «Diferencias cobradas al pasar compras
  (Mercado Pago)», sin elegir la tiene quien tiene lo de MP), el CSV (`diferencia_cobrada`,
  `comision_mp_diferencia`) y el conector (`diferencia_cobrada`). Es otro pago: en Compras para
  facturar es otra fila con su casilla, en el mes en que se pagó. Un reembolso parcial o total
  (o un contracargo) del cobro en MP lo resta. «Reembolsar…» y «Reembolsar todas» devuelven por MP
  cada diferencia cobrada (y anulan las pendientes); si MP no acepta, lo dicen y queda cobrada.
  Pasarla de nuevo: lo pagado aparte cuenta como pagado (la diferencia nueva se calcula contra eso)
  y una diferencia sin pagar se anula (la reemplaza la del pase nuevo; ese pase no se deshace).

## A CONFIRMAR

- Cómo se calcula la diferencia: por ahora es la del precio de lista (más los extras que no pasan)
  y no recalcula la compra entera en el evento nuevo (Fondo, descuento, recargo de MP). Los extras
  que pasan quedan con el precio que se pagó. Con eso, si se pagó con el descuento del Fondo, el
  Fondo queda habiendo cubierto lo del evento de antes (`fondo_amount` no cambia), y en Gastos y
  reparto el evento nuevo recibe su precio de lista. Con un código grande o mucho Fondo, la
  diferencia de lista se corta en lo que se pagó por las entradas (nunca se devuelve de más), pero
  quien compró puede terminar pagando menos que con un recálculo. Otra opción sería devolver la
  misma proporción de lo pagado; gorrite decide.
- Cuánto vale el link para pagar la diferencia: por ahora 14 días («Reenviar link» lo renueva).
- El recargo de MP en la diferencia: al comprar con MP quien compra paga el recargo; el link de la
  diferencia hoy es por **exactamente** la diferencia, sin recargo (lo que dice el panel y el
  mail), así que la comisión de ese pago la pone el evento (se anota la que cobró MP y se resta en
  Gastos y reparto). Sumarle el recargo cambia el monto que ve quien compra; gorrite decide.

## Consecuencias

- Código en `src/lib/server/admin/orderMove.js` (`movePlan`, `moveOrder`, `refundAtMp`), el
  reembolso parcial en `refundPayment` (mercadopago.js), el cobro en
  `src/lib/server/tickets/charges.js` y los mails en `buildDifferenceRefundEmail` y
  `buildDifferenceChargeEmail`.
  Detalle en [tickets.md](../tickets.md#pasar-una-compra-a-otro-evento). Plan:
  `mover-compra-diferencia`.
- Devolver no necesita migración (usa `orders.refunded_amount`, 0069, y `order_edits`); cobrar usa
  la tabla `order_charges` y las columnas `orders.charged_amount` / `charged_fee_amount`
  (migración 0090, se aplica antes del merge).
