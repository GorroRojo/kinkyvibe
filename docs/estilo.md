# Estilo visual: tokens

Los colores, tamaños de letra, espacios, radios y sombras del sitio y del panel salen de variables
CSS («tokens») definidas en [`src/lib/styles/style.scss`](../src/lib/styles/style.scss) (`:root`).
El panel de admin redefine los de color y sombra para su tema oscuro en
[`src/lib/admin/panel.scss`](../src/lib/admin/panel.scss) (`@mixin light` / `@mixin dark`).

## Lo que no se rompe

- En los componentes no van px/rem sueltos para letra, `gap` o `padding`: usá un token. Si ningún
  token sirve, mejor preguntar antes que inventar un tamaño. Lo controla la CI con un trinquete
  (`node scripts/design-tokens-ratchet.js`, junto con los colores sueltos; ver
  [pruebas-y-ci.md](pruebas-y-ci.md)): el código viejo puede tener los que ya tenía, no más.
- Pesos de letra: **400 y 700**, nada más (Lato no tiene 600; el navegador lo dibuja como 700).
- Lato es propia (`src/lib/styles/fonts/`, los `@font-face` de `style.scss`). Las dos latin
  (400 y 700) se precargan con la opción `preload` de SvelteKit (`src/lib/server/preload.js`, en
  `hooks.server.js`): van en la cabecera `Link` de cada página, antes que el JS y con la URL con
  hash del CSS. Un `<link rel="preload">` en el `<svelte:head>` del layout quedaba después de los
  ~80 módulos de JS, con su misma prioridad, y en Chrome las letras llegaban más tarde que sin
  precarga. Si cambiás un archivo de letra o agregás un peso, revisá `PRELOADED_FONT` (lo controla
  una prueba de `tests/smoke.spec.js`).
- Mientras llega Lato (`font-display: swap`) el texto sale en una **letra de respaldo con las
  medidas de Lato**: `'Lato Fallback'` (Arial, o Liberation Sans, que mide igual) y
  `'Lato Fallback Roboto'` (Android), con `size-adjust`, `ascent-override`, `descent-override` y
  `line-gap-override` por peso (400 y 700) en `style.scss`. Así, cuando llega Lato, las líneas no
  cambian y la página no salta (en `/material` a 390px: CLS 0,41 → 0,05 con la letra demorada
  1,5 s). Donde pidas Lato, poné la lista entera:
  `'Lato', 'Lato Fallback', 'Lato Fallback Roboto', sans-serif` (lo controla
  `src/tests/fuente-respaldo.test.js`). Si cambiás los archivos de Lato, recalculá los números: el
  ancho promedio de las letras (pesado por cuánto aparece cada una en los textos de la semilla)
  de Lato dividido por el del respaldo da `size-adjust`, y el alto de Lato (hhea) dividido por
  `size-adjust`, los `*-override`.
- Colores nuevos no: mezclá los del sitio con `color-mix` o usá los alias de abajo.
- Si agregás un token de color o sombra, dale también su valor oscuro en `@mixin dark` del panel.
- Los textos del contenido (en la base, y la semilla `src/lib/server/semilla/*.json`) no se
  reformatean: los editan personas desde el panel.
- Antes de pedir aprobación de un cambio visual, mirá qué páginas cambia: `npm run ui:impacto`
  arma un informe con capturas antes y después (la CI lo corre sola en los PR que tocan estilos o
  componentes; ver [ui-impacto.md](ui-impacto.md)).

## Texto (escala fluida de Utopia)

Crecen solos entre un celu de 320px y una pantalla de 1240px. Usá los alias; los pasos
`--step--2` … `--step-5` siguen existiendo (el h1 de los posts usa `--step-5`).

| Token          | Tamaño      | Para qué                                                                                       |
| -------------- | ----------- | ---------------------------------------------------------------------------------------------- |
| `--text-xs`    | 12.5–12.8px | chips, contadores, fechas chiquitas, notas al pie                                              |
| `--text-sm`    | 15–16px     | texto secundario, tablas, el texto común del panel                                             |
| `--text-base`  | 18–20px     | texto de lectura (posts, descripciones largas)                                                 |
| `--text-lg`    | 21.6–25px   | subtítulos chicos, números destacados                                                          |
| `--text-xl`    | 26–31px     | títulos de sección                                                                             |
| `--text-2xl`   | 31–39px     | títulos de página                                                                              |
| `--text-3xl`   | 37–49px     | títulos grandes                                                                                |
| `--text-field` | 16px        | letra de inputs y textareas: nunca menos de 16px, si no Safari en iPhone hace zoom al tocarlos |

Los `em` quedan para ajustes relativos al texto de alrededor (un ícono, un `.small` dentro de un
botón).

## Espacio (escala fluida de Utopia)

Para `gap`, `padding` y márgenes. Mismos parámetros que el texto.

| Token         | Tamaño    | Para qué                                               |
| ------------- | --------- | ------------------------------------------------------ |
| `--space-3xs` | 4.5–5px   | entre un ícono y su texto, chips pegados               |
| `--space-2xs` | 9–10px    | gap de una fila de botones o chips, padding de un chip |
| `--space-xs`  | 13.5–15px | padding de inputs y filas de listas                    |
| `--space-s`   | 18–20px   | padding de una tarjeta, gap entre tarjetas             |
| `--space-m`   | 27–30px   | entre bloques de una página                            |
| `--space-l`   | 36–40px   | entre secciones                                        |
| `--space-xl`  | 54–60px   | márgenes grandes de página                             |
| `--space-2xl` | 72–80px   | separaciones de portada                                |
| `--space-3xl` | 108–120px | idem, muy grandes                                      |

Los pares (`--space-3xs-2xs`, `--space-2xs-xs`, `--space-xs-s`, `--space-s-m`, `--space-m-l`,
`--space-l-xl`, `--space-xl-2xl`, `--space-2xl-3xl`, y `--space-s-l`) van de un paso en el celu
al otro en desktop: sirven para el padding de páginas y secciones, que en el celu tiene que achicarse
más que el resto.

Algunos valores viejos (0.4rem, 0.2rem, 0.1rem…) quedaron sueltos porque ningún paso les queda
cerca; se van a ir pasando a tokens a medida que se rediseñe cada componente.

## Radios

| Token           | Tamaño    | Para qué                                              |
| --------------- | --------- | ----------------------------------------------------- |
| `--radius-s`    | 9–10px    | chips cuadrados, inputs chicos, miniaturas            |
| `--radius-m`    | 13.5–15px | tarjetas y cajas comunes                              |
| `--radius-l`    | 18–20px   | tarjetas grandes, diálogos (`--card-round` del panel) |
| `--radius-pill` | 999px     | botones en píldora, chips redondos, buscador          |

Nombres viejos que siguen andando: `--round` (1rem), `--round-sm` (= `--radius-s`),
`--round-pill` (= `--radius-pill`).

## Sombras

Solo tres:

| Token        | Para qué                                                     |
| ------------ | ------------------------------------------------------------ |
| `--shadow-1` | tarjetas apoyadas sobre el fondo (`--shadow` es el mismo)    |
| `--shadow-2` | menús, popovers, tooltips, el «levantarse» al pasar el mouse |
| `--shadow-3` | diálogos, paletas de búsqueda, cosas que flotan sobre todo   |

Los brillos de color (rosa alrededor de un botón) y los bordes hechos con `box-shadow: inset …` no
son sombras: esos quedan como están.

## Colores

- Marca: `--1` rosa, `--2` violeta, `--3` verde, `--4` amarillo, cada uno con `-light`, `-dark` y
  `-tint` (fondo pálido); texto legible sobre los tints: `--1-ink`, `--2-dark`, `--3-ink`, `--4-ink`.
- Neutros del sitio: `--bg` (fondo), `--surface` (tarjetas), `--ink` (texto), `--muted`
  (secundario), `--line` (bordes), `--hover`.
- **`--error`** (rojo) y **`--error-bg`**: errores, malas noticias, avisos que importan y acciones
  permanentes que no se pueden deshacer (borrar para siempre). «Guardado ✓» y «Deshacer» **no**
  van en rojo: siguen en verde (`--ok`) o neutro.
- **`--placeholder`**: el texto de ejemplo de los inputs. Gris, bastante más claro que el texto
  real y en cursiva, para que un campo vacío nunca parezca lleno, pero legible: 4.5:1 o más en
  claro y en oscuro (gorrite, 12/10). La regla está una sola vez en
  `style.scss`; los componentes no la pisan (lo controla `src/tests/placeholders.test.js`).
- En el panel hay alias propios (`--text`, `--accent`, `--ok`, `--warn`, `--bad`, `--info`…),
  listados al principio de `panel.scss`. Un **estado malo** (agotadas, borrada, error) va en
  `--error`, también en `Badge` y `Card` con `bad`: un solo color para «malo». `--bad` (rosa
  oscuro) queda para el botón destructivo y lo que combina con él; el rosa de la marca, para
  la marca (gorrite, 12/10).
- **`--scrim`**: el fondo detrás de diálogos y hojas, violeta translúcido en los dos temas (en
  oscuro, más oscuro).

## Foco

- Teclado: anillo violeta (`--focus-ring`) en todo lo que se puede enfocar (`:focus-visible`).
- Campos de texto (inputs de texto y textareas) y desplegables (`select`): borde rosa
  (`--focus-field`) cuando tienen el foco, también con el mouse, así se ve dónde se está
  escribiendo o eligiendo. En el sitio y en el panel.
- No saques el `outline` sin poner otra señal de foco igual de visible.

## Lectores de pantalla

Lo que no se ve pero se oye. Nada de esto cambia cómo se ve la página.

- **Errores de un campo**: el texto del error lleva un `id` y el campo lo nombra en
  `aria-describedby` (solo cuando hay error; en un grupo de radios, cada radio). El error no va
  dentro del `<label>`: si no, pasa a ser parte del nombre del campo («Tu nombre Escribí tu
  nombre.»). Con un label que envuelve, o se usa `<label for>` con el error afuera, o el campo se
  nombra con `aria-labelledby` hacia el texto del label (así no se mueve nada de lugar).
- **Avisos que aparecen**: un `role="status"` que nace junto con su texto no siempre se lee. Va
  una región fija (vacía al principio, con `visually-hidden` si no se tiene que ver) y se le
  cambia el texto: el buscador («No encontramos nada…», «N resultados»), «Copiar link» del
  calendario, el estado de la compra. En el panel, `announce()` (ver [panel.md](panel.md)).
- **Texto solo para lectores**: `<span class="visually-hidden">`, nunca `aria-label` en un
  elemento sin rol (`<s>`, `<span>`, `<div>`). Si el texto empieza o termina con espacio, va como
  expresión (`{'precio completo '}`): Svelte recorta los espacios de las puntas.
- **Foco**: cuando lo que se tocó desaparece (un paso nuevo, un formulario que se abre), el foco
  va al primer campo nuevo (/ingresar, «¿Es tu perfil?»). Los diálogos (modal de edad, hoja «Más»
  del panel) reciben el foco, no dejan salir con Tab y lo devuelven al cerrarse.
- **Tablas que se desplazan**: en el panel, una `.kv-table-wrap` que no entra a lo ancho se vuelve
  sola una región con nombre que recibe el foco (`use:scrollableTables` en el layout del panel,
  `$lib/admin/scrollableTables.js`): con el teclado se llega y se mueve con ← y →. El nombre sale
  del `<caption>` o del título de su tarjeta; no hace falta poner nada a mano.
- **Una sola forma de decir un estado**: un botón que cambia su texto («Seguir» / «Dejar de
  seguir») no lleva además `aria-pressed`; uno con texto fijo que se prende y se apaga, sí.
- **Estructura**: un solo `<main>` (el del layout); cada `<nav>` con nombre; `<dl>` solo con `dt`
  y `dd` adentro (los botones de una fila, en un `<dd>` con `display: contents`); la grilla del
  mes es una tabla (`role="table"`, filas con `display: contents`).
- Los íconos decorativos (`SimpleIcon`, Lucide) llevan `aria-hidden`; las viñetas dibujadas con
  `content` llevan texto alternativo vacío (`content: '+ ' / ''`).

## Toque

- En el celu, todo lo que se toca mide al menos 44px (`--tap`). Para algo chico (un chip, un
  link suelto), `.tap-target` (`style.scss`): agranda la zona sin cambiar lo que se ve.
- Si esa zona invisible taparía a un vecino, crece el control mismo: el botón de inscripción de
  las tarjetas de las listas (`PostListItem`) mide 44px de alto y va centrado cuando tiene su
  fila, abajo de las etiquetas; en pantalla ancha queda como estaba (gorrite,
  `areas-toque-restos`). Un evento con entradas en el sitio no lleva botón en la tarjeta: se
  compra desde su página, después del texto (gorrite, 5/11).

## Piezas

Las piezas compartidas, con las decisiones de gorrite de la revisión de UI. Usá estas antes de
armar una variante nueva en un componente.

| Pieza                | Cómo se usa                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Botón principal      | `.kv-btn` (panel) / `.pill-btn` (sitio): píldora rosa llena, sin sombra 3D ni violeta. El botón de **comprar entradas** es otro y queda distinto (`evento/BotonCompra.svelte`); el link de inscripción o de entradas en otro sitio usa el mismo, con el ícono de link externo y «Se abre en <sitio>».                                                                                                                                                                                                                                                                                                                                                                                                   |
| Botón secundario     | `.kv-btn.ghost` / `.pill-btn.ghost`: píldora blanca con borde **y texto** en el rosa de la marca (`--1`, en el panel `--accent`), no el rosa oscuro. Al pasar el mouse: fondo rosa pálido y texto `--1-ink` / `--accent-text`. Decisión de gorrite, 4/10.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Destructivo          | `.danger`: rosa oscuro lleno, **con ícono** (por ejemplo `Trash2`). Para lo que se puede deshacer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Permanente           | `.permanent`: rojo (`--error`). Solo para lo que no tiene vuelta atrás (borrar para siempre).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Tamaños              | Uno normal (44px de alto) y uno chico (`.small`; `.sm` es lo mismo). Solo ícono: `.icon`, con `aria-label` y `title`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Campo de texto       | `.kv-input` o `<label class="kv-field">`: rectángulo neutro (borde `--field`, `--radius-s`), 44px, letra de 16px. Con foco, borde rosa. Píldora solo en buscadores (`type="search"`). Grande (~54px, `.large`) solo en el flujo de compra.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Casilla              | `<input type="checkbox">` ya sale con el estilo del sitio (`style.scss`). Va cuando hay un botón Guardar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Interruptor          | `<input type="checkbox" role="switch">`: para prender/apagar al instante, sin Guardar (como Ajustes › Interruptores). Feedback: «Guardando…» → «Guardado ✓».                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Uno de N             | `.kv-segmented` (como «Mostrar \| Ocultar» del sitio, más grande, en minúscula normal, 44px). `.kv-segmented.small`: a la escala de los chips (2rem, `--text-xs`), con `.icon-only` para un botón con solo un ícono (y su `aria-label`). El elegido queda lleno también con el mouse encima (en el celu el hover queda pegado después de tocar). En el panel: `Segmented` de `$lib/components/ui`. Si cada opción lleva descripción: tarjetas con radio (`.kv-choice`).                                                                                                                                                                                                                                 |
| «Estás acá»          | Pestañas (las del evento y las de sección, `Tabs.svelte`): la actual es una **tarjeta blanca** (`--surface` con `--shadow-1`) sobre el fondo gris, con texto violeta (`--link`); decisión de gorrite, 4/10. Menú lateral y menú del sitio: violeta sobre lila (`--link` sobre `--link-bg`; en el sitio `--2-dark` sobre `--2-tint`). El índice «En esta página» del editor (`SectionIndex.svelte`) usa la tarjeta blanca de las pestañas, con íconos de Lucide grises en las otras secciones (gorrite, 9/10).                                                                                                                                                                                           |
| Tarjeta              | `Card.svelte`: blanca lisa. `status` pone un borde de color a la izquierda (solo si hay un estado); `filled` la llena de color para destacar. La entrada conserva su borde punteado.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Badge                | `Badge.svelte`: **siempre con ícono** (si no pasás `icon`, va el del tono). Muchas para comparar: el color dice qué significa; pocas: que combine con el componente.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Chip de etiqueta     | `<TagChip tag="…">` (o `.kv-tag` con `--tag-color`): emoji y nombre de la etiqueta con **su color** (`getColor()`; sin color, rosa de la marca). Borde en el color, texto en el color oscurecido, sobre blanco. Elegido (filtros, selectores): lleno con el color oscurecido y texto blanco (`selected`). En todos lados: panel, página del evento, listas del sitio (`PostListItem`, `Card`), sus filtros (`TagGroup`, el buscador `TagSearch`) y las etiquetas dentro de un texto (`InlineTag`). En un filtro, `<TagChip checkbox>`: una casilla de verdad (Tab, Espacio, lector de pantalla) con el foco dibujado en el chip. El viejo `Tag.svelte` ya no existe. Decisión de gorrite, 4/10 (abajo). |
| Avisos               | `Notice.svelte` (`tone`: `ok`, `warn`, `error`): fondo del tono **con su ícono de Lucide**, así el texto no lleva «⚠️» ni «✅». `compact` (letra normal, más chico) para avisos largos o junto a un campo; `inline` (con `<span>`) dentro de un `<label>`. `role`: `alert` solo para errores o lo que aparece después de una acción y no puede pasar de largo; `status` (el de siempre) para avisos que cambian mientras se edita; `role={null}` para notas fijas. `.kv-flash` sigue para los mensajes sueltos del panel: verde por defecto («Guardado ✓»), `.bad` rojo (`--error`), `.warn` amarillo. `UndoToast` con `error` también va en rojo; «Deshacer» sigue verde.                              |
| Falta para guardar   | `FormProblems.svelte` (`$lib/components/admin/event-form/`), el mismo en crear un evento («Falta completar:»), editarlo y material / amigues («Antes de guardar:»): la caja roja `.problems` con un link por problema (`Problem[]` de `$lib/admin/formProblems.js`: texto + id del campo). El link lleva al campo y le pone el foco (abre el `<details>` si está cerrado); mientras se ve, los campos con problema llevan `aria-invalid`. El «guardado» de esos editores es un `Notice` verde (sin «✅»).                                                                                                                                                                                               |
| Confirmación         | Diálogo centrado: `askConfirm({ title, text, confirmLabel, tone })` de `$lib/admin/confirm.js` (nunca `window.confirm`). `tone`: `primary`, `danger` o `permanent`. Con una casilla (`check: { label, checked }`), `askConfirmCheck` devuelve `{ ok, checked }`. La página de borrar del panel (`/admin/borrar/…`) mantiene su escribir para confirmar, con el botón `.danger` (se recupera desde Actividad); rojo solo lo que no tiene vuelta atrás (borrar tu cuenta, una nota de la agenda).                                                                                                                                                                                                         |
| Diálogo propio       | `<dialog class="kv-dialog">` con `<div class="kv-dialog-btns">`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Lista vacía          | `EmptyState.svelte`: ícono de Lucide + título + una línea gris (sin emoji). «Próximamente» sigue con su caja punteada.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Hoja del celu        | Se cierra arrastrando hacia abajo **y** con una X: `use:sheetDrag` de `$lib/admin/sheetDragAction.js`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Acción de texto      | `.kv-link`: violeta, subrayado, con ícono adelante. Los «ver más» tienen su propio estilo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Tabla                | `Table.svelte` (`.kv-table`) para leer; el estilo de planilla editable solo donde se edita. Columnas que se ordenan con `sort` (abajo, «Revisión del 12/10»).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Encabezado de página | El de la ficha de evento (imagen, título, fecha, chips, acciones); sin imagen, el ícono grande del tipo, rosa (`--accent`) sobre un cuadrado blanco (`--surface`) con borde `--line` (gorrite, 11/10).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Una excepción a los avisos: los carteles de la Puerta (`ingreso`) no son `Notice`. Tienen su
estilo oscuro propio, el mismo que los de «sin conexión» y «pendientes».

**Barra de carga.** Mientras llega la página siguiente al navegar, una barrita de 3px arriba de
todo: en el sitio, rosa de la marca (`--1`, `LoadingBar.svelte` en el layout del sitio); en el
panel, violeta (`--link`, en `admin/+layout.svelte`). Aparece solo si la navegación tarda (más de
150 ms en el sitio), así una rápida no parpadea. Crece rápido y cada vez más lento, sin llegar al
final; con «reducir movimiento», queda quieta y entera. Es un `progressbar` sin valor con
`aria-label="Cargando la página"`.

**Barra de progreso de lectura.** En los textos largos de Material y Kinkipedia, otra línea de 3px
arriba de todo, en violeta (`--2`), que se llena con el scroll (`ReadingProgress.svelte`; ver
[contenido.md](contenido.md)). Decorativa (`aria-hidden`), por debajo de la barra de carga.

### Ajustes del 4/10 (decisión de gorrite)

Comparando el encabezado del evento antes y después de la revisión, gorrite prefirió el aspecto
viejo en tres cosas (ya están en la tabla de arriba):

1. **Chips de etiqueta con el color y el emoji de cada etiqueta**, en vez del chip rosa teñido
   igual para todas. El texto va oscurecido (`color-mix(in srgb, <color> 75%, black)`) para que se
   lea con los colores claros del árbol: con todos da 5.5:1 o más sobre blanco, y el blanco sobre
   el relleno de un chip elegido también. En el panel oscuro el texto y el borde se aclaran (45 %
   del color con blanco; 5:1 o más, incluso con `darkblue`).
2. **Botón secundario en el rosa brillante** (`--1`) en texto y borde, no en `--1-ink`.
3. **Pestaña actual como tarjeta blanca** con texto violeta sobre el fondo gris. El «estás acá» del
   menú lateral queda en violeta sobre lila.
   - gorrite, 9/10: el índice "En esta página" del editor usa el mismo estilo de la pestaña actual
     (tarjeta blanca, `--surface` con `--shadow-1`, texto violeta `--link` en negrita). Las otras
     secciones van en texto normal con el ícono gris (`--muted`), y los íconos son de Lucide en vez
     de emoji.
   - Los títulos de las secciones del editor salen de la misma entrada que el índice
     (`SECTION_LABELS` / `formSections` en `$lib/admin/eventForm.js` y `SECTION_ICONS`, con
     `SectionHeading.svelte`): el mismo ícono de Lucide y el mismo nombre («Fecha y hora», no
     «¿Cuándo es?»), sin emoji.

### Revisión de componentes del 12/10 (decisión de gorrite, paso 3)

gorrite revisó los 9 grupos de `/estilo`. Los botones quedaron aprobados como están (el rosa de la
marca y su contraste no se tocan). En el resto:

- **Etiquetas y badges.** El `Chip` que se toca mide y pesa lo mismo que los otros (`--text-xs`,
  negrita). `Badge`: radio `--radius-pill`; `bad` en `--error` (el mismo rojo que `Notice` con
  error) y un tono nuevo, `accent`, para el rosa de la marca cuando se destaca algo que no es malo
  («Hoy»). En el panel oscuro, la etiqueta elegida va llena del color aclarado con texto oscuro
  (el relleno oscuro de antes casi no se distinguía del fondo).
- **Campos.** `Field size="large"` mide ~54px con letra `--text-base` también en el panel. Un
  campo apagado tiene fondo gris, borde punteado y texto y etiqueta en `--muted`; una casilla o un
  interruptor apagado, su texto en `--muted`. La etiqueta del interruptor va en letra normal,
  como la de la casilla. `--placeholder` llega a 4.5:1 en los dos temas.
- **Selectores.** `ChoiceCard` conserva el violeta de lo elegido; usa el radio de las tarjetas
  (`--card-round`) y, apagada, se ve clara y con borde punteado. El hover del segmentado es
  `--seg-hover` (rosa pálido de la marca, no `--bad-bg`), y la galería usa la misma variable.
- **Pestañas.** En el celu, **todas** las barras de `Tabs` pasan a la lista ▾ (`menu` es lo de
  siempre; `menu={false}` deja la tira). Las no elegidas en `--accent-text` (5.4:1 sobre el gris),
  radios de la escala (`--radius-m`, `--radius-s`), sin hueco abajo cuando la barra es lo último
  de su caja, contador en `--info-bg` / `--info` (no un amarillo más; el de la barra lateral
  sigue con `--counter`). El «← Eventos» de `PageHeader` lleva `ArrowLeft` de Lucide y se toca
  en 44px (`.tap-target`).
- **Tarjetas.** En `Card`, las acciones van a la derecha del título (el título se parte antes de
  mandar el botón abajo; baja solo si la tarjeta es angosta). El borde de estado es una sombra de
  adentro: el título queda alineado con el de las tarjetas lisas.
- **Avisos.** `UndoToast` se ve como `Notice`: su ícono, `--radius-m`, texto en negrita del tono
  y sin margen propio (el espacio lo pone la página). El texto de `Notice` ok y aviso pasa 4.5:1
  en claro (`--ok` es `--3-ink`; `--warn`, más oscuro). `SaveStatus` dice «Guardado» con el
  ícono `Check` de Lucide. «Deshacer» es `type="button"` (dentro de un form no lo envía);
  con `submit`, envía el form que lo rodea (deshacer un borrado, también sin JS).
- **Diálogos y hojas.** La galería muestra `Dialog` en los tres tonos sin tocar nada, y la hoja
  entera. `--scrim` del mismo violeta en los dos temas.
- **Tablas: se pueden ordenar.** En `Table`, una columna con `sort` (`'text'`, `'number'` o
  `'date'`) se ordena tocando su encabezado o con Enter: de menor a mayor, y otra vez al revés,
  con `aria-sort` y una flechita de Lucide (`ChevronUp`/`ChevronDown`; `ChevronsUpDown` apagada
  si no está ordenada). Números, fechas y plata se ordenan como valores (`sortValue(row)` da el
  número de la plata, no el texto «$ 24.000»), el texto en castellano con los números adentro en
  orden («KV-2» antes que «KV-10»), las celdas vacías al final y el orden es estable
  (`tableSort.js`). **Solo las filas que ya están en la página**: una lista que se pagina o se
  corta en el servidor no se ordena en el navegador. Lo usan Comunidad › Personas, Comunidad ›
  Cuentas y Ventas › Códigos.
- **Listas que se ordenan en el servidor.** Con `presorted`, `Table` no reordena las filas: el
  encabezado (el mismo botón, con `aria-sort`) cambia `sort` y avisa con `on:sort`, y la página
  pide el orden nuevo. Comunidad › Cuentas (500 como mucho) lo lleva en la URL
  (`?orden=mail-asc`, `creada-…`, `perfiles-…`; sin `?orden`, la más nueva primero, como
  siempre): el servidor lo valida contra esas columnas (`parseAccountSort` en
  `src/lib/admin/cuentas.js`; otro valor da el de siempre), desempata por id y la búsqueda y
  «Ver todas» lo conservan. El foco queda en el encabezado (`goto` con `keepFocus`).
- **Listas de tarjetas.** Ventas › Órdenes no es una tabla: lleva un selector «Ordenar» al lado
  de «Mostrar» (más nuevas o más viejas primero, nombre, total, entradas), con `?orden=` en la
  URL (sin volver a cargar la página). Trae todas las órdenes del evento, así que se ordenan en
  el navegador con el comparador de `tableSort.js` y desempate por id (`src/lib/admin/orderSort.js`). Las columnas a la derecha
  (números) y las `nowrap` no se cortan: si no entran, la tabla se desliza de costado. Con
  `width` en las columnas, la tabla vacía conserva los anchos de la llena.

Las capturas por grupo (`/estilo?grupo=<grupo>`, los de `GRUPOS` en `src/lib/estilo/secciones.js`)
están en el informe de impacto visual ([ui-impacto.md](ui-impacto.md)).

Íconos: los de [Lucide](https://lucide.dev) (`@lucide/svelte`) en la interfaz. Los emoji quedan
para el contenido y las etiquetas.

### Barra de filtros de las listas

En todas las listas del sitio (PostList: calendario, material, amigues, el inicio), con la
elección de gorrite sobre el prototipo «Filtros en el celu» (#283):

- **Arriba, como siempre:** el buscador (`TagSearch`), «Ver como» (lista o grilla, dos íconos de
  Lucide, `LayoutList` y `LayoutGrid`, con `aria-label`) y «Mostrar \| Ocultar eventos pasados»,
  los dos a la escala de los chips (`.kv-segmented.small`). En pantalla ancha, en la columna de
  la izquierda (`FilterBar`).
- **La barra** (`TagBar`), fija arriba al bajar: «Filtros (N)», los chips de las etiquetas más
  usadas en lo que se ve (las elegidas primero, hasta 8; `barChips` de `$lib/utils/tagBar.js`),
  «Más filtros» al final y, abajo, cuántos resultados hay y «Limpiar (N)». Todo mide lo mismo:
  2rem de alto (el `.pill-btn.small`), el mismo padding, radio en píldora y `--text-xs`, con
  `.tap-target` para los 44px del dedo.
- **El árbol de etiquetas** (`TagTree`): en el celu, en una hoja (`Sheet`) que abren «Filtros» y
  «Más filtros», con el árbol y nada más (sin buscador), armada recién al abrirla. Con la lista de
  1300px o más (el mismo corte de siempre de PostList), en la columna de la izquierda, sin hoja ni
  esos dos botones; los chips quedan como atajo. La lista queda donde estuvo siempre (centrada, 50rem) y el árbol cuelga a su izquierda, pegado,
  con `--space-l` hasta la lista y hasta `--list-tree-w` (16rem) de ancho, con «Ver como» y
  «Eventos pasados» arriba: no corre la lista (gorrite, al revisar #294). Con la lista de 1300px o
  más, la celda de la izquierda mide al menos 226px, así que el árbol siempre entra; más angosto,
  va en la hoja. El buscador y la barra van con la columna de la lista.
- **El buscador** queda siempre en una línea con su forma de píldora: con muchas etiquetas
  elegidas, se deslizan de costado en su fila (fundido a la izquierda, la última a la vista) y el
  campo de texto no baja de 10.5em. Es un combobox propio, sin librerías (antes @melt-ui, que
  sumaba unos 23 KB gz a cada lista): las teclas y el mouse están descritos al principio de
  `TagSearch.svelte`; el menú flota al final de `<body>` con la ubicación de siempre (abajo a la
  izquierda del campo, a 6 px; si no entra, a la derecha o arriba) y se cierra al tocar afuera
  (`src/lib/utils/popover.js`).
- Todo lee y escribe `$filteredTags` y `?tags=` como antes (la URL la escribe PostList; el árbol
  tilda desde ahí).
- **Sin etiquetas que no cambian nada** (#17): ni la barra ni el árbol ofrecen una etiqueta que
  tienen todas las publicaciones a la vista, contando sus hijas como filtra `filterPosts` («BDSM»
  después de «seguridad», si todo lo de seguridad es de BDSM; `tagCoverage` de
  `$lib/utils/postSearch.js`). Salvo las elegidas y, en el árbol, las hijas de una elegida. Una
  madre que no cambiaría nada tampoco muestra su chip en el árbol: sus hijas a la vista van
  sueltas, en la fila de su grupo (`tagsWithoutEffect`, que PostList deja en `$redundantTags` y
  lee TagGroup; «idioma» en material, donde todo es en español o en inglés). Con un solo
  resultado, la barra sigue mostrando sus etiquetas.

Lo controlan `src/lib/components/PostList.test.js`, `TagSearch.test.js`,
`src/lib/utils/tagBar.test.js`, `src/lib/utils/popover.test.js`, `src/lib/styles/segmented.test.js`,
`tests/smoke.spec.js` («barra de filtros de las listas», en un celu y en pantalla ancha) y
`tests/buscador-etiquetas.spec.js` (el buscador con el teclado y con el mouse, y el glosario).

### Carrusel de la portada

Detrás del interruptor `carrusel_portada` ([interruptores.md](interruptores.md)). Lo pidió gorrite
(#15); el diseño está para que lo revise. Para mirarlo en un preview, se prende el interruptor de
ese preview: `?carrousel` en la dirección ya no lo muestra en producción ni en los previews, solo
en `npm run dev` (ahí `?carrousel` lo muestra apagado y `?carrousel=a…e|rotar` prueba un estilo
sin guardarlo).

- **Qué entra** (`carruselPosts` en `$lib/utils/carrusel.js`; gorrite, 5/11: «todo lo nuevo por
  ahora, de cualquier categoría de las 4»):
  - primero, los **eventos** del calendario que todavía no empezaron, con la etiqueta `KinkyVibe`
    y sin cancelar, por fecha, con o sin imagen;
  - después, **lo nuevo** de Material, Amigues (perfiles) y la Kinkipedia publicado en los últimos
    **14 días**, lo más nuevo primero e intercalando los tipos (uno de cada uno por vuelta), así uno
    no llena todo. Solo lo que tiene página pública: lo listado y visible (nada oculto, sin listar
    ni sin aprobar) y sin el material que redirige directo a su link. La fecha: `published_date`
    del material y de los perfiles. La Kinkipedia no tiene fecha de publicación propia: cuenta la
    de cuando se creó su etiqueta (`created_at`), así que escribirle la página a una etiqueta vieja
    no la hace nueva (**A CONFIRMAR**);
  - como mucho **8** diapositivas en total, contando los eventos.
  - Los días (1 a 60) y el máximo (1 a 12) se cambian en Ajustes › Carrusel de la portada, «Qué
    entra» (`ticket_settings`, filas `carrusel_dias` y `carrusel_maximo`). Sin nada que entre, no
    hay carrusel.
  - Lo que no es un evento usa su imagen (la portada, o la foto del perfil) como flyer, y en lugar
    de la fecha lleva su tipo como lo nombra el sitio («Material», «Amigues», «Kinkipedia»): en la
    franja de la fecha (A, C, E), arriba del título (B) o en la miga (D). Sin estrella ni franja de
    la fecha, con el resumen (en la compu) y «Ver» en vez de «Saber más». El estilo elegido por
    evento existe solo en los eventos; lo demás usa el de Ajustes.
  - **Sin imagen**, en el lugar del flyer va **la ficha de su tipo**, sacada de su vista previa
    al compartir ([compartir.md](compartir.md), «Objetos sin imagen»; gorrite, 5/11: la vista
    previa como inspiración para la miniatura, no para rediseñar la diapositiva): el color y el
    símbolo del tipo (verde con el ícono del material —libro, descarga, carrito…—, amarillo con el
    corazón de Amigues, blanca con el globo violeta de la Kinkipedia), sin el título (ya está al lado)
    (`categoryTileLook` y `objectTileLook` en `$lib/utils/ogObjeto.js`, los mismos del dibujo de
    la vista previa). Es cuadrada como un flyer, así entra igual en la pila (A), el marco (B, que
    no la recorta en círculo), el sticker (C, también en los stickers chiquitos de abajo), la
    mitad (D) y la mesa (E, con copias de la ficha de fondo). La paleta de la marca se elige
    contra el color de la ficha, como contra los colores de un flyer. Un evento sin imagen sigue
    con el flyer hecho con su título.
- **Cinco estilos** (`$lib/utils/carruselEstilos.js`), los cinco del prototipo que eligió
  gorrite: **A** Pila de flyers (el flyer impreso y torcido sobre papeles de colores), **B** Franja
  cruzada (título grande, la fecha en una estrella y una franja de lado a lado), **C** Mesa de
  stickers (fondo claro, el flyer como sticker y los eventos como stickers chiquitos abajo), **D**
  Diagonal (dos colores cortados en diagonal) y **E** Mesa de zines (copias del flyer tiradas de
  fondo y el título en tiras). Todos de borde a borde, con pocos contornos.
- **Qué estilo le toca a cada diapositiva**: en Ajustes › Comunicación › Carrusel de la portada,
  **«Rotar»** (por defecto: A, B, C, D, E y de vuelta, por el lugar de la diapositiva) o uno fijo
  para todo el carrusel (`ticket_settings`, fila `carrusel_estilo`; src/lib/server/carrusel.js).
  Cada evento puede elegir el suyo en Editar → Datos, «Estilo en el carrusel de la portada»
  (`carrusel_estilo`, en `extra`), y ese manda. Los controles de abajo (flechas y puntos; en C,
  los stickers) toman el estilo y los colores de la diapositiva que se ve.
- **Colores** (`$lib/utils/carruselPaletas.js`; gorrite, 5/11, al ver la v3: pintar la
  diapositiva con los colores del flyer lo hacía perderse contra el fondo y apagaba todo):
  - **Fondos y bloques, siempre de la marca**: cinco paletas con los colores saturados del sitio
    (rosa, verde, violeta, amarillo y fucsia; las tres primeras son las del prototipo v2).
  - **El flyer elige la paleta**: con los `colors` guardados en su imagen
    ([imagenes.md](imagenes.md), «Colores de la imagen»), va detrás la paleta que más se distingue
    de su color principal (tono y contraste), así resalta; dos diapositivas seguidas evitan
    repetir si hay otra casi igual de buena. El color más vivo del flyer, avivado, va de **acento**
    en lo chico: la estrella con la fecha, la cinta adhesiva de A y la franja de la fecha (si se ve
    contra el fondo; si no, el de la paleta).
  - **Textos**: blanco si se lee, si no la tinta oscura de la marca. Los títulos son texto grande
    (31 px o más): les alcanza **3:1** (WCAG AA texto grande); el resto, **4.5:1**. Lo prueban
    `carruselPaletas.test.js` con cientos de flyers al azar.
  - Sin flyer, o con un flyer que todavía no tiene sus colores: las tres paletas del prototipo,
    rotando. Los colores `carrousel_background` y `carrousel_color` de un evento (hex) siguen
    mandando sobre el fondo y su texto (el texto, corrido hasta que se lea).
- **Qué muestra**: la imagen (sin imagen, un flyer hecho con el título), el título, la fecha corta
  de las tarjetas (`argDateList`), el lugar (`placeShort`, como el lugar vinculado de la portada),
  el resumen (en A y C, no en el celu) y el estado de la venta cuando no se puede
  comprar (`ticketCta`: «Agotadas»…) más «Saber más» (que lleva a la página del evento, donde se compra). El precio no: tampoco está en las tarjetas.
- **Accesible** (patrón de carrusel de WAI-ARIA): grupo con nombre, diapositivas «N de M», pausa
  primero en el orden del foco, «Evento anterior» / «Evento siguiente» y un punto por evento (una
  sola parada del Tab; entre ellos, con las flechas). Las flechas ← → también andan con el foco en
  la diapositiva. Las que no se ven quedan `inert`.
- **Pasa sola** cada 7 s, salvo con «reducir movimiento» (ahí no hay botón de pausa: no se mueve).
  Se frena con el mouse encima o el foco adentro, y se para del todo al elegir otra diapositiva
  (botones, flechas o deslizando en el celu) o con «Pausar».
- **Sin saltos** (CLS): todas las diapositivas ocupan la misma celda de la grilla, así que el alto
  es el de la más alta desde el HTML del servidor, y la imagen tiene su cuadrado reservado. La
  imagen de la primera va `eager` con `fetchpriority="high"`; las demás, recién después de
  hidratar, de a una por delante de la que se ve, y `lazy`. Con `posterSrcset` (copias chicas).
- **Lo que cuesta**: la portada lee los ajustes (una consulta) una vez cada 30 s por isolate y
  los colores de las imágenes que entran en otra, solo con el carrusel prendido. Los eventos, el
  material y los perfiles son las listas de siempre de la portada; las páginas de la Kinkipedia
  vienen con el árbol de etiquetas, que el layout ya leyó (recordado 30 s por isolate). Nada de
  mirar imágenes en cada visita.

### Jerarquía del menú

Detrás del interruptor `jerarquia_nav` (apagado por defecto; [interruptores.md](interruptores.md)).
Propuesta para gorrite, **A CONFIRMAR**: «nadie aprieta en Amigues y Kinkipedia tanto como en
Material y Calendario, sin embargo están al mismo nivel visualmente».

**Orden y peso por visitas** (Estadísticas › Visitas, 30 días al 14/12/2026, solo totales): las
páginas del calendario suman más de 8.600 visitas; Amigues unas 1.300 (la mitad, el perfil de Kinky
Vibe); Material unas 1.050; la portada de la Kinkipedia 331 (ninguna entrada llega al top 20).
El orden y el peso salen de `src/lib/utils/siteNav.js`:

| Peso       | Secciones          | Compu                                                    | Celu (barra de abajo)                        |
| ---------- | ------------------ | -------------------------------------------------------- | -------------------------------------------- |
| principal  | Calendario         | primera, más grande, con el subtítulo siempre a la vista | primera, en negrita, con el ícono más grande |
| normal     | Material, Amigues  | como siempre, en violeta                                 | en violeta, sin negrita                      |
| secundaria | Kinkipedia, Tienda | al final, más chicas, grises y sin negrita               | al final, grises y sin negrita (mismo ancho) |

**Regla de color para el énfasis**: rosa (`--1`) = **hacer algo** (botones, «ver más», comprar);
violeta (`--2`, `--2-dark`) = **ir a algún lado y estás acá** (links, menú); gris (`--muted`) = lo
secundario. Con el interruptor:

- Los links del menú pasan del rosa al violeta (`--2-dark`); «estás acá» sigue siendo la tarjeta
  blanca con texto violeta.
- «¿Todo gratis?» del encabezado pasa de la píldora violeta llena (lo más fuerte de la pantalla,
  para un link a otro sitio) al botón secundario: blanco con borde y texto rosa.
- En la portada, la fila del calendario queda fuerte (violeta oscuro); las de Material y Amigues van
  en violeta pálido (`--2-tint`, título en `--2-dark`). El «ver más» de todas las filas, rosa.

Apagado, el menú, el encabezado y la portada se ven como siempre.

## Componentes

Un componente por concepto, en [`src/lib/components/ui/`](../src/lib/components/ui/), con un solo
import: `import { Button, Card } from '$lib/components/ui';`. Envuelven las clases y los tokens de
arriba (el aspecto es el aprobado; no los rediseñes de paso).

**En las páginas públicas, cada componente por su archivo**:
`import Button from '$lib/components/ui/Button.svelte';`. El barril (`$lib/components/ui`) trae
todos los componentes, sus estilos y partes del panel; en el panel da igual, pero en una página
pública es JavaScript y CSS que se baja y no se usa. ESLint (`no-restricted-imports` en
`eslint.config.js`) no deja usar el barril en `src/routes/(content)/` ni en `src/lib/components/`
(salvo `admin/` y `ui/`).

**Antes de crear un componente nuevo, mirá `/estilo` y preguntale a gorrite.** `/estilo` es la
galería: cada componente con su import, cuándo usarlo y cuándo no, y sus estados (normal, hover y
foco forzados, apagado, error, elegido, vacío), en el aspecto del panel y del sitio, claro y
oscuro, celu y compu (también por la URL: `?superficie=sitio&tema=oscuro&ancho=celu`), con datos
inventados (`?grupo=campos` muestra solo un grupo de la revisión). Solo existe en `npm run dev` y en los deploys de preview (como el modo demo,
[demo.md](demo.md); que también esté en `vite dev`: confirmado por gorrite, 5/10): en producción da 404 y no está en el bundle (lo controlan
`src/lib/estilo/estiloGuard.test.js`, `tests/smoke.spec.js` y `node scripts/demo/guard.js bundle`).
El informe de impacto visual ([ui-impacto.md](ui-impacto.md)) la fotografía, así un cambio en un
componente se ve aunque ninguna página principal lo use.

| Concepto                                                                        | Componente                                                                         |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Botón (principal, secundario, destructivo, permanente, chico, solo ícono, link) | `$lib/components/ui/Button.svelte`                                                 |
| Chip de etiqueta                                                                | `$lib/components/ui/TagChip.svelte`                                                |
| Chip simple (no es una etiqueta)                                                | `$lib/components/ui/Chip.svelte`                                                   |
| Pestañas («estás acá»)                                                          | `$lib/components/ui/Tabs.svelte`                                                   |
| Badge (estado, con ícono)                                                       | `$lib/components/ui/Badge.svelte`                                                  |
| Campo de texto (etiqueta, ayuda, error, grande, buscador)                       | `$lib/components/ui/Field.svelte`                                                  |
| Casilla                                                                         | `$lib/components/ui/Checkbox.svelte`                                               |
| Interruptor                                                                     | `$lib/components/ui/Switch.svelte`                                                 |
| Uno de N                                                                        | `$lib/components/ui/Segmented.svelte`                                              |
| Uno de N con descripción                                                        | `$lib/components/ui/ChoiceCard.svelte`                                             |
| Tarjeta                                                                         | `$lib/components/ui/Card.svelte`                                                   |
| Aviso (ok, aviso, error)                                                        | `$lib/components/ui/Notice.svelte`                                                 |
| Aviso con Deshacer                                                              | `UndoToast` (por ahora en `$lib/components/admin/panel/UndoToast.svelte`)          |
| Lista vacía                                                                     | `$lib/components/ui/EmptyState.svelte`                                             |
| Confirmación                                                                    | `askConfirm` (+ `$lib/components/ui/ConfirmDialog.svelte`, en el layout del panel) |
| Diálogo propio                                                                  | `$lib/components/ui/Dialog.svelte`                                                 |
| Hoja del celu                                                                   | `$lib/components/ui/Sheet.svelte` (gesto: `sheetDrag`)                             |
| Encabezado de página                                                            | `$lib/components/ui/PageHeader.svelte` (con `image` o `icon`: el de la ficha)      |
| Estado de un guardado automático                                                | `$lib/components/ui/SaveStatus.svelte`                                             |
| Tabla para leer                                                                 | `$lib/components/ui/Table.svelte`                                                  |

El ícono grande de cada tipo para `PageHeader` (sin imagen) sale de `typeIcon` en
`$lib/admin/typeIcons.js`: lo usan la ficha de un perfil (persona, proyecto o lugar), la de un
material y, en Eventos › Series, la tarjeta de una serie sin imagen.

Importá de `$lib/components/ui` (`import { Card, Badge } from '$lib/components/ui'`; en las páginas
públicas, cada uno por su archivo, como pide el lint).
Los envoltorios viejos (`admin/panel/Card.svelte`, `Badge`, `EmptyState`, `PageHeader`, `Tabs`,
`ConfirmDialog`, `components/TagChip.svelte` y `admin/charts/Segmented.svelte`) ya no existen.

### Versiones para el sitio público

`Field`, `Checkbox`, `Switch`, `Notice`, `Card`, `Badge`, `Table`, `UndoToast`, `Dialog` y
`ConfirmDialog` aceptan `surface="sitio"` (como `Button`): el mismo componente, sin `.kv-panel`
alrededor, con los tokens del sitio (`--ink`, `--muted`, `--line`, `--hover`, `--2-dark`, los
`-tint` con sus `-ink` y `--error`). Sin `surface`, el del panel de siempre. Se ven lado a lado
con las del panel en `/estilo`, sección «Sitio público» (`/estilo?grupo=sitio-publico`). Las usan
los avisos del sitio (compartir un evento, el formulario público, la puerta del link de la
entrada), las casillas de «Opciones» de compartir y las del perfil en Mi rincón, y los
interruptores del calendario en «Lo que sigo» (se guardan al instante: `Switch`). Falta la compra
(plan `diseno-versiones-publicas`).

- **Contraste.** Texto: 5:1 o más en todos los pares nuevos (avisos 5.4–6:1 sobre su fondo; badges
  llenas, blanco sobre el tono oscuro de cada color, 6:1 o más, porque blanco sobre `--1` da
  3.35:1). Bordes de los controles: `--field` da 2.2:1 sobre blanco, así que en el sitio el borde
  de los campos, de la casilla sin marcar y el riel del interruptor apagado van en
  `color-mix(in srgb, var(--muted) 75%, var(--surface))` (3.65:1, el mínimo de 3:1 para
  controles). El texto del botón secundario (`--1` sobre blanco, 3.35:1) es el aprobado y no se
  tocó.
- **Diálogo.** `.kv-dialog-sitio` (`ui/dialogo-sitio.scss`), con el fondo de atrás violeta como el
  `--scrim` claro del panel y botones `.pill-btn`. `ConfirmDialog surface="sitio"` lo montaría una
  vez un layout público, igual que el del panel, y `askConfirm` lo usa. `register={false}` deja
  tener dos en una página (la galería): ese no atiende `askConfirm` y se le pregunta con su `ask()`.
- **Foco y movimiento.** Los de siempre de `style.scss`: anillo violeta con teclado, borde rosa en
  los campos, y «reducir movimiento» apaga las transiciones de la casilla y el interruptor.

## Textos

Las palabras del panel y del sitio, con las decisiones de gorrite de la revisión de UI (paso 3).
Valen para el texto que se ve; los ids de etiquetas, las URLs, los slugs, los valores de la base y
el dominio no cambian.

| Qué                 | Cómo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Iniciar sesión      | **«Entrar»** («Entrar con GitHub», «Entrá a tu cuenta…»). Nunca «Iniciar sesión» ni «Ingresar» ([0050](decisiones/0050-entrar-no-ingresar.md)); la dirección `/ingresar` no cambia. «Ingresar» e «ingreso» quedan solo para entrar a un evento (la entrada «ya no es válida para ingresar», «Ya ingresó»).                                                                                                                                                                                                                                                                                                                |
| Modo puerta         | **«Puerta»**: la sección del menú (`/admin/checkin`), la pestaña de la ficha del evento y la pantalla de escanear. No «Check-in», «Ingreso» ni «Modo puerta».                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| La marca            | **«Kinky Vibe»** (dos palabras), también en los asuntos de los mails (los que cambió une admin en Plantillas quedan como están). No en la etiqueta `KinkyVibe`, las URLs, el dominio, el código ni el remitente.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Verbos              | «Borrar» (contenido), «Sacar» (de una lista o relación), «Apagar»/«Prender» (interruptores, códigos), «Guardar» (lo que ya existe), «Crear» (lo nuevo).                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Estados de la venta | «Agotadas» y «Venta cerrada».                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Fechas              | Listas: `vie 2 oct · 22:00` (`argDateList`). Encabezados y mails: `viernes 2 de octubre de 2026, 22:00` (`argDateTimeLong`). Registros: «hace X» o `2/10/26 13:43` (`argDateLog`). Otras: `12 sep 2026` (`argDateShort`), `12 de septiembre de 2026` (`argDateLong`), `2/10` (`argDayMonth`), `22:00` (`argTime`), una fecha de evento tal como está escrita (`eventDateList`). Meses de tres letras: «sep», nunca «sept» (no usar `Intl`/`toLocaleDateString` para fechas que se ven). CSV: `2026-10-02 22:30` en hora de Argentina (`csvCell` con un `Date`). Sin fechas ISO ni «hs». Todo en `src/lib/utils/dates.js`. |
