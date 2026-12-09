# Amigues y lugares (perfiles públicos)

Noche 3, bloque A (decisiones de gorrite del 1/10 y B3). El interruptor `perfiles_publicos`
**quedó prendido para siempre** ([interruptores.md](interruptores.md)): con base, todo esto
anda; la variable `PERFILES_PUBLICOS_ENABLED` ya no hace nada.

## Qué hace

- Las viejas fichas de amigues (`.md`) pasaron a ser **perfiles** (`perfil` en
  [objetos.md](objetos.md)) de tipo **persona**, **proyecto** o **lugar**, con **las mismas
  direcciones** (`/amigues/Gorro_Rojo` sigue andando). **Solo la base**: los `.md` ya no están en
  el repo ([0032](decisiones/0032-borrar-los-md.md); el último commit con ellos tiene el tag
  `posts-md-final`).
- `/amigues` es la página pública de perfiles: lista (con filtro `?tipo=`, que conserva las
  etiquetas `?tags=` y la búsqueda elegidas) y página de cada uno. El filtro no muestra el botón de
  un tipo sin ningún perfil que quien mira pueda ver (por ejemplo «Lugares» sin lugares públicos),
  salvo el elegido; `?tipo=` anda igual con todos.
- **"Es mi perfil"**: cualquier cuenta pide hacerse cargo de un perfil que ya existe, tenga o no
  el permiso "puede tener perfiles" (gorrite, 26/10: en vez de un canal para pedir el permiso,
  reclamar un perfil). Pedir no da nada: une admin lo revisa en el panel y lo aprueba (la cuenta
  pasa a ser dueñe) o lo rechaza; para aprobarlo, la cuenta tiene que tener el permiso (el panel
  lo avisa y une admin se lo da antes). Mi rincón, sin el permiso, tiene la tarjeta «¿Ya estás en
  Amigues?» que lo explica, y a cualquier cuenta que pidió alguno le lista sus pedidos con su estado
  (pendiente, aprobado, no aprobado; [cuentas.md](cuentas.md)). Si el último no se aprobó, la
  página del perfil dice «no aprobado» en vez de volver a ofrecer el botón, y el servidor no acepta
  otro pedido de esa cuenta para ese perfil.
- **Aprobación**: un perfil nuevo creado por una cuenta aparece en `/amigues` recién cuando une
  admin lo aprueba. Hasta entonces lo ven solo quienes lo gestionan y les admins.
- **Ocultar desde el panel** (la ficha del perfil, `hideProfile` en
  `src/lib/server/admin/cuentas.js`): lo pone oculto y, en la misma tanda de `saveObject()`, le
  saca la aprobación (la misma sentencia que «Sacar de Amigues», `unapproveStatement` en
  `src/lib/server/amigues/approvals.js`). Quien lo gestiona lo sigue editando en Mi rincón, pero si
  le vuelve a cambiar la visibilidad no reaparece hasta que une admin lo apruebe de nuevo (queda
  «para aprobar»).
- **Suspender la cuenta** de quien gestiona un perfil (la ficha de la cuenta, ver
  [cuentas.md](cuentas.md#suspender-una-cuenta)) no oculta sus perfiles: siguen como estaban
  hasta que une admin los oculta o los borra desde acá.
- **Lugares desde las cuentas** (decisión de gorrite,
  [0022](decisiones/0022-lugares-desde-cuentas.md)): una cuenta con el permiso de perfiles crea un
  lugar en Mi rincón → Perfiles y completa su dirección. No aparece en el sitio (ni en `/amigues`,
  ni en su página, ni en los eventos) hasta que une admin lo aprueba en **Eventos → Lugares →
  "Para aprobar"** (lista con CSV; aprobar o rechazar, que lo borra). Los que crea une admin y los
  importados nacen aprobados. Un lugar oculto no está en "Para aprobar" ni en "Rechazados" (ocultar
  le saca la aprobación, pero aprobarlo ahí no lo volvería a mostrar). Código:
  `src/lib/server/amigues/pendingVenues.js`.
- **Lugares**: dirección, barrio, ciudad, ubicación (lat/lng), accesibilidad, cómo llegar, mapa de
  OpenStreetMap y sus eventos. **Privacidad de la dirección** por lugar con cambio por evento.
- Panel: **Perfiles** (`/admin/comunidad/perfiles`) es la única lista de perfiles (decisión de gorrite del
  1/10; "Amigues" queda solo como nombre del directorio público `/amigues`): filtros por tipo,
  origen y estado, CSV, «Para aprobar» y los pedidos "Es mi perfil". El editor edita el perfil en
  la base (publica al guardar, con aviso de conflicto), con su imagen elegida en el selector de la
  biblioteca (R2, edge `avatar`, [imagenes.md](imagenes.md)); también **Perfiles → Clasificar**
  (la clasificación «a confirmar») y **Eventos → Lugares**. La dirección vieja `/edit/amigues/<ficha>` lleva al editor.

## Solo la base

Los perfiles viven solo en la base; sin base no hay perfiles. Lo que el sitio leía de los `.md`
sale de los perfiles (`src/lib/server/amigues/asPost.js`): las listas (`sitePosts`), les autores
de un evento o material y los pronombres de las @menciones. «Descargar todo» los vuelve a dar como
`.md` ([contenido.md](contenido.md)). Las fichas que se importaron de los `.md` siguen en
`profile_sources` (dirección vieja y clasificación). La base local y la de las pruebas cargan las
fichas públicas desde la semilla (`src/lib/server/semilla/amigues.json`, con el mismo importador).

## Borrar un perfil desde el panel

El editor de un perfil tiene «Borrar…», que lleva a la página de
confirmación de siempre (`/admin/borrar/amigues/<dirección>`: lo que depende del perfil y, si hay
algo, escribir la dirección para confirmar).

- **Todo perfil vive solo en la base** (los creados en el panel, los lugares, los de las cuentas y
  también las fichas importadas de los viejos `.md`): se borra en la base, al toque y sin GitHub. Es el borrado suave del objeto
  (`deleted_at` con `saveObject()`, con su revisión en `object_revisions`); «Deshacer» y
  «Recuperar» (Actividad) lo vuelven atrás. Las relaciones (el edge `lugar` de los eventos,
  personas con rol, integrantes, quién lo gestiona) **quedan guardadas**: quienes las leen ya se
  saltean los perfiles borrados (`visibleWhere`, `getEdges`, `eventVenue`), así que dejan de
  aparecer y vuelven al deshacer. Un evento cuyo lugar se borró muestra su «Dónde» en texto libre,
  si tiene (también en los mails de las entradas): la página de borrar lo avisa.
- **Ficha del perfil en Comunidad › Cuentas** (`/admin/comunidad/cuentas/perfiles/<id>`):
  «Borrar el perfil» usa el mismo borrado (`deleteDbProfile`, con su fila `objeto:perfil:<id>` en
  `panel_deletions`), así que muestra «Deshacer» enseguida (`?/deshacer`,
  `undoDbProfileDeletionById`) y queda en «Recuperar» de Actividad (gorrite, 4/10).
- Antes, una ficha importada que tenía `.md` se borraba con un commit en GitHub: ya no («solo
  base»).

Código: `deleteDbProfile` y `deleteBackend` en `src/lib/server/admin/deletions.js`; pruebas en
`deletions-db.test.js` y `src/routes/(authed)/admin/borrar/borrar.test.js`.

## Una base nueva (orden recomendado)

1. Aplicar las migraciones `0017_amigues_lugares.sql` y `0024_perfil_fuente_proyecto.sql`
   (gorrite, como siempre: ver [datos.md](datos.md)).
2. Las fichas viejas ya no se importan desde el panel (0032). En una base local o de pruebas, la
   semilla las carga (`npm run db:semilla`); producción ya las tiene.
3. Revisar la clasificación ("a confirmar"): confirmar o cambiar cada una (también hay CSV).
4. Cargar los lugares en **Eventos → Lugares** y vincular los eventos (ahí o en el «📍 Lugar» del
   formulario de cada evento).

Demo con datos inventados: `node scripts/demo/n3-amigues.js` y después `npm run dev:admin`.

## Lo que nunca se tiene que romper

- **Un solo camino de escritura**: los perfiles se escriben con `saveObject()`. Las tablas de
  apoyo de la migración 0017 van en la misma tanda (`also`) o desde el panel.
- **La semilla no pisa nada**: si un perfil se editó (su `version` ya no es la de la importación)
  o se borró, volver a cargar la semilla no lo toca (lo informa).
- **Lista blanca**: las páginas reciben `publicProfile()` (src/lib/server/amigues/profiles.js),
  nunca el objeto. **El contacto se muestra** (decisión de gorrite,
  [0023](decisiones/0023-contacto-publico.md)): los links, el mail y el teléfono de la ficha
  (públicos a propósito, están en el repo) salen en "Contacto" de la página del perfil o del lugar
  (`contactItems()` en `src/lib/utils/perfiles.js`: solo links web, `mailto:` y `tel:`). Los links
  web (y el botón del primero) llevan `rel="nofollow ugc noopener noreferrer"`: los escribe quien
  gestiona el perfil, como el texto. El cumpleaños y la identidad de género se importan pero no se muestran, como antes.
- **Quienes gestionan no se muestran nunca**; integrantes de un proyecto, solo con `show_members`,
  solo aceptades, aprobades y visibles para quien mira.
- **«Se muestra al público» es una sola regla** para perfiles y lugares: quien mira lo puede ver
  (`visibleWhere`), no está oculto (tampoco para admins: para eso está el panel) y está aprobado.
  En SQL, `shownProfileWhere` (o `shownProfileSql` si la consulta ya filtra por visibilidad); con
  el objeto ya leído, `isShownProfile` (los dos en `src/lib/server/amigues/profiles.js`). La usan
  las listas de /amigues, las listas del sitio y el contador de no listadas
  (`src/lib/server/contenido/posts.js`), los integrantes de un proyecto y el lugar de un evento
  (`linkedVenueView` en `venues.js`). La prueba `shown.test.js` compara SQL y JS en todas las
  combinaciones de visibilidad, aprobación, borrado y quien mira.
- **/amigues sin sesión se recuerda** por isolate con la marca del contenido (`contentStampOf`:
  perfiles, aprobaciones, importaciones e imágenes) y el árbol de etiquetas: un pedido que no
  cambia nada hace una sola consulta (antes, dos). Con sesión se arma cada vez (una cuenta o une
  admin pueden ver más).
- **La página de un perfil no espera de a una consulta** (la base está lejos: cada consulta que
  espera a otra es una ida y vuelta). La dirección (primero la vieja de una ficha importada,
  después la del objeto), el perfil, si está aprobado, su imagen y el rol de la cuenta salen en
  una consulta (`findPublicProfile`, que es `findPublicProfiles` con una dirección); la lista de
  publicaciones, a la par. Después, a la par: les autores (todes en una consulta), los
  integrantes (con su aprobación, en una), los eventos de un lugar, "Es mi perfil", «Participa
  en» y lo demás. Quién ve qué no cambia. `perfil-consultas.test.js` (al lado de la ruta) fija
  cuántas consultas y tandas en fila hace, sin sesión, con cuenta y como admin.
- **"Es mi perfil" no revela nada**: la misma respuesta haya o no otros pedidos o dueñes; cada
  cuenta ve solo su pedido. Límites: 5 por día por cuenta y 10 por conexión.
- **El HTML del texto se limpia en el servidor** con `rehype-sanitize` (el esquema de GitHub,
  ajustado en `src/lib/server/amigues/sanitize.js`, el único lugar que lo decide): lista corta de
  etiquetas; sin scripts, estilos, `on…`, `javascript:`, `data:`, `accesskey` ni `tabindex`;
  `id`/`name` con prefijo. Las imágenes (`<img src>`) solo de la biblioteca propia, como la imagen
  del perfil: `/media/…` (fuera de producción, también la misma imagen en
  `https://kinkyvibe.ar/media/img/…`, como las imágenes viejas de `legacyMedia.js`); una imagen
  de otro sitio queda sin `src`.
- **La dirección de un lugar nunca sale de su nivel** (abajo).
- **Los datos estructurados y la tarjeta de contacto tampoco**: el JSON-LD (`ProfilePage`), la
  h-card y `/amigues/<perfil>/contacto.vcf` usan solo lo que muestra la página (el contacto de
  `contactItems()` y la dirección según el nivel). Ver [seo.md](seo.md).
- **La dirección estructurada** (`venuePostalAddress` en `src/lib/utils/venues.js`) es una sola
  para el perfil del lugar y para sus eventos: calle (`streetAddress`) solo en «Nombre +
  dirección» y «Sólo dirección»; barrio y ciudad (`addressLocality`) también en «Sólo barrio»;
  nada en «Sólo Nombre» y «Nada». En un evento, el `Place` lleva el link al lugar (`url`, `@id`)
  solo en los niveles que lo muestran. Si al evento le falta la dirección, va la ciudad o el país
  de su etiqueta de región (AMBA, Córdoba, Montevideo…; `regionAddress` en `eventPlace.js`), que la
  página ya muestra; con el lugar oculto, ese `Place` va sin nombre. Las pruebas por nivel están en
  `venues.test.js` y `eventPlace.test.js`.

## Buscadores: «No aparecer en buscadores»

Decisión de gorrite (auditoría de comunidad, octubre de 2026): los perfiles de persona públicos
**aparecen en Google por defecto**, pero quienes gestionan el perfil pueden sacarlo de los
buscadores sin esconderlo del sitio. Es `data.noindex` del perfil (sin migración: va en el JSON
del objeto; apagado no se guarda), y la única regla que lo lee es `profileNoindex()`
(`src/lib/server/objects/types/perfil.js`): **solo perfiles de persona**. Un proyecto o un lugar
quiere que lo encuentren, y un lugar ya tiene la privacidad de su dirección y «No listado»; el
tipo `perfil` rechaza el campo en los otros.

- **Dónde se elige**: Mi rincón → Perfiles → el perfil → «Buscadores» (una casilla, con el texto de
  qué hace y qué no). Les admins lo ven y lo cambian en el editor del panel y lo ven en la ficha
  del perfil (Comunidad → Cuentas → Perfiles: «Buscadores»).
- **Qué hace**: la página lleva `<meta name="robots" content="noindex">` y la cabecera
  `X-Robots-Tag: noindex` (también `contacto.vcf`); sale del sitemap y nunca va a IndexNow (las dos
  usan `inSitemap` de `src/lib/utils/seo.js`, que mira `meta.noindex` del post del perfil); no lleva
  datos estructurados (ni el `ProfilePage` con `sameAs`, mail y teléfono); y la vista previa al
  compartir (Open Graph y Twitter) va sin la foto ni la presentación: la tarjeta del sitio y
  «<nombre> en Amigues de Kinky Vibe».
- **Qué no cambia**: para quien entra, la página es la misma (foto, texto, contacto, h-card), el
  perfil sigue en /amigues, en «Más cosas de…», en el buscador del sitio y en `/api/posts`. Quienes
  lo gestionan y les admins ven en la página el aviso «No aparece en buscadores». El modo inline
  del bot de Telegram tampoco cambia (decisión de gorrite).
- **Qué no puede hacer** (lo dice el editor): Google tarda en sacar una página que ya tenía; las
  copias que guardaron otros sitios (archivos, capturas, vistas previas ya mandadas) no se borran.
  «Solo personas con cuenta» u «Oculto» ya sacan el perfil de todo lo público.
- Lo prueban `perfil-noindex.test.js` (al lado de la ruta del perfil), `sitemap.test.js` e
  `indexnow.test.js`.

## Trayectoria (prototipo)

Con el interruptor `perfil_cv` (apagado), el editor del panel suma «Trayectoria»: afiliación (una
línea) y formación, experiencia y habilidades (una cosa por línea). La página del perfil la muestra
en «Trayectoria», dentro del `h-resume` que ya tiene, con `p-affiliation`, `p-education`,
`p-experience` y `p-skill`. Son campos del tipo `perfil` (sin migración); apagado, viajan ocultos
en el formulario para que guardar no los borre. `cvOf` en `src/lib/server/amigues/profiles.js`.
Mi rincón y el conector todavía no los editan.

## Privacidad de los lugares

Cada lugar tiene un nivel por defecto (`venue_privacy`; sin elegir: **la dirección completa**,
decisión de gorrite; también
vale para los lugares ya guardados sin nivel) y cada evento lo puede cambiar
(`data.privacy` del edge `lugar` del evento), y el del evento manda. Quien no quiera la
dirección pública elige otro nivel; el valor por defecto se decide en un solo lugar,
`DEFAULT_VENUE_PRIVACY` en `src/lib/utils/venues.js`:

| Nivel     | En el panel                       | En la página del evento                          | ¿El lugar lista el evento? |
| --------- | --------------------------------- | ------------------------------------------------ | -------------------------- |
| `public`  | "Nombre + dirección"              | nombre (link), dirección, mapa, etc.             | sí                         |
| `name`    | "Sólo Nombre"                     | solo el nombre (link al lugar)                   | sí                         |
| `address` | "Sólo dirección"                  | dirección, barrio, ciudad y mapa (sin el nombre) | no                         |
| `area`    | "Sólo dirección parcial (Barrio)" | solo barrio y ciudad (sin nombre)                | no                         |
| `hidden`  | "Nada"                            | "Lugar a confirmar"                              | no                         |

Los textos del panel salen de un solo mapa, `VENUE_PRIVACY_LABELS` en `src/lib/utils/venues.js`
(los eligió gorrite); en un evento, la opción de heredar dice "Igual que el Lugar (<nivel>)".

**Sólo dirección** (`address`, gorrite en #153) es para un lugar cuyo nombre delataría a alguien
(una casa particular): la página del evento y el `.ics` muestran la dirección y el mapa (decisión
de gorrite), pero no el nombre, el link, "cómo llegar" ni "accesibilidad" (textos libres que
pueden nombrarlo). Por lo mismo la página del lugar, que siempre muestra el nombre, no lista esos
eventos, y si el nivel por defecto del lugar es este, su página se ve como "Sólo Nombre" (sin la
dirección). La migración 0027 agregó `address` al CHECK de la tabla vieja `event_venues`; en el
edge, el nivel se valida en código (`isVenuePrivacy`).

En `name`, `area` y `hidden` aparece "Te mandamos la dirección con tu entrada" si el evento vende
entradas en el sitio; si no (no hay entrada que la lleve), no aparece ningún aviso (decisión de
gorrite, 9/10). En todos los
niveles **quien compró recibe el lugar completo** (nombre y dirección) en el mail de confirmación,
en los recordatorios y en la página de su entrada (con la compra aprobada). «Cómo llegar» y
«Accesibilidad» van en esos mails solo cuando la página del evento se los muestra a cualquiera
(nivel «Nombre + dirección»; `venueNotesForMail`, [mails.md](mails.md)).

La página del lugar muestra su ubicación según su nivel por defecto (el mapa, solo con
"Nombre + dirección").

**El mapa** (`VenueMap.svelte`): baldosas de OpenStreetMap como imágenes comunes con
`loading="lazy"` (sin librerías, scripts ni iframes de afuera, así que no hace falta tocar la CSP),
alto fijo (no corre nada al cargar) y ancho que se adapta al celular con el punto en el centro.
Abajo, «Abrir en OpenStreetMap» y el crédito «© colaboradores de OpenStreetMap» (el botón de
indicaciones «Cómo llegar» se sacó por pedido de gorrite, 4/10; la sección escrita «Cómo llegar»
del lugar y «Ver en Google Maps» siguen). Sale solo en "Nombre + dirección"
y "Sólo dirección": en los demás niveles el servidor no manda `lat`/`lng` (`venueView`; lo prueban
`venues.test.js` y `VenueLocation.test.js`). En la página del evento va chico en «Cuándo y dónde», arriba de «Ver en
Google Maps» (y no en un evento cancelado), con «Cómo llegar» y «Accesibilidad» en su propia
tarjeta más abajo (`src/lib/components/evento/`). Un evento con solo el «Dónde» en texto libre
no tiene mapa: no se geocodifica ni se inventa una ubicación.

**Sin filtraciones**: el sitemap, el RSS, el `.ics`, `/api/posts` y las imágenes para compartir
llevan de los perfiles solo lo que muestra `/amigues` a cualquiera (aprobados, no ocultos, con la
lista blanca de `publicProfile`; nunca la dirección de un lugar). La prueba
`src/routes/(content)/amigues/amigues-routes.test.js` planta un lugar oculto y revisa todas esas
salidas (también el buscador) y los datos de las páginas. Si un evento tiene
`location` escrita, es pública: Eventos → Lugares avisa para sacarla.

**El buscador** sigue la regla de gorrite: si quien busca ya tiene una forma de llegar a algo
navegando, lo puede encontrar buscando; nunca más. El índice es uno solo para todes (se recuerda
en el servidor), así que es lo que alcanza une visitante sin cuenta. Con base, lleva los lugares **listados** (están en `/amigues`) y los **no listados a los que lleva
el link de un evento visible** (listado y publicado, con el nivel «Nombre + dirección» o «Sólo
Nombre», y el lugar visible y aprobado: lo mismo que decide el link en la página del evento,
`linkedVenues` en `src/lib/server/amigues/venues.js`). De cada lugar, lo que muestra su página:
nombre, descripción, etiquetas y, si su nivel por defecto los muestra (`venuePageLevel` en
`src/lib/utils/venues.js`), barrio y ciudad. **Nunca la calle y número**, «cómo llegar» ni
«accesibilidad», ni en qué eventos está. Código: `src/lib/server/search/siteIndex.js`.

**«Dónde» sin lugar** (sitios de una sola vez que no son un Lugar: una plaza, un bar): el editor de
eventos tiene «Dónde» (el `location` en texto libre de siempre) y un **link al mapa** opcional
(`location_map`, solo https de OpenStreetMap o Google Maps; lo valida el guardado). La página del
evento los muestra («Ver en el mapa»; con nombre `location_name` y dirección, «Nombre ·
Dirección», o lo que haya de los dos) y el `.ics` lleva el texto en `LOCATION` y el link en la
descripción. «Online» solo si el evento es online; sin nada cargado no dice nada (antes decía
«Online»). Los datos estructurados de schema.org siguen lo mismo (`eventPlaceSchema`). Si el evento
tiene lugar en «Sucede en», **manda el lugar** y no se usa ni el texto ni el link de `location`. Si la
base falla al leer el lugar, las páginas del evento hacen como con un lugar oculto («Lugar a
confirmar», a lo sumo la región) y tampoco usan el «Dónde» del .md (`eventPageVenue`). Todo en
`src/lib/utils/eventPlace.js` (`eventPlace`, `eventPlaceSchema`, `checkMapLink`).

**Online o presencial: una sola regla**, `eventMode(meta, { hasVenue })` en `eventPlace.js`
(`'online' | 'presencial' | ''`; no hay eventos híbridos). En orden: un lugar vinculado manda
(presencial); `modalidad: online | presencial`; un «Dónde» que dice solo «Online», «Virtual»,
«Zoom», «Meet»… (`ONLINE_WORDS`, sin importar mayúsculas, tildes ni puntuación), online; cualquier
otro «Dónde» (nombre o dirección), presencial, aunque tenga la etiqueta Online; sin «Dónde», la
etiqueta Online (o «virtual»), online; sin nada, `''`. La usan la página («Cuándo y dónde» y su
ícono), el `.ics`, schema.org, el carrusel y la imagen para compartir (`placeShort`), el panel
(`online` de la lista de eventos), «Qué falta» y la revisión de «Nuevo evento», «Importar de
eventos» y el importador de la planilla (`isOnlineWord`). El texto «Nombre · Dirección» es
`placeLine` (también en los mails y en las partes de un taller).

**La venta de entradas usa la misma regla** (decisión de gorrite): `isOnlineEvent(meta, { hasVenue })`
(en `eventPlace.js`) es `eventMode(...) === 'online'`, ver [tickets.md](tickets.md#eventos-online).
La venta lee el lugar vinculado de la base (`eventsWithVenue`) y el editor de entradas usa el
«Lugar» elegido. Antes tenía su propia regla (`modalidad`, o la etiqueta Online sin `location`) y
difería en dos casos, que ahora coinciden: la etiqueta Online con solo un nombre de lugar es
presencial (QR y puerta) y un «Dónde» «Online» sin etiqueta ni `modalidad` es online. Los mails,
la página de compra y la de cada entrada dicen «Online» cuando la venta lo dice (`salePlaceText`),
para que coincida con el link en vez del QR.

**¿Queda grabado?** (eventos online): la clave `grabado` del texto del evento (`true` = «Queda
grabado», `false` = «No queda grabado», sin la clave = no se dice; va en `extra`, como `modalidad`).
`recordedLine` (en `eventPlace.js`) también acepta lo escrito a mano («sí», «no», «true»…). En el
formulario de eventos (crear, duplicar y editar) es el select «¿Queda grabado?» de «📍 Lugar», que
sale solo si el evento es online con la regla de arriba (con la modalidad de Entradas si la venta
está prendida); «Sin decir» borra la clave y duplicar la copia. La página del evento lo muestra
abajo de «Online» en «Cuándo y dónde» y los posts de Instagram, como segunda línea del lugar
([panel.md](panel.md#instagram)). El conector de Claude lo cambia con `propiedades`
(`{ "grabado": true }`, `null` la borra). Los mails, el `.ics` y los volantes no lo dicen.

**Elegir el lugar desde el evento** (pedido de gorrite): el formulario de eventos (crear, duplicar y
editar) tiene la sección **«📍 Lugar»** (`PlaceSection.svelte` en
`src/lib/components/admin/event-form/`): un buscador de lugares (también los ocultos, no listados y
sin aprobar, marcados; con su dirección, barrio y ciudad, porque es el panel), el nivel para este
evento («Igual que el Lugar (…)» o los otros), **«Editar»** el lugar elegido (nombre, dirección,
barrio y ciudad, sin salir del formulario; se guarda en el perfil como desde su editor, con
`profile.update` en el registro) y **«+ Crear lugar»** (nombre y dirección; nace **no listado** en
Amigues salvo que se elija «Público», como al importar lugares desde los eventos: `venueListing`).
No listado no es oculto: el evento lo muestra según su nivel. Con un lugar, el «Dónde» en texto
libre queda plegado («Usar texto libre en vez de un lugar»), como en las páginas públicas. Guardar
escribe el edge `lugar` del evento con `setEventVenue`/`removeEventVenue` (y el registro), se guarde
el texto del evento: **el texto no cambia por el lugar** (salvo la fecha de
«Actualizado», que se pone como en cualquier guardado: cambiar solo el lugar en Editar también la
actualiza, decisión de gorrite). Al crear, el lugar se vincula recién cuando el evento se creó (si
crear falla, no se
vincula nada); al duplicar, arranca con el lugar del original. La ficha del evento muestra el lugar
y su nivel con «Cambiar». Código: `src/lib/server/amigues/eventFormVenue.js` y
`src/lib/utils/venueChoice.js`.

**Mapa**: baldosas de OpenStreetMap como imágenes comunes (sin librerías ni scripts de afuera; el
sitio no tiene CSP de imágenes en las páginas públicas, así que no hizo falta tocar
`securityHeaders.js`) y el link "Ver en OpenStreetMap".

**«Buscar en el mapa»** (pedido de gorrite): en el editor de un lugar del panel (Perfiles →
lugar) y en el de Mi rincón (el lugar que gestiona una cuenta, `/mi-rincon/perfiles/[slug]`), al
lado de la dirección, un botón que busca la dirección, el barrio y la ciudad (con
«Argentina» al final) en **Nominatim**, el buscador de OpenStreetMap, y muestra hasta 5
resultados con una vista previa del mapa (las mismas baldosas que `VenueMap`, sin librerías). El
punto se ajusta con un clic en la vista previa o con las flechas, y **«Usar esta ubicación»**
completa la latitud y la longitud; **no se guarda nada hasta guardar el formulario**. Sin
resultados: «No encontramos esa dirección. Probá agregando la ciudad o el barrio.». Con el botón
al lado, la explicación de la latitud y la longitud dice que se completan solas (y que se pueden
corregir a mano); donde no hay botón, sigue explicando cómo copiarlas de openstreetmap.org.

- **La dirección sale del sitio solo cuando alguien aprieta el botón** (une admin o quien gestiona
  el lugar): se manda a Nominatim (OpenStreetMap) desde el servidor, nunca desde el navegador,
  nunca sola, nunca para visitantes y nunca para el «Dónde» en texto libre de un evento. La
  privacidad del lugar no cambia: las coordenadas se siguen mostrando solo en los niveles que
  muestran la dirección.
- Endpoints (por POST para que la dirección no quede en URLs; las mismas respuestas y los mismos
  mensajes):
  - `POST /admin/geocodificar`: solo admins.
  - `POST /mi-rincon/geocodificar`: una cuenta con sesión que **gestiona al menos un lugar** (con
    el permiso de perfiles), así no sirve de buscador gratis para cualquier cuenta. Sin sesión,
    401; sin lugar, 403 («Buscar en el mapa es para quienes gestionan un lugar.»). Además, **10
    búsquedas cada 10 minutos por cuenta** (`rate_limits`, bucket `nominatim:a:<hash del id>`; se
    cuentan también las que salen de la memoria, no las que llegan sin dirección), así una cuenta
    no se queda con el pedido por segundo del sitio: «Hiciste muchas búsquedas seguidas. Esperá
    unos minutos y probá de nuevo, o cargá los números a mano.» (429).
- Política de uso de Nominatim: User-Agent `kinkyvibe/1.0 (+https://kinkyvibe.ar; …)` sin mails,
  **un pedido por segundo para todo el sitio** (`rate_limits`, bucket `nominatim`, compartido por
  los dos endpoints; sin base no se pide nada) y las búsquedas repetidas salen de una memoria de
  24 h del Worker.
- Código: `src/lib/server/geocode/nominatim.js` (la búsqueda), `src/lib/server/geocode/web.js`
  (cuerpo, respuestas, mensajes y límite por cuenta), `src/routes/(authed)/admin/geocodificar/`,
  `src/routes/(content)/mi-rincon/geocodificar/` y
  `src/lib/components/amigues/VenueGeocoder.svelte` (recibe el endpoint y las clases de cada
  página; `osmMovePoint` en `src/lib/utils/venues.js` mueve el punto).

**"Ver en Google Maps"** (pedido de gorrite): un link común (sin mapa embebido) en la página del
evento y en la del lugar, solo en "Nombre + dirección" y "Sólo dirección". Busca el punto si el
lugar lo tiene y, si no, la dirección; en "Sólo dirección" la búsqueda nunca lleva el nombre
(`googleMapsLink` en `src/lib/utils/venues.js`).

## Importar de eventos

**Eventos → Lugares → «Importar de eventos»** (`/admin/eventos/lugares/importar`, solo admins)
arma lugares con el «Dónde» que ya tienen los eventos (`location_name`, `location`,
`location_map`). Lee todos los eventos con los mismos lectores que el sitio (`sitePosts`: la
base). Reglas puras en `src/lib/utils/venueImport.js`;
lecturas y escrituras en `src/lib/server/amigues/venueImport.js`.

- **Mismo lugar**: el mismo nombre, la misma calle y número o el mismo link al mapa, sin importar
  mayúsculas, tildes, espacios, puntuación, «Av.» ni «CABA» / «Ciudad Autónoma de Buenos Aires».
  Un barrio solo («Almagro, CABA») no es una dirección: junta solo eventos sin nombre. Dos grupos
  con el mismo nombre y direcciones distintas quedan aparte (se avisa: ¿se mudó?).
- Se saltean los eventos online (`isOnlinePlace`, la regla de la página), los que no tienen «Dónde»
  y los que ya tienen lugar. Si el lugar
  ya existe (mismo nombre o misma calle y número), se ofrece vincular sus eventos.
- **Privacidad** (gorrite: «si está en los eventos, es público»): cada evento queda con el nivel
  que muestra lo mismo que ya mostraba:

  | El evento muestra                         | Nivel                             |
  | ----------------------------------------- | --------------------------------- |
  | nombre y dirección (o barrio, o mapa)     | "Nombre + dirección"              |
  | solo el nombre                            | "Sólo Nombre"                     |
  | solo una dirección con número (o un mapa) | "Sólo dirección"                  |
  | solo un barrio o ciudad (sin número)      | "Sólo dirección parcial (Barrio)" |

  El lugar toma el más abierto de los eventos que se vinculan, y cada evento que muestra menos
  lleva su propio nivel en `data.privacy` de su edge `lugar`. Con nombre, el «Dónde» va entero a la
  dirección del lugar; sin nombre ni número, al barrio.

- **Nada cambia en el sitio**: un evento se propone marcado solo si con el lugar se ve lo mismo
  (`eventFit`, con la misma lista blanca que la página). Si no (otro nombre, otra forma de escribir
  la dirección), queda sin marcar y la vista previa dice qué cambiaría. La prueba
  `src/lib/server/amigues/venueImport.test.js` compara la página, las listas y el `.ics` de cada
  evento antes y después de vincularlo.
- **Listados o no en `/amigues`** (decidido por gorrite: **no listados por defecto**): la vista
  previa tiene «Cómo se crean: No listados (no aparecen en Amigues) · Públicos» y cada lugar nuevo
  lo puede cambiar («Como todos», «No listado», «Público»). No listado es `data.unlisted` del
  perfil, como cualquier perfil no listado: no sale en las listas de `/amigues` (ni en
  `?tipo=lugar`); el sitemap y `/api/posts` no listan perfiles, así que tampoco. El buscador sí
  puede llevarlo, pero solo si un evento visible lo linkea (ver «El buscador» arriba). Es
  aparte de la privacidad de la dirección: su evento muestra exactamente lo que su nivel deja ver
  (con el link a la página del lugar, que anda) y la página del lugar lista sus eventos. Lo prueban
  `src/lib/server/amigues/venueImport.test.js` y `src/routes/(content)/amigues/amigues-routes.test.js`.
  Se cambia después en el editor del perfil («No listar en /amigues»).
- **Nada se guarda hasta «Crear lugares»** (con confirmación). Los lugares nacen visibles y
  aprobados (como los que crea une admin), listados o no según lo elegido; se guardan con
  `saveObject()` y, en la misma tanda, su aprobación; después se vincula cada evento (un guardado
  del evento con su edge `lugar`, `linkEventVenueIfFree`). Vincular no toca el `.md` ni los datos
  del evento, solo un evento que está en la base se puede vincular, y nunca pisa el lugar de un
  evento que ya tiene uno. Va de a tandas y se puede
  repetir; cada lugar creado o vínculo queda en Actividad. Hay CSV de los candidatos.

## Vincular lugares

**Eventos → Lugares → «Vincular lugares»** (`/admin/eventos/lugares/vincular`, solo admins; botón
en el encabezado de Lugares). Muchos eventos tienen el lugar solo como texto («Dónde»:
`location_name` / `location`) y no tienen edge `lugar`, así que su página no puede mostrar el mapa.
Pedido de gorrite: una herramienta que sugiera, para cada «Dónde» escrito, el perfil de lugar que
probablemente es, para confirmar de a muchos. A diferencia de «Importar de eventos» (que crea
lugares), esta vincula con los **lugares que ya existen**. Reglas puras en
`src/lib/utils/venueMatch.js`; lecturas y escrituras en `src/lib/server/amigues/venueLinking.js`.

- **Grupos**: los eventos sin lugar (un vínculo a un lugar borrado no cuenta) y con «Dónde»,
  juntados con las mismas reglas que «Importar de eventos» (`planVenueImport`: mismo nombre, misma
  calle y número o mismo link al mapa). Cada grupo muestra cómo lo escribieron, cuántos eventos y
  desde cuándo hasta cuándo. Se saltean los online y los que no tienen «Dónde».
- **Sugerencias** (hasta 3 por grupo, con el puntaje y por qué), comparando con cada lugar:

  | Señal                                                                         | Puntaje  |
  | ----------------------------------------------------------------------------- | -------- |
  | mismo nombre (el del lugar, su dirección en el sitio o la de su ficha .md)    | 100      |
  | misma calle y número                                                          | 95       |
  | mismo punto del mapa (el link del evento a menos de 150 m del lugar)          | 90       |
  | mismo número y calle parecida                                                 | 80       |
  | nombre parecido (similitud de letras) o un nombre contiene al otro            | hasta 85 |
  | dirección parecida (sin número que coincida)                                  | hasta 70 |
  | mismo nombre pero otra dirección (¿se mudó? ¿otro lugar con el mismo nombre?) | 70       |

  Manda la señal más fuerte y cada señal fuerte de más suma 5 (hasta 100). Se sugieren las de 45
  o más. Para comparar: sin mayúsculas, tildes ni puntuación; en la dirección, sin «Av.»,
  «Avenida», «Calle», «Pasaje»…, con «Gral.», «Pte.», «Dr.»… enteros, sin el punto de los miles
  («1.234») ni el «N°», y sin lo que viene después del número (piso, depto). La primera sugerencia
  viene **elegida**, y **marcada** para «Vincular todas las marcadas» solo si tiene 85 o más y le
  gana por 10 o más a la segunda.

- **Otras opciones** por grupo: «Buscar otro lugar» (por nombre, calle o barrio, entre todos los
  lugares), «Crear lugar nuevo» (abre Perfiles → nuevo con el nombre y la dirección ya escritos:
  `?tipo=lugar&nombre=…&direccion=…`; después de crearlo, el grupo lo sugiere con «mismo nombre») y
  «Dejar como texto».
- **Qué se ve**: con el lugar elegido, la página dice qué eventos se van a ver distinto y por qué
  (`eventFit`, la misma lista blanca que la página del evento).
- **Privacidad** (decidido por Claude, **A CONFIRMAR**): cada evento queda con el nivel del lugar,
  salvo que el evento mostraba menos (por ejemplo, solo el nombre): entonces lleva ese nivel como
  propio en el edge (`linkPrivacy`). Nunca muestra del lugar más de lo que el lugar deja ver por
  defecto, aunque el evento mostrara más en su texto.
- **«Vincular»** (un grupo) y **«Vincular todas las marcadas»** (con confirmación) escriben el edge
  `lugar` de cada evento con `linkFreeEventVenue` (saveObject() sobre el evento: versión nueva,
  revisión con `source = 'lugar'`, `content_sources` al día), como el formulario del evento. Cada
  evento se revisa otra vez al guardar: uno que consiguió lugar en el medio (o quedó como texto) se
  saltea; repetir es seguro. El «Dónde» escrito **no se toca** (se vuelve a ver si se saca el
  lugar). Va de a tandas (el máximo de consultas de D1 por pedido); la página repite con lo que
  falta y muestra lo vinculado, lo salteado y los errores de cada grupo. Cada grupo vinculado queda
  en Actividad (`venue.bulk_link`, con los eventos y su nivel).
- **«Dejar como texto»**: los eventos del grupo no se sugieren más. Es una fila por evento en
  `event_venue_dismissals` (migración 0046; no en el JSON del evento, que le subiría la versión),
  con la clave de su «Dónde» de ese momento (`placeKeyOf`): si alguien cambia el «Dónde», se
  vuelve a sugerir. Abajo, «Quedaron como texto» los lista con «Volver a sugerir» (borra las
  filas). Los dos quedan en Actividad (`venue.link_dismiss`, `venue.link_undismiss`).

## «Sucede en» es un edge

"Sucede en" es un **edge `lugar`** del evento (evento → perfil de tipo lugar), escrito solo con
`saveObject()` sobre el evento (regla 4 de [objetos.md](objetos.md); decisión de gorrite,
«Contenido solo en la base», paso 3). El nivel propio del evento va en `edges.data`
(`{ "privacy": "name" }`); sin nivel propio, el edge no tiene `data` y vale el del lugar.

- **El evento tiene que estar en la base** (importado desde Contenido → En la base, o creado con
  `contenido_db`). Si no, vincular contesta «Ese evento todavía no está en la base: importalo…»
  (`NOT_IN_DB`) y el formulario guarda el texto igual, con ese aviso.
- Para afuera todo sigue siendo **por la dirección del evento**: la de su página, la del `.md`
  del que se importó (`content_sources.legacy_slug`) o la del objeto (la misma regla que `postID` en
  `contenido/posts.js`). Las lecturas de `src/lib/server/amigues/venues.js` (`eventVenue`,
  `feedVenues`, `linkedVenues`, `listedVenueEvents`, `listEventVenues`) leen los edges con esa
  dirección; son lecturas internas (deciden qué mostrar) y nunca mandan el lugar entero a una
  página: lo que se ve sale de `venueView` según el nivel, como antes.
- Cada cambio es una **versión nueva del evento** con su revisión (`object_revisions`, `source =
'lugar'`). Si el evento se importó de un `.md` y nadie lo había editado, sigue contando como no
  editado (`content_sources.imported_version` sube con él), así la semilla lo sigue
  pudiendo actualizar en una base local. El guardado del texto (panel o semilla) no toca el edge `lugar`.
- Un evento con lugar **y** la etiqueta «Online» no está claro (¿presencial u online?): el panel lo
  avisa (editor, ficha y una fila de «Para revisar» en el Inicio) sin cambiar nada. Ver
  [panel.md](panel.md), «Aviso «Online con lugar»».
- `eventVenuesStamp` (lo usa el índice de la búsqueda para saber si cambió algo) suma la versión de
  los eventos con lugar: cualquier cambio del vínculo la mueve.
- **La tabla `event_venues` se borra** con la migración `0075_borrar_event_venues.sql` (gorrite,
  Mesa `chica-592-event-venues`). La `0035_relaciones_edges.sql` pasó a edges las filas de los
  eventos que ya estaban en la base; todos los eventos están en la base desde 0032, y ya nada la
  lee ni la escribe (la importación dejó de buscar ahí el lugar de un evento nuevo, y la demo, de
  limpiarla). Antes de aplicar la 0075 en producción: un marcador de time travel y el chequeo que
  trae escrito (cada fila con su edge `lugar`), con el visto bueno de gorrite.
- Antes (0017 → 0035) era esa tabla, por la dirección del evento, mientras los eventos eran `.md`.

## Tablas (migraciones 0017, 0024, 0025 y 0046)

| Tabla                    | Qué guarda                                                                                                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profile_sources`        | de qué `.md` vino cada perfil (dirección vieja, SHA-256, versión importada) y la clasificación (propuesta: persona, proyecto o lugar; por qué; confirmada). 0024 rehízo la tabla para que la propuesta diga `proyecto` y no `grupo` |
| `profile_approvals`      | perfiles aprobados para `/amigues`                                                                                                                                                                                                  |
| `profile_claims`         | pedidos "Es mi perfil" (pendiente, aprobado, rechazado)                                                                                                                                                                             |
| `profile_rejections`     | lugares de cuentas rechazados (0025): quién, cuándo y el motivo que ve quien lo cargó; «Volver a mandar» o aprobarlo borra la fila                                                                                                  |
| `event_venue_dismissals` | «Dejar como texto» de Vincular lugares (0046): un evento por fila, con la clave de su «Dónde» de entonces; si el «Dónde» cambia, se vuelve a sugerir                                                                                |
| `event_venues`           | "sucede en" de antes (0017, 0027); desde 0035 es el edge `lugar` del evento; la 0075 la borra                                                                                                                                       |

## Dónde está el código

- `src/lib/server/amigues/`: `importer.js` y `classify.js` (importación y clasificación),
  `profiles.js` (quién ve qué), `pages.js` (lo que arman las páginas), `venues.js` (lugares y
  privacidad), `claims.js`, `approvals.js`, `editor.js` (editor del panel), `venueImport.js` (Importar de eventos), `venueLinking.js` (Vincular lugares), `render.js` y
  `sanitize.js` (texto en HTML), `review.js` (la clasificación del panel y su CSV).
- Reglas puras de privacidad y mapa: `src/lib/utils/venues.js`; de Vincular lugares (sugerencias):
  `src/lib/utils/venueMatch.js`.
- Páginas: `src/routes/(content)/amigues/`; panel: `src/routes/(authed)/admin/comunidad/perfiles/`,
  `admin/eventos/lugares/`, `admin/comunidad/cuentas/perfiles/[id]/` (ficha de un perfil). Componentes: `src/lib/components/amigues/`
  y `src/lib/components/admin/amigues/`.
- Semilla: `src/lib/server/semilla/` (`npm run db:semilla`); demo: `scripts/demo/n3-amigues.js`.

## Probarlo

`npx vitest run src/lib/server/amigues src/lib/server/geocode src/lib/utils/venues.test.js src/lib/utils/venueMatch.test.js "src/routes/(content)/amigues" "src/routes/(authed)/admin/eventos/lugares" "src/routes/(authed)/admin/comunidad/perfiles" "src/routes/(authed)/admin/geocodificar" "src/routes/(content)/mi-rincon/geocodificar" "src/routes/(content)/mi-rincon/perfiles/geocoder-render.test.js"`
