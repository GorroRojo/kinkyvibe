# 0060. Pasar una compra a otro evento, sin reembolso (solo admins, no público)

- Fecha: 2026-11-29
- Estado: Aceptada. Decidido por gorrite en la Mesa (29/11). Cambia en parte
  [0044](0044-reglas-de-la-venta-de-entradas.md): su «Descartado: crédito para otro evento en lugar
  de la devolución» sigue valiendo como opción pública (nada en el sitio ni en las políticas la
  ofrece), pero une admin puede pasar una compra a otro evento desde el panel.
- Cambiada por [0061](0061-diferencia-al-pasar-una-compra.md) (8/12): la diferencia se puede
  devolver o cobrar y las compras con extras se pueden pasar.

## Contexto

A veces una persona compró para un evento y tiene que ir a otro (no puede ese día, se equivocó
de fecha, pasó algo durante el evento). Hasta ahora la única salida era reembolsar y que vuelva a
comprar: se pierde la comisión, el lugar y tiempo. 0044 había descartado el crédito para otro
evento como regla pública para cancelaciones y reprogramaciones.

## Decisión

- **«Pasar a otro evento…»** en Ventas › Órdenes, en «Más» de una compra **aprobada**. Solo
  admins (les organizadores no). Se elige el evento (cualquiera que venda entradas, también uno
  que ya pasó: sin límite de tiempo), el tipo de entrada y el tramo. La confirmación muestra los
  dos precios, la diferencia y el cupo.
- **La plata queda como se pagó**: si el evento nuevo sale más caro no se cobra la diferencia; si
  sale más barato no se devuelve. La compra entera (y su plata) pasa al evento nuevo en Gastos y
  reparto. No se puede si la cuenta de alguno de los dos eventos ya está cerrada.
- **Cupo**: el del tipo y el tramo del evento nuevo; si no alcanza, se puede pasar igual con
  «Pasar límites» (queda en Actividad). El lugar que se libera en el evento de antes va a su lista
  de espera.
- **Mismo pago, mismo QR**: las entradas guardan su token; el código corto cambia solo si ya lo
  usa otra entrada del evento nuevo. Le sale enseguida el mail de las entradas del evento nuevo
  (con su .ics), sin decir nada de políticas.
- **Aunque ya haya ingresado**: el ingreso se borra para que pueda entrar al evento nuevo y queda
  en el historial de la compra (también el ingreso a una parte de un taller).
- **Deshacer** = volver al evento de antes, con los mismos controles; devuelve los ingresos y
  los códigos que tenía.
- **No es público**: ni el sitio, ni los textos de políticas, ni los mails a quien compra lo
  presentan como opción.

## Descartado

- Cobrar la diferencia o devolverla: la compra queda con lo que se pagó.
- Un límite de tiempo para pasarla.
- Por ahora, pasar compras con extras (los extras son del evento de antes).
- Una migración: alcanza con el historial de «Editar» (`order_edits`).

## Consecuencias

- Código en `src/lib/server/admin/orderMove.js` (acción `move` y el «Deshacer» de `undoEdit`), la
  tarjeta en `OrderMove.svelte`. Detalle en
  [tickets.md](../tickets.md#pasar-una-compra-a-otro-evento). Plan: `mover-compra-evento`.
- Los recordatorios y avisos de cambio de fecha ya mandados a la compra se borran, así el evento
  nuevo manda los suyos. Las respuestas a las preguntas de inscripción quedan como estaban.
