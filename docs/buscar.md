# Cómo se escribe una búsqueda

La referencia de la sintaxis de búsqueda de kinkyvibe: qué entiende cada buscador, cómo se lee lo
que se escribe y qué código lo hace. Es la fuente de verdad para quien programa (personas y agentes):
si cambiás cómo se busca en cualquier lado, cambiá esto en el mismo PR. La guía para quien usa el
sitio, el bot o el panel sale de acá (ver «La guía visible», abajo). Por qué es así:
[0046](decisiones/0046-sintaxis-de-busqueda.md).

> Las tablas de operadores de este archivo las arma `npm run buscar:doc` desde el registro
> (`OPERATORS` y `HELP_ROWS` en `searchSyntax.js`; ver «El registro de operadores», abajo): no se
> editan a mano. La columna «Dónde» dice en qué buscadores anda cada uno.

## Los tres buscadores

| Buscador  | Dónde está                                                  | Qué busca                                                                    | Motor                                                               |
| --------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Sitio** | Ctrl+K o la lupa (`SearchPalette.svelte`)                   | Lo público: eventos, material, amigues, Kinkipedia, series                   | Índice público en el navegador (`$lib/utils/search.js`)             |
| **Bot**   | Modo inline (`@bot …`) y «🔎 Buscar» (`telegram/inline.js`) | Lo mismo que el sitio                                                        | El mismo índice, en el servidor (`telegram/inlineSource.js`)        |
| **Panel** | Ctrl+K del panel (`paletteActions.js`, `/admin/buscar`)     | Además: órdenes, personas, perfiles, entradas, códigos, etiquetas y acciones | D1 (`$lib/server/admin/search.js`), con `$lib/utils/searchQuery.js` |

El sitio y el bot tienen que dar **los mismos resultados para lo mismo escrito** (los dos usan el
índice público y lo que no está listado nunca aparece). El panel busca más cosas y suma operadores
propios, pero **todo lo que existe en los tres se escribe igual**.

## Cómo se lee lo que se escribe

1. **Se normaliza**: sin mayúsculas ni tildes (`fold()`), así `Mañana` = `manana` y `Sábado` =
   `sabado`. La `ñ` también se pliega (`ñ` → `n`). Los signos sueltos como `´ ^ ¨ ·` no cortan la
   palabra y se buscan sin ellos: `Mel·la` se encuentra con `mella` y con `Mel·la`. Es la misma
   receta de todo el sitio (`stripMarks`/`foldText` en `src/lib/utils/text.js`; gorrite, Mesa
   `chica-567-quitar-tildes`); las direcciones de las páginas no cambian (`slugify` tiene la suya).
2. **Se parte en piezas** separadas por espacios. Lo que está entre comillas dobles (`"…"`) es una
   sola pieza, también como valor (`lugar:"club x"`, `-"sin esto"`); una comilla sin cerrar llega
   hasta el final.
3. **Cada pieza se clasifica**, en este orden:
   - empieza con `-` y tiene algo después → **exclusión** de lo que sigue (palabra, frase, etiqueta
     u operador). Un operador de tipo con valor saca solo lo de ese tipo que dice ese valor:
     `-evento:latex` saca los eventos que dicen «latex» y deja los demás eventos y todo lo de otros
     tipos (`fiesta -evento:latex`: las fiestas que no son eventos de latex, también el material y
     les amigues que dicen «latex»). Sin valor (`-evento:`) saca todos los eventos. El valor va pegado
     (`-evento: latex` es «sin eventos» y la palabra `latex`);
   - empieza con `#` → **etiqueta**;
   - empieza con `@` → **persona**;
   - es `nombre:` o `nombre:valor` y `nombre` es un operador **de ese buscador** → **operador**. Si
     es `nombre:` solo y la pieza siguiente no es otro operador, el valor es la pieza siguiente
     (`evento: cuerdas` = `evento:cuerdas`);
   - es una palabra de fecha (`hoy`, `manana`, `semana`, `finde`) → **fecha** (ver la regla de
     respaldo, abajo);
   - lo demás → **texto**. Un `algo:` que no es un operador se busca como texto (`20:30`,
     `foo:bar`).
4. **Todo se combina con Y**: tienen que cumplirse todas las piezas. No hay O ni paréntesis. Dos
   operadores de tipo distintos (`evento: material:`) suman los tipos (es la única excepción: tipo A
   o tipo B).
5. **Las palabras ordenan, los operadores filtran** (sitio y bot; el panel no ordena por tipo y
   ahí son texto). Una palabra suelta que nombra un tipo
   (`evento`, `taller`, `material`, `wiki`…) no es obligatoria: sube lo de ese tipo sin sacar lo
   demás. Así `evento cuerdas palermo` anda sin saber la sintaxis (primero los eventos de cuerdas en
   Palermo). Los operadores (`evento:`, `#cuerdas`, `lugar:`) sí sacan lo que no cumple.
6. **El orden no importa**, salvo `>` (acciones del panel), que solo cuenta al principio.
7. **Sin nada escrito** (o solo espacios), cada buscador muestra lo suyo de siempre (el sitio, lo
   próximo; el bot, su lista; el panel, Recientes y acciones).
8. **Solo exclusiones** (`-bondage`, `-#latex`, `-evento:latex`) muestran **todo lo demás**, en los
   tres: el sitio y el bot, todo el índice público menos lo excluido (en el orden de siempre); el
   panel, cada grupo con sus primeros (`onlyExclusions` en `searchQuery.js`: eventos, etiquetas y,
   en la base, órdenes, entradas, códigos, personas y perfiles). `-tipo:orden` solo no pide nada (es
   sacar un grupo).
9. **Largo máximo**: 100 caracteres (`QUERY_MAX` del bot; acordado: lo mismo en los tres); lo que
   sobra se corta antes de leer.

### Texto

Las **palabras sueltas** tienen que estar todas, en cualquier campo y orden (sitio y bot: perdona
errores de tipeo y prefijos): `cuerdas suspension`. Además:

<!-- registro: texto -->

| Escribís | Qué hace                                                                                                                            | Ejemplo                | Dónde             |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------- |
| `"…"`    | Esas palabras juntas y en ese orden.                                                                                                | `"reducción de daños"` | sitio, bot, panel |
| `-`      | Sin esa palabra (también -#etiqueta, -evento: o -evento:latex, que saca solo los eventos con «latex»). Sola, muestra todo lo demás. | `taller -online`       | sitio, bot, panel |

<!-- /registro -->

- **Dónde se buscan las palabras** (sitio y bot): el título y sus otros nombres, las etiquetas
  (con sus otros nombres), les autores, el resumen, **todo el cuerpo**, y en un evento también el
  nombre, el barrio y la ciudad de su lugar (lo público, nunca la calle). Pesa más el título, después
  las etiquetas y les autores, después el resto (el lugar de un evento pesa como el resumen).
  El cuerpo entero llega en dos partes (ver «Cuerpo entero: el índice en dos partes», abajo): en el
  sitio, lo que está solo al final de un cuerpo largo aparece desde la primera búsqueda que se hace
  con el buscador abierto, un momento después (la lista se actualiza sola).
- **Cómo saca cada buscador** (lo mismo en los tres): `-palabra` y `-"frase"` en cualquier campo
  donde se busca; `-#etiqueta` por la etiqueta (sitio, bot y los eventos del panel, con su árbol);
  `-evento:` el tipo entero; `-evento:latex` solo lo de ese tipo que dice el valor (sitio y bot: en
  cualquier campo, con `excludeTyped` de `parseSearch`; panel: en el título o la dirección del
  evento, el nombre de la etiqueta o del perfil, con `excludeIn` y `excludedIn` de
  `searchQuery.js`). Solo exclusiones: todo lo demás (regla 8).
- **`-palabra` y `-#etiqueta` no son lo mismo**: `-online` saca todo lo que diga «online» en
  cualquier lado (también un texto que diga «esto no es online»); `-#online` saca solo lo que tiene
  esa etiqueta. Casi siempre se quiere lo segundo.
- **Tipeo** (sitio y bot): una palabra coincide exacta (1), como prefijo (0,8) o con errores de
  tipeo (0,5; 0,4 si además es prefijo), según `matchQuality()`. El panel compara por `LIKE`
  (contiene), sin errores de tipeo.
- **Palabras vacías** (sitio y bot): `de`, `la`, `el`… no cuentan, salvo que sean todo lo escrito
  (`STOPWORDS`). En una frase sí cuentan.

### Etiquetas y personas

<!-- registro: etiquetas -->

| Escribís                  | Qué hace                                                          | Ejemplo    | Dónde             |
| ------------------------- | ----------------------------------------------------------------- | ---------- | ----------------- |
| `#etiqueta` · `etiqueta:` | Con esa etiqueta (o una hija), por su nombre o sus otros nombres. | `#shibari` | sitio, bot, panel |
| `@nombre`                 | Lo que esa persona firma u organiza. No va en la guía del panel.  | `@gorrite` | sitio, bot, panel |

<!-- /registro -->

- La etiqueta se busca **con su árbol**: `#cuerdas` trae también lo etiquetado con una etiqueta
  hija (como ya hace el bot con `siteTagManager`).
- `#` solo, o `#` con una etiqueta que no existe, se busca como texto.
- En el sitio y el bot, `@nombre` reconoce a la persona por su nombre como autore u organizadore
  (el comienzo alcanza: `@demon`) o por el nombre o la dirección de su ficha.
- **`@` es un perfil del sitio** (amigues, autores), por su nombre visible, su dirección
  (`/amigues/<nombre>`) o sus otros nombres. **No** es un usuario de Telegram ni de GitHub: eso es
  privado y no entra en la búsqueda pública. Para no tener que saber cómo se llama exacto,
  escribir `@` abre el autocompletado (`@gor` → elegís a la persona; todavía no está, va con los
  chips y el autocompletado de «En qué orden»).

### Tipo de resultado

<!-- registro: tipo -->

| Escribís                           | Qué hace                                   | Ejemplo                    | Dónde             |
| ---------------------------------- | ------------------------------------------ | -------------------------- | ----------------- |
| `evento:` · `eventos:` · `e:`      | Solo eventos.                              | `evento: cuerdas`          | sitio, bot, panel |
| `material:` · `materiales:` · `m:` | Solo material. No va en la guía del panel. | `material: consentimiento` | sitio, bot, panel |
| `wiki:` · `kinkipedia:` · `w:`     | Solo la Kinkipedia (entradas y series).    | `wiki: aftercare`          | sitio, bot, panel |
| `serie:` · `series:` · `s:`        | Solo series.                               | `serie: picantearla`       | sitio, bot, panel |
| `amigues:` · `amigue:` · `a:`      | Solo amigues.                              | `amigues: cuerdas`         | sitio, bot, panel |

<!-- /registro -->

- Van en cualquier lugar de lo escrito, con o sin espacio después de los dos puntos, en singular o
  plural.
- **Un operador que solo sirve para un tipo ya implica ese tipo**: `lugar:` y los de fecha acotan a
  eventos sin escribir `evento:` (`lugar:palermo finde`). Vale también para los que se sumen
  después (por ejemplo uno de quién organiza: `organiza:@nombre #taller hasta:hoy` serían los
  talleres pasados de esa persona, sin `evento:`).
- En el panel, `evento:` además deja poner una palabra de pestaña al final (ver «Solo en el
  panel»). Ahí `amigues:` son los perfiles, `wiki:` y `serie:` las etiquetas, y `material:` no trae
  nada (el panel no busca material).

### Lugar y fechas (solo eventos)

<!-- registro: fechas -->

| Escribís                              | Qué hace                                                                 | Ejemplo          | Dónde             |
| ------------------------------------- | ------------------------------------------------------------------------ | ---------------- | ----------------- |
| `hoy` · `mañana` · `semana` · `finde` | Eventos de esos días.                                                    | `fiesta finde`   | sitio, bot, panel |
| `lugar:`                              | Eventos en ese lugar (su nombre, barrio o ciudad).                       | `lugar: palermo` | sitio, bot, panel |
| `cuando:`                             | Eventos ese día, esa fecha (15/10), ese mes o en un rango (1/11..30/11). | `cuando: sabado` | sitio, bot, panel |
| `desde:`                              | Eventos desde ese día.                                                   | `desde: 1/11`    | sitio, bot, panel |
| `hasta:`                              | Eventos hasta ese día.                                                   | `hasta: hoy`     | sitio, bot, panel |

<!-- /registro -->

- Un **mes** (`noviembre`), `este mes` o `mes que viene` sueltos: los eventos de ese mes (el
  próximo con ese nombre), en el sitio y el bot; en el panel, solo con `cuando:` (`cuando:noviembre`).
  `esta semana` = `semana`. Las fechas son en hora de Argentina.
- `cuando:a..b` es un rango de fechas, como en GitHub: lo mismo que `desde:a hasta:b`
  (`cuando:1/11..30/11`).
- **Regla de respaldo** (sitio y bot): si una palabra de fecha suelta (`finde`, `noviembre`) no
  deja ningún resultado, se busca como texto, para que «finde» encuentre «Finde de cuerdas». Con `cuando:`
  nunca se cae a texto. En el panel la fecha manda siempre (como hoy); por eso ahí un mes suelto
  es texto («Mayo» puede ser un apellido) y hace falta `cuando:mayo`.

### Solo en el panel

<!-- registro: panel -->

| Escribís               | Qué hace                                                                                 | Ejemplo               |
| ---------------------- | ---------------------------------------------------------------------------------------- | --------------------- |
| `@nombre` · `persona:` | Solo personas y perfiles.                                                                | `persona: ana`        |
| `orden:`               | Solo órdenes (o las de ese estado).                                                      | `orden: pendiente`    |
| `estado:`              | Órdenes en ese estado.                                                                   | `estado: aprobada`    |
| `tipo:`                | Solo esos tipos.                                                                         | `tipo: orden,persona` |
| `e:fiesta puerta`      | Con puerta, órdenes, mail, ventas o duplicar al final, directo a esa pestaña del evento. |                       |
| `>tema`                | Solo acciones (tiene que ir al principio).                                               |                       |

<!-- /registro -->

- `orden:` + texto: órdenes por nombre, mail, DNI o referencia `KV-…`.
- `orden:` y `estado:` con un estado: `pendiente`, `transferencia`, `aprobada`, `rechazada`,
  `cancelada`, `reembolsada`, `vencida` (también en plural o masculino).
- `tipo:a,b`: `orden`, `persona`, `perfil`, `etiqueta`, `entrada`, `codigo`, `accion`, `evento`.
- La palabra de pestaña (`puerta`, `ordenes`, `mail`, `ventas`, `duplicar`) va al final de
  `evento:…` y lleva directo a esa pestaña del primer evento.
- Una referencia `KV-…`, un DNI o el código de una entrada se reconocen solos, sin operador.

En el sitio y el bot estos se buscan como texto (`orden:` no es un operador ahí).

## Qué código lo hace

- **El parser de la base**: `$lib/utils/searchSyntax.js` (`parseSearch(lo escrito, buscador)`),
  con el registro de operadores (`OPERATORS`), las palabras de tipo (`TYPE_WORDS`) y las fechas
  (`parseWhen`, `whenRange`, `dayInWhen`). Solo entiende lo escrito: qué hace cada filtro lo decide
  el motor de cada buscador.
- **Sitio**: `find()` en `$lib/utils/search.js` (el motor del índice público) lee con
  `parseSearch` y filtra; `search()` sigue siendo la búsqueda de texto sola. Sin operadores, `find`
  da lo mismo que `search` (salvo las palabras de tipo y de fecha). El índice lleva, para esto, el
  lugar público de cada evento (`l`) y las madres de cada etiqueta (`p`, para buscar con el árbol).
- **Bot**: el mismo `find()` (modo inline y Buscar, `selectInline` en `telegram/inline.js`).
  `parseInlineQuery` solo separa los operadores de tipo (`splitTypes`, en cualquier lugar) para lo
  propio del bot: con un tipo y nada más, lista todo lo de ese tipo (los eventos, solo los
  próximos; el material, del más nuevo).
- **Panel**: `parseSearchQuery` (`$lib/utils/searchQuery.js`) llama a `parseSearch(…, 'panel')`
  para la base y suma lo suyo: `>`, `@`/`persona:`, `orden:`, `estado:`, `tipo:` (que el registro
  marca como del panel y el parser le devuelve en `extra`, con su lugar en el texto) y la palabra
  de pestaña. Las fechas de eventos usan las mismas `whenRange`/`dayInWhen`.
- **El registro de operadores** (acordado con gorrite, 12/10): una sola lista en el código que
  describe cada operador una vez: su nombre y otras formas de escribirlo, qué filtra, en qué
  buscadores anda, si es público, un ejemplo y la explicación para la guía. De esa lista salen las
  tres cosas que hoy se escriben a mano por separado:
  - **el parser** la lee para saber qué operadores hay;
  - **las tablas de este archivo y la guía visible** las arma un script desde la lista (nadie las
    escribe a mano);
  - **la CI** chequea que este archivo coincida con la lista: si se suma un operador y no se vuelve
    a armar el documento, falla.

  El dato «público» es un seguro: un operador que no es público (lo del panel: órdenes, personas)
  no se puede usar en el sitio ni en el bot aunque alguien lo conecte por error. Las tablas las
  arma `scripts/buscar-doc.js` (`npm run buscar:doc`) entre las marcas `<!-- registro: … -->` y
  `<!-- /registro -->`; lo de afuera (las aclaraciones) sigue escrito a mano. La CI corre
  `node scripts/buscar-doc.js --check` en el job `plan` (también en los PRs de solo
  documentación) y falla si el archivo no coincide con el registro.

- Cada operador lleva tests del parser (lo escrito → lo entendido) y uno de punta a punta por
  buscador. Los ejemplos del registro son casos de test.

### Cuerpo entero: el índice en dos partes

Decidido por gorrite (8/12, sobre la medición de #747): el índice público no lleva todo el cuerpo
de una vez, sino en **dos partes que bajan por separado**.

- **`/api/search-index.json`** (la primera): igual que antes, con el cuerpo recortado a `BODY_MAX`
  (`src/lib/server/search/siteIndex.js`: 400 caracteres en eventos, 2500 en lo demás) y «…» al
  final del recorte. Baja al abrir el buscador; no creció.
- **`/api/search-index-rest.json`** (la segunda): el resto de cada cuerpo que se cortó, por
  dirección: `{ v, b: { [href]: [largo de su b en la primera, resto] } }` (`RawSearchRest` en
  `$lib/utils/search.js`). Solo más texto de docs que ya están en la primera: se arman juntas
  (`buildSearchIndexParts`) y se recuerdan juntas (`publicSearchIndex`), con la misma caché
  (`TAGGED_CACHE`, cinco minutos) y la misma clave de caché normalizada (`cacheKey.js`). La prueba de
  fugas (`src/routes/privados.test.js`) la revisa como a la primera, con cuerpos largos.
- **El sitio** (`SearchPalette.svelte`) baja la segunda parte una sola vez, después de la primera
  búsqueda (dos letras o más con el índice ya cargado), y la suma con `extendIndex`: otro índice
  con esos cuerpos enteros, que vuelve a calcular los resultados en el lugar. Si falla, sigue con
  el recortado, sin aviso. El largo que trae cada resto evita pegarlo a un doc que cambió entre una
  descarga y la otra (ese resto no se suma). `tests/buscador-cuerpo-entero.spec.js` lo prueba en el
  navegador.
- **El bot** (`telegram/inlineSource.js`) busca con las dos partes (en el servidor, sin descargas)
  pero muestra el doc de la primera: sus mensajes siguen con el cuerpo recortado y «sigue en el
  sitio».

**Medición** (8/12, con la semilla pública, `src/lib/server/semilla/`, 707 docs; JSON comprimido
con zlib de Node: gzip nivel 9 y brotli por defecto; Cloudflare suele servir brotli). Es la
semilla, no producción: allá los tamaños absolutos serán mayores; la proporción, parecida (sin
verificar).

| Qué baja                                      | crudo   | gzip   | brotli |
| --------------------------------------------- | ------- | ------ | ------ |
| la primera parte (antes y ahora, igual)       | 532 KB  | 104 KB | 73 KB  |
| la segunda parte (aparte, después)            | 491 KB  | 111 KB | 73 KB  |
| todo el cuerpo en un solo índice (descartado) | 1003 KB | 231 KB | 135 KB |

Las dos partes juntas pesan un poco más que un solo índice entero (se comprimen por separado), pero
la primera apertura no cambia y la segunda solo baja si alguien busca. La prueba
`src/routes/api/search-index-rest.json/semilla.test.js` pone un techo a la primera parte con la
semilla (y que cada cuerpo quede recortado), así no crece sin que se note.

Lo que se midió antes de decidir (#747; las alternativas, calculadas sobre el índice entero):

| Opción                                                         | crudo   | gzip           | brotli        |
| -------------------------------------------------------------- | ------- | -------------- | ------------- |
| hoy (400 caracteres en eventos, 2500 en lo demás)              | 532 KB  | 104 KB         | 73 KB         |
| todo el cuerpo                                                 | 1003 KB | 231 KB (+121%) | 135 KB (+85%) |
| topes ×2 (800 / 5000)                                          | 698 KB  | 144 KB (+38%)  | 93 KB (+27%)  |
| topes ×4 (1600 / 10000)                                        | 888 KB  | 197 KB (+89%)  | 117 KB (+61%) |
| eventos en 400, lo demás entero                                | 670 KB  | 160 KB (+54%)  | 116 KB (+59%) |
| el cuerpo de un evento solo en la primera edición que lo tiene | 736 KB  | 198 KB (+90%)  | 133 KB (+83%) |
| el cuerpo entero como palabras sin repetir (≥3 letras)         | 724 KB  | 152 KB (+46%)  | 96 KB (+32%)  |

Por tipo (solo el texto del cuerpo): eventos, 495 docs, 350 recortados, 150 KB → 476 KB entero (el
más largo, 5197 caracteres); material, 55, 16 recortados, 45 KB → 172 KB (21 115); amigues, 30, 4
recortados, 23 KB → 32 KB (7991); wiki, 77, ninguno recortado, 6 KB. Las ediciones de un evento
casi nunca repiten el cuerpo palabra por palabra, así que no conviene deduplicar.

## Cómo se suma un operador

1. Sumalo al registro: nombre, otras formas, qué filtra, en qué buscadores, si es público, un
   ejemplo y su explicación.
2. Si filtra algo nuevo, implementá ese filtro (en el motor de cada buscador donde anda).
3. Que no choque con texto común: un nombre de operador que sea una palabra frecuente (`hoy`)
   necesita la regla de respaldo.
4. Volvé a armar las tablas de este archivo con `npm run buscar:doc` (la CI lo chequea). Si el
   operador es de un `kind` nuevo, decí en qué tabla va en `GROUP_BY_KIND` de
   `scripts/buscar-doc.js` (si no, el script falla y lo dice). La guía visible no hace falta
   tocarla: sale del registro.

## Hacia dónde va

Dirección acordada con gorrite (12/10), no compromiso: cada paso es su propio PR y se escribe en
las tablas de arriba cuando se hace. La idea: el poder de Logseq (el sitio es un grafo de objetos
y relaciones) con la forma de escribir de Twitter (que se lee casi como texto), sin asumir gente
técnica.

### Cuatro capas, un mismo texto

Todo es texto en la misma caja: se puede copiar, mandar como link o pegar en el bot.

1. **Escribir y listo**: palabras sueltas, con errores de tipeo y otros nombres. La mayoría no sale
   de acá.
2. **Tocar en vez de escribir**: chips de filtro (Eventos, Este finde, una etiqueta, un lugar) y
   autocompletado al escribir `#`, `@` o `algo:`. Tocar un chip escribe el operador en la caja
   (`evento: finde`): así se aprende la sintaxis sin leer una guía.
3. **Operadores**: los de arriba, más `#cuerdas,shibari` (una u otra; la coma es el «o» amable),
   `OR` entre palabras (`impacto OR spanking`), `desde:` y `hasta:` (fechas, como el `since:` de
   Twitter) y `tiene:pdf`, `tiene:video`, `tiene:imagen`.
4. **El grafo**:
   - `[[Mirones]]`: esa cosa exacta, elegida del autocompletado (no el texto «mirones»).
   - Relaciones como operadores: `serie:[[Mirones]]`, `parte-de:[[…]]`, `organiza:@nombre`,
     `autore:@nombre`.
   - `enlaza:[[Consentimiento]]`: lo que enlaza a esa página (la referencia inversa).
   - **Pregunta abierta**: anidar, como `evento: lugar:(#accesible)` (eventos en lugares con esa
     etiqueta). Poderoso, pero es donde la gente se pierde; solo si alguien lo necesita.

### Lo mismo, usado en otros lados

- **Consultas vivas en una página**: une editore escribe `{{evento: #shibari desde:hoy}}` en una
  entrada de la Kinkipedia y la página muestra esa lista, siempre al día.
- **Seguir una búsqueda**: «Lo que sigo» puede seguir `#cuerdas lugar:palermo`, no solo una
  etiqueta, y avisar por Telegram cuando aparece algo nuevo que cumple.
- **Un link**: `/buscar?q=…` abre la misma búsqueda para quien lo toca.
- Va de la mano con los `[[enlaces]]` en el cuerpo de todos los objetos (Kinkipedia, material,
  perfiles, eventos) y su «Lo que enlaza acá»: `enlaza:` y `[[ ]]` son esos mismos datos. Las
  referencias inversas respetan quién puede ver qué (nunca muestran algo oculto ni «solo con
  cuenta» a quien no lo puede ver).

### En qué orden

1. Esta sintaxis base en los tres buscadores y la guía visible (`buscar-sintaxis-*`,
   `buscar-guia-visible`).
2. Chips, autocompletado y los operadores baratos de la capa 3.
3. El grafo: `[[ ]]`, las relaciones y `enlaza:` (con los enlaces en el cuerpo).
4. Consultas vivas y seguir una búsqueda.

## La guía visible

La guía es un resumen de este archivo para quien busca, no otra fuente de verdad: si algo cambia
acá, se cambia ahí en el mismo PR.

- **Sitio**: «¿Cómo buscar?» debajo del campo del buscador (las tablas de texto, etiquetas, tipo y
  fechas, con ejemplos que al tocarlos se escriben en el buscador) y la misma guía en
  `/ayuda/buscar`, para poder mandar el link.
- **Bot**: «🔎 Cómo buscar» en ❓ Ayuda, y una línea en el mensaje de Buscar.
- **Panel**: la línea de ayuda de la paleta abre todo, incluido «Solo en el panel».
- Muestra la forma larga y la corta al lado (`evento:` (o `e:`)).

**Hoy**: la guía sale del registro (`searchHelp(buscador)` en `searchSyntax.js`: las líneas de
`HELP_ROWS` de ese buscador, que son las frases, las exclusiones y las palabras de fecha sueltas en
los tres y la pestaña y `>` en el panel, y cada operador de ese buscador con su forma larga y corta,
su ejemplo y su explicación; en el sitio y el bot, solo los públicos). Sumar un operador o una
línea al registro lo suma a la guía sin tocar nada más (ver «Dónde vive cada texto de la guía»).

- **Sitio**: el botón «?» de la barra del buscador, y «¿Cómo buscar?» con el buscador vacío o sin
  resultados (`SearchPalette.svelte`). Cada ejemplo se puede tocar y queda escrito en el buscador;
  escribir cierra la guía. Al pie, «Ver esta guía en una página» lleva a `/ayuda/buscar`: la
  misma guía (`SearchGuideRows.svelte`, que comparte con el buscador) para mandar el link; cada
  ejemplo abre el buscador con el ejemplo escrito (`searchPrefill`).
- **Bot**: «🔎 Cómo buscar» en ❓ Ayuda (`searchHelpScreen` en `telegram/screens.js`), con cada
  ejemplo en `<code>` para copiarlo. Falta la línea en el mensaje de Buscar
  (`buscar-guia-bot-buscar`).
- **Panel**: «Cómo buscar» de la paleta (`SEARCH_TIPS` en `paletteActions.js`, desde
  `searchHelp('panel')`, también la pestaña y `>`; ver [panel.md](panel.md)). `helpFor` en el
  registro cambia o saca un operador de la guía de un buscador: el panel no lista `material:` y su
  `@` es `persona:`.

### Dónde vive cada texto de la guía

Las tres guías tienen una sola fuente: `src/lib/utils/searchSyntax.js` (su comentario de arriba
dice lo mismo). Para cambiar un texto de la guía, cambialo ahí y cambia en las tres; no se escribe
ninguna línea en los archivos que las muestran (lo chequean `src/lib/utils/searchGuide.test.js` y
`src/lib/components/SearchPalette.dom.test.js`).

| Texto                                                                                                                  | Dónde vive                                                                                                                                                                                                                                                                                                                | Sale en      |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Cada operador: cómo se escribe, ejemplo y qué hace                                                                     | `OPERATORS` (`example`, `help`; `helpFor` para otra explicación o sacarlo de una guía)                                                                                                                                                                                                                                    | las tres     |
| Frases, exclusiones y palabras de fecha (`"…"`, `-`, `hoy · …`)                                                        | `HELP_ROWS` con `engines` de los tres y `place: 'before'` (`SEARCH_BASICS`)                                                                                                                                                                                                                                               | las tres     |
| La pestaña (`e:fiesta puerta`) y `>tema`                                                                               | `HELP_ROWS` con `engines: ['panel']` y `place: 'after'`                                                                                                                                                                                                                                                                   | panel        |
| El título «¿Cómo buscar?» (sitio y panel)                                                                              | `SEARCH_GUIDE_TEXT.title`                                                                                                                                                                                                                                                                                                 | sitio, panel |
| Qué cubre el buscador: «materiales, perfiles, eventos y la Kinkipedia»                                                 | `SEARCH_SCOPE` en `src/lib/utils/searchScope.js` (también `SEARCH_GUIDE_TEXT.scope`); desde la Kinkipedia, `SEARCH_SCOPE_BEYOND_WIKI`. Lo usan el placeholder y la línea de la paleta vacía del sitio y la Kinkipedia sin resultados; el bot tiene su copia en `inicio.ayuda` y `comandos.buscar` (chequeada por el test) | sitio, bot   |
| «Escribí palabras sueltas o sumá alguno de estos…»                                                                     | `SEARCH_GUIDE_TEXT.sitio.intro`                                                                                                                                                                                                                                                                                           | sitio        |
| «Ver esta guía en una página» y, en `/ayuda/buscar`, «Buscá en todo el sitio: …», «Abrir el buscador» y su descripción | `SEARCH_GUIDE_TEXT.sitio.pageLink` y `SEARCH_GUIDE_TEXT.pagina` (`lead`, `open`, `description`); la página es `src/routes/(content)/ayuda/buscar/+page.svelte`                                                                                                                                                            | sitio        |
| «Sin tildes ni mayúsculas…», `#shibari finde`, «Tocá un ejemplo…»                                                      | `SEARCH_GUIDE_TEXT.panel` (`intro`, `combined`, `outro`)                                                                                                                                                                                                                                                                  | panel        |
| «Probá #etiqueta, @nombre, hoy o "frase".» (paleta vacía)                                                              | `SEARCH_GUIDE_TEXT.panel.teaser`                                                                                                                                                                                                                                                                                          | panel        |
| La pista de la acción «Cómo buscar»                                                                                    | `SEARCH_GUIDE_TEXT.panel.commandHint`                                                                                                                                                                                                                                                                                     | panel        |
| «🔎 ¿Cómo buscar? En /buscar y en el modo inline…»                                                                     | «Texto del bot» `sitio.como_buscar` en `src/lib/utils/botTexts.js` (editable desde el panel; su muestra de `{lista}` es una copia de la línea de `evento:`, chequeada por el test)                                                                                                                                        | bot          |

Quién muestra cada guía (solo arma, no escribe textos):

- **Sitio**: `src/lib/components/SearchPalette.svelte` (`searchHelp('sitio')` y
  `SEARCH_GUIDE_TEXT.sitio`, que baja con el registro la primera vez que se abre la guía) y
  `/ayuda/buscar`; las dos muestran las líneas con `src/lib/components/SearchGuideRows.svelte`.
- **Bot**: `searchHelpScreen` y `searchHelpLine` en `src/lib/server/telegram/screens.js`
  (`searchHelp('bot')`, con el encabezado `sitio.como_buscar`).
- **Panel**: `src/lib/components/admin/panel/SearchBox.svelte` (`SEARCH_TIPS` de
  `src/lib/admin/paletteActions.js`, que es `searchHelp('panel')`, y `SEARCH_GUIDE_TEXT.panel`).

Lo que queda escrito en cada archivo son los botones que abren la guía («¿Cómo buscar?» del
sitio, «Cómo buscar» del panel, «🔎 Cómo buscar» del bot en `inicio.boton_como_buscar`): son de
su pantalla, no explican la sintaxis. El título de la guía es «¿Cómo buscar?» en las tres (en el
bot, con 🔎 adelante). El encabezado del bot sigue en `botTexts.js` porque se edita desde el
panel; si cambiás una de las frases de `SEARCH_GUIDE_TEXT`, mirá esa también (y al revés).
