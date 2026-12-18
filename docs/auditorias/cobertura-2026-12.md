# Auditoría de cobertura, diciembre 2026

Ítem `auditoria-cobertura-2026-12` de [plan.md](../plan.md). Dónde faltaban pruebas, ordenado
por riesgo × líneas sin cubrir, y qué se agregó. Solo pruebas, salvo un arreglo en su propio PR.

## Cómo se midió

`npm run test:coverage` (`@vitest/coverage-v8`, #794; ver
[pruebas-y-ci.md](../pruebas-y-ci.md#cobertura)): la suite entera, solo `src/**/*.js` sin las
pruebas ni la semilla. «Antes»: `main` del 9/12. «Después»: ese `main` con los PRs de abajo
juntos (en local, sin pushear). Riesgo: entradas, órdenes, puerta, formularios, sesión, cuentas,
conector, webhooks y pagos pesan ×3; el resto ×1.

## Total

|           | Antes                 | Después               |
| --------- | --------------------- | --------------------- |
| Líneas    | 86,24 % (38994/45215) | 86,76 % (39232/45217) |
| Ramas     | 78,78 %               | 79,13 %               |
| Funciones | 87,94 %               | 88,23 %               |
| Pruebas   | 9073 en 779 archivos  | 9216 en 787 archivos  |

## Por área (líneas)

| Área                           | Antes                | Después              |
| ------------------------------ | -------------------- | -------------------- |
| `src/lib/server/tickets/`      | 91,6 % (4293/4689)   | 92,4 % (4336/4691)   |
| `src/lib/server/` (todo)       | 91,4 % (24556/26855) | 91,6 % (24601/26857) |
| `src/lib/utils/`               | 84,7 % (8764/10353)  | 84,7 % (sin cambios) |
| `src/routes/` (`+*.server.js`) | 66,3 % (3528/5324)   | 69,9 % (3721/5324)   |
| `src/routes/api/`              | 62,4 % (222/356)     | 75,8 % (270/356)     |

## Por archivo

| Archivo                                                            | Antes  | Después | PR         |
| ------------------------------------------------------------------ | ------ | ------- | ---------- |
| `src/routes/api/paypal/webhook/+server.js`                         | 0 %    | 100 %   | #798       |
| `src/routes/api/mercadopago/webhook/+server.js`                    | 59,5 % | 100 %   | #798       |
| `src/routes/(authed)/admin/eventos/[slug]/codigos/+page.server.js` | 0 %    | 95,6 %  | #803       |
| `src/routes/(authed)/admin/ajustes/admins/+page.server.js`         | 41,4 % | 82,8 %  | #805       |
| `src/lib/server/tickets/reconcile.js`                              | 39,5 % | 100 %   | #806       |
| `src/routes/entradas/[order]/estado/+page.server.js`               | 50 %   | 97,4 %  | #808       |
| `src/lib/server/tickets/checkout.js`                               | 78,4 % | 82,9 %  | #811, #813 |

Lo que se probó: firmas, configuración y errores de los dos webhooks de pago; quién puede tocar
los códigos de descuento de un evento (y que no toque los de otro); las llaves del conector de
cada admin; la conciliación con Mercado Pago (qué órdenes, cada cuánto, fallas); la página de
estado de una compra (qué se ve sin la cookie, que el estado salga de la API y no de la URL); la
preferencia de MP y la orden de PayPal al comprar.

## Lo que se encontró

- **Arreglado en #813 (needs gorrite):** comprar entradas con Mercado Pago mandaba al link que
  devolvía MP sin chequearlo; PayPal y las propinas sí lo chequean (`isSafeCheckoutUrl`). Es
  defensa en profundidad (hace falta que la API de MP conteste algo raro), con prueba que falla
  primero.
- Nada más: el resto se comportó como dicen sus comentarios y la documentación.

## Lo que queda (para otra vuelta)

Lo más alto del ranking después de esta vuelta, por riesgo × líneas sin cubrir:

- `src/routes/(authed)/admin/+page.server.js` (34 %), `eventos/[slug]/+page.server.js` (44 %),
  `eventos/[slug]/editar` (39 %) y `eventos/[slug]/+layout.server.js` (0 %): el panel de cada
  evento.
- `eventos/[slug]/gastos` (0 %), `ajustes/carrusel` (0 %), `mensajes/plantillas/[id]` (0 %).
- `src/lib/server/tickets/index.js` (84 %) y `doorScreen.js` (79 %).
- `src/lib/utils/shareDraw.js` (0 %, ~1000 líneas): dibuja en un canvas; se prueba mejor con
  Playwright que con vitest.
- `src/lib/server/tickets/mock.js` (10 %): el MP simulado de dev; poco riesgo.

Ninguna prueba nueva es lenta (todas tardan menos de 3 s por archivo), así que
`scripts/vitest/durations.json` no cambió.
