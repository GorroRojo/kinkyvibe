# Auditoría: manejo de errores y registros del servidor (diciembre 2026)

Plan: `auditoria-errores-2026-12`. Revisado sobre `main` en `2d2d226` (9/12/2026).

**Alcance**: `src/lib/server`, los `+page.server.js` y `+server.js` de `src/routes`,
`src/hooks.server.js`, el bot de Telegram, el conector de Claude (`src/lib/server/mcp`) y las
tareas programadas (`scheduled.js` y `/api/cron/*`). Qué se buscó: promesas sin atender y tareas
en segundo plano sin `waitUntil`, `catch` que se tragan el error, errores crudos o stacks que ve
la gente, registros sin contexto (o con datos personales), páginas de error y códigos HTTP
dispares, reintentos sin espera y fallas que tendrían que avisar a les admins por Telegram y no
avisan.

**Cómo**: búsquedas en todo el código (patrones de `catch`, `.catch(() => {})`, llamadas sin
`await` a funciones que mandan o encolan, `console.*` con variables, mensajes de error que llegan
a respuestas) y lectura de los caminos críticos: webhooks de Mercado Pago, PayPal, Resend y
Telegram, el cron de mails, `scheduled.js`, `handleError` y las dos páginas `+error.svelte`. No
se leyó archivo por archivo cada uno de los ~200 `catch` que devuelven un valor sin registrar:
se miraron los de plata, mails y tareas programadas.

Severidades: **alta** (se pierde plata, datos o un aviso importante sin que nadie se entere),
**media** (una falla real que queda escondida o le llega mal a quien la ve), **baja** (prolijidad,
diagnóstico más difícil), **ok** (revisado, sin cambios).

## Hallazgos

| #   | Severidad | Dónde                                                                                         | Qué pasa                                                                                                                                                                                                                                                                                                                                                                                                  | Estado                                                          |
| --- | --------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| E1  | media     | `src/routes/api/cron/recordatorios/+server.js:113`, `src/lib/server/tickets/reconcile.js:135` | La conciliación con Mercado Pago (los pagos cuyo webhook no llegó) puede tirar entera o cortarse por 3 fallas seguidas con MP, y solo queda en los registros: el cron responde 200, la vigilancia de las tareas lo ve andar y el contador de 5xx no lo cuenta. Si MP o la base fallan durante horas, nadie se entera y los pagos quedan sin aplicar hasta que alguien mire la orden.                      | PR «needs gorrite»: aviso `conciliacion` en «Fallas en compras» |
| E2  | baja      | `src/routes/api/cron/recordatorios/+server.js:96`, `:129`                                     | Igual que E1 para la lista de espera del cron y el reintento de los mails de entradas sin enviar: si tiran, solo queda la línea del registro (el reintento ya avisa cuando choca con el cupo de Resend). Menos grave: se reintenta en la próxima corrida y la vigilancia de errores no cambia. Decidir con gorrite si merecen aviso propio.                                                               | pendiente (gorrite)                                             |
| E3  | baja      | `src/lib/server/eventos/agenda.js:95`, `:159`; `src/lib/server/eventos/drafts.js:328`, `:389` | Guardar o confirmar desde la agenda del panel muestra a le admin el `error.message` crudo («No se pudo guardar: D1_ERROR: …») y no lo registra. Parte de esos mensajes sirven (los de validación de la base), así que no alcanza con cambiarlo por uno genérico: hay que separar los de validación de los inesperados, registrar los inesperados con un código (como `handleError`) y mostrar ese código. | pendiente                                                       |
| E4  | baja      | `src/routes/(authed)/admin/+error.svelte:24`                                                  | La página de error del panel dice «si sigue pasando, avisale a gorrite» pero no muestra el código del error (`$page.error.id`), que la del sitio sí muestra (`src/routes/+error.svelte:85`). Es un cambio visual chico (va con capturas).                                                                                                                                                                 | pendiente                                                       |
| E5  | baja      | `src/routes/api/mercadopago/webhook/+server.js:84`                                            | Si falla aplicar un pago de MP a una propina, responde 500 y no llama a `reportPurchaseFailure` (el de las órdenes y el webhook de PayPal sí). Lo cubre el contador de 5xx: `/api/mercadopago` es ruta de compra (`vigilancia/errores.js:38`) y avisa desde 2 errores en una hora, y MP reintenta. Solo quedaría por consistencia.                                                                        | sin cambios (cubierto)                                          |

## Revisado y en orden

- **`handleError`** (`src/lib/server/errorLog.js`): una línea JSON por error con código, método,
  ruta y `cf-ray`; la página muestra el mensaje genérico (en producción) y el código. Los 404 no
  se registran.
- **Avisos**: contador de 5xx por ruta (`vigilancia/avisos.js`, también los `fail(5xx)` de las
  acciones de compra vía `markFailure`), vigilancia de las tareas programadas (latidos en
  `cron_heartbeats`), «Fallas en compras» (`telegram/purchaseAlerts.js`) en MP, PayPal, la puerta,
  las entradas gratis y el mail de entradas; el cupo de Resend avisa.
- **Tareas en segundo plano**: `queueWaitlistAdvance`, `inBackground`, `reportPurchaseFailure`, el
  bot (`telegram/webhook.js`) y el caché del borde usan `waitUntil` y atrapan su error. Los ~45
  `.catch(() => {})` de `src/lib/server` y `src/routes` son, salvo los de limpieza
  (`reader.cancel()`, `writer.abort()`, `releaseRateLimitHit`), lecturas adelantadas que después
  se esperan: el `catch` solo evita el «unhandled rejection» si no se llegan a usar.
- **Reintentos**: Resend espera `retry-after` (con tope) en un 429 y no gasta intentos con 429/5xx
  (`tickets/email.js`); Telegram corta a los 10 s y trata el 429 aparte (`telegram/run.js`,
  `telegram/send.js`); la conciliación espera una ventana por orden y se corta tras 3 fallas
  seguidas; los webhooks devuelven 5xx en fallas transitorias para que MP y PayPal reintenten con
  su propia espera.
- **Datos personales en los registros**: no se encontraron `console.*` con mails, nombres, DNI o
  tokens (búsqueda por patrón: no reemplaza leer cada línea). Los avisos de compra llevan solo el
  código y la referencia de la orden; los errores de Telegram registran solo el `name` del error.
- **Códigos HTTP**: webhooks con 401 (firma), 413 (tamaño), 503 (sin configurar), 502 (el
  proveedor) y 500 (la base); el conector devuelve mensajes en castellano sin el error crudo
  (`mcp/rpc.js`).
- **`scheduled.js`**: cada tarea secundaria del cron nocturno registra su falla sin cortar el
  backup; si falla la tarea principal, la corrida falla y la vigilancia avisa.
