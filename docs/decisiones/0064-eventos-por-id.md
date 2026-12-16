# 0064. Los eventos se nombran por su id; el slug queda solo como dirección

- Fecha: 2026-12-09
- Estado: **Propuesta, espera gorrite.** Es el diseño, sin código. Reemplaza la opción A del PR
  #764 (`url-cambiar`), por lo que dijo gorrite en la Mesa (9/12): «C ahora y después A, pero
  también se siente frágil; ahora que tenemos bases de datos reales deberíamos usar ids numéricas
  normales y poder cambiar los slugs sin drama». Completa P6.4 (el slug de un objeto siempre se
  puede cambiar; [0004](0004-modelo-de-contenido.md)). Ítem `eventos-clave-id` en
  [plan.md](../plan.md).

## Contexto

- Cada evento ya tiene una id numérica: `objects.id` (`INTEGER PRIMARY KEY AUTOINCREMENT`,
  migración 0012). Pero las tablas de entradas, ventas, mails, puerta, formularios y avisos lo
  nombran por su **dirección** (`event_slug TEXT`), que encima no es siempre `objects.slug`: para
  lo importado de un `.md` es `content_sources.legacy_slug` (`coalesce(legacy_slug, slug)`,
  `eventIdsWithSlugSql`).
- Por eso cambiar la dirección de un evento con ventas obliga a reescribir filas de plata y mails
  (opción B del #764) o a separar «la clave» de «la dirección» a mano (opción A). El #764 hizo la
  opción C: se cambia la dirección de lo que no tiene ventas, con un 301 (`slug_redirects`,
  migración 0091), y el resto muestra «Esta dirección no se puede cambiar todavía».
- Una tabla nueva con `event_slug` que se olvide en un cambio de dirección deja filas huérfanas
  sin avisar. La prueba de `slugChange.test.js` (falla si aparece una columna `*slug*` fuera de la
  lista) lo frena hoy; esta propuesta lo saca de raíz.

## Propuesta

1. **Toda tabla que nombra un evento guarda `event_id INTEGER`** (la `objects.id` del evento),
   con `REFERENCES objects (id)` donde se pueda. Las consultas, índices y claves únicas pasan a
   `event_id`. `event_slug` se borra al final (o queda un tiempo solo como copia para leer el
   historial, ver «Descartado»).
2. **El slug es solo la dirección.** Cambiarlo (también el de un evento con ventas) es cambiar
   `objects.slug` y sumar la vieja a `slug_redirects`, sin tocar ninguna otra tabla. Para un evento
   con ventas, la advertencia «ya tiene ventas…» y la redirección que vence 30 días después de que
   termina (Mesa `chica-536-direccion-con-ventas`) siguen como las pidió gorrite; ver «Para
   decidir».
3. **Una sola regla de dirección.** Las direcciones de lo importado (`content_sources.legacy_slug`
   y `profile_sources.legacy_slug`) pasan a `slug_redirects` cuando hagan falta (o
   `objects.slug` toma la vieja si entra en el formato), así la dirección de cualquier objeto es
   `objects.slug` y `coalesce(legacy_slug, slug)` desaparece. Eso también deja cambiar la dirección
   de material y perfiles importados, que hoy el #764 bloquea.

## Qué nombra hoy un evento por su dirección

### Tablas (`event_slug` salvo que diga otra cosa)

Con la dirección en la clave primaria o en una clave única (hay que **rearmar la tabla**: SQLite
no cambia una clave primaria con `ALTER TABLE`):

| Tabla                    | Clave que la usa                                                              |
| ------------------------ | ----------------------------------------------------------------------------- |
| `event_ticket_settings`  | `PRIMARY KEY (event_slug)`                                                    |
| `event_accounts`         | `PRIMARY KEY (event_slug)`                                                    |
| `event_account_closings` | `PRIMARY KEY (event_slug)`                                                    |
| `event_date_changes`     | `PRIMARY KEY (event_slug)`                                                    |
| `follow_events_seen`     | `PRIMARY KEY (event_slug)`                                                    |
| `follow_notifications`   | `PRIMARY KEY (account_id, event_slug, kind, channel)`                         |
| `series_editions_seen`   | `PRIMARY KEY (series_tag, event_slug)`                                        |
| `series_notifications`   | `PRIMARY KEY (subscription_id, event_slug)`                                   |
| `event_email_templates`  | `PRIMARY KEY (event_slug, id)`                                                |
| `event_signup_general`   | `PRIMARY KEY (event_slug, field_id)`                                          |
| `ticket_combos`          | `PRIMARY KEY (event_slug, target_slug)` (dos eventos)                         |
| `ticket_part_checkins`   | `PRIMARY KEY (ticket_id, part_slug)` (la parte de un taller)                  |
| `tickets`                | `UNIQUE (event_slug, code)` (el código corto es único por evento)             |
| `discount_codes`         | `UNIQUE (source_order_id, event_slug)`; `event_slug` NULL = todos             |
| `waitlist_entries`       | único parcial `(event_slug, ticket_type, email)` de las activas               |
| `forms`                  | único parcial `(event_slug)` de las encuestas; `event_slug` NULL = sin evento |

Con la dirección solo en índices comunes: `orders` (5 índices), `order_extras`, `order_edits`,
`event_mail_sends`, `signup_fields`, `door_links`.

Fuera de la lista de eventos, con el mismo problema:

- `tips (post_category, post_slug)`: de qué página (evento o material) se dejó una propina.
- `series_subscriptions.series_tag` y `series_editions_seen.series_tag`: una serie por el nombre
  de su etiqueta. Es lo mismo con etiquetas (renombrar una serie seguida); va en un ítem aparte.
- Historial, que se deja como texto (es lo que pasó): `admin_audit.target_id`,
  `object_revisions.slug`, `panel_deletions.slug`.

Unos 144 archivos de `src/` (sin pruebas) nombran `event_slug` o `eventSlug`: 33 en
`src/lib/server/tickets`, 27 en rutas del panel, 21 en `src/lib/server/admin`, 9 en el conector
(`src/lib/server/mcp`), 9 en formularios, 7 en Telegram, y el resto en series, eventos, puerta,
barra, lista de espera y mi rincón.

### Fuera de la base

| Qué                                                                                                       | Usa la dirección                      | Qué pasa al cambiarla                                                                                           |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Links de mails ya mandados, WhatsApp, flyers y QR (`/calendario/<s>`, `/calendario/<s>/entradas?lista=…`) | sí                                    | el 301 de `slug_redirects` tiene que cubrir también `/entradas`, `/compartir`, `/encuesta` (hoy solo la página) |
| Puerta (`/puerta/<s>`) y barra (`/barra/<s>`)                                                             | la página, no el token                | 301 o buscar por id; la cookie de la puerta guarda el link, no la dirección                                     |
| `.ics` (calendarios y adjunto del mail de las entradas): `UID = <slug>@kinkyvibe.ar`                      | sí                                    | un calendario suscripto lo duplicaría: el UID tiene que quedar fijo (ver «Para decidir»)                        |
| Botones del bot de Telegram (`callback_data` con `navId(slug)`)                                           | sí                                    | un botón viejo dice que el evento ya no está; pasar a la id                                                     |
| Conector de Claude (`ventas`, `mails`, `editar_objeto`…)                                                  | recibe nombre o dirección             | resolver a la id una vez, al entrar; las respuestas pueden seguir mostrando la dirección                        |
| Analíticas (`analytics_monthly` por camino, el embudo de compra por `slug`)                               | sí                                    | las cuentas quedan partidas entre la vieja y la nueva; el embudo puede pasar a la id                            |
| Mercado Pago y PayPal (`external_reference`, `custom_id`)                                                 | no: llevan la id de la orden          | nada                                                                                                            |
| API del Fondo (`/api/fondo/cotizacion`, `mi-link`, `propinas-total`)                                      | no                                    | nada                                                                                                            |
| R2 (biblioteca, backups)                                                                                  | no hay claves por dirección de evento | los backups guardan las tablas como estaban: el restore (`npm run db:restore`) restaura el esquema de su fecha  |
| Caché del borde (1 minuto, por URL)                                                                       | la URL                                | se vence sola; la nueva no tiene caché                                                                          |

## Plan de migración (por etapas, sin perder ni dejar huérfana ninguna fila)

Cada etapa es su propio PR (decisión de bloques grandes: ramas por parte y una rama de
integración probada entera). Antes de aplicar cada migración en producción se anota el bookmark de
Time Travel (`npx wrangler d1 time-travel info kinkyvibe`, 30 días) y se deja en el PR, para
volver con `npx wrangler d1 time-travel restore` si algo sale mal. Toda migración se aplica
primero en preview, con la copia de producción.

1. **Agregar `event_id` y llenarlo.** Una migración que suma `event_id INTEGER REFERENCES objects
(id)` (sin `NOT NULL` todavía) a cada tabla de la lista y lo llena con la misma regla de las
   páginas (`legacy_slug` primero, después `objects.slug`, también eventos borrados). Un script
   (`node scripts/…`, de solo lectura) cuenta por tabla las filas que quedaron con `event_id`
   NULL y `event_slug` no NULL: tienen que ser 0, o se miran una por una antes de seguir (no se
   borra ninguna). El chequeo nocturno suma la misma cuenta.
2. **Escribir las dos.** Todo lo que escribe en esas tablas guarda `event_slug` y `event_id`
   (un helper único, `eventRef(db, slug) → { id, slug }`). Un trigger por tabla
   (`AFTER INSERT … WHEN NEW.event_id IS NULL`) lo completa mientras queda código viejo, así una
   fila nueva nunca queda sin id.
3. **Leer por id.** Las consultas pasan a `event_id`, tabla por tabla o área por área (ventas,
   mails, puerta, formularios, avisos), cada una con sus pruebas, mientras se siguen escribiendo
   las dos. Las rutas siguen con la dirección en la URL y la resuelven a la id una vez.
4. **Rearmar las tablas con la clave nueva.** Para las de la primera tabla: `CREATE TABLE …_new`
   con la clave por `event_id` y `NOT NULL`, `INSERT INTO …_new SELECT …`, comparar cantidades,
   `DROP` y `RENAME`, con `PRAGMA defer_foreign_keys = on` (las que tienen hijas, como `orders`,
   se dejan para el final y se prueban en preview con la copia de producción). Las demás: índices
   nuevos por `event_id`.
5. **Cambiar la dirección de cualquier evento.** Sacar el bloqueo de `slugChangeBlock` para
   eventos; el 301 cubre también las subpáginas; la advertencia y la redirección temporal de un
   evento con ventas.
6. **Sacar `event_slug`.** Cuando ningún código lo lea (lo controla una prueba que busca la
   columna en `src/`), una migración la borra (`ALTER TABLE … DROP COLUMN`, salvo donde haya un
   índice que la use).
7. **Una sola regla de dirección** (punto 3 de la propuesta): `legacy_slug` a `slug_redirects`,
   y `coalesce(legacy_slug, slug)` sale del código.

Cada etapa se puede desplegar sola y deja el sitio andando: hasta la 6, `event_slug` sigue ahí y
volver para atrás es volver a leerlo.

## Riesgos

- **Plata y mails.** Las etapas 1 a 4 tocan `orders`, `tickets` y los mails. Se mitiga con: nada
  se borra hasta la etapa 6, las cuentas por tabla antes y después de cada migración, el bookmark
  de Time Travel y preview primero con la copia de producción.
- **Filas que no encuentran su evento** (un evento borrado para siempre, una dirección mal
  escrita a mano, `discount_codes` y `forms` con `event_slug` NULL a propósito). La etapa 1 las
  cuenta y las lista; NULL a propósito sigue siendo NULL.
- **Rearmar tablas en D1**: `DROP TABLE` con claves foráneas que la apuntan puede fallar o borrar
  en cascada. Se prueba primero en preview y se hace de a una tabla por migración.
- **Código que se olvida una tabla**: lo cubren la prueba de columnas `*slug*` (ya está, #764) y,
  en la etapa 3, una prueba que busca `event_slug =` en consultas nuevas.
- **PRs abiertos** que tocan esas tablas chocan con cada etapa: las etapas van de a una, y la 3 por
  área, para que los choques sean chicos.
- **Tamaño del trabajo**: unas 23 tablas y unos 144 archivos. Es un bloque grande; conviene
  hacerlo cuando no haya una venta grande en curso.

## Para decidir (gorrite)

- ¿Va así, por etapas, o se espera a otro momento?
- El UID del `.ics`: ¿queda fijo con la dirección que tenía el evento la primera vez (la más vieja
  de `slug_redirects`, o la de hoy si nunca cambió) o pasa a `evento-<id>@kinkyvibe.ar` solo para
  los eventos nuevos? Cambiarlo en los viejos duplica una vez el evento en los calendarios
  suscriptos.
- Un evento con ventas: ¿la redirección vence 30 días después del evento (como en la Mesa) o queda
  para siempre ahora que no cuesta nada (una fila)?
- Las series por nombre de etiqueta (`series_tag`): ¿mismo arreglo, en un ítem aparte?

## Descartado

- **Opción A del #764** (la clave del evento queda en su dirección vieja y la «dirección pública»
  aparte): arreglaba el síntoma pero dejaba dos nombres de texto para el mismo evento, y cada
  `event_slug` nuevo seguía pudiendo quedar huérfano. gorrite prefirió las ids.
- **Opción B del #764** (reescribir `event_slug` en todas las tablas en una tanda): una tabla
  olvidada deja filas huérfanas sin aviso, y reescribe filas de plata en cada cambio.
- **Dejar `event_slug` para siempre como copia**: duplica la verdad. Se deja solo hasta la etapa 6.

## Consecuencias

- `url-cambiar` (#764) queda con la opción C hasta la etapa 5; después cualquier evento cambia su
  dirección.
- Las tablas nuevas que nombren un evento usan `event_id` desde ya, aunque las viejas sigan con
  `event_slug` (las consultas que las juntan pasan por `objects.id`).
