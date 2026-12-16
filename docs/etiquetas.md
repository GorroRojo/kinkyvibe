# Etiquetas

## Qué es

Las etiquetas ordenan todo el sitio: los eventos, el material, les amigues y la Kinkipedia (la
wiki) las nombran en su `tags:`. Viven en la base (objetos `etiqueta`) y se editan desde
`/admin/etiquetas`, que guarda en la base al momento. El viejo archivo `hardcodedTags.js` se borró
([0032](decisiones/0032-borrar-los-md.md)): sin base, o con la base sin etiquetas, el árbol está
vacío. El paso 3 del plan ([decisión 0026](decisiones/0026-orden-1-10.md),
«Etiquetas a objetos») las pasa a la base, como objetos ([objetos.md](objetos.md)).

El diseño es de gorrite:

- una etiqueta es un objeto de tipo `etiqueta`, con relaciones `hijo_de` (varias madres: es un
  grafo, no un árbol), `relacionada_con` y `alias_de`;
- el texto de la wiki es el cuerpo de la etiqueta: cada etiqueta es un nodo central (wiki,
  eventos, material y amigues);
- las series son etiquetas hijas de «evento recurrente», con imagen ([0005](decisiones/0005-series-lugares-roles-campos.md)).

La referencia del modelo es TagStudio ([0011](decisiones/0011-etiquetas.md)).

## Cómo va

Se hace en PRs chicos, uno arriba del otro:

1. **El tipo `etiqueta`** (este documento, migración `0029_etiquetas.sql`). Nada lo usa todavía.
2. Importar el archivo y los textos de la wiki a la base (hecho; desde 0032 el importador solo
   carga la semilla de una base local o de pruebas).
3. Leer las etiquetas de la base detrás del interruptor `etiquetas_db`, y editarlas en el panel
   guardando en la base.
4. Arreglos de series (editar, imagen, páginas y listado en la Kinkipedia).
5. Todo lee de la misma fuente, y renombrar en la base elige entre reescribir las publicaciones o
   dejar un alias.

## Lo que nunca se tiene que romper

1. **Los posts nombran las etiquetas por su `key`**, el texto exacto de hoy («Rancheadita Kinky»,
   con mayúsculas, tildes y espacios). Cambiar un `key` es renombrar la etiqueta: es una operación
   aparte (`/admin/etiquetas` › Renombrar, o el nombre de la etiqueta en Eventos → Series ›
   Editar), ver «Renombrar» abajo.
2. **Un `key` por etiqueta viva.** Lo garantiza el índice único `objects_etiqueta_key`
   (migración 0029). Distingue mayúsculas: «Dominatrix» y «dominatrix» son dos etiquetas (hoy la
   primera es alias de la segunda).
3. **Las direcciones públicas no cambian.** `/wiki/<etiqueta>` sigue usando la forma de
   `tagSlug()` (espacios → guiones) y `resolveTagSlug()` (`src/lib/utils/tagSlug.js`). El `slug`
   del objeto es solo interno.
4. Se escribe solo con `saveObject()`, como todo objeto.
5. **Un ciclo de madres no cuelga el sitio.** Fusionar ya no arma uno (#582), pero si llega por
   otro lado (importador, semilla, una edición a mano en la base), todo lo que recorre el árbol
   termina: `getAllChildren`/`getAllParents` no vuelven a abrir una etiqueta que ya está en el
   camino que lleva hasta ella (en un árbol sin ciclos dan lo mismo que antes, repetidas
   incluidas), `getColor` mira cada una una vez, y `TagGroup`, `GlosarioTree`/`GlosarioItem`, la
   página `/wiki/<etiqueta>`, `tagSorter` y `leavesOf` cortan la rama en la etiqueta repetida.
   Para encontrarlos: `node scripts/etiquetas-ciclos.js` (solo lee la base local; con `--sql` da
   la consulta para correrla con `wrangler d1 execute … --remote --json` y `--desde=<archivo>` lee
   esa salida).

## El tipo `etiqueta`

Archivo: `src/lib/server/objects/types/etiqueta.js`.

| Campo            | Clase      | Qué era en el viejo `hardcodedTags.js` / la wiki                                  |
| ---------------- | ---------- | --------------------------------------------------------------------------------- |
| (`title`)        | —          | `visible_name`, o el `id` si no tiene                                             |
| `key`            | `text`     | `id`: el nombre en los posts. Obligatorio, una línea, sin corchetes               |
| `icon`           | `text`     | `icon` (un emoji)                                                                 |
| `color`          | `text`     | `color`: `darkblue`, `#ff4444` o `var(--3-dark)` (nada más, va dentro de `style`) |
| `description`    | `longtext` | `description`, con `[[enlaces]]` a otras etiquetas (si no existe, va como texto)  |
| `image`          | `text`     | `image` (series): un nombre de las viejas imágenes de series o la de un evento    |
| `body`           | `longtext` | el cuerpo del `.md` de la wiki (markdown, con `[[enlaces]]`)                      |
| `wiki_title`     | `text`     | `title` del `.md` de la wiki                                                      |
| `wiki_summary`   | `longtext` | `summary` del `.md` de la wiki                                                    |
| `wiki_authors`   | `list`     | `authors` del `.md` de la wiki                                                    |
| `wiki_tags`      | `list`     | `tags` del `.md` de la wiki (otras etiquetas que nombra la página)                |
| `wiki_body_html` | `option`   | cómo se muestra el texto: `libre` o `corta` (sin valor: la lista corta)           |

Además, `tienda_categorias` (`list`): los ids de las categorías de la tienda vinculadas al
término, para «En la tienda» en la Kinkipedia ([tienda.md](tienda.md#en-el-sitio)).

| Relación          | Hacia    | Qué es hoy                                                                     |
| ----------------- | -------- | ------------------------------------------------------------------------------ |
| `hijo_de`         | etiqueta | estar en los `children` de otra; `data.orden` es su lugar en esa lista         |
| `relacionada_con` | etiqueta | `related` declarado en esta etiqueta (al leer, se muestra en los dos sentidos) |
| `alias_de` (1)    | etiqueta | `aliasOf`, o estar en el `aka` de otra                                         |

Un **alias** es una etiqueta con solo `key` y un edge `alias_de`. Que no tenga más datos lo
controla quien guarda (el importador y el editor), no el tipo.

Visibilidad: como todo objeto, `public` por defecto. Una etiqueta `hidden` no se ve en el sitio.

`tag_sources` (migración 0029) es la tabla de apoyo del importador (paso 2): de qué entrada del
archivo salió cada etiqueta, con qué hash y en qué versión, para no pisar lo editado en el panel.

## Importar (paso 2)

`src/lib/server/etiquetas/importer.js` pasaba el archivo de etiquetas y los textos de la wiki (el
cuerpo de la etiqueta de su `wiki:`) a objetos. Producción ya los tiene; desde 0032 lo usa solo la
semilla (`src/lib/server/semilla/etiquetas.json` y `wiki.json`, la copia fija del archivo y la
wiki), para una base local o de pruebas sin etiquetas. Mismo patrón que amigues:

- **Idempotente**, por `tag_sources.source_key`: sin cambios no hace nada; si la etiqueta se
  editó en el panel (otra `version`), no la pisa; si se borró, no la revive; si ya había una
  etiqueta viva con ese nombre creada en el panel, la deja y la usa para las relaciones.
- Lee el archivo como `tagsFactory` (`model.js`, `tagsToRecords`): las hijas no declaradas existen
  igual y `aka`/`aliasOf` son alias. `model.test.js` verifica, sobre la semilla, que
  importar y volver a leer (`recordsToRawTags`) da el mismo árbol. Diferencias a propósito:
  - una relacionada con una etiqueta que no existe («cosquillas») no se importa (hoy es texto sin
    página); se avisa;
  - la etiqueta sin nombre del archivo (`{ id: '' }`) y los alias de etiquetas que no existen
    («Dominatrix») no se importan;
  - las relacionadas se ven en los dos sentidos también con las hijas no declaradas («sumise»);
  - ícono, color e imagen sin espacios en las puntas.
- En dos pasos: primero crea las que faltan (solo con su nombre), después datos y relaciones.
- **Por tandas** (`budget`): una etiqueta cuya madre todavía no se creó espera a la tanda siguiente.
- **Escribe de a 25** (`IMPORT_CHUNK`) con `saveObjects()`: una transacción y unas pocas consultas
  por tanda. Con la semilla (306 etiquetas) son 80 consultas en vez de 1835, y en las pruebas pasa
  de ~4,8 s a ~0,8 s. Si una tanda no entra (una etiqueta inválida, una dirección repetida), no
  escribió nada y se vuelve a hacer de a una, como antes: cada etiqueta informa lo mismo. La base
  queda igual que de a una (`chunk: 1`); lo prueba `importer-tandas.test.js`.

Cómo correrlo: `npm run db:semilla` (local; solo carga etiquetas si la base no tiene ninguna).
`npm run dev` lo hace solo.

La lectura (`read.js`, `loadTagRecords`) devuelve las etiquetas que ve quien mira (por defecto el
público) con sus relaciones, ambas puntas con `visibleWhere()`. Las dos consultas (las etiquetas y
sus relaciones) van en una sola tanda (`db.batch`): una ida y vuelta a la base, no dos en fila.

## Leer y editar desde la base (paso 3)

El interruptor «Etiquetas desde la base» (`etiquetas_db`) **quedó prendido para siempre** y salió
de Interruptores («Contenido solo en la base», paso 2): ya no hay commits al archivo de etiquetas.
Una base local nueva se llena con la semilla (`npm run db:semilla`, que `npm run dev` corre
solo); hasta entonces el árbol está vacío y el editor lo avisa.

- **De dónde sale el árbol**: `src/lib/server/etiquetas/source.js` (`siteTagSource`,
  `siteTagManager`): la base. Sin base, con la base sin etiquetas o sin poder leerla: vacío
  (`src/lib/utils/tagFallback.js`; las pruebas de vitest ponen ahí las etiquetas de la semilla,
  en `src/tests/setup.js`). Lo leído se recuerda 30 s por isolate (si al volver a leer no cambió
  nada, es la misma lista: no se rearma nada); el editor lo olvida al guardar. En los últimos 10 s
  se renueva sin esperar (`refreshTagSourceAhead`, desde `src/lib/server/adelantarPedido.js`): el
  pedido usa lo que hay y la lectura nueva sale con sus primeras consultas.
- **Todo usa esa fuente, sin excepciones** (paso 5). Una sola puerta: `src/lib/utils/siteTags.js`
  (`currentSiteTags()`, `currentSiteTagList()`).
  - **Un solo árbol por lista** (`siteTagTree`): `currentSiteTags()`, los stores `tagManager` y
    `wikiTagManager` y `tagManagerOf`/`siteTagManager` de `source.js` devuelven el mismo objeto,
    de solo lectura (se arma una vez, sobre una copia de la lista). Para modificar uno (el filtro
    de la Kinkipedia), `freshSiteTags()`.
  - En el servidor, `hooks.server.js` pone el árbol de cada pedido al empezar (`applySiteTags`):
    también los stores `tagManager` y `wikiTagManager` del SSR. Todos los pedidos de un isolate
    ven la misma lista (la de los 30 s).
  - En el navegador, el layout raíz manda la lista de la base (`data.siteTags`, solo prendido) y
    `useSiteTags` la pone en los stores y en `siteTags.js`. Va **liviana**
    (`src/lib/utils/tagDetails.js`): sin `description`, `related` ni `image`, que solo usan la
    Kinkipedia (`/wiki`, `/wiki/<término>`), las descripciones de las etiquetas elegidas en
    `/material`, `/amigues` y `/todo`, y el panel. Esas páginas mandan los detalles aparte
    (`data.siteTagDetails`, `siteTagDetails()` de `source.js`) y el layout raíz los junta con el
    árbol (`withTagDetails`: se van sumando, así el árbol no se rearma en cada navegación). En el
    servidor nada cambia: el layout raíz no toca los stores ahí (ya tienen la lista completa del
    pedido).
  - Lo leen de ahí: la limpieza de etiquetas de cada post (`canonicalTags`/`processPost`,
    `fetchPost`), los listados de posts (`fetchMarkdownPosts`: la lista se procesa una vez y, con la base, se vuelven a limpiar las etiquetas, una vez por árbol), los
    editores del panel (`adminTags.js`: el editor de eventos, «¿Es parte de una serie?» al
    duplicar, que con la base crea la serie en la base), las series (páginas, avisos, link de
    baja, `/ics/etiqueta/…`), el ingreso (la serie del evento), KinkyVibe en las entradas
    (`isKinkyVibeEvent`) y Estadísticas (`seriesTagIndex`).
  - **Lo que se prerenderizaba**: la base no se puede leer en el build. `/api/posts`,
    `/api/search-index.json` y `/calendario.ics` usan las etiquetas, así que ya no se
    prerenderizan: se arman en el servidor (lo pesado, una vez por árbol e isolate) con
    `Cache-Control: public, max-age=300, s-maxage=300` (`src/lib/server/etiquetas/cache.js`).
    El RSS y el sitemap siguen prerenderizados porque no muestran etiquetas (una prueba lo
    verifica: salen iguales con cualquier árbol).
  - `sigue-el-interruptor.test.js` prueba cada lugar con una «base» inventada.
- Los textos de la Kinkipedia (`/wiki/<entrada>`) salen de la base («solo base», paso 2): ver
  «La Kinkipedia» abajo.
- **Editor** (`/admin/etiquetas`): **cada etiqueta se guarda al momento**, de a un cambio
  (decisión de gorrite): su propio «Guardar» para los datos (ícono, nombre visible, color,
  imagen, relacionadas, definición), y renombrar, mover (también arrastrando), fusionar, sumar o
  sacar un alias y crear una hija se guardan al hacerlos. No hay lista de «cambios por guardar»:
  la acción `guardar` acepta un solo cambio (`op`). Fusionar y renombrar sin alias piden
  confirmación antes (con lo que diga la vista previa del servidor). Guarda en la base (sin
  etiquetas en la base, la página pide cargar la semilla: `NEEDS_IMPORT`) (`src/lib/server/etiquetas/editor.js`). Usa las mismas
  operaciones que el editor del archivo (`applyTagOps`), así que valida igual (ni mover ni
  fusionar dejan armar un ciclo de madres e hijas); después compara
  objeto por objeto y escribe solo lo que cambió. Diferencias:
  - renombrar: ver abajo; la etiqueta renombrada sigue siendo el mismo objeto;
  - el texto de la wiki y los demás datos que el archivo no tiene se conservan; si una etiqueta
    con texto pasa a ser alias (fusionar), la confirmación avisa;
  - sacar un alias (o cualquier etiqueta que un cambio deja afuera) la borra (suave): queda en
    «Recuperar» de Ajustes › Actividad, como «Etiqueta» o «Serie» (decisión 0030);
  - no es una sola tanda: si alguien cambió una etiqueta mientras tanto, se frena ahí y avisa
    («recargá»); lo anterior queda guardado.
- Lo editado en el panel cambia la `version` del objeto: reimportar ya no lo pisa.
- **«Para revisar»** del editor (sin declarar, fuera del árbol, sin usar, referencias rotas): lo
  que no es «sin usar» es además una fila de «Para revisar» del panel («N cosas para revisar en
  Etiquetas», con link acá). Se cuenta en el servidor con lo mismo que la página
  (`src/lib/server/etiquetas/review.js`: `analyzeTags` sobre las etiquetas de la base y su uso);
  ver [panel.md](panel.md).

### Renombrar (con la base)

Decisión de gorrite: quien renombra elige (`RenameChoice.svelte`, el mismo en Etiquetas y en
Eventos → Series › Editar):

- **Por defecto: renombrar en todas las publicaciones, sin alias.** Se reescriben las
  publicaciones que usan el nombre viejo (el mismo camino que el editor del archivo:
  `replaceTagInPost` y `commitTagEdit`), **todas en la base y sin GitHub** (eventos, material,
  perfiles de amigues y páginas de la wiki: `dbRepoAccess`, `src/lib/server/contenido/fichas.js`), y
  después se renombra la etiqueta; el nombre viejo deja de existir. Si cambiar las publicaciones
  falla, la etiqueta no se toca. Se ve enseguida.
- **Dejar el nombre viejo como alias**: no se toca ninguna publicación; se resuelven por el alias.
- Antes de confirmar se ve cuántas publicaciones cambian: el diálogo de confirmación de
  Etiquetas (con la vista previa del servidor), o un paso de confirmación en Series.
- En Etiquetas, la opción marcada por defecto es **dejar el nombre viejo como alias** (confirmado
  por gorrite); en Series sigue la de arriba.
- La parte de las publicaciones es una sola función, `planTagRenameInPosts`
  (`src/lib/server/etiquetas/rename.js`), y se guarda con el cliente solo-base
  (`dbPostsOnlyClient` en `src/lib/server/contenido/repo.js`): Etiquetas y Eventos → Series usan el
  mismo, sin leer ni escribir GitHub.
- Los eventos y el material que tienen la etiqueta como edge `etiqueta` (migración 0042,
  [objetos.md](objetos.md)) **no se reescriben**: el edge apunta a la etiqueta y, al cambiarle el
  `key`, ya muestran el nombre nuevo. Solo se reescriben los que la tienen como texto en
  `data.tags` (guardados cuando la etiqueta no existía); el cliente dice cuáles son por edge
  (`linkedTagsOf` de `withContentDb`/`dbPostsOnlyClient`). La vista previa lo cuenta en una línea
  («N publicaciones la tienen enlazada y cambian solas»). Un `wiki:` con el nombre se reescribe
  igual.

## La Kinkipedia (solo base)

El texto de la wiki de cada etiqueta (`body`, `wiki_title`, `wiki_summary`, `wiki_authors`,
`wiki_tags`) es su página `/wiki/<dirección>` (`tagSlug(key)`: los mismos nombres que tenían los viejos
`.md` de la wiki).

- **Leer**: `src/lib/server/wiki/site.js`. Las páginas vienen con el árbol de etiquetas
  (`siteTagSource`, recordado 30 s por isolate): el glosario, `/wiki`, el buscador, el
  sitemap y «Participa en» no suman consultas. Las páginas de la wiki ya no viajan en el layout de
  todas las páginas: las mandan `/wiki` y `/wiki/<término>` (`wiki`, para el glosario) y
  `/material`, `/amigues` y `/todo` (`wikiKeys`, para el link «Es más complejo»;
  `tagDescriptionsData`). `/wiki/<término>` resuelve la etiqueta como toda
  dirección de etiqueta (también un alias) y arma el texto en el servidor
  (`renderContentBody`: HTML libre como lo armaba mdsvex, con `[[enlaces]]`, anclas e índice, si
  `wiki_body_html` es `libre`; si no, la lista corta). **Ya no se prerenderiza** (`prerender = false`): la
  base no se puede leer al compilar.
- **Editar**: Etiquetas → cada etiqueta → «Editar/Escribir la entrada de la Kinkipedia»
  (`/admin/etiquetas/wiki/<dirección>`, `src/lib/server/etiquetas/wikiEditor.js`): en la base al
  momento, con historial (`object_revisions`), Actividad (`wiki.update`, `wiki.delete`) y control de
  versión. Cambia solo el texto de la wiki (ni el nombre, ni las relaciones, ni la descripción).
  «Sacar la entrada» le saca el texto (queda en el historial). `/edit/wiki/<…>` lleva ahí.
- **Cómo se muestra** (`wiki_body_html`, como `body_html` de los eventos): si el texto no cambió,
  como estaba; si cambió, HTML libre si guarda une superadmin (todes les admins del panel, decisión 0003) y la lista corta si no. Sin valor: la lista corta (lo importado guarda `libre`; la migración 0059 lo escribió en las páginas que ya estaban).
- **Semilla**: el importador de etiquetas (arriba) carga la wiki de `semilla/wiki.json` en una base
  local o de pruebas.

## Series (paso 4)

Las series son etiquetas hijas de «evento recurrente». El interruptor `series` quedó prendido
para siempre y salió de Interruptores («Contenido solo en la base», paso 2).

- **Eventos → Series** (`/admin/eventos/series`): «Crear serie» y, en cada serie, **«Editar»**:
  nombre de la etiqueta (renombrar, con la misma elección y el mismo valor por defecto que en
  Etiquetas, y un paso para confirmar después de ver cuántas publicaciones cambian), nombre
  visible, ícono, imagen (de las imágenes de series de siempre) y descripción (`seriesEditOps`,
  `src/lib/utils/seriesAdmin.js`). Se guarda como en Etiquetas: en la base al momento
  (`src/lib/server/etiquetas/panel.js`). Los campos son un
  componente (`SeriesFields.svelte`) que usan crear y editar. Arriba de la lista, **Buscar**
  filtra en el navegador por nombre de la etiqueta o nombre visible, sin mayúsculas ni tildes
  (`filterSeries`). Cada tarjeta tiene su ancla (`#serie-<nombre>`, `seriesAnchor` en
  `src/lib/admin/links.js`): la paleta del panel lleva ahí a las etiquetas que son series.
- **Imagen de la serie** (`image` de la etiqueta): el nombre de una de las viejas imágenes de
  `src/lib/assets` (`picantearla-miniatura.webp`) o, sin copiarla, la imagen de un evento viejo:
  `calendario:<evento>/<archivo>` (`calendario:colectiver-2026-08/1.webp`). Esos archivos ya no
  están en el repo (0032): `src/lib/utils/legacyMedia.js` da su copia en la biblioteca. Con el edge
  `imagen` (biblioteca) manda la imagen elegida ahí. Una serie sin ninguna de las dos muestra la
  portada de su edición más nueva que tenga (`editionCover`; Gancho Fácil, 29/11): se ve, no se
  guarda, y el editor no la toma como la imagen de la serie. Lo resuelven `eventImageRef`
  (`src/lib/utils/series.js`) y `seriesImageURL`; lo validan el editor (`isTagImage`) y el tipo
  (`IMAGE_KEY`), así que el importador lo copia a la base igual. El selector de Editar solo ofrece
  esos nombres viejos (`legacyAssetNames`); la imagen de un evento se conserva si no se cambia.
- **Página de la serie**: `/wiki/<serie>`, con su imagen, descripción, próximas y pasadas
  ediciones (`SeriesTagBlock.svelte`, como antes). Viene con la carga de la página
  (`data.seriesInfo`, `seriesTagInfo` en `src/lib/server/series/web.js`), así el bloque sale con la
  página y no la mueve al llegar; `GET /api/series/<etiqueta>` usa la misma función.
- **Kinkipedia** (`/wiki`): la sección «Series» (`#series`), con una tarjeta por serie que tiene
  ediciones (imagen o su emoji grande, descripción, cuántas ediciones y la próxima, o la última)
  que lleva a su página (`seriesSummaries`, `SeriesGrid.svelte`). Las **series hijas** van dentro
  de la tarjeta de su madre (`seriesParentOf`, `groupSeries` en `src/lib/utils/series.js`); si la
  madre no tiene ediciones propias, la hija queda suelta. Se esconde mientras se busca.
- **Buscador de la Kinkipedia**: es el selector de etiquetas del sitio (`ChipCombobox` con
  `look="search"` y `searchTagOptions`, como en Lo que sigo): sugiere entradas por nombre, nombre
  visible o alias y al elegir una lleva a `/wiki/<etiqueta>`; lo escrito sigue filtrando el árbol
  como antes (`filterWikiTree`). Arriba, un índice de secciones con anclas (todo en
  `src/lib/utils/wikiIndex.js`). Si ninguna entrada se llama así pero el texto aparece, la lista
  dice «abajo filtramos el texto»; si no aparece en ningún lado, la lista se cierra y queda el
  EmptyState, con «Buscar en todo el sitio» que abre el buscador global con lo escrito
  (`searchPrefill`).
- **Series hijas** (una edición especial): una serie puede estar dentro de otra («Picantearla:
  Deluxe» dentro de «Picantearla»). Sus eventos llevan **las dos** etiquetas: la de la hija y la de
  la madre, así la página de la madre sigue con todas las ediciones. En Eventos → Series: «Crear
  serie» pregunta «¿Va dentro de otra serie?». Lo arma `seriesCreateOps` con `parent` (solo una
  serie que existe). El botón «Serie por año» se sacó (gorrite, 4/10): Cuirdas Sudacas va a ser un
  taller en partes por año ([talleres-partes.md](talleres-partes.md)), en el corte, no como series
  hijas.
- Todo lo de series lee el árbol en uso (la base), también «¿Es parte de una serie?» al
  duplicar un evento, el ingreso y el link de baja de los avisos (paso 5). Los crons de avisos
  (series y «Lo que sigo») leen las etiquetas de la base ellos mismos (`siteTagManager`), sin
  depender del árbol que dejó el último pedido en el isolate.

## Cómo probar

```sh
npx vitest run src/lib/server/objects/types src/lib/server/etiquetas src/routes/\(authed\)/admin/eventos/series
npm run db:semilla
```

La migración no se aplica a mano en preview ni en producción desde un PR
([0028](decisiones/0028-migraciones-antes-del-merge.md)).
