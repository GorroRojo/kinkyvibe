# 0069. Las órdenes de la tienda se guardan en D1, y les admins las ven en la ficha de cada persona

- Fecha: 2026-12-16
- Estado: Aceptada. Pedido y alcance aprobados por gorrite (16/12): «el sitio puede guardar los
  pedidos de la tienda y los datos de quien compra». Cambia la regla «no se guardan órdenes ni datos
  de compradores en D1» de [0067](0067-avisos-de-la-tienda.md) (los avisos siguen sin guardar nada:
  lo que se guarda va por este espejo). Usa la lista cerrada de
  [0058](0058-detalle-de-cada-venta.md) y el espejo de productos de
  [0066](0066-espejo-de-la-tienda.md).

## Contexto

Las ventas de la tienda online (Tiendanube) solo se veían en el panel de la tienda: no se podía saber
desde el sitio cuánto se vende por mes ni qué productos o marcas se venden más, y al mirar a una
persona en el panel no aparecía lo que compró en la tienda. Los avisos de 0067 piden cada orden a la
API y la descartan.

## Decisión

- **Un espejo de las órdenes** en D1 (`tienda_pedidos` y `tienda_pedidos_items`, migración 0095):
  número, fechas, estados, total y moneda de cada orden; sus productos (ids, nombre, cantidad y
  precio); y de quien compró **solo el nombre y el mail** (en minúsculas). Nunca el teléfono, el
  documento, la dirección ni datos del pago: una lista cerrada (`orderToRow`) copia solo lo
  permitido.
- Se llena con los avisos de órdenes (que vuelven a pedir la orden a la API, como siempre), con
  «Traer pedidos» (todas, una vez) y con la sincronización de la noche (las que cambiaron en los
  últimos 30 días).
- **Ventas › Tienda › Ventas**: por mes, los productos y las marcas que más se venden. Cuentan solo
  las órdenes pagadas y no canceladas; las bajas se restan y se muestran aparte.
- **Compras en la tienda** en la ficha de una persona, detrás del interruptor `tienda_compradores`
  (apagado por defecto): las órdenes de la tienda con su mail, **comparado solo por el mail en
  minúsculas** (nada de parecidos por nombre). Lo mismo en la lectura `persona` del conector de
  Claude.
- **Quién lo ve: solo admins.** Nunca el sitio público, nunca la persona (ni en Mi rincón), nunca
  organizadores ni el bot de Telegram.

## Descartado

- Guardar teléfono, documento o dirección: no hacen falta para saber qué se vendió ni quién compró, y
  están en el panel de la tienda.
- Juntar compradores con cuentas por el nombre o por un mail parecido: da falsos positivos y
  muestra compras de otra persona.
- Mostrarle a cada persona sus compras de la tienda en Mi rincón: no se pidió; sería otra decisión.
- Calcular cuánto se devolvió en un reembolso parcial: la API no lo da con los campos de la orden;
  esas órdenes cuentan enteras y la página lo avisa.

## Consecuencias

- `src/lib/server/tienda/pedidos.js` (el espejo y la lista cerrada), `src/lib/server/tienda/ventas.js`
  (el informe), la ficha (`fichaRoutes.js`, `Ficha.svelte`) y `src/lib/server/mcp/personas.js`;
  [tienda.md](../tienda.md) «Pedidos», [cuentas.md](../cuentas.md) e
  [interruptores.md](../interruptores.md) lo explican.
- gorrite aplica la migración 0095 antes del merge
  ([0028](0028-migraciones-antes-del-merge.md)) y aprieta «Traer pedidos» una vez en producción.
- Más datos personales en D1 (nombre y mail de quienes compraron en la tienda): entran en los backups
  de la base como el resto de las órdenes del sitio.
