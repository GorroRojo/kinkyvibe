# Tienda (espejo de Tiendanube)

La tienda online es Tiendanube ([tienda.kinkyvibe.ar](https://tienda.kinkyvibe.ar)). El sitio
guarda una **copia de solo lectura de sus productos** en D1 para mostrar un informe en el panel
(Ventas › Tienda). Decisión [0066](decisiones/0066-espejo-de-la-tienda.md).

Todo va detrás del interruptor `tienda` (apagado por defecto; [interruptores.md](interruptores.md)).

## Qué hace

- **Espejo** (`tienda_productos`, migración 0092): una fila por producto con id, handle y link,
  nombre, marca (como está y normalizada), categorías, precio (el más bajo de sus variantes, el
  promocional si tiene), stock (la suma; vacío = sin límite), publicado, imagen y fechas. **Nada de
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
- **«En la tienda»** en el sitio: los perfiles y la Kinkipedia muestran productos con stock (abajo,
  «En el sitio»).
- **Nunca escribe en la tienda.** Renombrar marcas viene después, con vista previa y aplicar
  (ítem `tienda-marcas` del [plan](plan.md)).

## En el sitio

Ítem `tienda-perfiles` del [plan](plan.md). Código: `src/lib/server/tienda/vidriera.js` y
`src/lib/components/tienda/EnLaTienda.svelte`.

- **Perfiles**: en el editor del perfil (Comunidad › Perfiles), **«Marcas en la tienda»** (una por
  línea, como están escritas en la tienda; `data.tienda_marcas`, sin migración, hasta 10). En el
  informe, cada marca con un perfil parecido (por el nombre o por un link) tiene **«Vincular»**, que
  la suma a ese campo (con historial, como guardar en el editor); la que ya está dice «vinculado».
  Solo admins: Mi rincón no lo edita.
- **Kinkipedia**: en Etiquetas › «Entrada de la Kinkipedia», la tarjeta **«En la tienda»** (solo
  con el interruptor prendido) elige categorías de la tienda de las que tiene el espejo
  (`data.tienda_categorias` de la etiqueta: sus ids de Tiendanube, hasta 10).
- La página del perfil (`/amigues/<…>`) y la del término (`/wiki/<…>`) muestran **«En la tienda»**:
  hasta 8 productos **publicados y con stock** (sin límite o más de 0), los últimos que cambiaron,
  con foto (la de 480 px del CDN de la tienda), nombre, precio y link al producto, y **«Ver todo en
  la tienda»**: la búsqueda de la tienda (`/search/?q=`) con la primera marca o el nombre de la
  primera categoría (la búsqueda de Tiendanube encuentra por marca; el espejo no guarda la dirección
  de las categorías). Sin productos con stock, o con el interruptor apagado, no se ve nada.
- **Solo lee el espejo**, nunca la tienda, y en **una consulta** por página, en la misma ida a la
  base que el resto de la página (las tandas automáticas): la del perfil, por `brand_key` (índice
  de la migración 0095; sin aplicarla anda igual, recorriendo la tabla); la del término, con las
  categorías de la etiqueta (por el índice de `key`) y los productos (recorre el espejo, unas 1.200
  filas). Si la consulta falla, la página sale sin la sección. Sin JavaScript anda igual (son
  links).
- **Material**: los links a productos quedan como están aunque el producto se quede sin stock o ya
  no exista (la página del material no lee el espejo); el informe los marca.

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
  - lo que pasa al pagarse una orden es un paso aparte, `onTiendaOrderPaid(order, ctx)`: ahí se
    suma después la entrega de los archivos digitales.
- **Sin stock en la tienda** (`tienda_sin_stock`): cuando el espejo ve que un producto publicado
  pasó de tener stock a 0 (en un aviso de producto, en el cron o en «Sincronizar ahora»). Solo
  productos que ya estaban en el espejo: la primera sincronización no avisa nada. Varios juntos,
  en un solo mensaje.
- **Resumen diario**: a quien prendió «Resumen diario», desde las 9 (hora de Argentina), un mensaje
  de la tienda: órdenes pagadas desde ayer a las 9 y su total, y cuántas pagadas (abiertas) falta
  enviar. Dos o tres pedidos a la API por día.
- **Nada de órdenes en D1**: la orden se pide a la API con los campos justos (`ORDER_FIELDS`: sin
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

- Órdenes (16/12): los avisos de órdenes traen solo `{ store_id, event, id }`; `status`
  `open`/`closed`/`cancelled` (más `cancelled_at`); `payment_status` `authorized`, `pending`,
  `paid`, `partially_paid`, `abandoned`, `refunded`, `partially_refunded` o `voided`; la tienda
  reintenta hasta 48 horas y los avisos pueden repetirse o llegar desordenados.

**Sin verificar todavía** (se ve en la primera sincronización real): si la firma de los avisos
viene en hexadecimal (la documentación la compara con `hash_hmac` de PHP; se aceptan hexadecimal y
base64) y la forma exacta de `categories` con `fields`.

## Código

- `src/lib/server/tienda/api.js`: el cliente (solo lee productos y lista o registra avisos).
- `src/lib/server/tienda/config.js`: las variables y `productionWebhookUrl`.
- `src/lib/server/tienda/sync.js`: el único que escribe `tienda_productos` (cada página, una sola
  sentencia con `json_each`).
- `src/lib/server/tienda/webhook.js` y `src/routes/api/tienda/webhook/+server.js`: los avisos.
- `src/lib/server/tienda/avisos.js`: los avisos a admins (ventas, bajas, sin stock y el resumen
  diario).
- `src/lib/server/tienda/marcas.js`: la clave normalizada y los grupos de marcas (iguales sin
  mayúsculas, tildes, espacios ni signos, o con 1 letra de diferencia, 2 en las de 12 letras o
  más; las de menos de 5, solo iguales).
- `src/lib/server/tienda/reporte.js` y `src/routes/(authed)/admin/ventas/tienda/`: el informe.
- `src/lib/server/tienda/vidriera.js`: «En la tienda» (perfiles y Kinkipedia);
  `src/lib/server/tienda/vincular.js`: «Vincular»; `src/lib/server/etiquetas/tienda.js`: las
  categorías de una etiqueta.
- `src/routes/api/cron/tienda/+server.js`: la sincronización del cron (`runTiendaSync` en
  `src/lib/server/scheduled.js`).
