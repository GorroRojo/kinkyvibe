# Formularios

## Qué hace

Sin interruptor: el que tenía (`formularios`) se sacó porque ya estaba prendido en producción
(gorrite, Mesa 29/11: «ya no hace falta el interruptor»; [interruptores.md](interruptores.md)).
Decisión de gorrite: [0057](decisiones/0057-formularios.md).

- **Panel › Comunidad › Formularios** (`/admin/comunidad/formularios`): la lista de formularios,
  las encuestas de los eventos y las plantillas. Cada formulario tiene su editor (nombre,
  dirección, texto de arriba, quién responde, privacidad, quién ve las respuestas, las preguntas y,
  si se manda por mail, su mail) y su página de respuestas (resumen, cada respuesta y CSV). Se
  borra (suave) y se recupera desde Actividad con sus respuestas.
- **Cómo salen por defecto** (`/admin/comunidad/formularios/por-defecto`, botón arriba de la
  lista): un solo lugar para lo que vale en cada encuesta y cada formulario nuevo. Ver
  [Cómo salen por defecto](#cómo-salen-por-defecto).
- **Dónde se encuentra** (gorrite, 5/11: «que sea fácil de encontrar»): Comunidad › Formularios en
  el menú; el buscador (Ctrl/⌘+K: «formulario», «encuesta», «Cómo salen por defecto los
  formularios», «Plantilla de formulario: …» por cada plantilla, «Crear: Formulario»); «+ Crear ▾»
  (Formulario); la ficha de cada evento (Resumen › «Formularios de este evento», con la encuesta y
  los formularios que lo eligieron, y Mails › Encuesta, con links a todos los formularios y a «Cómo
  salen por defecto»). El Inicio no tiene un lugar para funciones (sus «Acciones rápidas» son lo
  de todos los días): no se sumó.
- **Formularios propios** en `kinkyvibe.ar/formularios/<dirección>` (la dirección sale del nombre
  y se puede cambiar).
- **La encuesta después de cada evento** en `/calendario/<evento>/encuesta`: el día siguiente al
  fin de un evento con entradas, a las 10:00 de Buenos Aires (días y hora se cambian en «Cómo
  salen por defecto»; gorrite, 29/11: un evento que terminaba a las 00:00 la mandaba a la
  medianoche). Un evento que termina de madrugada (antes de las 6) cuenta como de la noche
  anterior: una fiesta que termina el sábado a la 1:00 manda la encuesta el sábado a las 10:00
  (gorrite, Mesa 29/11). Nunca sale antes de que termine. A cada compra
  confirmada le llega un mail con un link personal que sirve una sola vez. Sale siempre, aunque
  sea tarde (gorrite, 5/11). Es anónima por defecto, con las 5 preguntas del prototipo (#566).
  Cada evento la prende o la apaga, cambia su mail o la borra en su ficha › Mails › Encuesta. Al
  duplicar un evento, la copia lleva su encuesta como estaba (se puede destildar en «También
  copiar»). Un formulario propio del evento la
  puede reemplazar ([ver abajo](#un-formulario-como-la-encuesta-del-evento)). Si el evento tiene
  la encuesta y además un formulario «quienes tenían entrada» propio, la ficha › Mails › Encuesta,
  la página del formulario y la vista previa del conector avisan que les van a llegar los dos
  mails, y el panel ofrece usar ese formulario como la encuesta (`surveyOverlap`; Gancho Fácil,
  29/11).
- **Plantillas** para copiar y editar: «¿Cómo la pasaste?» (la que copia cada evento para su
  encuesta), «Proponé un taller o una colaboración», «Pedido de beca» y «Contanos qué te parece».
- **Un solo editor de preguntas** para los formularios y las preguntas de inscripción
  ([personas-eventos.md](personas-eventos.md)): la pestaña Preguntas de cada evento y Eventos ›
  Roles y preguntas usan siempre el mismo editor, con orden (gorrite, 5/11: no depende del
  interruptor; el editor viejo, `SignupFieldList`/`SignupFieldForm` y sus acciones por pregunta,
  se borró).
- **Les organizadores** ven las respuestas de los formularios de sus eventos en Mi rincón, como las
  de inscripción.
- **El conector de Claude** ([conector-claude.md](conector-claude.md#formularios)): busca y lee
  formularios (con cuántas respuestas tienen, nunca las
  respuestas), los crea cerrados y los edita, con vista previa y por las mismas acciones del editor
  (`checkFormSave`); y manda ya, programa o cancela el link de uno «quienes tenían entrada» por las
  acciones `send`, `schedule` y `unschedule` de su página (Gancho Fácil, 29/11; ver
  [Mandar un formulario](conector-claude.md#mandar-un-formulario)), y muestra a cuántas compras les
  llegó (nunca a quién).

## Lo que nunca se tiene que romper

- **Una respuesta anónima no guarda identidad.** Nombre, pronombre y mail son lo que define si una
  respuesta es anónima (gorrite, 5/11). En «Anónimo», o en «Que cada persona elija» con «Responder
  anónimamente» marcada (que esconde los tres campos), se guarda solo lo respondido y el **día**
  (sin hora): ni nombre, ni pronombre, ni mail, ni cuenta, ni compra. `saveResponse` ni siquiera
  los manda, y los CHECK de `form_responses` (0079 y el de `pronouns` en 0080) lo impiden igual.
  Lo prueban `store.test.js`, `segunda-parte.test.js` y `formularios-publico.test.js`.
- **El link personal sirve una vez.** La respuesta y la marca (`form_sends.used` en la entrada 1,
  una fila de `form_ticket_uses` en las demás) van en la misma tanda, condicionadas a que el link
  de esa entrada no se haya usado: dos envíos a la vez guardan una sola.
- **Los links que ya salieron siguen andando.** La entrada 1 usa la clave de siempre (mismo
  formato y mismo mensaje firmado); cambiarla rompería los mails ya mandados.
- **Quién ve las respuestas:** admins y, si el formulario es de un evento y no es «Solo admins»,
  les organizadores de ESE evento, con la regla de las respuestas de inscripción
  (`requireOrganizer`, decisión [0024](decisiones/0024-organizadores-ven-respuestas.md)). Si no
  corresponde, 404. Les organizadores nunca ven mails.
- **Se ven todas las respuestas, siempre** (sin mínimo). El panel muestra nombres solo si la
  respuesta no es anónima **y** la privacidad de hoy no es «Anónimo» (`showsIdentity`).
- **Las páginas públicas no se cachean** (`private, no-store`, `noindex`) y nunca traen respuestas
  de nadie.
- Cada `load` y cada acción del panel llama a `requireFormsAdmin`; abrir las respuestas, bajar el
  CSV, guardar, abrir o cerrar y mandar quedan en Actividad (sin las respuestas).

## Cómo funciona

### Datos (migraciones 0079, 0080 y 0087, solo agregan)

| Tabla              | Qué guarda                                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forms`            | cada formulario (`kind`: `form`, `survey` o `template`), sus preguntas en orden (JSON) y su configuración                                                         |
| `form_responses`   | cada respuesta: `answers` `[{ id, label, value }]` (la pregunta copiada como estaba), `day` y, si no es anónima, quién (nombre, `pronouns`, mail, cuenta u orden) |
| `form_sends`       | el link personal de cada compra (estados como `reminder_sends`) y `used` (si ya se respondió con el de la entrada 1)                                              |
| `form_ticket_uses` | (0087) el link de la entrada 2, 3… de una orden ya se usó: una fila por formulario, orden y número de entrada                                                     |

- `forms.access`: `link` (cualquiera con el link), `account` (con cuenta) o `ticket` (quienes
  tenían entrada para `event_slug`). `privacy`: `named`, `anonymous` o `choose`. `audience`:
  `organizers` (admins y organizadores del evento) o `admins`. `open`: recibe respuestas (en una
  encuesta, también si se manda). `send_at`: en un formulario `ticket` que no es encuesta, desde
  cuándo se manda el link («Mandar el link a quienes tienen entrada»).
- `forms.mail_subject` y `forms.mail_body` (0080): el mail propio de una encuesta o un formulario
  «quienes tenían entrada» (vacío = el de «Cómo salen por defecto»). `forms.deleted_at` (0080):
  borrado suave.
- `form_responses.ticket` (0087): en una respuesta con nombre que llegó por un link personal, el
  número de entrada (1, 2…). Las con nombre de antes, con orden y sin número, se leen como la
  entrada 1 (`listResponses`; no se completó la columna).
- Una encuesta por evento (índice único, también con la borrada: borrar la encuesta de un evento
  la apaga para ese evento hasta que se recupere). Se crea copiando la plantilla «¿Cómo la pasaste?»
  cuando hace falta: cuando el cron la manda, al prenderla o apagarla, al tocar «Ver y editar las
  preguntas» en la ficha o al guardar su mail. Toma la privacidad y quién ve las respuestas de
  «Cómo salen por defecto». Los `load` solo leen.
- Las plantillas viven en la base como cualquier formulario; las que faltan se crean solas
  (`ensureTemplates`, `templates.js`). Cambiar una plantilla no cambia lo ya copiado.

### Privacidad

| Modo                   | El formulario muestra                                                                                                                         | Se guarda                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Con nombre             | nombre, pronombres (opcional) y mail con el link; con cuenta, nombre y pronombres (opcionales) y el mail de la cuenta; con entrada, ver abajo | quién respondió y la respuesta |
| Anónimo                | «Es anónimo: no guardamos quién respondió.»                                                                                                   | solo la respuesta y el día     |
| Que cada persona elija | la casilla «Responder anónimamente»                                                                                                           | según la casilla               |

Se puede cambiar cuando se quiera; el editor avisa qué pasa con lo que ya llegó
(`privacyChangeWarning`). Lo anónimo sigue anónimo. Pasar a «Anónimo» esconde los nombres de lo que
llegó con nombre (siguen guardados: volver a «Con nombre» los muestra). Si alguna respuesta no
muestra quién la mandó, la lista va mezclada (`shuffled`), así el orden no ayuda a adivinar.

### El link personal

`inviteUrl()` arma `…/calendario/<evento>/encuesta#<orden>.<firma>` (o `/formularios/<dirección>#…`).
La firma es HMAC con una clave al azar en D1 (`form_link_key`, `signedLinks.js`): no se guarda
ningún token. El fragmento no viaja con el pedido de la página: `PublicForm.svelte` lo lee, pregunta
con `?/check` si sirve (`invalid`, `used` u `ok`) y lo manda con la respuesta. Sin clave: «Esta
encuesta es para quienes fueron: buscala en tu mail».

**Un link por entrada** (plan `formularios-link-por-entrada`): antes una orden de varias entradas
tenía un solo link, así que la segunda persona no podía responder. Ahora cada entrada de la orden
(en el orden de `tickets.rowid`, como la puerta) tiene el suyo:

| Entrada | Clave                     | Mensaje firmado                      | Ya se usó                  |
| ------- | ------------------------- | ------------------------------------ | -------------------------- |
| 1       | `<orden>.<firma>`         | `formulario:<form>:<orden>`          | `form_sends.used`          |
| n ≥ 2   | `<orden>.<n>.<firma>`     | `formulario:<form>:<orden>:<n>`      | fila en `form_ticket_uses` |
| pasada  | `<orden>.<n>.<v>.<firma>` | `formulario:<form>:<orden>:<n>:v<v>` | como la de su número       |

- La entrada 1 es exactamente la clave de antes: los links ya mandados siguen andando y cuentan
  como la entrada 1. `n` se lee estricto (entero sin ceros adelante, 2 o más); cualquier otra
  forma es `invalid`.
- `checkInvite` pide la orden aprobada del evento, el link mandado a la orden (`form_sends`) y,
  para n ≥ 2, que la orden tenga esa entrada.
- **Una entrada que se pasó a otra persona** («Pasar la entrada» en Órdenes,
  [tickets.md](tickets.md#pasar-una-entrada)) tiene `tickets.link_version` ≥ 1 (migración 0088) y
  su link lleva esa versión (`v`, también en la entrada 1). `checkInvite` pide la versión de hoy
  de la entrada: el link de antes de pasarla da `invalid` y el nuevo sirve. Al pasarla se borra su
  marca de «ya respondió» (la respuesta de la persona de antes queda), así la nueva responde una
  vez con el suyo. A la persona nueva le llega su link en el mail de su entrada, para cada
  formulario «quienes tenían entrada» del evento que ya le salió a esa compra (`form_sends`) y está
  abierto, solo con el interruptor prendido. Con nombre, responde con su nombre y su mail
  (`tickets.holder_email`). Los mails de formularios que salgan después siguen yendo a quien compró
  (con el link de la versión de hoy de cada entrada): no hay un mail por entrada.
- Con nombre, la entrada 1 responde con los datos de la compra (como siempre); la n ≥ 2 con el
  nombre y los pronombres de su titular, y el mail de la compra (el único que hay).
- En el panel, el editor de un formulario «quienes tenían entrada» (y de una encuesta) tiene
  «Links por entrada» (cerrado): cada compra confirmada del evento (con mail), agrupada, con cada
  entrada, su titular, «Respondió» si ya lo usó y «Copiar link», para pasárselo a mano a quien no
  lo tiene. Si el navegador no deja copiar, el link queda en un campo seleccionado. Los links se
  arman con el origen de la página. «usados» cuenta los de todas las entradas.
- Las compras que todavía no recibieron el mail dicen «Sin mandar» (y el título, «· N sin mandar»)
  y tienen **«Mandar ahora»** (con el formulario abierto y con preguntas): manda el mail de esa
  compra ya, con la misma reserva que el cron (`sendFormToOrder`; no sale dos veces, ni por otro
  toque ni por el cron), con `optOut` y nunca con `MAILS_PAUSED`; sirve también para una compra
  posterior a «Mandar el link». Las que fallaron todos sus intentos dicen «No salió» (se reintentan
  desde «Para revisar»). Su **«Copiar link»** copia y además anota el link en el servidor
  (`registerCopiedLink`: una fila `retry` de `form_sends` sin intentos gastados), así sirve desde
  ya; el mail sigue pendiente y sale igual (cron o «Mandar ahora»). Las dos van a Actividad
  (`form.send_order`, `form.link_copy`).

### Envío (`send.js`)

El cron de cada 15 minutos (`POST /api/cron/recordatorios`, con lo que sobra de la tanda; nunca con
`MAILS_PAUSED`) llama a `runFormsCron`:

- la encuesta de cada evento con entradas, no cancelado, desde los días de «Cómo salen por defecto»
  después de su fin (`eventEnd`; uno si no se cambió). **Sale siempre, aunque sea tarde** (gorrite,
  5/11; antes había un corte de 3 días). Si la encuesta no sale sola, solo sale la de los eventos
  que la prendieron. Si un formulario la reemplaza, sale él en su lugar (ver abajo);
- los formularios `ticket` que une admin mandó, desde `send_at`. **Lo que sale por un botón sale
  ya** (gorrite, 28/11): «Mandar el link a quienes tienen entrada» anota `send_at` y manda la
  primera tanda («de a cuántos», Mensajes → Configuración) en el mismo pedido (`sendFormNow`: las
  mismas órdenes, reservas y mail que el cron, nada más del cron); lo que quede lo sigue el cron.
  Si Resend pide esperar, el botón lo dice y el cron termina. Con `MAILS_PAUSED` queda pedido y no
  sale nada. **«Programar para más tarde»** (Gancho Fácil, 29/11) anota un `send_at` futuro (día y
  hora de Buenos Aires, hasta 60 días) sin mandar nada: lo manda el cron en su vuelta de esa hora
  (hasta 15 minutos después), a las compras hechas hasta ese momento. «Cancelar el envío
  programado» lo saca mientras no llegó la hora; «Mandar el link» ahora lo reemplaza;
- a cada compra aprobada creada antes de que tocara, una vez (`form_sends`, con reintentos), con
  `optOut` («No fui yo» y rebotes) y `Auto-Submitted`. Un solo mail por compra, a quien compró
  (la misma clave de idempotencia de siempre), con un link por entrada si tiene varias.

A CONFIRMAR: para que al prender los formularios no les llegara la encuesta de todos los eventos
viejos a la vez, la primera vuelta del cron anota desde cuándo salen (`forms_surveys_since` en
`ticket_settings`, `surveysSince`): una encuesta que tocaba antes no sale nunca (la ficha lo
dice); una que toca después sale siempre, aunque sea tarde.

Un link que falló todos sus intentos aparece en «Para revisar» (una fila por formulario, como los
recordatorios que fallaron; decisión 0030: cada fila cuenta 1) con «Reintentar», que los vuelve a
la cola para la próxima vuelta del cron (`retryFailedFormSends`).

### Un formulario como la encuesta del evento

Pedido de les organizadores de Gancho Fácil, aprobado por gorrite (Mesa, 29/11; plan
`formulario-como-encuesta`): un formulario propio puede ser la encuesta de su evento, así no
reciben dos mails.

- **Dónde:** en el editor de un formulario común «quienes tenían entrada» atado a un evento,
  «Usar como la encuesta del evento» (con confirmación). Lo deja abierto. «Dejar de usarlo como
  encuesta» lo deshace y vuelve la encuesta de siempre.
- **Qué pasa:** a la hora de la encuesta (`surveyDueAt` con los días de «Cómo salen por defecto»,
  y desde `surveysSince`) el cron manda **ese formulario** en lugar de la encuesta, con lo mismo
  de siempre: a cada compra confirmada, una vez, con un link por entrada, su propio mail (el del
  formulario o el de «Tenés entrada para…»). La encuesta de siempre no sale (ni se crea), aunque
  el evento la tuviera prendida. Cerrado, no sale nada.
- **Uno por evento:** se guarda en `ticket_settings`, una fila por evento
  (`forms_survey_form:<evento>` → el id del formulario; sin migración). Vale mientras el
  formulario no está borrado, sigue siendo «quienes tenían entrada» y sigue atado a ese evento;
  si no, vuelve la encuesta de siempre. Si otro formulario ya es la encuesta, el editor lo dice
  con su link.
- **Cuándo no:** si la encuesta de siempre de ese evento ya le salió a alguien, no se ofrece («La
  encuesta de este evento ya salió: no se puede reemplazar.»). Una vez que el formulario salió
  como la encuesta, no se deshace («Ya salió como la encuesta.»): si no, saldría también la de
  siempre.
- **En la ficha** › Mails › Encuesta: en lugar del interruptor, «En este evento la encuesta es el
  formulario «…»: sale ese, …, y no esta.» con el link al formulario.
- Si el formulario además se mandó con «Mandar el link», sale una sola vez (mismas reservas de
  `form_sends`). Al duplicar el evento, la copia del formulario es la encuesta de la copia solo si
  en «También copiar» van la encuesta y los formularios ([ver abajo](#duplicar-un-evento)).
- Código: `surveyReplacement.js`; lo prueban `surveyReplacement.test.js` y
  `formularios-panel.test.js`.

### El mail

`email.js`: asunto y texto en el formato seguro de los mails del panel (negrita, links, sin HTML),
con `{{evento}}`, `{{formulario}}`, `{{preguntas}}` («Son 5 preguntas cortas y es anónima…») y
`{{link}}` (el link personal; el botón va siempre). En una compra de 2 o más entradas, en lugar
del botón va un link por entrada, «Entrada 1: <nombre>», «Entrada 2: <nombre>»… (el nombre de cada
titular; sin nombre, «Entrada 2»), y la ayuda dice «Cada link sirve para contestar una vez. Pasale
el suyo a cada persona.». Ahí `{{link}}` es el link de la entrada 1 (el de quien compró). Con una
sola entrada, el mail es el de siempre. Vale el propio del formulario, si no el de
«Cómo salen por defecto», si no el de siempre (los textos del prototipo; el asunto de siempre de
la encuesta no lleva el título del evento, que se ve en la notificación del celu). Se edita con
vista previa («Ver cómo queda», no guarda) en la ficha del evento › Mails › Encuesta, en el editor
de cada formulario «quienes tenían entrada» y en «Cómo salen por defecto» (`FormMailEditor`,
`mailAdmin.js`).

### Cómo salen por defecto

`defaults.js`, en `ticket_settings` (la tabla de los ajustes del panel), una fila JSON
`forms_defaults`: sin migración. Sin fila, o con un campo que no vale, ese campo vale lo de siempre
(`FORM_DEFAULTS`):

| Qué                                               | Lo de siempre          |
| ------------------------------------------------- | ---------------------- |
| La encuesta sale sola en cada evento con entradas | sí                     |
| Cuándo sale (apenas termina, al día siguiente…)   | al día siguiente       |
| A qué hora sale (vacío: a la hora en que terminó) | 10:00                  |
| Privacidad de la encuesta                         | Anónimo                |
| Quién ve las respuestas de la encuesta            | admins y organizadores |
| Mail de la encuesta (asunto y texto)              | el del prototipo       |
| Quién responde un formulario nuevo                | cualquiera con el link |
| Privacidad de un formulario nuevo                 | Con nombre             |
| Mail con el link de un formulario                 | «Tenés entrada para…»  |

Vale para lo que se crea (o se manda) desde que se guarda: lo que ya existe no cambia. Desde ahí
hay un link a editar las preguntas de la plantilla de la encuesta.

### Borrar

Como lo demás que se recupera (decisión 0033): `deleteForm` marca `deleted_at`, cierra el
formulario y escribe la fila de «Borrados que podés recuperar» en la misma tanda; nada lo lista, lo
responde ni lo manda. «Recuperar» en Actividad lo vuelve con sus respuestas, cerrado (una encuesta
se prende desde la ficha). Las plantillas no se borran (se vuelven a crear solas).

### Duplicar un evento

Hay cuatro maneras de armar un evento desde otro, y **copian lo mismo, por el mismo código**
(`src/lib/server/eventos/duplicar.js`; gorrite: «we pretty much never use duplicar, we use quick
draft first to plan. make sure they're either the same feature or they have feature-parity»):
Duplicar (`/admin/eventos/nuevo?desde=…`), la carga rápida de la agenda
([panel.md](panel.md)), el borrador del conector de Claude (`crear_borrador` con `copia_de`, por la
misma action que la agenda) y la importación de la planilla. `paridad.test.js` falla si se
separan.

- **El archivo** (entradas, extras, meta de venta, recordatorios, personas, texto…) sale del
  original con `formFromSource` y `buildEventMarkdown` en los cuatro.
- **La imagen y el lugar**, antes de guardar, con `sourceLinks`: la imagen de la biblioteca del
  original (o la copia en la biblioteca de su imagen vieja numerada; si no está, sin imagen y el
  aviso «No encontramos la imagen del evento original, así que el evento quedó sin imagen.») y el
  lugar vinculado (si todavía existe). Van como edges en el mismo guardado. En Duplicar el «Lugar»
  y la imagen se pueden cambiar en el formulario (arrancan con los del original); en la planilla,
  un lugar distinto no copia el del original.
- **«También copiar»**, después de guardar, con `copyFromSource`: una casilla por cada cosa atada
  al original en la base, solo las que tiene (`copyOptions`, el componente `CopyChoices.svelte`).
  Duplicar la muestra en el paso «Revisar y publicar» (gorrite, Mesa 29/11: «ya hay tantas cosas
  conectadas a eventos que quizás cuando ponemos duplicar un evento debería preguntar»); la carga
  rápida, al elegir el evento a duplicar; el conector acepta `copiar` (una lista); la planilla
  copia lo tildado de entrada.

| Casilla                        | Tildada | Qué copia                                                                                                                                                                 |
| ------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| «Preguntas de inscripción (N)» | sí      | las propias, en su orden, y la elección de generales con sus tipos de entrada (`copyEventSignupFields`)                                                                   |
| «Encuesta (prendida/apagada)»  | sí      | la encuesta como estaba: prendida o apagada, preguntas, privacidad, quién ve las respuestas y mail (`copyEventSurvey`)                                                    |
| «Formularios (N)»              | no      | cada formulario propio del evento, atado al nuevo, **cerrado**, con el mismo título, preguntas, quién responde, privacidad, quién ve las respuestas y mail; sin programar |
| «Mails con texto propio (N)»   | no      | lo que cambia en los mails de ese evento (`event_email_templates`, `copyEventTemplateOverrides`)                                                                          |

Lo que antes se copiaba siempre sigue tildado; lo nuevo, no (los formularios son de ese evento y
los textos de los mails pueden nombrar su fecha o su lugar). Un pedido sin la elección (sin el
campo `copiarElegido`: el conector sin `copiar`, la planilla, un pedido de antes) copia lo de
siempre: preguntas y encuesta.

**A propósito distinto:** el borrador (agenda, conector, planilla) queda no listado, «anunciado»
(o «abierto» si la planilla trae un link) y con la marca `borrador: true`; Duplicar publica o
carga no listado según el botón. La serie («¿Es parte de una serie?») es solo de Duplicar: el
original no está en ninguna serie todavía y hay que nombrarla o elegirla, y eso es parte del
formulario completo; la carga rápida es para planear rápido (la serie se agrega después en el
evento).

**El formulario que es la encuesta** ([ver arriba](#un-formulario-como-la-encuesta-del-evento)):
la casilla dice «Encuesta (el formulario «…»)» y su copia es la encuesta del evento nuevo solo si
se tildan la encuesta y los formularios. La encuesta es cómo sale la encuesta de ese evento, así
que el reemplazo va con esa casilla; sin el formulario copiado no hay a qué apuntar (y apuntar al
del original no vale: es de otro evento). Con las dos, la copia queda abierta o cerrada como el
del original (si quedara cerrada, no saldría ni ella ni la de siempre). Con una sola, la copia
usa la encuesta de siempre.

**Nunca** se copian respuestas, envíos (`form_sends`), compras, entradas, lista de espera,
códigos de descuento (cada código es único y algunos son de una persona), combos (apuntan a otro
evento puntual), el link de la transmisión, links de la puerta ni la cuenta de Gastos y reparto
(es la plata de esa edición, con nombres; la regla de costo del lugar vale igual si es el mismo).

### Spam

En los formularios sin link personal: un campo trampa invisible (`sitio_web`: si llega lleno, se
contesta «gracias» y no se guarda nada) y hasta 10 respuestas por hora por conexión (hash, sin la
IP) y por cuenta (`FORM_RATE_LIMIT`).

### Tipos de pregunta

Texto, «Texto corto», «Opciones (elegir una)», «Varias opciones (elegir las que quieras)», «Lista
desplegable», «Casilla (sí / no)», «Puntaje de 1 a 5», «Número», «Fecha» y «Foto» (`QUESTION_KINDS`,
en `src/lib/utils/questions.js`). Las de inscripción tienen todos menos «Foto», con la misma
validación y el mismo componente (migración 0084, [personas-eventos.md](personas-eventos.md#preguntas)).
La ayuda de cada pregunta («Ayuda
(opcional)») va debajo de su título, antes de lo que se contesta (gorrite, 24/11), y describe el
campo (`aria-describedby`, junto con el error si hay).

**Texto corto, número, fecha y lista desplegable** (24/11, gorrite: «¿podemos sumar más tipos?»).
En los formularios, las preguntas van en el JSON de `forms.questions`, sin migración. Todos
andan sin JavaScript (campos nativos):

| Tipo     | En la página                       | Se guarda (`value`)                                 |
| -------- | ---------------------------------- | --------------------------------------------------- |
| `short`  | `<input type="text">`, una línea   | el texto en una línea, hasta 1000 letras            |
| `number` | `<input type="number" step="any">` | el número con punto (`3.5`); acepta coma al validar |
| `date`   | `<input type="date">`              | `aaaa-mm-dd`, una fecha que existe                  |
| `select` | `<select>` con «Elegí una opción»  | la opción, como «Opciones»                          |

«Número» puede llevar mínimo y máximo (opcionales, `min` y `max` en la pregunta; el servidor los
controla además del navegador). «Lista desplegable» lleva de 2 a 40 opciones, como «Varias
opciones». En el resumen, la lista cuenta como las opciones (barras); número y fecha muestran la
lista de lo respondido. El panel muestra el número con coma y la fecha `dd/mm/aaaa`
(`showAnswer`); el CSV lleva lo guardado.

**Varias opciones** (`multi`, 24/11, para el formulario de un evento): casillas, se marcan las que
se quiera; obligatoria = al menos una. De 2 a 40 opciones (`MAX_MULTI_OPTIONS`; las de una sola,
hasta 12) y ninguna puede tener «|». Se guarda como las demás (`{ id, label, value }`): `value` son
las elegidas en el orden de la lista, separadas por « | » (`MULTI_SEPARATOR`), así el CSV y «Cada
respuesta» muestran ese texto. El servidor junta todas las casillas del mismo `name` (anda sin
JavaScript), descarta repetidas y rechaza lo que no es una opción. En la página pública van en
columnas en pantallas anchas (una o dos en el celu). En el resumen, cada respuesta cuenta en cada
opción que eligió («n de m»). En las preguntas de inscripción, si se pregunta una vez por entrada,
el CSV de Órdenes separa las entradas con « · » (« | » ya separa las elegidas).

### Foto

**Foto** (`photo`, 24/11, para el formulario de Gancho Fácil): la persona sube una imagen (por
ejemplo, de su cara). La usa una app aparte, gancho.kinkyvibe.ar, que le muestra a cada persona las
fotos de sus matches; qué ve cada quien lo decide esa app ([gancho-api.md](gancho-api.md)). Lo que
decidió gorrite (24/11): **sin borrado automático** y **sin textos fijos en el código**: el aviso
que haga falta lo escribe quien arma el formulario en la ayuda de la pregunta.

- **En la página:** `<input type="file" accept="image/*">` (en el celu abre la cámara o la
  galería). Con una pregunta «Foto», el formulario va `enctype="multipart/form-data"`: anda sin
  JavaScript; con JavaScript, `use:enhance` manda el mismo FormData.
- **Al recibirla** (`takePhotos` en `photos.js`, antes de validar las respuestas): el tipo por los
  bytes (`sniffImage`: JPG, PNG, WEBP, GIF o AVIF; nunca el nombre ni lo que dice el navegador),
  hasta 10 MB (`PHOTO_MAX_BYTES`), sin metadatos (GPS, fecha, modelo del celu:
  `stripImageMetadata`, lo mismo que la biblioteca) y un tope de 60 MB de fotos por hora por
  formulario y por conexión (hash, sin la IP; `PHOTO_RATE_LIMIT`, tabla `rate_limits`), además del
  de respuestas. Un texto en el campo de la foto se ignora (nadie puede mandar la clave de otra).
  Si falla otro campo, la foto no vuelve (el navegador no deja rellenar un archivo) y el campo
  pide «Volvé a elegir la foto.».
- **Dónde queda:** en el bucket `MEDIA`, bajo `formularios/<id del formulario>/<sha-256>.<ext>`
  (`photoKey`), con `cache-control: private, no-store`. Se sube a R2 recién cuando todo lo demás
  está bien. **No es la biblioteca**: /media solo sirve `img/` y `file/`, no hay dirección
  pública, y la copia nocturna de la biblioteca (`MEDIA_COPIA`) no lleva este prefijo. La
  respuesta guarda la clave (`{ id, label, value: "formularios/…" }`), nunca los bytes; sin
  migración.
- **En el panel:** «Cada respuesta» muestra una miniatura que abre la foto entera, servida por
  `…/formularios/<id>/respuestas/fotos/<sha-256>.<ext>`: solo admins (`requireFormsAdmin`), solo
  fotos de ese formulario, privada y sin caché. El resumen solo cuenta cuántas la mandaron. Les
  organizadores (Mi rincón) ven «Foto», no la imagen. El CSV lleva «sí» o vacío
  (`PHOTO_CSV_MARK`), nunca la foto ni su clave.
- **Mails y conector:** ningún mail lleva respuestas. El conector de Claude puede crear o editar
  una pregunta `foto`, pero nunca lee respuestas ni fotos.
- **API para Gancho:** `GET /api/gancho/formularios/<dirección>/respuestas` y
  `…/fotos/<respuesta>/<pregunta>`, con el header `x-gancho-secret` (`GANCHO_SECRET`). Solo
  formularios comunes con al menos una «Foto». El contrato, con un ejemplo:
  [gancho-api.md](gancho-api.md).

### Avisar de la próxima edición

(Pedido de les organizadores de Gancho Fácil, aprobado por gorrite en la Mesa, 29/11; rehecho con
su revisión: un ajuste del formulario, sin mail de confirmar, con la respuesta guardada.) En el
editor de un formulario de un evento que es parte de una serie, debajo de las preguntas:
**«Preguntar si quieren que les avisemos de la próxima edición»**. Prendido, al final del
formulario va una casilla fija, «Avisame cuando haya otra edición de <serie>», y quien la marca
queda en «Avisame si se repite» de esa serie
([series](decisiones/0005-series-lugares-roles-campos.md), `series/subscriptions.js`).

- **Dónde se guarda:** es una pregunta más del JSON de `forms.questions`, al final, con el id fijo
  `serie` (`SERIES_QUESTION_ID`, `seriesQuestion`): sin migración. La pone el servidor al guardar
  (`checkFormSave`, con `seriesAsk`), con el nombre de la serie de ese momento; el editor de
  preguntas no la muestra (`ownQuestions`) y una pregunta propia no puede tomar ese id. El conector
  de Claude no la ve ni la cambia: al editar, queda como estaba.
- **Cuándo se puede** (`seriesAskProblem`; el editor lo muestra apagado con el motivo y el
  «Guardar» lo controla): el evento es de una serie y sabemos que el mail es de quien responde:
  «quienes tenían entrada» o «con cuenta». Con «cualquiera con el link», no. No está en las
  plantillas ni en las preguntas de inscripción.
- **Sin mail de confirmar** (`serie.js`, `signUpForSeries`): respondiendo con el link de la
  entrada 1, el mail de la compra (el link le llegó a ese mail: `subscribeKnownEmail`, confirmada
  en el acto; un pedido que esperaba confirmar queda confirmado). En un formulario «con cuenta», o
  con sesión en la entrada 2, 3…, la cuenta (`subscribeAccount`; con «Lo que sigo», seguir la serie
  con mail). En la entrada 2, 3… sin sesión no hay un mail suyo: no se anota a nadie y la página le
  dice dónde anotarse.
- **La respuesta se guarda como cualquier otra** («Sí» o nada), con la privacidad del formulario:
  aparece en cada respuesta, en el resumen (con su cuenta) y en el CSV. La suscripción
  (`series_subscriptions`) no dice de qué formulario vino.
- A CONFIRMAR: en un formulario anónimo, la respuesta no tiene nombre, pero quien mire a la vez los
  anotados de la serie y las respuestas de un día con pocas respuestas podría adivinar de quién es
  un «Sí». La suscripción no lleva el formulario ni la respuesta.
- **Después de mandar**, la página dice «Listo: te avisamos cuando haya otra edición.», o «Para que
  te avisemos de la próxima edición, anotate en <serie>.» (entrada 2 sin sesión), o el error.

### El editor de preguntas compartido

`QuestionEditor.svelte` (una tarjeta por pregunta, ↑ ↓ y arrastrar, «Duplicar», «Sacar», vista
previa con `FormQuestions.svelte`, el mismo componente de la página pública). Manda la lista entera
como JSON. Solo usa piezas del panel (`Field`, `Segmented`, `Checkbox`, `Button`); una guarda en
`QuestionEditor.dom.test.js` falla si un archivo del panel de formularios arma inputs a mano.

El tipo se elige en un desplegable (`Field type="select"`): con nueve tipos, los botones de
`Segmented` se partían en tres renglones desparejos (gorrite, 24/11: «se rompe con las opciones
nuevas»). La caja de opciones crece con la lista (de 4 a 12 renglones, `optionRows`) y, en la compu,
la vista previa queda pegada al costado debajo de la barra de arriba del panel, con su propio scroll
si es más larga que la pantalla (antes quedaba tapada abajo con muchas opciones).

En las preguntas de inscripción, `?/saveFields`
(`saveFieldsAction`) guarda la lista en `signup_fields` como siempre: las que traen su id se
editan si cambiaron, las nuevas se crean, las que se sacaron se borran (suave, se recuperan desde
Actividad) y el orden va a `position` (las que ya había quedan en el orden que tenían).
`tests/tickets/preguntas.spec.js` (Playwright, `playwright.tickets.config.js`) lo recorre en la
pestaña Preguntas de un evento: agregar dos, la vista previa, guardar, «Bajar», la vista
«Respuestas» de Órdenes y sacar una (con la confirmación).

## Dónde está el código

| Qué                               | Dónde                                                                                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Reglas puras                      | `src/lib/utils/formularios.js`, `src/lib/utils/questions.js` (común), `src/lib/admin/questionEditor.js`     |
| D1, plantillas, link, mail, envío | `src/lib/server/formularios/` (`store.js`, `templates.js`, `invite.js`, `email.js`, `send.js`)              |
| Un formulario como la encuesta    | `src/lib/server/formularios/surveyReplacement.js`                                                           |
| Por defecto y mail en el panel    | `defaults.js`, `mailAdmin.js`, `…/comunidad/formularios/por-defecto`, `FormMailEditor.svelte`               |
| Páginas públicas                  | `public.js`, `src/routes/(content)/formularios/[slug]`, `…/calendario/[event]/encuesta`                     |
| Panel                             | `admin.js`, `responses.js`, `src/routes/(authed)/admin/comunidad/formularios/`, `…/eventos/[slug]/encuesta` |
| Organizadores                     | `organiza.js`, `src/routes/(content)/mi-rincon/perfiles/[slug]/respuestas/[event]/formularios/`             |
| Componentes                       | `src/lib/components/formularios/` (público), `src/lib/components/admin/forms/` (panel)                      |
| Foto y API de Gancho              | `photos.js`, `…/respuestas/fotos/[file]`, `src/lib/server/gancho/api.js`, `src/routes/api/gancho/`          |
| Avisar de la próxima edición      | `serie.js` (usa `src/lib/server/series/subscriptions.js`), `seriesQuestion` en `formularios.js`             |

## Cómo probarlo

```sh
npx vitest run src/lib/utils/formularios.test.js src/lib/admin/questionEditor.test.js \
  src/lib/server/formularios src/lib/components/admin/forms src/lib/components/formularios \
  "src/routes/(authed)/admin/comunidad/formularios" "src/routes/(authed)/admin/eventos/roles" \
  "src/routes/(content)/formularios" "src/routes/(content)/mi-rincon/perfiles"
```

La foto (subida, R2, metadatos, tope, panel y API de Gancho):
`npx vitest run "src/routes/(content)/formularios/formularios-foto.test.js"`. E2E (editor → página pública → miniatura del panel; corre en la tanda nocturna de entradas): `npx playwright test -c playwright.tickets.config.js formularios-foto` (con `FOTO_SHOTS_DIR=<carpeta>` guarda capturas).

A mano: `npm run dev:admin`, Comunidad › Formularios.

E2E de «Varias opciones» (editor → página pública → resumen):
`npx playwright test -c playwright.tickets.config.js formularios-varias-opciones` (con
`MULTI_SHOTS_DIR=<carpeta>` guarda capturas a 390 y 1280 px).

## Lo que confirmó gorrite (5/11)

- La encuesta sale siempre, aunque sea tarde (sin el corte de 3 días).
- Nombre, pronombre y mail definen si una respuesta es anónima: con nombre se piden nombre y mail
  (obligatorios) y pronombre (opcional); anónimo no pide ni guarda ninguno.
- El límite es de 10 respuestas por hora por conexión y por cuenta.
- El editor nuevo de las preguntas de inscripción va siempre, sin el interruptor.
- Un link que no se pudo mandar aparece en «Para revisar», con «Reintentar».
- Los formularios se borran y se recuperan desde Actividad, con sus respuestas (decisión 0033).

## A CONFIRMAR

Lo eligió la sesión que lo armó, para avanzar (gorrite no lo decidió):

- A CONFIRMAR: en la primera vuelta del cron no sale la encuesta de los eventos que ya tocaban
  (ver Envío).
- A CONFIRMAR: con cuenta, el nombre y los pronombres son opcionales (el mail es el de la cuenta);
  con entrada, van los de la compra.
- A CONFIRMAR (`duplicar-evento-que-copiar`): al duplicar, «Formularios» y «Mails con texto
  propio» arrancan sin tildar.
- A CONFIRMAR (`formulario-como-encuesta`): si el formulario que reemplaza la encuesta se borra,
  se cambia de evento o deja de ser «quienes tenían entrada», vuelve la encuesta de siempre (y
  sale, aunque sea tarde); una vez que salió como la encuesta, no se deshace.
