# Personas en eventos y preguntas de inscripción

## Qué hace

Dos cosas, siempre prendidas (el interruptor `personas_eventos` quedó fijo,
[interruptores.md](interruptores.md); la variable `PERSONAS_EVENTOS_ENABLED` ya no hace nada).
Sin base, ni las páginas, ni el editor, ni la compra, ni el CSV de Órdenes cambian.

1. **Personas con rol (B7).** Un evento o una publicación de material lista personas con su rol
   («Organiza: Colectivo de Prueba»). Cada rol apunta a un **perfil** de persona o de proyecto
   (Perfiles del panel, los mismos de /amigues: [amigues.md](amigues.md)). La
   página del evento muestra los roles con link al perfil, y la página de un perfil lista sus
   eventos y publicaciones por rol («Participa en»).
2. **Preguntas de inscripción (B8).** Preguntas extra al comprar o inscribirse (los tipos de los
   formularios menos «Foto»; obligatorias u opcionales): propias de un evento (pestaña **Preguntas** de su
   ficha) y generales, que se definen una vez (Eventos → **Roles y preguntas**) y cada evento
   elige (las marcadas «Usar en los eventos nuevos» se eligen solas al crear uno). La pestaña
   anda también antes de que el evento venda entradas, para dejarlas listas. Las respuestas se guardan con la orden y se ven en la pestaña **Órdenes** (en cada
   compra y, en la vista «Respuestas», una tarjeta por pregunta con barras o la lista de quienes
   escribieron; ver [tickets.md](tickets.md#ventas--órdenes-compras-y-respuestas)) y en su CSV.

## Lo que nunca se tiene que romper

- **Ningún perfil que no sea público filtra su nombre ni su link.** Se muestra solo si:
  1. el perfil es visible para cualquiera (`visibleWhere(ANON)` de los objetos: ni oculto, ni
     «solo con cuenta», ni borrado). Se mira como anónime a propósito: la página es igual para
     todes y se puede cachear;
  2. está aprobado para /amigues (`PROFILE_APPROVED_SQL` de `src/lib/server/admin/cuentas.js`:
     fila en `profile_approvals`, migración 0017), la misma regla que la lista de amigues. Los
     que carga une admin y los importados nacen aprobados; los de una cuenta esperan a une admin;
  3. es una persona o un proyecto (`profileKindOf()` de
     `src/lib/server/objects/types/perfil.js`, que lee el viejo `grupo` como proyecto). Los
     lugares no van como personas: van en «Sucede en» (edge `lugar`, ver amigues.md);
  4. hay base (los interruptores `perfiles_publicos` y `personas_eventos` quedaron fijos): el
     link lleva a la página del perfil en /amigues.

  Si no, ese perfil no aparece en absoluto (ni «perfil oculto»). Todo eso vive en un solo lugar:
  `src/lib/server/personas/index.js`.

- **El frontmatter es público** (el repo es público): la dirección del perfil (la del objeto, en
  minúsculas y guiones) queda en el `.md`.
  Por eso el editor solo ofrece perfiles públicos y aprobados.
- **Las respuestas son datos de quien compra:** las ven les admins (Órdenes y su CSV) y les
  organizadores de ESE evento (ver «Respuestas para les organizadores»). Nunca van a una página
  pública ni a un mail, y el registro de actividad anota quién las miró, nunca qué dicen.
- **La compra es una sola:** las preguntas pasan por `validatePurchase` (validación en el
  servidor, con largos máximos) y las respuestas se guardan en la **misma tanda** que la orden
  (`reserveOrder` → `answersStatement`): si la reserva no entra, no queda nada.
- **Se guarda la pregunta como estaba** al comprar: cambiar o borrar una pregunta no cambia lo que
  ya se respondió.

## Cómo funciona

### Roles en el frontmatter

```yaml
personas:
  - perfil: colectivo-de-prueba # la dirección (slug) del perfil
    rol: Organiza
  - perfil: persona-de-prueba
    rol: Facilita
  - nombre: Persona Sin Perfil # un nombre libre: se muestra sin link
    rol: Fotografía
```

- **Un nombre libre** (`nombre:` en vez de `perfil:`) sirve para cualquier rol: alguien sin perfil
  todavía (se le vincula uno después). En la página va como texto, sin link.

- Roles fijos (código, `FIXED_ROLES` en `src/lib/utils/personas.js`): Autore, Traductore, Organiza,
  Produce, Facilita, Monitorea, Enseña, Fotografía, Diseño. Les admins suman más en Eventos →
  Roles y preguntas (tabla `persona_roles`). Sacar uno no toca los `.md`: se sigue mostrando
  como está escrito, y el editor avisa al guardar. Sacar es un borrado suave (`deleted_at`,
  migración 0049; decisión [0033](decisiones/0033-borrados-recuperables.md)): pide confirmar, se
  recupera desde «Recuperar» de Actividad y agregarlo de nuevo con el mismo nombre también lo
  vuelve.
- **Una sola sección «Personas»** (pedido de gorrite): «Organizan» / «Autores» y «Personas» se
  editan juntas al crear un evento, al editarlo, en material y en la wiki. Un buscador como el de
  «Organizan» (fichas de amigues, perfiles de la base o un nombre libre → «Agregar») y cada persona
  en una fila con su rol (Organiza en eventos y Autore en material es el de quien se suma), para
  subir, bajar o sacar. Sin base, la sección es el «Organizan» de siempre (sin roles).
  Guardar valida forma, perfil o nombre y rol («Personas, fila 1: elegí un perfil o escribí un
  nombre»); lo que el archivo ya tenía mal no bloquea guardar otros cambios.
- **Dónde se guarda.** Solo en la base (ya no hay `.md` en el repo: decisión 0032): **una sola
  lista**, `[{ profile?, name?, role }]` (`profile` es la dirección del perfil, como `perfil:`;
  `name`, un nombre): en los eventos y el material, los perfiles van como edges (abajo) y el resto
  en `data.personas`. Las páginas, las tarjetas, el `.ics`,
  el RSS, la búsqueda y «Participa en» siguen leyendo `authors` y `personas` de la metadata, que
  para los posts de la base se arma desde esa lista (`authors` = los nombres con el rol de autores,
  en orden). El mapa está en un solo lugar, con pruebas de ida y vuelta:
  `src/lib/utils/personasList.js`. Lo importado
  antes (con `data.authors` y `extra.personas`) se lee igual y pasa a la lista única la próxima vez
  que se guarda o se vuelve a importar (no hace falta migrar nada).
- **Un perfil con el rol Organiza** que se suma desde los perfiles de la base va a `personas:`
  (como antes), no a `authors:`: `authors:` lleva nombres (el de la ficha de amigues, si tiene). Una
  ficha de amigues importada a la base es una sola sugerencia: con el rol de autores se guarda su
  nombre en `authors:`; con otro rol, su perfil en `personas:`.
- **«+ Nuevo rol…»** al final del selector de rol: crea el rol ahí mismo (un campo chico → «Crear
  rol») y se lo pone a esa persona. Llama a la misma acción que Eventos › Roles y preguntas
  (`?/addRole`): solo admins, la misma validación (un rol repetido: «… ya está en la lista: elegilo
  de ahí.»), el mismo registro de actividad (`persona_role.add`) y la protección de SvelteKit contra
  pedidos de otros sitios.
- **Edges en la base (eventos y material).** En un evento o un material de la base, cada perfil de la lista es un **edge
  `persona`** (evento o material → perfil), no una dirección en `data` (regla 4 de [objetos.md](objetos.md);
  decisión de gorrite, «Contenido solo en la base», paso 3): un edge por perfil con
  `data: { roles: [...], at: [...] }`, cada rol con su lugar en la lista. En `data.personas`
  quedan solo los nombres sin perfil (y una dirección que no es de ningún perfil vivo: no hay a qué
  apuntar), en su orden. Guardar (panel o importación) parte la lista y leer la vuelve a armar
  igual, en el mismo orden, así la metadata, el `.md` que arma la base, la búsqueda y «Participa
  en» no cambian: `src/lib/server/contenido/personasEdges.js`. La migración
  `0035_relaciones_edges.sql` pasó a edges lo que ya estaba guardado en los eventos, y la
  `0043_material_personas_edges.sql`, en el material. Las lecturas internas traen los edges de
  cualquier perfil, como antes estaba la dirección en el JSON: qué se muestra lo sigue decidiendo
  `personas/index.js`.
- La wiki sale de la base (el texto de la wiki de cada etiqueta): la página no muestra personas
  (sus autores, `wiki_authors`, sí cuentan para «Participa en»).
- Links: `profileHref()` → `/amigues/<dirección>`: la vieja si el perfil se importó de una ficha
  `.md` (`profile_sources.legacy_slug`, como `urlSlugOf()` de amigues), si no la del objeto. La
  lista «Participa en» aparece en la página del perfil de la base, buscada
  por la dirección del objeto (`objectSlug` de `profilePageData`).

### Preguntas

| Tabla                  | Qué guarda                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `signup_fields`        | cada pregunta; `event_slug` NULL = general; `deleted_at` = borrada (0049); `on_new_events` = general «Usar en los eventos nuevos» (0097) |
| `event_signup_general` | qué generales usa cada evento                                                                                                            |
| `order_answers`        | las respuestas de cada orden (JSON `[{ id, label, value }]`), con la orden                                                               |

**Tipos (migración 0084; gorrite, 25/11: «que todos los sistemas de formularios estén completos
entre sí»).** Los mismos que los formularios menos «Foto»: texto, texto corto, opciones, varias
opciones, lista desplegable, casilla, puntaje de 1 a 5, número (con mínimo y máximo) y fecha
(`SIGNUP_KINDS`). Una sola lista de tipos con sus nombres, una sola validación de cada pregunta y de
cada respuesta, y el mismo componente para responder: `src/lib/utils/questions.js` y
`FormQuestions.svelte` (`SignupFieldInputs.svelte` solo le pone el título, el aviso y el `name` de
cada campo). Lo propio de cada tipo (la ayuda, que también tienen ahora estas preguntas, mínimo y
máximo, extremos del puntaje) va en `signup_fields.settings` (JSON). La migración reconstruye
`signup_fields` (el CHECK de `kind` solo dejaba tres tipos; ahora lo controla el código) como 0082
con `orders`, con copia de `event_signup_general` (la borraría la cascada) y los mismos ids.

- **En la compra:** campos nativos, andan sin JavaScript (con `required` del navegador, menos en
  «Varias opciones»: las casillas repiten el `name` y el servidor las junta, `readAnswers`).
  «Opciones» va con tarjetas, como en los formularios y en la vista previa del editor (antes era un
  desplegable; el desplegable ahora es «Lista desplegable»).
- **Lo guardado:** como en los formularios (`value` de texto: «Varias opciones» con « | », un
  número con punto, una fecha `aaaa-mm-dd`). Las respuestas de los tipos nuevos llevan además su
  `kind` en el JSON; las de texto, opciones y casilla quedan como siempre. Así el bot («Cada venta»),
  la ficha de una persona y Mi rincón muestran el número con coma y la fecha `dd/mm/aaaa`
  (`showAnswer`) aunque la pregunta ya no esté. Los CSV llevan lo guardado.
- **Órdenes:** en «Respuestas», opciones, lista, varias opciones, casilla y puntaje van con barras
  (en «Varias opciones» cada respuesta cuenta en cada opción que eligió, y tocar la barra filtra
  las compras que la eligieron entre otras; el puntaje, del 1 al 5 en orden); texto, número y
  fecha, con la lista de quienes respondieron. En el CSV, si una pregunta de «Varias opciones» se
  hace una vez por entrada, las entradas se separan con « · » (« | » ya separa las elegidas).
- **Foto no:** el formulario de compra no manda archivos y pasa por Mercado Pago o PayPal.

**Borrar se recupera (migración 0049, decisión
[0033](decisiones/0033-borrados-recuperables.md)).** «Borrar» pide confirmar y marca `deleted_at`:
la pregunta deja de verse en las listas, en lo que pregunta la compra y en lo elegido por cada
evento, y se recupera desde «Recuperar» de Actividad. Las respuestas no se tocan (siguen en Órdenes
y su CSV, en una columna después de las preguntas actuales). Lo que eligió cada evento de una
general queda guardado (elegir de nuevo las generales no lo pisa) y vuelve con ella. Las borradas no
cuentan para el tope, pero recuperar una no lo pasa.

**Alcance y edición (migración 0026).** Cada pregunta se puede **editar** (texto, tipo, opciones,
obligatoria y alcance) en vez de borrarla y crearla de nuevo; las respuestas ya guardadas quedan
como se respondieron (con la pregunta copiada como estaba). Y cada pregunta elige:

- **a qué tipos de entrada aplica**: todos (`[]`, lo de siempre) o algunos. Las propias de un evento
  lo guardan en `signup_fields.ticket_types`; una general no tiene tipos propios (son de cada
  evento): cada evento la acota al elegirla (`event_signup_general.ticket_types`). Como una compra
  es de un solo tipo, una pregunta acotada se pide solo al comprar ese tipo;
- **cuántas veces se pregunta**: una vez por compra (lo de siempre) o **una vez por entrada**
  (`signup_fields.per_ticket`): si alguien compra 3, responde 3 veces, dentro de cada entrada del
  formulario (campo `campo_<id>_<entrada>`). Se guarda con `ticket` (1, 2, 3…) en el JSON de
  `order_answers`; en Órdenes cada respuesta va con la persona de esa entrada (👥 en la vista
  «Respuestas») y en los CSV (Órdenes y el de
  les organizadores) van juntas en la columna de la pregunta: «Entrada 1: … | Entrada 2: …».

Las reglas puras (qué preguntas aplican a cada tipo, cuántas respuestas pide una compra, validar
el alcance) están en `src/lib/utils/signupFields.js` (`fieldsForTicketType`, `answerSlots`,
`answerSetCount`, `validateFieldScope`).

Topes: 10 preguntas propias por evento, 30 generales, 12 opciones por pregunta (40 en «Varias
opciones» y «Lista desplegable»), 120 letras por pregunta y 500 por respuesta de texto. En el CSV de Órdenes, una columna por pregunta (las de hoy y las que
solo tienen respuestas viejas); sin preguntas ni respuestas, el CSV es el de siempre.

**Etiqueta corta** (migración 0083, `signup_fields.short_label`, opcional, hasta 24 letras). Un
nombre breve para el panel de Órdenes, donde varias respuestas tienen que entrar en un renglón
(«Rol» para «¿Qué rol querés tener en el encuentro?»). Vacía, se usa la pregunta entera. Se edita
en el editor de preguntas (propias y generales); quien compra sigue viendo la pregunta entera.
`fieldsForEvent(db, slug)` (`src/lib/server/tickets/signupFields.js`) la devuelve como `shortLabel`
(ausente si está vacía); copiar un evento la copia.

**Editor compartido** (gorrite, 5/11: siempre, sin interruptor). Las preguntas propias de un
evento y las generales se editan con el mismo editor que los formularios
([formularios.md](formularios.md)): una tarjeta por pregunta, ↑ ↓ (y arrastrar en la compu),
«Duplicar», «Sacar» y vista previa, y un solo «Guardar preguntas» (`?/saveFields`). Los datos son
los de siempre (`signup_fields`); el orden va en `position` y las que ya había quedan en el que
tenían. Sacar una pide confirmar y es el mismo borrado suave (se recupera desde Actividad). El CSV
de las preguntas está arriba de cada lista. El editor de antes (una pregunta por vez) se borró.
Al duplicar un evento (Duplicar, la carga rápida de la agenda, el conector o la planilla), la
copia lleva sus preguntas propias (en su orden) y la elección de generales
(`copyEventSignupFields`), salvo que se destilde «Preguntas de inscripción» en «También copiar»
([formularios.md](formularios.md#duplicar-un-evento)).

**«Usar en los eventos nuevos»** (migración 0097). Una casilla de cada pregunta general (Eventos →
Roles y preguntas). Las marcadas se eligen solas, para todas las entradas, en cada evento que se
crea: el alta del panel, Duplicar, la carga rápida de la agenda (y el borrador del conector) y la
importación de la planilla, todos por `setUpNewEvent` (`src/lib/server/eventos/duplicar.js`), que
corre `addDefaultGeneral` después de copiar: al duplicar, la elección del original queda como
estaba (con sus tipos de entrada) y se suman las marcadas que no tenía. Después cada evento las
puede sacar en su pestaña Preguntas. Marcar una no cambia los eventos que ya existen.

**Antes de abrir la venta.** La pestaña Preguntas anda en cualquier evento (con base), aunque
todavía no venda entradas: las preguntas quedan listas y se hacen cuando abre la venta. Sin tipos
de entrada todavía, aplican a todas; acotarlas a algunos tipos se puede cuando el evento los tiene.
El conector de Claude también ([conector-claude.md](conector-claude.md#preguntas-de-compra)).

### Respuestas para les organizadores

Decisión de gorrite: además de les admins, ven las respuestas quienes **gestionan** (dueñes o
gestores en `profile_managers`, Perfiles del panel) un perfil que figura con el rol **Organiza**
en el `personas:` de ese evento. Solo las de sus eventos.

- **Dónde:** Mi rincón → Perfiles → el perfil → «Respuestas de inscripción» (la sección aparece si
  el perfil organiza algún evento publicado) → `/mi-rincon/perfiles/<perfil>/respuestas/<evento>`
  y su CSV (`…/respuestas.csv`).
- **Qué se ve:** cada pregunta y, por cada orden **confirmada** (`approved`) con respuestas, el
  nombre de quien compró y lo que respondió. Ni mail, ni teléfono, ni DNI, ni montos. Las reservas
  sin pagar, vencidas o reembolsadas no aparecen (les admins las siguen viendo en Órdenes).
- **Quién entra (todo en el servidor, `requireOrganizer` en `src/lib/server/personas/organiza.js`):**
  1. sesión de cuenta (si no, a `/ingresar?next=…`) y el permiso «puede tener perfiles»: lo mismo
     que el resto de Mi rincón (`requireMember`);
  2. la cuenta gestiona el perfil (`getManagedProfile`);
  3. el evento está publicado y lista ese perfil con el rol Organiza (sin importar mayúsculas).

  Si algo no se cumple: **404, no 403**, así no se sabe si el evento existe o tiene respuestas.
  Gestionar un perfil con otro rol en el evento (por ejemplo Facilita) no alcanza.

- **Perfiles ocultos o sin aprobar:** quienes los gestionan **entran igual**. Organizar es un
  hecho del evento, no de la visibilidad del perfil, y la página es privada: no le muestra el
  perfil a nadie más. Lo que sí esconde un perfil oculto o sin aprobar es su nombre en las páginas
  públicas (arriba). Si une admin borra el perfil, se pierde el acceso.
- **Registro:** cada vista y cada CSV quedan en el registro de actividad (`signup_answers.view`,
  autor «cuentas (sitio)»): perfil, evento, id de la cuenta y si fue CSV. Sin respuestas.
- **Límite:** 10 CSV por hora por cuenta (`ORGANIZER_CSV_RATE_LIMIT`, tabla `rate_limits`); pasado
  eso, 429.

## Dónde está el código

| Qué                              | Dónde                                                                                                                                                             |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reglas puras de roles            | `src/lib/utils/personas.js`                                                                                                                                       |
| Quién se muestra, editor, perfil | `src/lib/server/personas/index.js`                                                                                                                                |
| Lista de roles                   | `src/lib/server/personas/roles.js`                                                                                                                                |
| Respuestas para organizadores    | `src/lib/server/personas/organiza.js`, `src/routes/(content)/mi-rincon/perfiles/[slug]/respuestas/`                                                               |
| Entrada y acciones del panel     | `src/lib/server/personas/admin.js`                                                                                                                                |
| Reglas puras de preguntas        | `src/lib/utils/signupFields.js`, `src/lib/utils/questions.js` (en común con los formularios)                                                                      |
| Preguntas y respuestas en D1     | `src/lib/server/tickets/signupFields.js`                                                                                                                          |
| Componentes públicos             | `PersonasConRol.svelte`, `ParticipacionesPorRol.svelte`, `SignupFieldInputs.svelte`                                                                               |
| Lista única (md ⇄ base)          | `src/lib/utils/personasList.js` (y `personasPicker.js`, el formulario)                                                                                            |
| Componentes del panel            | `admin/event-form/PersonasSection.svelte`, `PersonasField.svelte`, `forms/SignupQuestionsEditor.svelte`, `ordenes/AnswersView.svelte`, `GeneralFieldScope.svelte` |
| Migración                        | `migrations/0018_personas_eventos.sql`, `0026_preguntas_alcance.sql`, `0083_preguntas_etiqueta_corta.sql`, `0084_preguntas_todos_los_tipos.sql`                   |
| Datos de demo (solo preview)     | `scripts/demo/n3-personas.sql`                                                                                                                                    |

## Cómo probarlo

```sh
npx vitest run src/lib/utils/personas.test.js src/lib/utils/personasList.test.js \
  src/lib/utils/signupFields.test.js src/lib/utils/questions.test.js \
  src/lib/server/personas src/lib/server/tickets/signupFields.test.js \
  "src/routes/(authed)/admin/eventos/roles" scripts/demo/n3-personas.test.js \
  "src/routes/(content)/mi-rincon/perfiles/respuestas-routes.test.js" \
  src/lib/components/SignupFieldInputs.test.js src/lib/admin/ordersView.test.js \
  src/lib/server/db/migration0084.test.js
```

A mano: `npm run dev`, cargar
`scripts/demo/n3-personas.sql` en la base local
(`npx wrangler d1 execute kinkyvibe --local --file scripts/demo/n3-personas.sql`).
