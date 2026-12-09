# 0065. Gastos y reparto y la ganancia restan la comisión real de Mercado Pago

- Fecha: 2026-12-09
- Estado: Aceptada. Decidido por gorrite en la Mesa (9/12, tarjeta de la auditoría de plata):
  «pasamos a la real». Hallazgo G de [la auditoría](../auditorias/plata-2026-12.md).

## Contexto

Quien paga con Mercado Pago paga un recargo (`surcharge_amount`) calculado con la tasa de Ajustes
para cubrir la comisión. Desde la migración 0069 el aviso de MP guarda además lo que MP cobró de
verdad en cada pago (`mp_fee_amount`, la suma de `fee_details`); PayPal guarda ahí su comisión
pasada a pesos. La meta neta, «Neto» de Ventas, Inicio y Panel › Eventos ya usaban esa comisión
(`MP_FEE_SQL` / `orderMpFee`: la real si está, el recargo si no). Gastos y reparto y la ganancia
(`eventIncome`, `profitsQuery`) seguían restando el recargo: si la tasa de Ajustes no coincide con
lo que cobra MP, la ganancia no coincide con la plata que hay en la cuenta.

## Decisión

- Gastos y reparto, la ganancia estimada (Inicio, Eventos, Estadísticas, el bot) y el conector
  (`gastos`) restan **la comisión que cobró MP o PayPal en cada pago**, la misma de la meta neta
  (`orderMpFee`). Para un pago sin la comisión guardada (de antes de la 0069, o un aviso sin
  `fee_details`) se resta el recargo, como antes, y la página dice cuánto de lo restado es recargo.
- La comisión es de todo el pago (entradas y extras) y se resta una sola vez, de lo de las
  entradas; los extras siguen a precio de lista.
- **Las cuentas cerradas no cambian**: su ganancia, «Cuentas del año» y lo que muestra su página
  salen de la foto del cierre (`event_account_closings`), que no se recalcula. Si se reabre una
  cuenta, se recalcula con la comisión real y al cerrarla de nuevo queda la foto nueva.
- No hace falta migración: la columna ya existe y se llena sola con cada aviso de MP.

## Descartado

- Seguir con el recargo: es lo que pagó quien compró, no lo que se quedó MP.
- Recalcular las fotos de las cuentas cerradas: son lo que se repartió.

## Consecuencias

- Cambia la ganancia estimada de los eventos con la cuenta abierta o sin empezar, también de
  eventos que ya pasaron: sube si MP cobró menos que el recargo y baja si cobró más. Con eso cambian
  también la base del % del lugar (preventa y puerta) y lo que figura en manos de quien tiene la
  cuenta de MP en «quién le pasa a quién».
- El aviso «las ventas cambiaron desde el cierre» no mira la comisión, así que este cambio no lo
  prende en las cuentas cerradas.
- El conector `gastos` dice `comision_mp` (antes `recargo_mp`) y, si hay, la parte estimada con
  el recargo.
