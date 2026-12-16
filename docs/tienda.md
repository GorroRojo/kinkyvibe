# Tienda (espejo de Tiendanube)

La tienda online es Tiendanube ([tienda.kinkyvibe.ar](https://tienda.kinkyvibe.ar)). El sitio
guarda una **copia de solo lectura de sus productos** en D1 para mostrar un informe en el panel
(Ventas › Tienda), y otra **de sus órdenes** para Ventas › Tienda › Ventas y la ficha de cada persona
(abajo, «Pedidos»). Decisiones [0066](decisiones/0066-espejo-de-la-tienda.md) y
[0069](decisiones/0069-pedidos-de-la-tienda.md). Lo único que el sitio cambia en la tienda es la
**marca** de los productos («Unificar» y «Renombrar», abajo).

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
  (`order/paid`, `order/cancelled`, `order/updated`) llegan al mismo lugar y sirven para los
  avisos a admins y para el espejo de órdenes (abajo).
- **Informe** en `/admin/ventas/tienda` (solo admins):
  - las marcas agrupadas por parecido, con productos y productos con stock, para ver las repetidas
    («Badowska» y «Badoswka»);
  - cada marca contra los perfiles de Amigues («tiene perfil» / «sin perfil»);
  - el material que enlaza a productos de la tienda, con stock y precio, y los links que no llevan
    a ningún producto.
- **En la tienda solo cambia marcas**, a mano y con vista previa (abajo). Nada más del producto.

## Marcas: unificar, renombrar y deshacer

En la tabla «Marcas» de Ventas › Tienda (ítem `tienda-marcas` del [plan](plan.md)):

- **«Unificar»** (las marcas escritas de más de una forma): le admin elige la escritura que queda
  (o escribe otra) y cuáles se cambian (todas, por defecto).
- **«Renombrar»** (una marca escrita de una sola forma): le admin escribe el nombre nuevo.
- **Vista previa**: cada producto que cambia, con su marca de ahora y la nueva. No cambia nada.
- **«Aplicar»**: para cada producto, `PUT /products/{id}` con solo `{ brand }`, de a uno. El panel
  manda de a 20 productos por pedido y muestra el avance («Cambiando en la tienda… 20 de 45»); al
  final, cuántos cambiaron, los que fallaron con el motivo y **«Reintentar los que fallaron»**.
  Antes de cada uno se vuelve a mirar el espejo: un producto cuya marca cambió desde la vista
  previa no se toca. Después, la marca nueva va al espejo (`setMirrorBrand`).
- **«Deshacer»**, en la tarjeta «Cambios de marca» (los últimos 20 cambios): vuelve cada producto
  de esa tanda a la marca que tenía, con la misma vista previa y el mismo avance. Si alguien le
  cambió la marca después (en la tienda o con otro cambio), ese no se toca. Un «Deshacer» también
  se puede deshacer.
- **Solo admins y solo desde producción** (kinkyvibe.ar, rama `main`: `canWriteStore`, la misma
  condición que «Conectar avisos de la tienda»). Desde un preview o en local la vista previa anda
  (lee el espejo) pero «Aplicar» no: los previews leen la tienda real.
- **Registro**: cada producto cambiado queda en `tienda_marcas_cambios` (migración 0094: tanda,
  producto, marca de antes y nueva, admin y hora; «Deshacer» es otra tanda con `undo_of`) y cada
  pedido que cambió algo, en el registro de actividad (`tienda.marcas`). Los que fallan no se
  anotan: vuelven al panel para reintentarlos.
- **Ritmo**: la tienda acepta ráfagas de 40 pedidos y después 2 por segundo; pasado eso contesta
  429 y el cliente espera y reintenta (hasta 3 veces, `x-rate-limit-reset`). Unificar unos cientos
  de productos tarda un par de minutos.
- **Sin vueltas con los avisos**: cada cambio hace que la tienda mande `product/updated`. Como la
  fila del espejo quedó recién sincronizada, un aviso que llega en menos de 5 segundos no se pide;
  uno más tarde vuelve a pedir el producto y trae la misma marca. Los avisos nunca escriben en la
  tienda, así que no hay vuelta posible.
- **Vaciar una marca** (un producto con marca «?») no se puede todavía: la documentación no dice
  cómo se borra la marca con la API.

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
- **Los avisos no guardan la orden**: se pide a la API con los campos justos (`ORDER_FIELDS`: sin
  el cliente, el teléfono, el documento, la dirección ni el pago) y se usa para el aviso. Lo que sí
  queda de cada orden lo guarda aparte el espejo de órdenes, con su propia lista cerrada (abajo,
  «Pedidos»). De los avisos solo queda la marca de lo enviado en `telegram_admin_sent` (`tienda-venta:<id>`, `tienda-baja:<id>`,
  `tienda-reembolso-parcial:<id>`, `tienda-sin-stock:<día>:<id del producto>`,
  `resumen:<día>:tienda`), que se borra a los 30 días.
- **Repetidos y desordenados** (la tienda reintenta hasta 48 horas): cada aviso de orden se
  contesta enseguida (la tienda espera 3 segundos) y en segundo plano (`waitUntil`) se pide la
  orden y se decide por **cómo está ahora**, no por el nombre del aviso. Cada cosa sale una vez por
  orden y admin: un `order/paid` atrasado de una orden ya cancelada no avisa la venta, y una orden
  cancelada y después reembolsada avisa una sola baja.
- Como el trabajo va en segundo plano, si la API falla en ese momento el aviso se pierde (no hay
  reintento): el próximo `order/updated` de esa orden lo vuelve a intentar.

## Pedidos (espejo de órdenes)

Decisión [0069](decisiones/0069-pedidos-de-la-tienda.md) (aprobada por gorrite el 16/12). Código:
`src/lib/server/tienda/pedidos.js` (el único que escribe estas tablas) y
`src/lib/server/tienda/ventas.js` (el informe).

- **Qué se guarda** (`tienda_pedidos` y `tienda_pedidos_items`, migración 0095): de cada orden, el
  id, el número, las fechas (creada, pagada, cancelada), los estados (`status`, `payment_status`,
  `shipping_status`), el total y la moneda, y de quien compró **solo el nombre y el mail** (en
  minúsculas); de cada producto de la orden, el id del producto y de la variante, el nombre, la
  cantidad y el precio. **Nada más**: ni teléfono, ni documento, ni dirección, ni el objeto
  `customer`, ni datos del pago. Lo decide una lista cerrada (`orderToRow`, como la de
  [0058](decisiones/0058-detalle-de-cada-venta.md)): copia los campos permitidos y descarta lo demás
  que mande la API. Se piden solo esos campos (`ORDER_MIRROR_FIELDS`).
- **Cómo se llena**:
  - cada aviso de orden (`order/paid`, `order/cancelled`, `order/updated`) vuelve a pedir la orden a
    la API (nunca se usa el cuerpo del aviso) y la guarda; si la API dice que no existe, se saca. La
    misma orden sirve para los avisos a admins (se pide una vez). Si guardarla falla, los avisos
    salen igual;
  - **«Traer pedidos»** en Ventas › Tienda › Ventas: todas las órdenes de la tienda, de a 200 por
    página (con los reintentos del límite de pedidos de la API). Hace falta una vez, al prenderlo;
    se puede repetir (pisa lo que ya estaba);
  - la sincronización de la noche (06:00 UTC), después de los productos: las órdenes que cambiaron
    en los últimos 30 días, por si se perdió un aviso. Si falla, lo de los productos queda igual.
  - Guardar es idempotente: la orden se pisa entera y sus productos se reemplazan, en una tanda de
    D1 (una transacción).
- **Ventas › Tienda › Ventas** (`/admin/ventas/tienda/ventas`, solo admins), para los últimos 12
  meses, un año o todo:
  - por mes (por la fecha de pago, hora de Argentina): órdenes y total vendido, con el gráfico del
    panel y una tabla;
  - los productos y las marcas que más se vendieron (la marca sale del espejo de productos; un
    producto que ya no está cuenta como «Sin marca»), por lo que suman sus precios en las órdenes
    (sin descuentos ni envío);
  - **cuentan solo las órdenes pagadas y no canceladas**. Las que se pagaron y después se
    cancelaron, se reembolsaron enteras o se anularon («bajas») quedan afuera del total y se
    muestran aparte, en el mes en que se pagaron. Un reembolso parcial cuenta entero (la API no dice
    cuánto se devolvió) y la página lo avisa.
- **Compras en la tienda** (interruptor `tienda_compradores`, apagado por defecto): en la ficha de
  una persona (Comunidad › Personas › la persona y Comunidad › Cuentas › la cuenta, que son la misma
  ficha), un bloque con las órdenes de la tienda hechas con su mail: fecha, número, productos,
  total y estado. Se encuentra **solo por el mail en minúsculas** (el de la ficha o el de su
  cuenta). Lo mismo va en la lectura `persona` del conector de Claude (`compras_en_la_tienda`,
  [conector-claude.md](conector-claude.md)).
- **Quién lo ve**: solo les admins (`requireAdmin` en el panel; el conector es de admins). Nunca se
  muestra en el sitio público, ni a la persona en Mi rincón, ni a organizadores, ni en el bot de
  Telegram.
- **Se puede borrar**: las dos tablas se pueden vaciar y «Traer pedidos» las vuelve a llenar.

## `/tienda` en el bot

El bot público de Telegram contesta `/tienda <texto>` con hasta 5 productos del espejo (nombre,
marca, precio y un botón a la página del producto) y, si hay más, «Ver más en la tienda ↗» a la
búsqueda de la tienda (`/search/?q=<texto>`). Solo lee el espejo (publicados con stock o sin
límite), **nunca le pregunta a Tiendanube**. Solo con el bot (`telegram_bot`) y `tienda`
prendidos; si no, ni aparece en el menú «/». Detalle en [telegram.md](telegram.md) («`/tienda`»);
código en `src/lib/server/telegram/tienda.js`.

## Cómo se prende

1. gorrite aplica las migraciones 0092, 0094 y 0095 (preview y producción) antes del merge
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
5. En producción, en Ventas › Tienda › Ventas, **«Traer pedidos»** una vez. En un preview también
   anda (solo lee la tienda), pero copia nombres y mails reales a la base de los previews: mejor no.
   Para ver las compras en la ficha de cada persona, Ajustes ›
   Interruptores → **Tienda: compras en la ficha**.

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

- Cambiar un producto (16/12, en [nuvemshop.dev](https://nuvemshop.dev/api/resources/2025-03/product),
  donde se mudó la documentación): `PUT /products/{id}` cambia solo lo que se manda (lo que no va,
  queda) y contesta el producto entero; `variants` e `images` no se pueden mandar ahí (422).
  `brand` es un texto (no va por idioma). No dice cómo se vacía.

**Sin verificar todavía** (se ve en la primera sincronización real): si la firma de los avisos
viene en hexadecimal (la documentación la compara con `hash_hmac` de PHP; se aceptan hexadecimal y
base64) y la forma exacta de `categories` con `fields`.

## Código

- `src/lib/server/tienda/api.js`: el cliente (lee productos y órdenes, lista o registra avisos y
  cambia la marca de un producto).
- `src/lib/server/tienda/cambios.js`: aplicar y deshacer cambios de marca, y la lista de tandas.
  La vista previa está en `marcas.js` (`brandChanges`); la página, en
  `src/routes/(authed)/admin/ventas/tienda/` (`CambioMarcas.svelte`).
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
- `src/routes/api/cron/tienda/+server.js`: la sincronización del cron (`runTiendaSync` en
  `src/lib/server/scheduled.js`): los productos y las órdenes de los últimos 30 días.
- `src/lib/server/tienda/pedidos.js`: el espejo de órdenes (la lista cerrada, guardar, «Traer
  pedidos», la noche y las órdenes de un mail para la ficha).
- `src/lib/server/tienda/ventas.js` y `src/routes/(authed)/admin/ventas/tienda/ventas/`: Ventas ›
  Tienda › Ventas.
- «Compras en la tienda»: `src/lib/server/admin/fichaRoutes.js` (`fichaStoreOrders`),
  `src/lib/components/admin/personas/Ficha.svelte` y `src/lib/server/mcp/personas.js`.
