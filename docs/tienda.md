# Tienda (espejo de Tiendanube)

La tienda online es Tiendanube ([tienda.kinkyvibe.ar](https://tienda.kinkyvibe.ar)). El sitio
guarda una **copia de solo lectura de sus productos** en D1 para mostrar un informe en el panel
(Ventas › Tienda). Decisión [0066](decisiones/0066-espejo-de-la-tienda.md).

Todo va detrás del interruptor `tienda` (apagado por defecto; [interruptores.md](interruptores.md)).

## Qué hace

- **Espejo** (`tienda_productos`, migración 0092): una fila por producto con id, handle y link,
  nombre, marca (como está y normalizada), categorías, precio (el más bajo de sus variantes, el
  promocional si tiene), stock (la suma; vacío = sin límite), publicado, imagen, fechas y si es físico o digital (`requires_shipping`, migración 0093). **Nada de
  pedidos ni de clientes**: nada personal.
- **Se llena** con una sincronización completa (todas las páginas de productos; lo que ya no está
  en la tienda se saca del espejo): en el cron de las 06:00 UTC (después del backup, sin hacerlo
  fallar) y con **«Sincronizar ahora»** en Ventas › Tienda.
- **Se mantiene al día** con los avisos (webhooks) de la tienda: `product/created`,
  `product/updated` y `product/deleted` llegan a `POST /api/tienda/webhook`. Los de órdenes
  (`order/paid`, `order/cancelled`, `order/updated`) llegan al mismo lugar y solo sirven para los
  avisos a admins (abajo).
- **Informe** en `/admin/ventas/tienda` (solo admins):
  - las marcas agrupadas por parecido, con productos y productos con stock, para ver las repetidas
    («Badowska» y «Badoswka»);
  - cada marca contra los perfiles de Amigues («tiene perfil» / «sin perfil»);
  - el material que enlaza a productos de la tienda, con stock y precio, y los links que no llevan
    a ningún producto.
- **Nunca cambia productos en la tienda.** Lo único que escribe es el estado de los envíos todos
  digitales (abajo, «Archivos digitales»). Renombrar marcas viene después, con vista previa y aplicar
  (ítem `tienda-marcas` del [plan](plan.md)).

## Avisos a admins

Por Telegram, con el bot de admins (decisión [0067](decisiones/0067-avisos-de-la-tienda.md), que
sigue a [0041](decisiones/0041-telegram-para-admins.md) y
[0058](decisiones/0058-detalle-de-cada-venta.md); [telegram.md](telegram.md) «Avisos de la
tienda»). Código: `src/lib/server/tienda/avisos.js`.

- **Interruptores**: `tienda` más los del bot de admins (`telegram_bot`, `telegram_admin`) y
  `TELEGRAM_BOT_TOKEN`. Cada admin elige en «🔔 Mis avisos» (apagados por defecto).
- **Ventas de la tienda** (`tienda_ventas`):
  - con `order/paid` (o un `order/updated` de una orden pagada hace menos de 72 horas) se vuelve a
    pedir la orden a la API y sale «🛍 Venta en la tienda: orden #N · total», una línea por
    producto (hasta 20) y, en un bloque que se despliega, el nombre, el mail y la forma de envío;
  - con `order/cancelled` o `order/updated`: si la orden **se había pagado** y ahora está
    cancelada, reembolsada (toda o una parte) o con el pago anulado, un aviso corto con el número y
    el total. Una orden sin pagar que la tienda cancela sola no avisa nada;
  - lo que pasa al pagarse una orden es un paso aparte, `onTiendaOrderPaid(order, ctx)`: el aviso
    y la entrega de los archivos digitales (abajo).
- **Sin stock en la tienda** (`tienda_sin_stock`): cuando el espejo ve que un producto publicado
  pasó de tener stock a 0 (en un aviso de producto, en el cron o en «Sincronizar ahora»). Solo
  productos que ya estaban en el espejo: la primera sincronización no avisa nada. Varios juntos,
  en un solo mensaje.
- **Resumen diario**: a quien prendió «Resumen diario», desde las 9 (hora de Argentina), un mensaje
  de la tienda: órdenes pagadas desde ayer a las 9 y su total, y cuántas pagadas (abiertas) falta
  enviar. Dos o tres pedidos a la API por día.
- **Nada de órdenes en D1** (salvo los archivos digitales, abajo: el envío de cada orden con el mail y el nombre): la orden se pide a la API con los campos justos (`ORDER_FIELDS`: sin
  el cliente, el teléfono, el documento, la dirección ni el pago), se usa y se descarta. Solo queda
  la marca de lo enviado en `telegram_admin_sent` (`tienda-venta:<id>`, `tienda-baja:<id>`,
  `tienda-reembolso-parcial:<id>`, `tienda-sin-stock:<día>:<id del producto>`,
  `resumen:<día>:tienda`), que se borra a los 30 días.
- **Repetidos y desordenados** (la tienda reintenta hasta 48 horas): cada aviso de orden se
  contesta enseguida (la tienda espera 3 segundos) y en segundo plano (`waitUntil`) se pide la
  orden y se decide por **cómo está ahora**, no por el nombre del aviso. Cada cosa sale una vez por
  orden y admin: un `order/paid` atrasado de una orden ya cancelada no avisa la venta, y una orden
  cancelada y después reembolsada avisa una sola baja.
- Como el trabajo va en segundo plano, si la API falla en ese momento el aviso se pierde (no hay
  reintento): el próximo `order/updated` de esa orden lo vuelve a intentar.

## Archivos digitales

Decisión [0068](decisiones/0068-archivos-digitales-de-la-tienda.md). Código:
`src/lib/server/tienda/archivos.js` (la lógica), `archivosMail.js` (el mail), `archivosWeb.js` (el
interruptor y el envío por `deliver()`) y el paso `deliverTiendaFiles` de `onTiendaOrderPaid`
(`avisos.js`). Migración 0093.

- **Interruptor** `tienda_archivos` (apagado por defecto), además de `tienda`. No depende del bot
  de admins.
- **Los links** (Ventas › Tienda › **Archivos**, solo admins): se busca el producto en el espejo
  (sin buscar, salen los que tienen links y los que la tienda marca como digitales,
  `requires_shipping = false`); cada producto tiene hasta 20 links de Google Drive
  (`drive.google.com` o `docs.google.com`, https), cada uno con un nombre («Descargar» si queda
  vacío), para todas las variantes o para una (las variantes se piden a la API al abrir el
  producto), y se pueden ordenar y sacar. Por producto, además, una **nota para el mail** («El
  fanzine impreso sale a fines de enero») y **«Además tiene una parte física»**. Los archivos no se
  copian: siguen en Drive, sin vencimiento ni límite de descargas.
- **El mail** (asunto «Tus archivos de Kinky Vibe · orden #N», o «Tu archivo…» si es uno): la
  plantilla común de los mails, desde entradas@, con los links por producto y la nota. Sale por
  `deliver()`: en un preview, solo a `EMAIL_ALLOWLIST`; no lo frena `MAILS_PAUSED` (es de una
  compra). Tag de Resend `tienda-archivos`.
- **Cuándo sale**: en el paso de una orden pagada (`order/paid` o un `order/updated` de una orden
  pagada hace menos de 72 horas, ver «Avisos a admins»), si alguna línea de la orden tiene links
  (los de su variante o los de «todas»). Una orden pagada **antes de prender el interruptor** no
  recibe el mail sola (puede que ya se haya mandado a mano).
- **Una vez por orden**: `tienda_entregas` tiene una fila por orden. Antes de mandar se «toma» la
  fila en una sola sentencia (`claimed_at`): dos avisos juntos no mandan dos mails, y una fila ya
  enviada o cancelada no se toma sola. El mail va con la clave de idempotencia de Resend
  `tienda-archivos:<orden>`.
- **Si falla** (Resend no lo acepta, la orden no tiene mail): la fila queda «no salió» con el error,
  y les admins que prendieron «Ventas de la tienda» reciben por Telegram «⚠️ No salió el mail con
  los archivos de la orden #N…» (una vez por orden, sin datos de quien compró; `admin.tienda_archivos_error`).
  Se reintenta solo con los avisos siguientes y el cron, hasta 3 intentos.
- **Avisos perdidos**: el cron de cada 15 minutos (`/api/cron/recordatorios`) pide las órdenes
  pagadas de las últimas 72 horas (desde que se prendió el interruptor) con los campos justos
  (`SWEEP_ORDER_FIELDS`: número, estados, fecha de pago, productos, nombre y mail) y manda las que
  tienen archivos y no tienen fila (o la tienen pendiente o fallida con intentos de sobra). Un
  pedido a la API cada 15 minutos; sin ningún link cargado, ninguno.
- **Cancelada, reembolsada o anulada** (un aviso de baja, ver arriba): la fila pasa a «orden
  cancelada» y no sale más (ni con «Reenviar»). Los links de Drive no se pueden revocar: solo queda
  anotado. Un reembolso parcial no cambia nada.
- **Entregada en la tienda**: después de un mail que salió de verdad (no simulado) y **solo desde
  producción** (el build de `main`; nunca en local, en los tests ni en un preview), se piden los
  envíos de la orden (`GET /orders/{id}/fulfillment-orders`) y se marcan los que cumplen todo:
  - tipo `non-shippable`, todavía no `DELIVERED`;
  - todos sus productos tienen links, son digitales en el espejo (`requires_shipping = 0`) y no
    tienen marcada «parte física».

  A cada uno: si no está `DISPATCHED`, `PATCH` a `DISPATCHED` (la API pide eso para cargar eventos)
  y después `POST …/tracking-events` con `status: delivered` («Archivos digitales enviados por
  mail»), que lo pasa a `DELIVERED` (lo que recomienda la documentación en vez de poner `DELIVERED`
  a mano). Un evento repetido (400 «identical») cuenta como ya cargado. Una preventa con el impreso,
  o un envío que mezcla digital y físico, **no se marca**. Si falla, el mail queda enviado y el error
  dice «El mail salió, pero no se pudo marcar entregada…»; «Reenviar» lo vuelve a intentar.

- **Envíos digitales** (Ventas › Tienda › **Envíos digitales**, solo admins): los últimos 200, con
  orden, nombre y mail, productos, estado (por salir, enviado, no salió, orden cancelada), si se
  marcó entregada, intentos y el error. **«Reenviar»** manda otra vez con los links de ahora (si se
  arregló uno, va el nuevo); **«Cambiar el mail»** guarda la dirección nueva y manda otra vez.
  Quedan en Actividad.
- **Lo personal**: solo el mail y el nombre de quien compró, en `tienda_entregas`, y no se borran
  (para reenviar). Nada más de la orden. Nunca van a los logs.

## Cómo se prende

1. gorrite aplica la migración 0092 (preview y producción) antes del merge
   ([0028](decisiones/0028-migraciones-antes-del-merge.md)).
2. En Cloudflare (Workers & Pages → kinkyvibe → Settings → Variables and Secrets):
   - `TIENDANUBE_TOKEN` (**Secret**): el token de acceso de la app de la tienda;
   - `TIENDANUBE_STORE_ID` (Text): el id de la tienda (un número);
   - `TIENDANUBE_APP_SECRET` (Secret, **opcional**): el secreto de la app, para verificar la firma
     de los avisos.

   Sin `TIENDANUBE_TOKEN` o `TIENDANUBE_STORE_ID`, todo se apaga solo: el panel lo dice, el cron no
   hace nada y los avisos se contestan 200 sin hacer nada.

3. Ajustes › Interruptores → **Tienda: espejo de productos**. Primero en un preview: ahí se puede
   «Sincronizar ahora» (lee la tienda real, solo lectura) y mirar el informe.
4. En producción, desde **kinkyvibe.ar**: «Sincronizar ahora» y después **«Conectar avisos de la
   tienda»**. Desde un preview o en local el botón no anda (registraría los avisos de la tienda real
   en un deploy de prueba): lo decide `productionWebhookUrl` (rama `main` y origen
   `https://kinkyvibe.ar`). Conectar dos veces no duplica nada: solo registra los que faltan. Si
   ya estaban conectados los de productos, volver a tocarlo suma los de órdenes.
5. Archivos digitales: aplicar la migración 0093; en la app de la tienda, sumar los permisos
   `read_fulfillment_orders` y `write_fulfillment_orders` (si cambia el token, cargar el nuevo en
   `TIENDANUBE_TOKEN`); «Sincronizar ahora» (para saber qué productos son digitales); cargar los
   links en Ventas › Tienda › Archivos; y prender **Tienda: archivos digitales** en Ajustes ›
   Interruptores. Probarlo primero en un preview con una orden de prueba y la dirección en
   `EMAIL_ALLOWLIST` (desde un preview no se marca nada en la tienda).

## Los avisos

El cuerpo de un aviso es chico (`{ store_id, event, id }`) y se usa **solo como «este producto
cambió»** (`src/lib/server/tienda/webhook.js`):

1. Si existe `TIENDANUBE_APP_SECRET`, se verifica el header `x-linkedstore-hmac-sha256`: el
   HMAC-SHA256 del cuerpo crudo con ese secreto (sin firma válida, 401).
2. `store_id` tiene que ser el de `TIENDANUBE_STORE_ID`; si no, 200 sin hacer nada.
3. Se **vuelve a pedir el producto a la API** y se guarda lo que contesta la API; si ya no
   existe, se saca del espejo. Nunca se guarda nada del cuerpo, ni siquiera en `product/deleted`.
   Por eso, aunque no haya secreto, un aviso falso a lo sumo hace que se relea un producto.
4. Contra las ráfagas: un producto sincronizado hace menos de 5 segundos no se vuelve a pedir, y
   un `product/deleted` de algo que no está en el espejo no llama a la API.
5. Si la API falla, 502: la tienda reintenta (enseguida, a los 5, 10 y 15 minutos y después cada
   vez más espaciado, hasta 48 horas). Lo que se pierda lo arregla la sincronización de la noche.

## La API (lo que se verificó)

Contra la documentación oficial ([intro](https://tiendanube.github.io/api-documentation/intro),
[products](https://tiendanube.github.io/api-documentation/resources/product),
[webhooks](https://tiendanube.github.io/api-documentation/resources/webhook)), el 16/12/2026:

- Base `https://api.tiendanube.com/2025-03/{store_id}`; header `Authorization: Bearer <token>`.
- `User-Agent` obligatorio (sin él, 400): va `kinkyvibe.ar (https://kinkyvibe.ar)`, sin mails de
  personas.
- Páginas con `page` y `per_page` (hasta 200); `fields` para traer solo lo que usa el espejo (sin
  descripciones). Pasada la última página, la API contesta 404.
- Límite: balde de 40 pedidos que se vacía a 2 por segundo (429 con `x-rate-limit-reset`). Una
  sincronización completa son unas 7 páginas; ante un 429 se espera y se reintenta (hasta 3 veces).
- `name` y `handle` vienen por idioma (`{ es: … }`); los precios, como texto (`"7200.00"`); el
  stock `null` es sin límite.
- Avisos: `POST /webhooks` con `{ event, url }` (la URL tiene que ser HTTPS y no puede ser de
  tiendanube), y la tienda espera la respuesta 3 segundos.

- Envíos de una orden (16/12, [nuvemshop.dev](https://nuvemshop.dev/en-US/api/resources/2025-03/fulfillment-order),
  donde se mudó la documentación): permisos `read_fulfillment_orders` y `write_fulfillment_orders`;
  `GET /orders/{id}/fulfillment-orders`; tipos de envío `ship`, `pickup` y `non-shippable` (este,
  para productos que no se mandan); estados `UNPACKED` → `DISPATCHED` → `DELIVERED` (para
  `non-shippable` se puede saltar); los eventos de seguimiento (`POST …/tracking-events`) piden el
  envío ya `DISPATCHED`, y uno `delivered` lo pasa a `DELIVERED` (lo recomendado, en vez del
  `PATCH` directo); un evento idéntico a uno anterior da 400. Los productos traen
  `requires_shipping` (`false` = digital) y las líneas de la orden, `product_id` y `variant_id`.
- Órdenes (16/12): los avisos de órdenes traen solo `{ store_id, event, id }`; `status`
  `open`/`closed`/`cancelled` (más `cancelled_at`); `payment_status` `authorized`, `pending`,
  `paid`, `partially_paid`, `abandoned`, `refunded`, `partially_refunded` o `voided`; la tienda
  reintenta hasta 48 horas y los avisos pueden repetirse o llegar desordenados.

**Sin verificar todavía** (se ve en la primera sincronización real): si la firma de los avisos
viene en hexadecimal (la documentación la compara con `hash_hmac` de PHP; se aceptan hexadecimal y
base64) y la forma exacta de `categories` con `fields`.

## Código

- `src/lib/server/tienda/api.js`: el cliente (lee productos y órdenes, lista o registra avisos y
  marca entregados los envíos todos digitales).
- `src/lib/server/tienda/config.js`: las variables y `productionWebhookUrl`.
- `src/lib/server/tienda/sync.js`: el único que escribe `tienda_productos` (cada página, una sola
  sentencia con `json_each`).
- `src/lib/server/tienda/webhook.js` y `src/routes/api/tienda/webhook/+server.js`: los avisos.
- `src/lib/server/tienda/avisos.js`: los avisos a admins (ventas, bajas, sin stock y el resumen
  diario).
- `src/lib/server/tienda/archivos.js`, `archivosMail.js` y `archivosWeb.js`, y
  `src/routes/(authed)/admin/ventas/tienda/archivos/` y `envios/`: los archivos digitales.
- `src/lib/server/tienda/marcas.js`: la clave normalizada y los grupos de marcas (iguales sin
  mayúsculas, tildes, espacios ni signos, o con 1 letra de diferencia, 2 en las de 12 letras o
  más; las de menos de 5, solo iguales).
- `src/lib/server/tienda/reporte.js` y `src/routes/(authed)/admin/ventas/tienda/`: el informe.
- `src/routes/api/cron/tienda/+server.js`: la sincronización del cron (`runTiendaSync` en
  `src/lib/server/scheduled.js`).
