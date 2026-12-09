# Auditoría de rendimiento (9/12/2026)

Una pasada por las páginas públicas principales: Lighthouse (celu y escritorio), peso del JS y del
CSS por ruta, imágenes, fuentes, cabeceras de caché y tiempo del servidor (con `EXPLAIN QUERY PLAN`
sobre la D1 local). Sigue a la auditoría de octubre (los ítems `perf-*` del
[plan](../plan.md)); lo que ya estaba hecho no se repite.

## Cómo se midió

- **Lighthouse 12** (`npx lighthouse`, Chromium de Playwright `--headless=new --no-sandbox`,
  solo la categoría rendimiento). Celu = el preset por defecto (Moto G con 4G lenta simulada);
  escritorio = `--preset=desktop`. Una corrida por página y modo: los números se mueven un poco
  entre corridas (±0,2 s en LCP), sirven para comparar órdenes de magnitud.
- **Dos servidores**:
  - **local**: `npm run build` + `wrangler dev` (el Worker de verdad, con `worker/index.js` y los
    archivos estáticos) con la semilla pública (`node scripts/semilla.js`). Ojo: en la semilla las
    imágenes son direcciones enteras a `https://kinkyvibe.ar/media/…`, así que **no llevan
    `srcset`** (ver [imagenes.md](../imagenes.md#copias-chicas-para-las-tarjetas)) y se bajan los
    originales: el peso de imágenes local exagera. Sirve para JS, CSS, HTML y para medir un cambio
    antes y después.
  - **producción** (`https://kinkyvibe.ar`, solo páginas públicas y sin sesión): para las imágenes
    reales (con copias de 360 y 720 px) y la caché del borde.
- **JS y CSS por ruta**: la salida de `vite build` (`.svelte-kit/output`), sumando en gzip
  (nivel 9) lo que precarga cada ruta (los nodos de sus layouts y su página, más `entry/`). No
  cuenta lo que se baja después a pedido (el buscador, el editor del panel).
- **Quién pide cada imagen**: un registro de CDP (`Network.requestWillBeSent`, el iniciador de
  cada pedido) con Playwright.
- **Servidor**: la cabecera `Server-Timing` de producción (`app`, `d1` con consultas e idas) y,
  para los índices, todas las consultas de `npm run medir:publico` pasadas por
  `EXPLAIN QUERY PLAN` sobre la D1 local con la semilla.

## Resultados antes de los arreglos

### Lighthouse en producción

| página                        | modo       | puntaje | FCP s | LCP s | TBT ms | total KB | JS KB | img KB |
| ----------------------------- | ---------- | ------: | ----: | ----: | -----: | -------: | ----: | -----: |
| inicio                        | celu       |      77 |  1,65 |  5,40 |    162 |     1337 |   213 |    938 |
| inicio                        | escritorio |      99 |  0,46 |  0,80 |     11 |     1001 |   212 |    602 |
| /calendario                   | celu       |      94 |  1,49 |  2,65 |     70 |      678 |   204 |    351 |
| /calendario                   | escritorio |      99 |  0,41 |  0,88 |      0 |     1532 |   203 |   1206 |
| un evento                     | celu       |      87 |  1,70 |  3,74 |    105 |      514 |   246 |    121 |
| un evento                     | escritorio |      99 |  0,42 |  0,63 |      0 |      557 |   246 |    163 |
| /material                     | celu       |      95 |  1,56 |  2,31 |    158 |      461 |   192 |    135 |
| un material                   | celu       |      95 |  1,65 |  2,49 |     81 |      375 |   219 |     19 |
| una página de la wiki         | celu       |      96 |  1,84 |  2,55 |     57 |      401 |   233 |     15 |
| /amigues                      | celu       |      98 |  1,50 |  2,20 |     74 |      401 |   191 |     81 |
| un perfil                     | celu       |      96 |  1,55 |  2,38 |     64 |      419 |   217 |     76 |
| /todo (la lista con buscador) | celu       |      95 |  1,66 |  2,35 |    109 |      456 |   193 |    121 |

En escritorio todas las páginas dan 98–100 (/calendario también, pero con 1,2 MB de imágenes). CLS 0 en todas (0,04 en un perfil, en celu). Páginas medidas: `/`, `/calendario`,
`/calendario/pinchacitos-2026-10-cordoba`, `/material`, `/material/manija-bdsm`,
`/wiki/BDSM`, `/amigues`, `/amigues/Cuerdaestrello`, `/todo`. El buscador no es una página: es la
paleta, que baja `/api/search-index.json` al abrirla (ver abajo).

### JS y CSS por ruta (build local, gzip)

| ruta              | JS KB | archivos JS | CSS KB |
| ----------------- | ----: | ----------: | -----: |
| inicio            | 130,1 |          75 |   19,2 |
| /calendario       | 125,0 |          68 |   16,7 |
| un evento         | 149,5 |          98 |   22,1 |
| /material         | 114,7 |          67 |   15,1 |
| un material       | 141,5 |          84 |   19,5 |
| la wiki (término) | 150,8 |          92 |   20,7 |
| /amigues          | 114,8 |          66 |   15,2 |
| un perfil         | 131,7 |          80 |   17,5 |
| /todo             | 115,2 |          67 |   15,1 |

Los pedazos compartidos más grandes son el runtime de Svelte (24,7 KB), el de SvelteKit (13,9 +
13,2 KB), los componentes del layout (11,7 KB) y el layout de contenido (9,4 KB). No apareció
ninguna librería grande colada en las páginas públicas: lo que se sacó en octubre (`yaml`, `ics`,
el barril de componentes, @melt-ui, el interactivo, `add-to-calendar-button`) sigue afuera.

### Imágenes

- **/calendario en escritorio bajaba 1,1 MB de originales.** La grilla del mes (a la derecha, desde
  1200 px) pone la imagen del evento destacado de cada día como fondo por CSS (`--event-image`) con
  el **original** de la biblioteca, cuando cada celda mide como mucho ~99 × 135 px. Eran 8
  originales (1102 KB de los 1206 KB de imágenes de la página), además de las copias de 360 px
  que ya baja la lista. → arreglo 1.
- **El inicio bajaba un PNG de 100 KB que no se ve.** La `h-card` escondida (`display: none`) que
  lee Bridgy Fed lleva `/android-chrome-512x512.png` como foto; el navegador la bajaba en cada
  visita, con prioridad media, antes que casi todas las tarjetas y compitiendo con la imagen
  principal en celu. → arreglo 2.
- **El LCP del inicio en celu es la imagen del carrusel** (`Carrousel.svelte`, con `srcset`,
  `fetchpriority="high"` y `loading="eager"`, a 3,7 KB gzip del principio del HTML): 5,4 s, de
  los que ~2,5 s son «demora de carga» según Lighthouse (el pedido sale tarde). No se pudo
  reproducir en local (la semilla no tiene un evento próximo para el carrusel), así que queda como
  propuesta, sin arreglo a ciegas: ver «Lo que queda».
- En celu, /calendario baja de algunas imágenes las dos copias (la de 720 px para la tarjeta en
  pantallas de 1,75× y la de 360 px para la fila de la lista): ~50 KB repetidos. Chico; no se toca.
- El afiche de un evento (LCP de su página) ya lleva `srcset` por anchos y `fetchpriority`; los
  perfiles, la prioridad de su primera imagen (`perf-pulidos`). Sin cambios.

### Fuentes

Lato 400 y 700 latin se precargan (`perf-fuentes-preload`, cabecera `Link` y Early Hints): 47 KB
en todas las páginas. El inicio suma Fredoka y Lilita One (41 KB) por el carrusel; se ven en la
portada, así que se quedan.

### Caché

| qué                                              | `Cache-Control`                       |
| ------------------------------------------------ | ------------------------------------- |
| `/_app/immutable/*` (JS, CSS, fuentes del build) | `public, immutable, max-age=31536000` |
| `/media/img/*` (biblioteca y copias)             | `public, max-age=31536000, immutable` |
| archivos de `static/` (íconos, `/fonts/share`)   | `public, max-age=86400`               |
| `/api/search-index.json`                         | `public, max-age=300, s-maxage=300`   |
| páginas públicas sin sesión                      | caché del borde de 1 minuto (`0049`)  |

Está bien como está. El índice del buscador pesa **112 KB gzip** (575 KB sin comprimir) y se baja
al abrir la paleta; el PR abierto #769 (`buscar-cuerpo-entero`) ya trabaja ahí, así que no se toca
en esta pasada.

### Servidor y base

`Server-Timing` de producción en un pedido sin caché del borde (isolate nuevo o caliente):

| página        | app ms | D1 ms | consultas / idas |
| ------------- | -----: | ----: | ---------------: |
| inicio        |    195 |   191 |           12 / 4 |
| /calendario   |     46 |    42 |            2 / 1 |
| un evento     |    344 |   332 |           27 / 3 |
| /material     |    117 |   100 |            7 / 1 |
| un material   |    540 |   508 |           20 / 3 |
| la wiki       |     50 |    45 |            7 / 1 |
| /amigues      |     45 |    39 |            3 / 1 |
| un perfil     |     75 |    71 |            5 / 2 |
| /todo         |     98 |    91 |           10 / 2 |
| índice buscar |    245 |   240 |            8 / 3 |

Casi todo el tiempo es la distancia a la base (cada ida en fila es una ida y vuelta), no el
trabajo de las consultas. `npm run medir:publico` da 1–2 tandas en fila por página (frío: 2;
caliente: 1), lo mismo que dejó `perf-pulidos`.

**Índices**: las 32 consultas distintas de las páginas públicas pasaron por
`EXPLAIN QUERY PLAN`. Todas las búsquedas en `objects`, `edges`, `content_sources` y
`profile_approvals` usan un índice o la clave primaria (`objects_listed`, `edges_kind_from`,
`edges_to`…). Los `SCAN` que quedan son tablas de configuración de pocas filas (`feature_flags`,
`ticket_settings`, `persona_roles`), el máximo de `updated_at` de `profile_approvals` para la marca de
contenido (una fila por perfil; un máximo sobre toda la tabla) o subconsultas ya filtradas por índice. **No hace falta ninguna
migración nueva.**

## Arreglos

| #   | PR   | ítem del plan            | qué                                                                                   | ganancia medida                                                                                   |
| --- | ---- | ------------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | #793 | `perf-calendario-grilla` | la grilla del mes usa la copia de 360 px de fondo, no el original                     | /calendario en escritorio: imágenes de ~1206 KB a ~171 KB (−1035 KB, −86 %), con los bytes reales |
| 2   | #797 | `perf-inicio-hcard`      | la foto de la `h-card` escondida del inicio con `loading="lazy"` (el `src` no cambia) | inicio: −100 KB por visita (local: celu 1584 → 1485 KB, LCP 4,07 → 3,74 s, puntaje 83 → 86)       |

Ninguno cambia cómo se ve el sitio: en el 1 la celda mide como mucho 135 px y la copia tiene 360
(alcanza a 2×); en el 2 el elemento no se ve. Los números «después» de producción quedan para
cuando estén mergeados y deployados (Lighthouse con las mismas páginas).

## Lo que queda (propuestas, sin hacer)

- **Imagen principal del inicio en celu** (LCP 5,4 s, ~2,5 s de demora de carga): probar un
  `<link rel="preload" as="image" imagesrcset=… imagesizes=… fetchpriority="high">` en el
  `<head>` para la primera diapositiva, o bajar la prioridad de lo que compite (las fuentes del
  carrusel). Hay que medirlo en un preview con un evento próximo, no a ciegas. El arreglo 2 ya
  le saca 100 KB de competencia.
- **Datos del inicio en el HTML**: 230 KB sin comprimir (45 KB gzip), de los que ~76 KB son los
  datos para hidratar (85 publicaciones con resumen y etiquetas, ~12 KB de resúmenes). El peso de
  las páginas ya se trabajó en `seo-peso-*`; si hiciera falta, el próximo paso sería no mandar
  `summary` de lo que no se muestra en el inicio.
- **Copias repetidas en celu** en /calendario (~50 KB, ver arriba): se podría usar la misma
  densidad en la tarjeta y la fila.
