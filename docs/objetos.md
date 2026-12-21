# Objetos: "todo es un objeto"

## Qué es

A largo plazo, todo lo que muestra el sitio (eventos, lugares, perfiles, material, series…) va a
ser un **objeto** guardado en la base D1, conectado con otros por **relaciones** (edges): un
evento está en un lugar, una edición pertenece a una serie, una persona organiza un evento. Es
la idea de un grafo, como Obsidian o Anytype.

La decisión de gorrite (30/9) es **núcleo en código, extras desde el panel**:

- Los **tipos núcleo** (evento, lugar, perfil, tipos de entrada, órdenes…) se definen en código,
  con sus campos, sus reglas y sus pantallas propias.
- Desde el panel, más adelante, solo se **agregan** campos extra a esos tipos y tipos simples
  (texto, número, fecha, lista, link). Nada de dinero ni lógica desde el panel.

**Hoy existe solo la base** (migración `0012_objetos.sql` y `src/lib/server/objects/`), con dos
tipos de ejemplo, `evento` y `lugar`, y el primer tipo en uso: `perfil` (perfiles de las
cuentas, ver abajo y [cuentas.md](cuentas.md)). Los eventos siguen siendo archivos `.md`
([contenido.md](contenido.md)); ninguna página pública usa objetos todavía.

## Lo que nunca se tiene que romper

1. **Un solo camino de escritura: `saveObject()`** (`src/lib/server/objects/save.js`). Nadie más
   hace `INSERT`, `UPDATE` o `DELETE` sobre `objects`, `edges` u `object_types`. El test
   `writePath.test.js` recorre el código y falla si aparece otro. Si necesitás escribir algo
   nuevo (historial, auditoría, tablas de apoyo), va dentro de la misma tanda de `saveObject()`:
   la opción `also(self)` recibe cómo encontrar el objeto (`id` al editar; `type` y `slug` al
   crear, porque el id todavía no existe) y devuelve sentencias sobre tablas de apoyo (nunca
   sobre `objects`, `edges` u `object_types`). Si una falla, no se guarda nada.
   `created_by` no cambia al editar; la única excepción es la opción `createdBy`, que usa el
   borrado de una cuenta para dejar sus perfiles con un autore neutro (`cuenta:borrada`).
   **Todo guardado deja su versión en el historial** (`object_revisions`; decisión
   [0063](decisiones/0063-historial-en-todo-guardado.md)): `saveObject()` la agrega al final de la
   tanda (después de `also`, así lee la fila y sus edges como quedaron), para todo tipo (eventos,
   material, perfiles, imágenes, archivos, etiquetas) y quien sea que llame. Quien llama solo dice
   de dónde viene con `source` (uno de `REVISION_SOURCES` en `objects/revisions.js`; por defecto
   `panel`; con `claude`, también `confirmedBy`; el panel usa `panelSource()` de
   `contenido/author.js`, que pasa a `claude` si el pedido es del conector). Nadie más escribe
   la revisión (quedarían dos filas por versión y choca `UNIQUE (object_id, version)`):
   `writePath.test.js` también lo controla. **Sin inundar la tabla**: un guardado deja una fila,
   nunca más; los importadores solo guardan lo que cambió; la única excepción es `revision:
false`, que usa el importador de etiquetas en su primer paso (crea cada etiqueta solo con el
   nombre y el segundo paso la completa: queda una versión por etiqueta). El modo demo deja las
   suyas con `source = 'demo'` (solo en el preview). **Privacidad**: al borrar una cuenta, sus
   perfiles de persona se vacían y se borran todas sus versiones viejas
   ([cuentas.md](cuentas.md)).
   `saveObjects()` (en el mismo archivo) guarda varios en una sola tanda, con las mismas
   validaciones y sentencias que `saveObject()` de a uno (cada uno con su `also`): para las
   importaciones grandes. Si uno no pasa, tira sin escribir nada y quien llama vuelve a guardar de
   a uno. No acepta el mismo objeto dos veces ni borrar (cambiaría lo que ven los que siguen).
2. **Un solo lugar decide quién ve qué:** `src/lib/server/objects/visibility.js`. Toda lectura
   (página, listado, búsqueda, sitemap, RSS, imágenes para compartir, JSON…) usa `canSee()` o
   `visibleWhere()`, que salen de la misma tabla. Las reglas:
   - **visible por defecto** (`public`), **oculto a pedido** (`hidden`: lo ven les admins y quien
     lo creó, `created_by`; nadie más, aunque tenga cuenta). En los perfiles
     (`NO_CREATOR_ACCESS`), haberlo creado no da acceso: quién lo gestiona cambia, y eso lo decide
     `profile_managers` ([cuentas.md](cuentas.md));
   - `members`: solo personas con cuenta (y admins);
   - borrado: nadie (tampoco quien lo creó), salvo admins que lo buscan para deshacer;
   - si algo no se puede ver, se responde como si no existiera (nunca "prohibido");
   - ante la duda (rol o visibilidad desconocidos), no se muestra;
   - una relación solo se muestra si se pueden ver **los dos** extremos (`getEdges`);
   - `visibleWhere()` devuelve `{ sql, params }`: el id de quien mira va como parámetro (`?` sin
     número), nunca pegado en el SQL;
   - `created_by` y `updated_by` solo los ven les admins: `getObject`, `searchObjects` y
     `getEdges` los devuelven vacíos a cualquier otre (`forViewer()` en `read.js`), para que
     nada vincule dos objetos por quién los creó (por ejemplo, dos perfiles de una misma cuenta).
     La regla "quien lo creó ve su oculto" se aplica antes, con la fila completa.
3. **Nunca se pisa un cambio en silencio.** Cada objeto tiene `version`. Para editar hay que
   mandar la versión que se abrió; si alguien guardó en el medio, `saveObject()` tira
   `VersionConflictError` (409: "Alguien más guardó cambios mientras editabas…") y no guarda
   nada. Además, un trigger de la base exige que cada `UPDATE` suba `version` en exactamente 1:
   aunque dos guardados se crucen, el segundo aborta su tanda entera.
4. **Las relaciones son edges con foreign keys, nunca ids dentro del JSON.** `edges.from_id` y
   `edges.to_id` apuntan a `objects(id)` con `ON DELETE CASCADE`. D1 aplica las foreign keys
   siempre (`PRAGMA foreign_keys = OFF` no tiene efecto); para cargar en cualquier orden dentro
   de una tanda se usa `PRAGMA defer_foreign_keys = on`, que igual controla todo al final.
5. **Borrar es suave** (`deleted_at`, se deshace). Los edges quedan, para poder deshacer. La
   purga definitiva (que se lleva los edges) todavía no existe.
6. **Los ids no se reusan** (`AUTOINCREMENT`): un edge, una revisión o una redirección vieja nunca
   puede terminar apuntando a otro objeto.
7. **La migración es solo para agregar**, como todas ([datos.md](datos.md)). Los cambios de
   campos siguen reglas propias (ver abajo).

## El modelo

| Tabla            | Qué guarda                                                                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `object_types`   | los tipos que existen: `core` (del código; `saveObject()` los da de alta solo) o `panel` (más adelante)                                                  |
| `objects`        | un objeto: `type`, `slug` (único por tipo), `title`, `data` (JSON con los campos), `visibility`, `version`, quién y cuándo lo creó y editó, `deleted_at` |
| `edges`          | una relación: `from_id` → `to_id`, con `kind` (`lugar`, `serie`…), `position` (orden) y `data` opcional (por ejemplo, el rol)                            |
| `integrity_runs` | resultado de cada chequeo nocturno (ver abajo), para "Para revisar"                                                                                      |
| `objects_fts`    | índice de búsqueda (FTS5, sin tildes) sobre `title` y `search_text`; lo mantienen triggers                                                               |

- `data` es un JSON validado en código por el tipo. Las claves que el tipo no conoce se rechazan
  (así un campo que se deja de usar aparece en el chequeo nocturno en vez de quedar escondido).
- `search_text` lo arma el tipo al guardar (`searchText`), para buscar por más que el título.
- Los índices de `edges`: el único `(from_id, kind, to_id)` (los vínculos de un objeto),
  `edges_to (to_id, kind)` («¿qué apunta a este objeto?») y `edges_kind_from (kind, from_id)`
  (migración `0062`: todos los vínculos de una clase, como la marca de los lugares de los eventos).
- La dirección de la página de un evento es `coalesce(content_sources.legacy_slug, objects.slug)`;
  para buscar un evento por esa dirección, `eventIdsWithSlugSql`
  (`src/lib/server/eventos/eventSlugIds.js`) la busca por índice en vez de comparar la expresión
  (que recorre todos los eventos).
- Si un campo de `data` se usa para filtrar u ordenar mucho, se "promueve" a columna con una
  migración (columna generada + índice), nunca a mano. SQLite tiene un límite de columnas por
  tabla: no se promueve todo.

## Dónde está el código

| Qué                                         | Dónde                                                                                               |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Esquema                                     | `migrations/0012_objetos.sql`                                                                       |
| Guardar (crear, editar, borrar, relaciones) | `src/lib/server/objects/save.js` → `saveObject()`                                                   |
| Leer y buscar                               | `src/lib/server/objects/read.js` → `getObject()`, `searchObjects()`                                 |
| Relaciones                                  | `src/lib/server/objects/edges.js` → `getEdges()`                                                    |
| Visibilidad                                 | `src/lib/server/objects/visibility.js`                                                              |
| Tipos núcleo y su registro                  | `src/lib/server/objects/types/` (`evento.js`, `lugar.js`, `perfil.js`, `etiqueta.js`, `index.js`)   |
| Clases de campo (texto, fecha, link…)       | `src/lib/server/objects/fields.js`                                                                  |
| Chequeo de integridad                       | `src/lib/server/objects/integrity.js`; fila del Inicio: `integrityReviewRow()` en `admin/inicio.js` |
| Errores (`code`, `status`, mensaje)         | `src/lib/server/objects/errors.js`                                                                  |

Todo usa imports relativos (sin `$lib`): el cron nocturno lo importa sin pasar por Vite.

## Chequeo nocturno

Todas las noches, **después del backup** (`src/lib/server/scheduled.js`),
`checkObjectsIntegrity()` revisa y **no arregla nada**. `findIntegrityProblems()` es una función
pura (recibe filas, devuelve problemas) y se prueba sin base. Encuentra:

| Código                 | Qué significa                                                                    |
| ---------------------- | -------------------------------------------------------------------------------- |
| `unknown_type`         | un objeto de un tipo que no está en el código ni es del panel                    |
| `type_not_registered`  | un objeto de un tipo que no está en `object_types`                               |
| `type_origin_mismatch` | un tipo núcleo que ya no está en el código, o uno del panel con nombre de núcleo |
| `invalid_data`         | datos que el código de hoy ya no acepta (JSON roto, campo que ya no existe…)     |
| `invalid_visibility`   | una visibilidad desconocida                                                      |
| `dangling_edge`        | una relación con un extremo que no existe                                        |
| `invalid_edge`         | una relación que el tipo no tiene, o hacia un tipo que no corresponde            |
| `too_many_edges`       | más relaciones de las permitidas (por ejemplo, dos lugares)                      |
| `orphan`               | un objeto vivo sin una relación obligatoria                                      |
| `fts_out_of_sync`      | el índice de búsqueda no coincide con los objetos                                |
| `media_missing`        | una imagen o un archivo vivo cuyo archivo no está en R2 (bucket `MEDIA`)         |

`media_missing` lista las claves de `img/` y `file/` del bucket (un pedido por cada mil archivos,
más barato que un `head` por objeto) y las compara con las imágenes y archivos sin borrar. Sin el
binding `MEDIA` (o si listar falla, que queda en el log) ese chequeo se saltea. No borra nada: un
archivo que falta se vuelve a subir desde la biblioteca.

**El chequeo nunca hace fallar el cron** (el backup queda como bueno igual). Guarda cada corrida
en `integrity_runs` (las últimas 30; de cada una, el total y los primeros 50 problemas: código,
ids, tipo y slug, sin datos de personas) y escribe en el log los códigos y los ids. Si la última
corrida encontró algo, el Inicio del panel muestra en **Para revisar** una sola fila, "Chequeo
nocturno: N problemas en los datos", que se despliega con cada código y slug. Si el chequeo mismo
falla, queda en el log y el cron sigue. Si la base todavía no tiene la migración 0012, no hace nada
(y el Inicio no muestra nada). Hoy carga todos los objetos en memoria: alcanza para miles; si
pasan de ~20.000, hay que pasar los chequeos de relaciones a SQL.

Arreglo del índice de búsqueda: `INSERT INTO objects_fts (objects_fts) VALUES ('rebuild');`
(primero en la local o en preview).

## Backups

`objects_fts` es una tabla virtual (FTS5) con contenido externo. El backup
(`src/lib/server/backup/dump.js`) **no copia sus tablas sombra** (`objects_fts_data`, `_idx`,
`_docsize`, `_config`): crea la tabla vacía, carga `objects` y al final corre `'rebuild'`, después
de los triggers (que así no se disparan al restaurar). `wrangler d1 export` no sirve acá porque no
soporta tablas virtuales. El test `src/lib/server/objects/backup.test.js` hace la ida y vuelta
completa con el esquema real.

## Cómo probar

```sh
npx vitest run src/lib/server/objects src/lib/server/backup src/lib/server/scheduled.test.js
npm run db:migrate:local   # aplica 0012 en tu compu
npx wrangler d1 execute kinkyvibe --local --command "SELECT id, type, slug, version FROM objects"
```

### Lo privado no sale en público

`src/routes/privados.test.js` planta, por los caminos del panel (el editor de eventos y material,
el de perfiles, Mi rincón, la biblioteca y `saveObject()`), objetos de cada tipo en cada nivel que
une visitante sin cuenta no puede ver, y revisa que no aparezca nada de ellos (dirección, título,
textos) en ninguna salida pública. Cada salida tiene un control: algo público del mismo tipo que sí
tiene que aparecer, para que la prueba no pase por no mostrar nada.

| Tipo                                | Niveles                                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| `evento`, `material`                | oculto, solo con cuenta, borrado, no listado (este se abre con su dirección)            |
| `perfil` (persona, proyecto, lugar) | oculto, solo con cuenta, borrado, sin aprobar (de una cuenta), no listado               |
| `etiqueta` (y serie)                | oculta, con texto de la wiki y descripción                                              |
| `imagen`, `archivo`                 | borrados; la portada de un evento oculto (la imagen se sirve, su dirección no se lista) |
| lugar con dirección                 | cada nivel de `venue_privacy` (del lugar y propio del evento)                           |

Salidas: inicio, `/calendario`, `/material`, `/amigues`, `/todo`, `/wiki`, `/wiki/<etiqueta>`, el
layout (glosario y árbol de etiquetas de cada página), `sitemap.xml`, `/rss`, los feeds Atom y
JSON (`/calendario/feed.*`, `/material/feed.*`, `/wiki/<etiqueta>/feed.*`), lo que dibujan las
imágenes `/og` (`linkPreviewState`), `/calendario.ics`, `/ics/etiqueta/<etiqueta>.ics`,
`/api/posts`, `/api/search-index.json`, `/api/series/<etiqueta>`; y las direcciones directas
`/calendario/<evento>` (y `/compartir`, las imágenes para compartir, y `/entradas`),
`/material/<post>`, `/amigues/<perfil>`, `/wiki/<etiqueta>` (y sus feeds) y `/media/<clave>`, que
dan 404 a lo que no se puede ver.

También planta datos de personas que nunca son públicos (los mails de las cuentas, una compra de
un evento público con nombre, mail, DNI y respuestas, y una nota interna) y revisa que no salgan en
ninguna de esas salidas ni en las páginas de lo público; que la biblioteca (`/imagenes`) dé 404
sin cuenta, y que `/api/fondo/propinas-total` pida su secreto. **Una salida pública nueva se suma con una línea** en
`LIST_OUTPUTS` (si lista cosas) o en `DIRECT_OUTPUTS` (si es la dirección de un objeto).

La última parte (lo público que apunta a lo privado: personas, etiquetas y lugar) revisa también
las direcciones y los nombres internos («vínculos: direcciones»): la metadata pública de un evento
o un material (`meta.personas`, `meta.tags`) solo lleva vínculos a perfiles y etiquetas que ve
cualquiera (`src/lib/server/contenido/vinculosPublicos.js`, con la misma regla que sus páginas:
`visibleWhere(ANON)` y, los perfiles, aprobados; lo no listado cuenta como visible). Las listas y
las páginas de `src/lib/server/contenido/posts.js` pasan por ahí; el panel y el editor leen con
`repo.js` y ven la lista entera.

La migración **no se aplica a mano** en preview ni en producción desde un PR: eso lo hace gorrite
cuando corresponde ([datos.md](datos.md)).

## Tipos núcleo

### `perfil`

Una persona o un proyecto con cuenta (decisión A2). Archivo: `src/lib/server/objects/types/perfil.js`.
Reglas de quién lo gestiona y lo edita: `src/lib/server/cuentas/perfiles.js` y
[cuentas.md](cuentas.md) («Perfiles»).

| Campo          | Clase      | Notas                                                                                             |
| -------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| (`title`)      | —          | el nombre; no hay "nombre para mostrar" aparte (E1)                                               |
| `kind`         | `option`   | `persona` o `proyecto`, obligatorio; no cambia después de crear (lo controla `perfiles.js`)       |
| `bio`          | `longtext` | presentación, hasta 1000 caracteres                                                               |
| `pronouns`     | `text`     | hasta 40 caracteres                                                                               |
| `links`        | `list`     | hasta 8; solo `https://` o `http://`, sin usuario ni contraseña, hasta 300 caracteres cada uno    |
| `avatar`       | `text`     | sin uso: la imagen del perfil es el edge `avatar` hacia una `imagen` ([imagenes.md](imagenes.md)) |
| `show_members` | `boolean`  | solo proyectos: mostrar integrantes (solo los perfiles que quien mira puede ver)                  |

- `proyecto` antes se llamaba `grupo` (migración `0023_perfil_proyecto.sql`). El valor viejo se
  sigue aceptando: se lee como `proyecto` (`normalizeProfileKind`/`profileKindOf`) y el
  `normalize` del tipo lo corrige antes de validar, así una fila vieja se guarda ya como `proyecto`.
- Relación saliente `es_integrante_de` → `perfil`: de una persona a un proyecto, sin `data`. La
  suma quien gestiona el proyecto y la saca la persona (o el proyecto). Que el origen sea persona
  y el destino proyecto lo controla `perfiles.js` (el registro solo sabe de tipos, no de `kind`).
- Quién gestiona cada perfil NO está en el objeto: va en la tabla de apoyo `profile_managers`
  (migración `0014_perfiles.sql`), porque las cuentas no son objetos. Esa tabla nunca se muestra
  fuera de Mi rincón de quienes gestionan.
- Las lecturas de gestión de `perfiles.js` (mis perfiles, un perfil que gestiono) leen `objects`
  unidas a `profile_managers` sin `visibleWhere()`: la condición de acceso es esa unión (quien
  gestiona un proyecto oculto lo tiene que poder editar). Todo lo que ve el público u otra cuenta
  pasa por `getObject`/`getEdges`.
- Lugares (B3) y fichas de amigues importadas: `kind` también puede ser `lugar`, y el tipo suma
  los campos de las fichas (`body`, `pronouns_url`, `link_text`, contacto, `tags`, `authors`,
  imágenes y fechas de la ficha vieja, `unlisted`) y los de lugar (`address`, `area`, `city`,
  `lat`, `lng`, `accessibility`, `how_to_get_there`, `venue_privacy`; solo para lugares). Ver
  [amigues.md](amigues.md).

### `evento`

Los eventos de calendario (paso 5 de 0026), con los mismos nombres de campo que el frontmatter de
los `.md` (`summary`, `status`, `start`, `end`, `link`, `tags`, `authors`, `featured`,
`location`…; `force_unlisted` → `unlisted`, `force_unpublished` → visibilidad `hidden`). Lo que el
tipo todavía no conoce va tal cual en `extra` (clase `json`, solo para tipos núcleo). `start` y
`end` (clase `datetime`) se guardan siempre en hora de Argentina (`2026-10-02T20:00-03:00`): una
fecha con `Z` u otra zona se reescribe al validar (`fields.js`; sin zona, se rechaza). Columnas
generadas e índices (migración `0031`): `start_at`, `end_at` (ms), `event_status`, `unlisted`. Hoy
se leen `start_at` (el mes del evento en las ventas, `admin/saleMonth.js`) y `unlisted`; `end_at`,
`event_status` y los índices `objects_evento_start` y `objects_evento_status` no los usa ninguna
consulta todavía (auditoría de plata, D31): quedan para cuando se ordene o filtre en SQL, sin
`DROP` (son virtuales: no se guardan, y una migración más no vale la pena). La
importación, la lectura (solo la base) y el historial (`object_revisions`):
[contenido.md](contenido.md) («En la base»).

**Relaciones del evento** (regla 4: edges, nunca direcciones ni ids en `data`; decisión de gorrite,
«Contenido solo en la base», paso 3; migración `0035_relaciones_edges.sql` para lo ya guardado):

| Edge       | Hacia                          | `data`                                 | Lo escribe / lo lee                                                           |
| ---------- | ------------------------------ | -------------------------------------- | ----------------------------------------------------------------------------- |
| `lugar`    | `perfil` de lugar (máximo 1)   | `{ privacy }`: nivel propio del evento | `src/lib/server/amigues/venues.js` ([amigues.md](amigues.md))                 |
| `persona`  | `perfil` (uno por perfil)      | `{ roles: [...], at: [...] }`          | `src/lib/server/contenido/personasEdges.js`                                   |
| `parte`    | `evento` (máximo 20, en orden) | sin `data`; `position` = orden         | `src/lib/server/eventos/partes.js` ([talleres-partes.md](talleres-partes.md)) |
| `etiqueta` | `etiqueta` (uno por etiqueta)  | `{ at: [...] }`; `position` = orden    | `src/lib/server/contenido/etiquetasEdges.js` (también el material)            |
| `portada`  | `imagen` (máximo 1)            | sin `data`                             | `src/lib/server/media/library.js` ([imagenes.md](imagenes.md))                |

- **`lugar`**: «sucede en». `setEventVenue`/`removeEventVenue` guardan el evento con
  `saveObject()` (versión nueva, revisión `source = 'lugar'`) sin tocar `data`; si el evento se
  importó de un `.md` y no estaba editado, sigue sin estarlo (`content_sources.imported_version`).
  El evento tiene que estar en la base. La tabla vieja `event_venues` la borra la migración 0075.
- **`persona`**: los perfiles de la lista de personas. `at[i]` es el lugar de `roles[i]` en la
  lista única (`src/lib/utils/personasList.js`), así leer arma la misma lista en el mismo orden.
  En `data.personas` quedan los nombres sin perfil y las direcciones que no son de ningún perfil
  vivo (no hay a qué apuntar). Se parte al guardar (`dehydratePersonas`: panel en
  `contenido/repo.js`, importación en `contenido/importer.js`) y se arma al leer
  (`hydratePersonas`/`withPersonaEdges`: listas y páginas en `contenido/posts.js`, panel en
  `contenido/repo.js`, importación). Si `data.personas` ya nombra a un perfil que también tiene
  edge (una lista entera escrita sin partir), manda esa y no se repite a nadie.
  - **El material también** (migración `0043_material_personas_edges.sql` para lo ya guardado): el
    tipo `material` declara el edge `persona` y se parte y se arma igual, por los mismos caminos
    (`dehydrateContent`/`hydrateContent` de `contenido/relaciones.js`, las listas y la página en
    `contenido/posts.js`, el panel, la importación, «Descargar todo»). La única diferencia es el
    rol de `authors:` en lo guardado con la forma de antes (`authors` + `extra.personas`): Autore
    en vez de Organiza (`withPersonaEdges(data, edges, 'material')`). La ficha de una cuenta en el
    panel sigue listando solo los eventos de sus perfiles (`admin/ficha.js`), como antes.
  - **Confirmado por gorrite (5/10)**, en la 0043: (1) la migración no toca un
    material cuya lista única tiene una fila que el tipo no acepta (no es `{ profile o name, role }`,
    o trae otra clave): la 0035 las descartaba en silencio; acá se dejan para el chequeo nocturno,
    como hace la 0042; (2) un perfil oculto también pasa a edge (como en los eventos: la lectura es
    interna y qué se muestra lo decide `personas/index.js`).
- Las lecturas de estos edges son internas (deciden qué mostrar), sin filtrar por visibilidad,
  igual que antes leían `event_venues` o el JSON: qué se ve de un lugar lo decide su nivel
  (`venueView`) y qué perfiles se nombran, `src/lib/server/personas/index.js`.

- **`etiqueta`** (eventos y material; migración `0042_etiquetas_edges.sql` para lo ya guardado):
  cada nombre de `data.tags` que es el `key` de una etiqueta viva (sin borrar; también oculta, y
  un alias es una etiqueta más: se apunta a él tal cual, sin seguir `alias_de`) es un edge
  `etiqueta`, uno por etiqueta, con `data.at` = su lugar (o sus lugares, si se repite) en la lista.
  En `data.tags` quedan solo los nombres que no son de ninguna etiqueta viva (no hay a qué
  apuntar), en orden; el próximo guardado los pasa a edge si para entonces existe la etiqueta. Se
  parte al guardar (`dehydrateTags`, junto con las personas en `dehydrateContent` de
  `contenido/relaciones.js`: panel, importación, Importar planilla y partes nuevas de un taller) y se arma al leer
  con el `key` que la etiqueta tiene HOY (`withTagEdges`: en la misma consulta en las listas
  públicas y la ficha del panel; una consulta para todos en `hydrateContent`/`contentEdgesOf`),
  así las listas, los filtros, `/wiki/<etiqueta>`, las series, los `.ics`, «Lo que sigo», el
  buscador, el RSS y «Descargar todo» reciben la misma lista que antes. Si `data.tags` ya nombra
  una etiqueta que también tiene edge (una lista entera escrita sin partir), manda esa.
  - Renombrar una etiqueta (su `key`) cambia el nombre en todos los posts que la tienen como edge
    sin reescribirlos (las listas recordadas lo notan por el `updated_at` de las etiquetas).
    Renombrar «en todas las publicaciones» (`rename.js`) tampoco reescribe los posts que la
    tienen como edge (cambian solos); solo reescribe, como antes, los que todavía la guardan como
    texto en `data.tags` (que la pasan a edge en su próximo guardado). Lo que se ve es lo mismo.
  - Todavía no está la caché derivada en `data.tags` ni el chequeo nocturno `tags_out_of_sync` del
    plan original: las listas leen los edges en la misma consulta que los posts (sin una consulta
    por post), así que no hizo falta.
  - **Confirmado por gorrite (5/10)**: (1) un alias se guarda como edge al alias
    mismo, no a la canónica (así la lista sale idéntica; la limpieza de etiquetas ya resuelve el
    alias al mostrar); (2) el lugar va en `data.at` (como `persona`) y no en `position`, porque
    `saveObject()` numera `position` solo entre los edges y la lista mezcla edges y texto; (3) una
    etiqueta oculta también es edge (la lectura es interna, como con los perfiles ocultos); (4) la
    migración no toca un post cuya lista tiene algo que no es texto (dato inválido: lo marca el
    chequeo nocturno).

### `imagen`

Una imagen de la biblioteca (archivo en R2, binding `MEDIA`). Cada uso es un edge HACIA ella:
evento → `portada`, material → `portada`, etiqueta (serie) → `imagen`, perfil → `avatar` (uno por
objeto). Archivo: `src/lib/server/objects/types/imagen.js`; todo el detalle en
[imagenes.md](imagenes.md).

### `archivo`

Un documento (PDF, ODT, ODS, ODP) o un video (MP4, WebM) de la biblioteca, en el mismo bucket que
las imágenes (`file/<sha-256>.<ext>`). Tipo hermano de `imagen` para que ningún edge de imagen
pueda apuntar a uno; sin edges propios: un texto lo enlaza por su dirección. Solo les admins los
suben. Archivo: `src/lib/server/objects/types/archivo.js`; detalle en [imagenes.md](imagenes.md).

- **Edge `adjunto`** (material → `archivo`, ningún otro tipo lo tiene; confirmado por gorrite,
  5/10): uno por archivo vivo que el texto del material enlaza (`/media/file/<hash>.<ext>` en
  `body` o en `link`), en el orden del texto, sin `data`. **Sigue al texto**: es un edge
  **calculado** (`derived: true` en el tipo): `saveObject()` lo recalcula en cada guardado con
  `deriveEdges` del tipo (`withDerivedEdges` de `objects/edges.js`): suma los que faltan y saca
  los que sobran, por cualquier camino de guardado. Quien guarda no lo manda (si lo manda, es un
  error). Un enlace a un archivo que no existe o está borrado no es edge; los que ya estaban hacia
  un archivo que se borra quedan hasta el próximo guardado del material (como las etiquetas: solo
  hay edge hacia lo vivo). Sin migración: el tipo de edge vive en el código y hasta este cambio
  ningún material enlazaba archivos de la biblioteca.

### Edge `enlaza` (los enlaces del cuerpo)

Evento, material, perfil y etiqueta tienen el edge calculado `enlaza` (`derived`, hacia material,
evento, perfil o etiqueta): lo que su `data.body` nombra con `[[…]]`, `![[…]]`, `@` y `#`, resuelto
a objetos vivos (`src/lib/server/objects/enlaces.js`). Como `adjunto`, `saveObject()` lo recalcula
en cada guardado (`deriveEdges` recibe además `{ id }` del objeto que se guarda, para no enlazarse
a sí mismo), en la misma tanda, y quien guarda no lo manda. Uno por objeto, en el orden del texto,
sin `data`. Sin migración: `edges.kind` acepta cualquier nombre en minúsculas y el tipo de edge
vive en el código. Lo que no se resuelve no se guarda. Cómo se resuelve cada nombre, la regla de
visibilidad para quien lo lea y el script para lo ya guardado (`scripts/enlaces-backfill.js`, solo
local): [enlaces.md](enlaces.md) («Al guardar»).

### `etiqueta`

Las etiquetas del sitio (paso 3 de 0026), con su texto de la wiki como cuerpo y relaciones
`hijo_de`, `relacionada_con` y `alias_de`. Archivo: `src/lib/server/objects/types/etiqueta.js`;
todo el detalle (campos, el índice único de `key`, la tabla `tag_sources`) en
[etiquetas.md](etiquetas.md).

## Tareas comunes

### Agregar un tipo núcleo

1. Creá `src/lib/server/objects/types/<tipo>.js` copiando `lugar.js`. La clave (`type`) va en
   minúsculas, sin espacios ni tildes, y **no se cambia nunca**; el nombre para mostrar (`label`)
   sí.
2. Declará los campos (`fields`) con las clases de `fields.js`, las relaciones salientes (`edges`:
   hacia qué tipos, `max`, `required`; `derived` si el edge sale de los datos, con `deriveEdges`,
   como `adjunto` del material), reglas entre campos (`check`) si hacen falta y `searchText`. Si un valor de opción cambia de nombre, `normalize` traduce el viejo antes de
   validar (como `grupo` → `proyecto` en `perfil.js`), además de la migración de los datos.
3. Sumalo a `createRegistry([...])` en `types/index.js`. El registro verifica al importarse que
   las relaciones apunten a tipos que existen.
4. Pruebas en `types/types.test.js`: datos válidos, inválidos y las reglas propias.
5. No hace falta migración: `saveObject()` da de alta el tipo en `object_types` la primera vez.
   Sí hace falta migración si el tipo necesita tablas de apoyo (por ejemplo, órdenes) o columnas
   promovidas.
6. Si el tipo tiene datos que no pueden ser públicos, pensá su visibilidad por defecto con
   gorrite **antes** de mostrarlo en ningún lado.

### Cambiar los campos de un tipo núcleo

- **Renombrar** un campo: cambiá su `label`, no su clave.
- **Sacar** un campo: los objetos viejos lo siguen teniendo y el chequeo nocturno los marca
  (`invalid_data`). Primero una migración de datos que lo quite (o lo pase a otro campo), después
  el código.
- **Cambiar la clase** de un campo (texto → fecha): campo nuevo + conversión con vista previa;
  nunca reinterpretar el viejo.
- **Agregar** un campo opcional: directo. Uno obligatorio: primero opcional, completar los
  objetos existentes, después obligatorio.

### Leer objetos en una página (cuando llegue)

Siempre con un `viewer` (`ANON`, `{ role: 'member', id }` o `{ role: 'admin', id }`) y siempre
con `getObject`, `searchObjects`, `getEdges` o `visibleWhere(viewer, alias)` en tu `WHERE` (con sus `params`). Nunca
`SELECT … FROM objects` sin la condición de visibilidad.

## Pendiente (fase 2, en sus propios pasos)

Repaso del 28/10 (ítem `objetos-pendientes` del plan), mirado en el código:

- ~~Migrar los eventos desde los `.md` (P6.2: eventos primero).~~ Hecho: todo el contenido vive
  en la base ([0032](decisiones/0032-borrar-los-md.md)). La importación de `.md`
  (`contenido/importer.js`, `runImport`) ya solo la usa la semilla local y de E2E.
- ~~**Historial dentro de `saveObject()`**~~ (ítem `objetos-historial-todos`): hecho. Todo
  guardado deja su versión (regla 1, arriba; decisión
  [0063](decisiones/0063-historial-en-todo-guardado.md)): también los perfiles (Mi rincón, el
  panel, las importaciones, Cuentas), las imágenes y archivos (`media/library.js`), las etiquetas
  (editor, importador, deshacer un borrado) y los scripts de demo. gorrite decidió (Mesa 9/12)
  que los perfiles llevan historial y que, al borrar la cuenta, se borran todas las versiones
  viejas de sus perfiles de persona. Sin migración. `historial` y `deshacer` del conector también
  aceptan imágenes (ítem `historial-imagenes-conector`).
  - **`admin_audit` dentro de la tanda**: hoy lo escribe cada acción del panel aparte
    (`admin/audit.js`), después de guardar. Pasarlo adentro necesitaría saber la acción y le
    admin en `saveObject()` (los guardados de cuentas no son de admins): queda para después del
    historial, si hace falta.
- Redirecciones 301 al cambiar un slug (P6.4, ítem `url-cambiar`): hecho para lo que no tiene
  ventas (opción C del PR #764). En el editor de un material, un perfil o un evento, «Dirección
  de la página» cambia `objects.slug` (`changeObjectSlug`, `src/lib/server/objects/slugChange.js`)
  y, en la misma tanda, deja la vieja en `slug_redirects` (migración 0091) apuntando al id: la
  página pública vieja contesta 301 a la de hoy (`redirectPath`), sin cadenas aunque se cambie
  varias veces, y solo si quien mira puede ver el objeto (un perfil, además, aprobado): si no, el 404
  de siempre, sin decir la nueva. Una cuenta que crea un perfil no puede tomar una dirección vieja de
  otro, ni una que un evento o un material ya lista entre sus personas (`slugBelongsElsewhere`).
  Todavía no se cambia (`slugChangeBlock`, con el aviso en el panel):
  - lo importado de un `.md` (su dirección es `legacy_slug` de `content_sources` o
    `profile_sources`, que no se tocan);
  - un evento con una fila en alguna tabla que lo nombra por su dirección (`EVENT_SLUG_TABLES`:
    ventas, entradas, configuración, mails, formularios, lista de espera, puerta, cuentas, avisos
    de series y de «Lo que sigo»), con propinas, o que es parte de un taller; un material con
    propinas. Una prueba (`slugChange.test.js`) falla si una tabla nueva tiene una columna `*slug*`
    que no está en la lista. Lo que sigue es el ítem `eventos-clave-id` (las tablas por id).
  - Las series ya se renombran como etiquetas (Etiquetas › renombrar, el nombre viejo queda como
    alias) y los lugares no tienen página propia (la de un lugar es su perfil).
  - Las `@menciones` y los `[[…]]` con la dirección vieja no se resuelven al objeto (el link
    igual anda por el 301): el edge `enlaza` del que menciona se pierde en su próximo guardado.
- Purga definitiva de lo borrado: sigue pendiente (ítem `borrar-para-siempre`).
- Campos extra y tipos simples desde el panel (`object_types.origin = 'panel'`): sigue pendiente
  (ítem `campos-propios-tipos`, falta diseño).
- **Borrar la tabla `event_venues`** (ítem `event-venues-borrar`): hecho. El código que la usaba
  salió en #625 y la migración 0075 se aplicó en producción y en preview el 4/11, después del merge,
  con un marcador de time travel antes y el chequeo que trae escrito (0 eventos sin su edge
  `lugar`).
