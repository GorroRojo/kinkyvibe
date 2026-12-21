# 0071. Donar una entrada al Fondo

- Fecha: 2026-12-18
- Estado: Aceptada. Pedido por gorrite en la Mesa («Botón en el panel y en «Tu entrada»»). El
  modelo de la plata, de este PR. Completa [0044](0044-reglas-de-la-venta-de-entradas.md)
  (reembolsos y aportes de las solidarias) y [0065](0065-comision-real-en-gastos.md) (comisión).

## Contexto

Quien pagó una entrada y no puede ir solo podía pedir la devolución. Algunas personas prefieren
dejar esa plata para el Fondo Kinky Vibe. Hace falta anularle las entradas (el QR no entra y el
lugar vuelve al cupo), no devolverle nada y contar la plata como aporte al Fondo, sin que quede
como ingreso del evento ni se cuente dos veces la comisión de Mercado Pago.

## Decisión

- **Dónde:** «Donar al Fondo…» en Ventas › Órdenes (solo admins, con paso de confirmación, queda en
  Actividad) y «No puedo ir: donala al Fondo» en la página de la entrada (solo quien compró: la
  entrada no se pasó a otra persona y, si la compra tiene varias entradas, este navegador hizo la
  compra; aprobada y pagada, el evento sin empezar y nadie de la compra adentro). En los dos casos
  sale un mail corto a quien compró y la lista de espera sigue.
- **Estado:** la orden pasa a `refunded`, el estado final de siempre (anula, libera el cupo y un
  aviso repetido de MP no la vuelve a aprobar), con tres columnas nuevas: `donated_at`,
  `donated_by` y `donated_amount` (migración 0098). Una reembolsada con `donated_at` es una donada.
  Una diferencia sin pagar de «Cobrar la diferencia» se anula en la misma tanda, como al reembolsar.
- **Cuánto:** lo pagado (entradas y extras, menos un reembolso parcial, más una diferencia cobrada aparte) menos la comisión de MP o
  PayPal: la plata que de verdad quedó. Se guarda al donar y no cambia.
- **Dónde cuenta:** fuera de los ingresos, de «Recaudado», de lo neto y de la ganancia del evento
  (ya no está aprobada; su comisión tampoco se cuenta, ya está restada de lo donado). Es un aporte
  al Fondo en todos los lugares donde cuentan los aportes de las solidarias (una sola definición:
  `FONDO_CONTRIBUTION_SQL`). En Gastos y reparto la plata sigue en la cuenta de quien cobró y se le
  pasa al Fondo. Para quien compró sigue siendo plata gastada (Personas, «Gastado»), no un
  reembolso.

## Descartado

- Un estado nuevo (`donated`): la tabla `orders` tiene un `CHECK` de estados y agregarlo pide
  rehacer la tabla; además habría que sumarlo a cada lugar que hoy mira `refunded` (anulada, final).
- Dejarla aprobada con una marca: cada consulta de cupo, ventas, ingresos y puerta tendría que
  excluirla a mano.
- Donar lo pagado entero (con la comisión): esa parte se la quedó Mercado Pago, no llega al Fondo.
- Donar una sola entrada de una compra de varias: por ahora se dona la compra entera (como el
  reembolso).

## Consecuencias

- Migración 0098 (aplicarla en producción antes del deploy).
- `/api/fondo/propinas-total` todavía no suma los aportes de las solidarias
  (`fondo-aportes-entradas`); cuando los sume, suma también lo donado.
- Detalle en [tickets.md](../tickets.md#donar-una-entrada-al-fondo). En el plan:
  `donar-entrada-fondo`.
