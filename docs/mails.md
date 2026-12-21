# Mails

## Qué hace

El sitio manda mails a quienes compran entradas: las entradas con su QR, las instrucciones de una
transferencia, el link de la transmisión de un evento online, los recordatorios antes del evento,
el aviso de reembolso, el aviso de cambio de fecha («Avisar a les compradores») y los avisos que
les admins escriben desde el panel ("Mail a compradores", en la ficha del evento → Mails → Mandar un
aviso).
Salen con **Resend**, desde `entradas@kinkyvibe.ar` (se cambia en el panel); los avisos (series,
«Lo que sigo», lista de espera) salen de `avisos@kinkyvibe.ar` (ver
[Remitentes](#remitentes)). Les admins pueden
cambiar el asunto, el título, el texto de arriba y los detalles del diseño (etiqueta, texto del
botón, línea de ayuda y «por qué te llega») de cada mail sin tocar código, en general o solo para
un evento, y mandarse una prueba.

**En el panel, todo lo de mails está en Mensajes** (gorrite, 11/10): **Plantillas**
(`/admin/mensajes/plantillas`, el texto de cada mail) y **Configuración**
(`/admin/mensajes/configuracion`: remitente, respuesta, pie, recordatorios y envíos en tandas; la
vieja `/admin/ajustes/mails` redirige ahí). Lo de un evento (mandar un aviso a quienes compraron y
sus plantillas propias) está en la ficha del evento.

## Lo que nunca se tiene que romper

- **Nadie recibe un mail dos veces por el mismo envío.** Cada envío masivo reserva a cada
  destinatarie con un `INSERT` atómico antes de mandar y lo libera si falla (`reminder_sends`,
  `stream_link_sends`, `date_change_sends`, `event_mail_recipients`). Un doble click, dos pestañas
  o un reintento no duplican.
- **Nada sale solo después de cambiar un evento.** Cambiar la fecha anota el cambio y el panel
  ofrece avisar; el mail sale solo si une admin toca «Avisar a les compradores» y confirma.
- **Los previews no le mandan mails a gente real.** En un deploy de preview solo llegan mails a
  las direcciones de `EMAIL_ALLOWLIST`; cualquier otra se desvía a la primera de esa lista con
  `[DEMO]` en el asunto, y sin la lista no sale nada (`src/lib/server/tickets/emailGuard.js`).
  Todo mail pasa por `deliver()` de `src/lib/server/tickets/index.js`: no se llama a Resend por
  otro lado.
- **Una plantilla no puede romper un mail.** Solo se editan asunto, título, texto de arriba,
  etiqueta, texto del botón, línea de ayuda y pie, en un formato seguro (`{{variable}}`,
  `**negrita**`, `[texto](dirección)`, párrafos), todo escapado; algo que parece HTML no se puede
  guardar. QR, códigos, los links de las entradas y a dónde lleva el botón, precios y la política
  de devoluciones los pone siempre el código.
- **Links en las plantillas:** `[texto](https://…)` sale como link en el HTML y como
  «texto (dirección)» en el texto plano (la etiqueta y el botón, que son texto solo, también así).
  Solo a `https://`, `http://`, `mailto:` y `tel:` (`isSafeLinkUrl` en `emailTemplates.js`): con
  otra dirección (`javascript:`, `data:`…) no se puede guardar y, si igual llega, se ve como texto.
  La dirección puede ser una variable (`[tu compra]({{link_estado}})`): su valor se revisa al
  armar el mail. El valor de una variable nunca se vuelve link. En el asunto no se interpretan.
- **"Mandarme una prueba" solo va a direcciones de la organización** (el email público de GitHub
  de le admin, la de respuesta, el contacto y las de `EMAIL_ALLOWLIST`), nunca a una cualquiera.
- **«No fui yo» se respeta.** Una dirección que usó el link «No fui yo» no recibe más mails que no
  sean de una compra pagada (ver [abajo](#no-fui-yo)). Los de una compra pagada salen siempre.
- El DNI nunca va en un mail. Los tokens de las entradas no se loguean completos.
- Un mail que falla no frena la compra: se loguea, el de las entradas lo reintenta el cron (ver
  [abajo](#reintento-del-mail-de-las-entradas)) y se puede reenviar desde el panel.

## Los mails

| Mail                      | Cuándo sale                                                                       | Plantilla     | Código                                  |
| ------------------------- | --------------------------------------------------------------------------------- | ------------- | --------------------------------------- |
| Tus entradas              | al aprobarse una compra o confirmarse una transferencia; "Reenviar"               | `tickets`     | `buildTicketEmail` en `email.js`        |
| Te pasaron una entrada    | «Pasar la entrada» en Órdenes, a la persona nueva, en el momento                  | `pass`        | `buildTicketEmail` (`pass`), `pass.js`  |
| Reserva por transferencia | al reservar pagando por transferencia                                             | `transfer`    | `buildTransferEmail`                    |
| Link de la transmisión    | "Enviar el link a todes" en un evento online                                      | `stream`      | `buildStreamLinkEmail`, `stream.js`     |
| Recordatorio              | antes del evento, según Mensajes → Configuración                                  | `reminder`    | `buildReminderEmail`, `reminders.js`    |
| Reembolso                 | al reembolsar (desde el panel o desde Mercado Pago)                               | `refund`      | `buildRefundEmail`                      |
| Cambió la fecha           | «Avisar a les compradores» después de cambiar la fecha de un evento               | `date_change` | `buildDateChangeEmail`, `dateChange.js` |
| Mail a compradores        | une admin lo escribe en la ficha del evento → Mail                                | —             | `buyerMail.js`                          |
| Código para entrar        | al pedirlo en /ingresar (cuentas del público, [cuentas.md](cuentas.md))           | —             | `src/lib/server/cuentas/email.js`       |
| Invitación a manejar      | «Invitar a manejarlo» o «Invitar en tanda» en Comunidad › Perfiles, en el momento | —             | `buildManageInviteEmail` (cuentas)      |
| Tu link (Fondo KinkyVibe) | lo pide fondo.kinkyvibe.ar («¿Ya sos Mecenas?», ver abajo)                        | —             | `src/lib/server/fondo/email.js`         |
| Encuesta / formulario     | un día después del evento (se cambia), o «Mandar el link»                         | —             | `src/lib/server/formularios/email.js`   |

**Invitación a manejar un perfil** ([cuentas.md](cuentas.md#invitar-a-manejar-un-perfil-les-admins)):
el texto lo aprobó gorrite tal cual y no es plantilla editable (como el aviso de invitación de los
proyectos). Sale en el mismo pedido del botón, de a uno (la tanda, hasta el «de a cuántos» por
toque), con `optOut` («No fui yo»), tag `perfil-invitacion`, el tope de mails de cuentas y nunca con
`MAILS_PAUSED`. En los previews, solo a `EMAIL_ALLOWLIST` (`deliverEmail`). Si no sale, la
invitación no queda.

**Encuesta y formularios** ([formularios.md](formularios.md)): el link
personal de un formulario para quienes tenían entrada. La encuesta sale sola un día después del
fin del evento (los días se cambian en Comunidad › Formularios › Cómo salen por defecto), siempre,
aunque sea tarde; un formulario «quienes tenían entrada», cuando une admin toca «Mandar el link»
(la primera tanda sale en el mismo pedido y el cron sigue con el resto; «Mandar ahora» en «Links por
entrada» manda el de una compra).
Una vez por compra (`form_sends`, con reintentos; los que fallaron todos sus intentos van a «Para
revisar», con «Reintentar»), con lo que sobra de la tanda, nunca con `MAILS_PAUSED`, con `optOut`
(«No fui yo») y `Auto-Submitted`. El asunto y el texto se cambian, con vista previa, en cada
encuesta (ficha › Mails › Encuesta) o formulario, y para todos en «Cómo salen por defecto»; el
asunto de siempre de la encuesta no lleva el título del evento.

**Lo que sale por un botón sale ya** (gorrite, 28/11): la espera del cron de cada 15 minutos es
para los mails automáticos (recordatorios, encuestas, lista de espera, series, «Lo que sigo»). Un
botón del panel que manda mails a mucha gente manda la primera tanda («de a cuántos») en el mismo
pedido, con la misma función, las mismas reservas y el mismo «No fui yo» que el cron, y deja el
resto pedido para el cron: «Enviar el link a todes», «Avisar a les compradores», «Mandar el link a
quienes tienen entrada» (formularios). «Mail a compradores» manda una tanda por toque
(una vez por dirección; las compras sin mail no cuentan). Los de una
persona («Reenviar mail», cargar una orden, la puerta, la prueba de una plantilla, «Mandar ahora»
de un formulario, «Pasar la entrada») salen en el momento. Un botón nunca corre recordatorios, la conciliación con
Mercado Pago ni el resto del cron (la lista de espera solo manda los mails de su evento cuando
une admin la toca, como siempre).

**Reembolso: la línea de cómo se devuelve** (fija, no está en la plantilla) sale del total y el
medio de la compra: total 0 → «Era una compra sin cargo: no hay dinero para devolver.»; si no,
Mercado Pago, transferencia o efectivo con su frase, y cualquier otro medio con monto (una carga a
mano con «otro») → «Te devolvimos el dinero.».

**Lista de espera** (en construcción, interruptor `lista_espera`; ver abajo y
[tickets.md](tickets.md#lista-de-espera-en-construcción)):

| Mail                | Cuándo sale                                                        | Plantilla           | Código (`waitlistEmail.js`)  |
| ------------------- | ------------------------------------------------------------------ | ------------------- | ---------------------------- |
| Confirmá tu mail    | al anotarse sin cuenta (o con otro mail que el de la cuenta)       | `waitlist_confirm`  | `buildWaitlistConfirmEmail`  |
| Se liberó un lugar  | le toca (lugar guardado) o, cerca del evento, a toda la lista      | `waitlist_offer`    | `buildWaitlistOfferEmail`    |
| Último aviso        | faltan 3 h de un lugar guardado de 12 h o más (no a toda la lista) | `waitlist_reminder` | `buildWaitlistReminderEmail` |
| Se venció tu lugar  | venció el lugar guardado sin comprar; «Volver a anotarme»          | `waitlist_expired`  | `buildWaitlistExpiredEmail`  |
| Se terminó tu lugar | une admin terminó la reserva desde el panel y eligió avisarle      | `waitlist_ended`    | `buildWaitlistEndedEmail`    |
| Se cerró la lista   | la lista cierra (cerca del comienzo, fin de la venta) o se cancela | `waitlist_closed`   | `buildWaitlistClosedEmail`   |

Todo en `src/lib/server/tickets/` salvo que se indique. Las plantillas: definición y variables en
`src/lib/utils/emailTemplates.js`, lo guardado en D1 en `templates.js`, el editor
(`src/lib/components/admin/MailTemplateEditor.svelte`) en `/admin/mensajes/plantillas` y en la
pestaña **Mails** de la ficha de cada evento que vende entradas (vista **Plantillas**, `/mails`).

**Plantillas por evento.** Cada parte se puede cambiar solo para los mails de un evento
(`event_email_templates`, migración 0034; una fila por evento y mail, cada parte en NULL = sin
cambiar). Al mandar, cada parte sale de lo del evento → la plantilla general (`email_templates`)
→ el texto del código (`resolveTemplate` en `templates.js`, `mergeTemplates` en
`emailTemplates.js`). Las partes opcionales vacías = el texto de siempre; el texto plano solo
cambia con asunto, título, texto o línea de ayuda propios. La vista previa de la ficha usa el
título, la fecha y el lugar del evento con una compra de ejemplo; en un taller con una sola
entrada, también la lista de partes y, en el recordatorio, la parte elegida (ver
[talleres-partes.md](talleres-partes.md)). Van en su propia tabla (no en el
objeto `evento`) porque los eventos todavía salen de sus `.md` y no siempre están en la base.

**Plantilla común (diseño):** todos los mails (los de esta tabla y los de series, «Lo que sigo» e
invitaciones a perfiles) se arman con `mailLayout()` de `src/lib/server/email/layout.js`: logo
centrado (URL absoluta del sitio, nunca `data:`), tarjeta blanca con borde rosa, etiqueta gris,
título, detalles, un botón rosa y una línea de ayuda; abajo, por qué te llega, el contacto, la
baja (si el mail la tiene) y «Kinky Vibe · Buenos Aires». Lo editable de las plantillas va dentro
de la tarjeta.

- **`<title>`**: «etiqueta · Kinky Vibe», para los lectores de pantalla (los clientes de mail no
  lo muestran).
- **Colores en hex**, nunca `hsl()` (`MAIL_COLORS`; `layout.test.js` falla si algún mail lo
  tiene): el Outlook clásico de Windows no lo entiende. La celda del botón lleva además el atributo
  `bgcolor`, así el botón no queda blanco sobre blanco en Outlook de escritorio (ahí sale sin las
  puntas redondeadas).
- **Tema claro forzado:** las metas `color-scheme` y `supported-color-schemes` dicen `light only`
  (Gmail para celu solo respeta esa forma; con «light» invertía los colores en tema oscuro).
- **Preencabezado** (lo que la bandeja muestra al lado del asunto): los códigos, «Tus entradas»
  («Tu QR para la puerta · sáb 10 oct · 22:00 · <lugar>»), el recordatorio («Es hoy: tené a mano
  tu QR · …», distinto según cuándo sale), el cambio de fecha («Fecha nueva · …»), la oferta y el
  último aviso de la lista de espera y «Mail a compradores». Nunca el título del evento (puede ser
  sensible), datos personales, links ni códigos.
- **Texto plano de «Tus entradas»:** cada entrada como «Entrada 1 · Nombre (pronombres) · código
  …», y al final «Si tenés algún problema, respondé este mail.», el «por qué te llega» y el
  contacto, como en el HTML.

**Pie configurable:** la línea de contacto («¿Dudas? Escribinos a {{contacto}}») y la firma
(«Kinky Vibe · Buenos Aires») se cambian en Panel → Mensajes → Configuración → Pie de los mails
(`mail_footer_contact` y `mail_footer_signoff` en `ticket_settings`), con el mismo formato seguro
(negrita y links; `{{contacto}}` es la dirección de contacto con su `mailto:`). Valen para todos
los mails: los pone `deliver()` al mandar (`withMailFooter` de `layout.js`, que reemplaza solo
esas dos partes del pie) y la vista previa del editor de plantillas. Vacíos = el texto de siempre,
byte a byte (`footer.test.js`). El «por qué te llega» sigue siendo de cada plantilla. El texto plano no pasa por la plantilla. `src/lib/server/email/layout.test.js`
comprueba que cada builder la usa y que el asunto y el texto plano siguen iguales
(`mails.text.json`).

**Talleres en varias partes:** en un taller con una sola entrada, los mails de entradas,
transferencia y recordatorios llevan la lista «Las N partes del taller» con la fecha y el lugar de
cada parte ([talleres-partes.md](talleres-partes.md)); los demás mails no cambian.

**Botón y número de compra:** en «Tus entradas», los recordatorios y «Cambió la fecha», el botón
lleva a la transmisión si el evento es online y el link ya está; si no, con **una sola entrada**
lleva a esa entrada con su QR (`/entradas/t/<token>`, «Ver mi entrada»), que se abre en cualquier
navegador, y con varias a la página de la compra («Ver mis entradas»; ahí las entradas se ven solo
en el navegador donde se compró, y la página lo dice; cada entrada tiene además su link en el
mail). Todos los mails de una compra dicen «Número de compra: KV-…», la referencia corta
(`orderReference`), la misma de la página de la compra, del mail de la transferencia y del panel
(el buscador del panel la encuentra), nunca el id entero.

**Fecha con fin y huso:** en el cuerpo de los mails (entradas, recordatorios, cambio de fecha,
transferencia, «Mail a compradores», lista de espera y aviso de edición nueva de una serie) la fecha
sale con la hora de fin, si el evento la tiene, y el huso: «sábado 14 de noviembre de 2026, 22:00 a
03:00 (hora de Argentina y Uruguay)» (`formatEventWhen` de `tickets/email.js`, con
`ARGENTINA_TIME_NOTE`). Los asuntos no cambian, y la variable `{{fecha}}` de las plantillas sigue
siendo solo el inicio, porque hay textos propios escritos alrededor. Por eso el link de la
transmisión y el reembolso, que llevan la fecha dentro de su texto editable, siguen igual.

**Cómo llegar, accesibilidad y la página del evento:** «Tus entradas» y los recordatorios llevan,
abajo del lugar, el link «Ver la página del evento» y, en un evento presencial, un recuadro con
«Cómo llegar» y «Accesibilidad» del lugar vinculado. Esos dos textos salen **solo si la página del
evento se los muestra a cualquiera** (`venueNotesForMail` en `amigues/venues.js`: nivel «Nombre +
dirección», lugar visible y aprobado). En los otros niveles son textos libres que pueden nombrar el
lugar, y el sitio tampoco se los muestra a quien compró: a quien compró solo le da además el
nombre y la dirección completa ([amigues.md](amigues.md)). Vienen del CMS y van escapados. Si la
lectura falla, el mail sale sin el recuadro.

**Calendario («Agregalo a tu calendario»):** solo los mails que salen con el pago ya acreditado
llevan el calendario: «Tus entradas», los **recordatorios**, «Link de la transmisión» («Enviar el
link a todes», con el `.ics` actualizado: el link como lugar) y «Cambió la fecha» (el `.ics` con la
fecha nueva). Abajo de la fecha y el lugar (o del
link), una línea que dice que va adjunto `<slug>.ics` (un solo evento; en un recordatorio de una
parte de un taller, el de esa parte) y el link «Agregar a Google Calendar». «Tus entradas» lleva
además, en el `<head>`, el marcado schema.org `EventReservation` (JSON-LD) para Gmail. El de los
datos para transferir (la compra todavía no está pagada) no lleva nada de esto ni el link de la
transmisión. «Mail a compradores» tampoco, por ahora. Todo sale de
`src/lib/server/tickets/calendarFile.js` (`calendarEvent`: las mismas horas, el mismo lugar y la
misma descripción) y de `calendarExtras` en `email.js`:

- **El .ics** (`ticketCalendarFile`, con `buildEventIcs` de `src/lib/utils/icsFeed.js`): título,
  inicio y fin en UTC (la hora argentina bien pasada), el link a la página del evento, el estado y
  el mismo UID que los calendarios del sitio (`eventUid`), así no se duplica si la persona además
  está suscripta. `METHOD:PUBLISH` y sin `ATTENDEE`: es un evento para agregar, no una invitación
  (con `REQUEST` los clientes muestran botones de «Asistiré / No asistiré»). Va a Resend en
  `attachments` (base64) con `content_type: text/calendar; method=PUBLISH; charset=UTF-8`
  explícito. Pesa ~1 KB.
- **Versión (`SEQUENCE` y `DTSTAMP`):** un archivo con el mismo UID y un `SEQUENCE` más alto
  reemplaza al anterior en el calendario en lugar de duplicarlo. Sin columnas nuevas: el
  `SEQUENCE` son los minutos desde 1970 de la versión (`calendarSequence` en `icsFeed.js`), y la
  versión (`calendarStamp`) es la más nueva entre la compra, el último cambio del link de la
  transmisión y el último cambio de fecha del evento (`event_date_changes.version`). Tiene que ser
  la misma en cada reintento de un envío: Resend rechaza (409) una clave de idempotencia reusada
  con otro contenido, así que no puede ser «la hora del envío». Un link o una fecha nuevos dan un
  `SEQUENCE` más alto; dos mails que dicen lo mismo, el mismo. «Reenviar» desde el
  panel (sin clave) usa la hora del envío. «Enviar el link a todes» sigue sin repetirle el mail a
  nadie (`stream_link_sends`, igual que antes).
- **Lugar:** presencial, el lugar como lo dice el mail (quien compró recibe la dirección completa).
  Online con el link de la transmisión ya cargado al mandar el mail: ese link como lugar y en la
  descripción, con «Si el link cambia, te llega por mail.» (el link es el mismo para todes les que
  compraron). Online sin link todavía: «Online» y que el link llega por mail. El link de la
  transmisión va **solo** en el mail de quien compró: nunca en un calendario público ni en una
  página.
- **Google Calendar** (`googleCalendarUrl`): `calendar.google.com/calendar/render?action=TEMPLATE`
  con título, las mismas horas UTC, la página del evento (y la nota de online) y el mismo lugar.
- **Marcado para Gmail** (`eventReservationScript`): número de compra (`KV-…`), estado confirmado, solo el
  nombre de quien compró (nunca mail ni DNI) y el evento con fechas `-03:00`, la página y el lugar
  (`Place`, o `VirtualLocation` con el link de la transmisión si ya está o la página si no). El
  JSON va con `<` escapado (`\u003c`) para que nada cierre el `<script>`. **Gmail solo lo muestra a
  remitentes registrados con Google**
  ([requisitos](https://developers.google.com/workspace/gmail/markup/registering-with-google): DKIM
  o SPF alineados con el dominio del remitente, remitente fijo, cientos de mails por día a Gmail y
  pocas quejas; se pide mandando un mail con el marcado a `schema.whitelisting+sample@gmail.com` y
  completando el formulario). Hasta entonces Gmail lo ignora, salvo en un mail que una cuenta se
  manda a sí misma (así se prueba). El .ics no necesita registro.
- Un evento cancelado no lleva nada de esto, y las vistas previas y `email.golden.json` tampoco
  (sin `event.slug` el mail sale como siempre).

**El link de la transmisión es el mismo para todes** les que compraron: los mails (entradas,
«Link de la transmisión», recordatorios) y la página de la entrada lo muestran como «Link de la
transmisión: …», sin «personal, no lo compartas».

**Recordatorios:** el cron del propio Worker (`src/lib/server/scheduled.js`) le pasa cada 15
minutos `POST /api/cron/recordatorios`, con el header `x-cron-secret`, al sitio. El sitio decide qué mandar. Por
defecto: 2 días antes y el mismo día a las 9:00; un evento los apaga con `recordatorios: false`.
Un evento que empieza antes de la hora de un «el mismo día» (o justo a esa hora: a las 8 con el de
las 9:00) lo recibe **el día anterior a las 20:00** (`EVE_TIME`), con el mismo id en
`reminder_sends` (sale una sola vez por compra, aunque después el evento cambie de horario) y el
asunto «… es mañana». No sale si otro recordatorio activado ya cae en las 24 horas antes del
comienzo, y si hay dos «el mismo día», solo el primero pasa a la noche anterior. La clave de Resend
(`reminder-<orden>-<recordatorio>-<comienzo>-<cambio de fecha>-<evento o parte>`) es la misma en cada
reintento y otra si el recordatorio vuelve a salir para otra fecha u otro evento: con la misma clave y
otro texto, Resend contesta 409.

**La corrida entera respeta el «de a cuántos».** Después de la tanda y del reintento del mail de
las entradas, los avisos de series («Avisame si se repite») y de «Lo que sigo» salen con lo que
sobró (`mailBudgetLeft` en `tickets/mailQueue.js`; cada uno, además, con su tope de 50). Si Resend
cortó la tanda (cupo, tasa o 5xx), esa corrida no manda avisos: igual anotan las ediciones nuevas y
los mails quedan para la próxima.

### Reintento del mail de las entradas

El mail con las entradas sale una vez, al aprobarse la orden (en segundo plano). Si ese envío
falla (Resend caído, un timeout, el Worker que se cortó), la orden queda aprobada con
`email_sent_at` vacío y el cron de cada 15 minutos (`POST /api/cron/recordatorios`) lo reintenta:
`resendUnsentOrderEmails` en `src/lib/server/tickets/unsentOrders.js`.

- **Cuáles:** órdenes `approved`, sin `email_sent_at`, con mail, aprobadas hace más de 10 minutos
  (`EMAIL_GRACE_MS`, el mismo margen del aviso «mails sin enviar» del Inicio) y hace menos de 48 h;
  las más viejas primero, 5 por corrida. Va aparte de la tanda de mails (no usa su tope) y en su
  propio try/catch: si falla, lo demás sale igual. La respuesta del cron suma
  `unsentOrders: { sent, failed }`. Una orden sin mail (una venta en la puerta sin mail) no se
  reintenta ni sale en el aviso «mails sin enviar» del Inicio, ni cuenta en el aviso del cupo por
  el bot ni en el `no_salieron` del conector (va aparte, como `sin_mail`): no hay a quién
  mandárselo. Todos usan la misma condición, `unsentEmailSql` (`tickets/mailAddress.js`), y
  Ventas › Órdenes la muestra como «sin mail» (no «mail NO enviado»).
- **Las que nadie pidió mandar no se mandan:** en «Cargar entradas a mano» y «Vender en puerta»
  (con o sin conexión), con «Mandarle las entradas por mail» sin tildar, la orden queda con
  `orders.email_skipped_at` (migración 0099). Lo mismo si el link de puerta llegó a su tope de
  mails por hora o la venta se sincronizó con un link. No se reintenta ni cuenta como mail que no
  salió en ninguno de esos lugares: Ventas › Órdenes dice «mail no pedido» y el conector la cuenta
  en `no_pedidos`. «Reenviar mail» (o cualquier envío a mano de sus entradas) la manda y saca la
  marca, así que si ese envío falla se reintenta como los demás. Las órdenes de antes de la 0099 no
  tienen la marca.
- **Sin duplicar:** usa `sendOrderEmail` con la clave de siempre (`tickets-<orden>`). Si el primer
  intento sí había llegado a Resend (un timeout), Resend no lo manda de nuevo. Ojo: Resend guarda
  las claves 24 h.
- **Lo cortado a propósito no se reintenta:** una orden gratis a una dirección con «No fui yo» (o un
  preview sin `EMAIL_ALLOWLIST`, o dev sin clave) vuelve `simulated`; se marca `email_sent_at`, como
  los envíos en tandas marcan 'sent' lo simulado, y no se vuelve a tomar. Las órdenes gratis pasan
  además por el tope de mails a una dirección sin confirmar (5 por día): el reintento no lo saltea.
- **Una dirección que falla siempre** (Resend la rechaza) se intenta como mucho 3 veces por día
  (`rate_limits`, la clave lleva el id de la orden, ventana del día UTC). Cada corrida lee como
  mucho 20 candidatas (4 por mail) y la consulta ya deja afuera las que gastaron sus 3 intentos del
  día, así que esas no ocupan lugar ni frenan a las más nuevas; vuelven a probar al día UTC
  siguiente. Después de 48 h queda en «mails sin enviar» del Inicio para «Reenviar» a mano.
- **Si Resend dice «ahora no»** (cupo terminado, demasiados por segundo o un 5xx), ese intento no
  cuenta para los 3 del día y la corrida se corta (ver abajo).

**El mail con los datos para transferir** no tiene columna de «enviado» (no lo toma el cron), así
que se reintenta en el momento (auditoría de confiabilidad, O29): si falla (un 5xx, un timeout, la
base que no contesta), `sendTransferEmail` espera 2 segundos y lo vuelve a mandar una vez, con la
misma clave de idempotencia (`transfer-<orden>`: si el primero sí salió, Resend no lo duplica).
Con el cupo terminado no reintenta. Si no sale, queda `[tickets] el mail de transferencia … no
salió` en el log; el tope de mails a una dirección también anota el id de la orden.

### Reintento de los avisos de series

El aviso de edición nueva («Avisame si se repite», `src/lib/server/series/notify.js`) sale del
mismo cron, hasta 50 por corrida. Si el mail falla, la fila de `series_notifications` se suelta y
se reintenta en la corrida siguiente, como mucho 3 veces por día por suscripción y edición
(`rate_limits`, la clave lleva el id de la suscripción y el slug). Los que ya gastaron los 3 del
día no entran en la tanda, así que una dirección que falla siempre no frena a las de atrás; al otro
día se vuelven a intentar, hasta que la edición deja de ser próxima.
Si Resend dice «ahora no» (ver abajo), la fila se suelta y el intento no cuenta: una caída corta de
Resend no gasta los 3 del día ni manda los avisos a la ventana siguiente.

### Cupo de Resend y errores pasajeros

Resend contesta 429 cuando se terminó el cupo diario o mensual del plan (`daily_quota_exceeded`,
`monthly_quota_exceeded`) o cuando van demasiados mails por segundo (`rate_limit_exceeded`), y 5xx
cuando está caído. Ninguno de esos dice nada del mail en sí, así que no gastan intentos
(`resendBackoff` en `src/lib/server/tickets/email.js`):

- **Reintento corto:** un 429 por tasa se reintenta una sola vez ahí mismo, esperando lo que diga
  `retry-after` (como mucho 2 s). El cupo y el 5xx no: los toma la próxima corrida.
- **Tandas** (recordatorios, link de la transmisión, cambio de fecha, lista de espera; `sendBatch`
  en `sendState.js`): el envío vuelve a la cola como `retry` sin sumar el intento (`deferSend`).
  Con el cupo o la tasa la tanda se corta en ese mail, y la corrida del cron no sigue con las otras
  partes (la respuesta lleva `stopped`); con dos 5xx en la misma tanda, también. Para que un 429
  que no se va nunca no quede dando vueltas, cada envío puede volver así a la cola como mucho 48
  veces por día (`rate_limits`, unas 12 horas de corridas): después cuenta como un intento más.
- **El mail de las entradas** (reintento del cron, `unsentOrders.js`): lo mismo, el intento no
  cuenta y la corrida se corta. La ventana de 48 h pone el techo.
- **Los avisos de series** (`series/notify.js`, con `seriesSender(…, { backoff: true })`): lo mismo,
  el intento no cuenta, la fila se suelta y la tanda de series se corta (`deferred` y `stopped` en
  la respuesta). El techo es que la edición deje de ser próxima.
- **«Mail a compradores»:** la tanda se corta con el cupo o la tasa y el panel dice «Resend frenó el
  envío…»; «Reintentar» sigue más tarde sin repetir a nadie.
- **Aviso:** con el cupo terminado, `deliver()` lo anota (`resendQuota.js`, una fila
  `resend_quota` en `ticket_settings`, sin direcciones) y el Inicio muestra en «Para revisar» «Se
  terminó el cupo diario (o mensual) de mails de Resend» durante un día, con un link al uso en el
  panel de Resend. Si aparece seguido, hay que mirar el plan de Resend.

### Pausa de emergencia de los mails

`MAILS_PAUSED` (variable del Worker, en el panel de Cloudflare; vacía = apagada) frena de golpe los
mails **en tanda**: la tanda del cron (recordatorios, «Enviar el link a todes», «Avisar a les
compradores» y la lista de espera; `runMailQueue` devuelve `{ paused: true }`; sus botones dejan el
envío pedido), los links de los formularios (el botón «Mandar el link» queda pedido; «Mandar ahora»
contesta 503), los avisos de series
y de «Lo que sigo» (el cron no los corre), «Mail a compradores» (el botón contesta 503 y no empieza
ni sigue el envío) y los mails de la lista de espera (`sendWaitlistMails` no manda nada). Nada gasta
intentos ni se marca como fallido: queda pendiente y sale cuando se saca la variable (salvo lo que
vence antes: un recordatorio de un evento que ya empezó, el «día antes» de «Lo que sigo»). Cada cosa
que no sale deja una línea `[pausa] MAILS_PAUSED: …` en los logs.

**No** frena los mails de cada compra: entradas (y su reintento del cron), datos para transferir,
reembolso, códigos para ingresar, confirmaciones, «Tu link» del Fondo ni «Mandarme una prueba».
La pausa no está en `deliver()` a propósito (lo controla `src/lib/server/emergencia.test.js`).
Cómo prenderla, apagarla y qué pasa con lo pendiente:
[interruptores.md](interruptores.md#pausas-de-emergencia).

### Códigos copiables

Pedido de gorrite (11/10/2026): que Gmail y el celu reconozcan el código de los mails de
«Código para entrar» y «Tu código para confirmar» (`src/lib/server/cuentas/email.js`), así se
copia o se completa solo. Gmail para Android e iOS muestra un botón «Copiar código» abajo del
asunto (desde septiembre de 2026; en la web todavía no) y, desde iOS 17 y macOS Sonoma, Safari
ofrece el código que llegó a Mail de Apple en el campo del código.

**Nadie publicó cómo los detectan.** Ni Google ni Apple tienen marcado oficial para códigos en
mails: el marcado de Gmail (schema.org) no tiene nada para códigos, y la documentación de Apple
sobre códigos de un solo uso habla solo de SMS. Hay dos borradores de la IETF con un encabezado
para el código (`One-Time-Code`, de Apple, de 2023 y vencido; `OTP-Token`, de Google, de
septiembre de 2026), pero ninguno dice que un cliente de mail lo use, así que por ahora no los
mandamos. Lo que sigue sale de lo que se observa y de las reglas publicadas para SMS:

- **6 cifras, sin letras ni separadores.** El formato de nuestros códigos ya es el más fácil de
  reconocer (Android, para SMS, busca de 4 a 10 caracteres con al menos una cifra).
- **«código» en el asunto, sin el código**: «Tu código para entrar a Kinky Vibe» y «Tu código
  para confirmar en Kinky Vibe». El código no va en el asunto porque se ve en las notificaciones
  del celu. Se probó ponerlo al principio («482913 es tu código…»): en dos pruebas de gorrite con
  mails reales en Gmail para celu (11/10/2026), no apareció «Copiar código» ni con el código en el
  asunto ni sin él, así que volvió a salir. Igual, los logs de producción y de los previews tapan
  los números de 6 cifras o más del asunto (`subjectForLog` en `emailGuard.js`), por si alguna vez
  vuelve.
- **Un preencabezado en castellano y sin números** (lo que se lee en la lista de mails, oculto en
  el mail abierto; `preheader` de `mailLayout`).
- **El código es lo primero del mail**, solo en su renglón y justo después de una frase con
  «código» («Tu código para entrar a Kinky Vibe es:»), igual en el HTML (en su recuadro, en
  monoespaciada) y en el texto plano. Va una sola vez y no hay otro número suelto cerca.
- **El remitente es del mismo dominio que el sitio** (`kinkyvibe.ar`): Mail de Apple parece no
  ofrecer códigos de un dominio distinto.
- Los campos donde se escribe tienen `autocomplete="one-time-code"` e `inputmode="numeric"`.

Los demás códigos no se arman así, a propósito: el de cada entrada se dicta en la puerta (y un
mail puede tener varios), el de descuento ya está aplicado y la referencia de una transferencia
no es un código para escribir en el sitio. Un botón «Copiar código» ahí confundiría.

`email.test.js` comprueba todo esto, y `mails.text.json` el asunto y el texto plano exactos.

**«Parece que este mensaje está en inglés».** En la misma prueba, Gmail ofreció traducir el mail
de código, que está en castellano. Google no dice cómo decide el idioma. Lo que vimos: el mail ya
tenía `<html lang="es">` y ningún texto en inglés salvo «Kinky Vibe» (logo, asunto, cuerpo, firma
y el nombre del remitente), y es muy corto. Por eso ahora todos los mails salen con el encabezado
`Content-Language: es` (`MAIL_HEADERS` en `tickets/email.js`, que Resend manda tal cual), y los de
código con un preencabezado en castellano. En la segunda prueba Gmail siguió ofreciendo traducir:
no alcanzó. Quedan igual, porque dicen la verdad sobre el mail y no molestan; la causa sigue sin
saberse.

**Un hilo por código.** Los mails de código tienen siempre el mismo asunto y Gmail los juntaba en
una conversación: el nuevo quedaba plegado debajo de uno vencido. Cada uno lleva ahora su propio
`X-Entity-Ref-ID` (un UUID al azar, en `cuentas/index.js`), que es lo que recomienda Resend para
que no se agrupen. El código no va en el asunto, para no mostrarlo en las notificaciones.

Fuentes: [9to5Google](https://9to5google.com/2026/09/19/gmail-copy-code/) (botón de Gmail),
[foro de desarrolladores de Apple](https://developer.apple.com/forums/thread/738690) (códigos en
Mail, dominio), [Google, SMS User Consent](https://developers.google.com/identity/sms-retriever/user-consent/request)
(formato de SMS), [borrador `One-Time-Code`](https://www.ietf.org/archive/id/draft-wells-origin-bound-one-time-codes-00.html),
[borrador `OTP-Token`](https://www.ietf.org/archive/id/draft-goto-otp-token-01.html) y
[acciones de Gmail](https://developers.google.com/workspace/gmail/markup/actions/declaring-actions).

### No fui yo

Varios formularios públicos le mandan un mail a la dirección que escribe quien los llena, sin
confirmarla antes: entradas gratis, reservas por transferencia, el de confirmar de la lista de
espera y el de confirmar «Avisame si se repite». Quien lo recibe tiene que poder decir «no fui yo».
Todo en `src/lib/server/email/suppressions.js`; la tabla es `email_suppressions` (migración
`0060_email_suppressions.sql`).

- **El link:** esos cuatro mails llevan en el pie (después de la baja, antes de la firma) «¿No
  pediste vos estas entradas? / ¿No reservaste vos? / ¿No te anotaste vos? Alguien escribió tu mail
  por error. Tocá acá y no te mandamos más mails de Kinky Vibe a esta dirección.» (`mailOptOut` de
  `layout.js`; en el texto plano, con la dirección). Lo pone el código: no se edita en las
  plantillas. Las entradas gratis llevan la línea en «Tus entradas» solo si la orden es `gratis`.
- **La dirección del link:** `/mails/no-fui-yo/<hash>.<firma>`. El hash es `emailHash` de las
  cuentas (el mismo de los límites; nunca el mail) y la firma, de `signedLinks.js` con la clave
  `mail_opt_out_key` (se crea sola en `ticket_settings`). Un link tocado no sirve.
- **La página:** GET solo muestra el botón «No quiero más mails» (`MailLinkCard`, con
  `Referrer-Policy: same-origin`, como los otros links de mails) y el POST anota el hash. Dos veces
  es lo mismo que una. Las visitas no se cuentan en las analíticas.
- **Qué deja de salir** (`deliver()` con `optOut`): todo mail que no es de una compra pagada. Los
  de una orden gratis o de una reserva sin pagar (entradas, datos para transferir, recordatorios,
  link de la transmisión, cambio de fecha, «Mail a compradores» si la persona no tiene ninguna orden
  paga en el evento), todos los de la lista de espera, los de series y los de «Lo que sigo». Un mail
  cortado vuelve como `simulated` (no se reintenta) y se loguea sin la dirección; si no se puede
  leer la tabla, no sale (`failed`, se reintenta). La orden o la anotación se crean igual: las
  entradas gratis quedan aprobadas.
- **Qué sale siempre:** los de una compra pagada (entradas, recordatorios, reembolsos y demás de
  una orden que no es `gratis`, `isFreeOrder`), los códigos para entrar a Mi rincón, el mail del
  Fondo y las pruebas de las plantillas.
- **Tope por dirección sin confirmar** (`UNCONFIRMED_MAIL_CAP`, 5 por día): suma los cuatro
  formularios para una misma dirección (`rate_limits`, clave con el hash), además de los límites de
  cada uno. No cuenta si la dirección es la de la cuenta con sesión. Si la base falla, no sale.
- **Entradas gratis, una por mail y evento**, salvo con la cuenta de ese mail (ver
  [tickets.md](tickets.md)). El «por qué te llega» de los mails de una orden gratis dice «Te llega
  porque se pidieron entradas gratis con este mail en kinkyvibe.ar.» (`WHY_FREE`), no «porque
  compraste».
- **Parte 2: Mi rincón pregunta** (decisión
  [0048](decisiones/0048-entradas-gratis-sin-sesion-se-preguntan.md)). Una orden gratis hecha sin
  la sesión de la cuenta de ese mail no aparece en Mi rincón, en «Mis entradas» del bot ni en el
  calendario personal hasta que la persona la confirma: Mi rincón la muestra aparte, en «¿Son
  tuyas?», con «Sí, son mías» y «No es mía» (la esconde para esa cuenta). Las pagas se ven siempre,
  igual que las gratis que cargan les admins (puerta, carga a mano) y las de antes de la migración.
  Detalle en [cuentas.md](cuentas.md) (migración 0061, `free_order_choices`).

### Baja en un clic

Los mails de **«Lo que sigo»** y los de **avisos de series** («Hay nueva edición de…») llevan las
cabeceras de RFC 8058: `List-Unsubscribe: <link>` con el mismo link firmado del pie
(`/avisos/sigo/<cuenta>.<firma>` o `/avisos/baja/<id>.<firma>`) y
`List-Unsubscribe-Post: List-Unsubscribe=One-Click`. Gmail, Apple Mail y los demás muestran
«Anular suscripción» y, al tocarlo, su servidor manda un POST a ese link. Todo en
`src/lib/server/email/oneClick.js`. Van en `message.headers`, el mismo mecanismo que
`Auto-Submitted` (`autoSubmitted` suma la suya sin pisarlas) y que `sendWithResend` manda encima de
`MAIL_HEADERS`.

- **Nunca** en entradas, transferencias, reembolsos, recordatorios de una compra, códigos para
  entrar ni confirmaciones: son mails de algo que la persona pidió y no tienen «baja».
- **Lista de espera: todavía no.** Ahí la baja es salir de la fila; en la oferta, un «Anular
  suscripción» sin querer le haría perder el lugar guardado. Los avisos de después (se venció, se
  cerró) ya no tienen de qué darse de baja. El Worker tampoco deja pasar el POST sin `Origin` de
  `/lista-de-espera/salir/<token>`: salir es destructivo y ningún mail manda esa cabecera.
- **El POST sin `Origin`:** SvelteKit rechaza con 403 un POST de formulario que no trae el
  `Origin` del sitio (CSRF), y el servidor de correo no lo manda. El Worker (`worker/index.js`,
  `allowOneClickPost`) le pone el `Origin` del sitio **solo** a un POST **sin** `Origin` a esas dos
  páginas, con el token en un solo segmento y sin query. Un navegador siempre manda `Origin` en un
  POST desde otro sitio, así que eso se sigue rechazando igual. Es seguro porque esas acciones no
  usan la sesión ni las cookies (lo que autoriza es la firma HMAC del token, que un link tocado no
  pasa), son idempotentes y contestan 200 sin redirigir. El GET de esos links sigue mostrando solo
  el botón: los antivirus del correo no dan de baja a nadie.
- Las cabeceras salen solo con un link `https://` (en dev, sin cabeceras) y nunca con `mailto:`.
- **Para probar en un preview:**
  `curl -i -X POST -H 'content-type: application/x-www-form-urlencoded' --data 'List-Unsubscribe=One-Click' https://<preview>/avisos/sigo/<token>`
  tiene que dar 200 (antes daba 403). En un mail de «Lo que sigo» que llegue a une misme, «Mostrar
  original» en Gmail tiene que mostrar las dos cabeceras.

### Rebotes y quejas

«Mail enviado» quiere decir que Resend lo aceptó, no que llegó. Para enterarse de lo que no llega,
Resend avisa por un webhook firmado: `POST /api/resend/webhook`
(`src/routes/api/resend/webhook/+server.js` y `src/lib/server/email/resendWebhook.js`; migración
`0064_mail_rebotes.sql`).

- **El id de Resend:** el mail de las entradas guarda en la orden el id que devuelve Resend
  (`orders.email_id`, el del último envío; «Reenviar» lo cambia). Con ese id se busca el mail en
  Resend → Emails (Resend lo guarda 30 días) y el webhook encuentra la orden.
- **El tipo de mail:** cada envío lleva el tag de Resend `tipo` (`entradas`, `transmision`,
  `cambio-fecha`, `transferencia`, `reembolso`, `recordatorio`, `mail-compradores`, `prueba`,
  `codigo`, `perfil-invitacion`, `serie`, `sigo`, `lista-espera`, `fondo`; el `kind` de
  `deliver()` en `src/lib/server/tickets/index.js`). En Resend → Emails se filtra por tag, así un
  rebote de «Tus entradas» no se confunde con uno de «Lo que sigo», y el tag viene en los avisos
  del webhook. No cambia nada del mail que recibe la persona.
- **Dominios que no reciben correo:** antes de mandar el mail de las entradas, se consulta el MX
  del dominio por DNS sobre HTTPS (la API JSON de 1.1.1.1, `src/lib/server/email/mx.js`, con el
  resultado un día en la caché de Cloudflare, con una clave que no deja ver el dominio). Si es seguro que no recibe (el dominio no existe,
  como `gmail.con`, o publica el MX nulo `0 .`), el mail no se le pide a Resend (rebotaría seguro y
  el rebote pesa sobre la cuenta) y la orden queda marcada como «el mail rebotó», igual que con el
  webhook, con su fila en «Para revisar». Ante cualquier duda (error de red, tiempo agotado,
  dominio sin MX pero con dirección) el mail sale. Quien compra no ve nada distinto: el arreglo es
  «Corregir el mail…» (si la dirección nueva tampoco recibe, el panel lo dice). El reintento del
  cron no la vuelve a tomar. Sin `RESEND_API_KEY` (dev, E2E) no se consulta.
- **Qué hace con cada aviso:** un rebote permanente (`email.bounced` con `bounce.type`
  `Permanent`) o una queja (`email.complained`, alguien lo marcó como spam) anotan la dirección en
  `email_suppressions`, la misma tabla de [«No fui yo»](#no-fui-yo) (por hash, nunca el mail): no le
  sale más ningún mail que no sea de una compra pagada. Si el mail era el de las entradas de una
  orden, la orden queda con `email_problem`. `email.suppressed` (Resend no lo mandó porque la
  dirección ya estaba bloqueada allá) solo marca la orden. Los rebotes temporales (casilla llena) y
  los demás avisos no hacen nada.
- **En el panel:** en Órdenes, la orden dice «el mail rebotó», «marcó el mail como spam» o «el
  mail rebotó (dirección bloqueada en Resend)» en vez de «mail enviado», y en «Para revisar» del
  Inicio aparece «Rebotó el mail de <nombre>» (o «<nombre> marcó como spam el mail de las
  entradas») durante 14 días, con «Ver orden». «Reenviar» limpia la marca; si vuelve a rebotar,
  Resend avisa de nuevo. Reenviar a una dirección que rebota no sirve: hay que conseguir la
  dirección bien escrita y cargarla con «Corregir el mail…», que también limpia la marca (y el id
  de Resend de la dirección vieja).
- **Seguridad:** la firma es la de Svix (HMAC-SHA256 de `<svix-id>.<svix-timestamp>.<cuerpo>` con
  el secreto `whsec_…`), comparada en tiempo constante; un aviso con la marca de tiempo a más de
  5 minutos del reloj se rechaza (401), y el mismo `svix-id` se procesa una sola vez
  (`resend_webhook_events`, se borra a los 7 días). Cuerpos de más de 64 KB: 413. Recién con la
  firma buena se lee el JSON. Nunca se loguea ni se guarda una dirección.
- **Sin `RESEND_WEBHOOK_SECRET` no hace nada** (503). Hasta que gorrite lo configure, los rebotes
  se ven solo en Resend → Emails (filtro Bounced).
- **Para configurarlo (gorrite, en el panel):** en Resend → Webhooks → Add endpoint, la dirección
  `https://kinkyvibe.ar/api/resend/webhook` (solo producción) con los eventos `email.bounced`,
  `email.complained` y `email.suppressed`. Copiar el «Signing secret» que muestra y cargarlo con
  `npx wrangler secret put RESEND_WEBHOOK_SECRET` (pegado, nunca tipeado). Para probar: el botón de
  evento de prueba de esa pantalla tiene que dar 200.
- **Si se saca una dirección de Resend → Suppressions** porque la persona confirmó que es suya,
  también hay que borrar su fila de `email_suppressions` (por hash), o los mails que no son de una
  compra pagada siguen sin salirle.

### Mail del Fondo (tu link)

fondo.kinkyvibe.ar («¿Ya sos Mecenas?», `/mi-link`) no tiene clave de Resend: le pide a este sitio
que mande el mail con el link de cada suscripción de une mecenas para elegir cómo aparece en el
Fondo (issue #265). Es un pedido de servidor a servidor, no un relay genérico: quien llama elige
solo la dirección y los links; el asunto, los textos y el remitente están fijos en el código.

- **Endpoint:** `POST /api/fondo/mi-link` (`src/routes/api/fondo/mi-link/+server.js`; la lógica en
  `src/lib/server/fondo/miLink.js`, el mail en `src/lib/server/fondo/email.js`).
- **Secreto:** header `x-fondo-secret` = `FONDO_MAIL_SECRET`, comparado en tiempo constante (sobre
  los SHA-256). Es un Secret del Worker `kinkyvibe` con el mismo valor que en el Worker del Fondo;
  se genera con un comando, nunca se escribe a mano ni va a `wrangler.toml`. Sin él (o con menos de
  16 caracteres) el endpoint contesta 401 siempre. El secreto se revisa antes de leer el body.
- **Body:** JSON (`content-type: application/json`), 4 KB como mucho, exactamente
  `{ "to": "<mail>", "links": [{ "tier": "Casual", "url": "https://fondo.kinkyvibe.ar/gracias?preapproval_id=<hex>" }] }`:
  - `to`: un mail válido (`normalizeEmail` de cuentas: hasta 254 caracteres, se pasa a minúsculas);
  - `links`: de 1 a 5;
  - `tier`: Visitante, Casual, Regular, Sugar, Estrella, Leyenda o Super, tal cual;
  - `url`: exactamente `https://fondo.kinkyvibe.ar/gracias?preapproval_id=` + hexadecimal (sin
    otros parámetros), 200 caracteres como mucho;
  - cualquier otra clave, arriba o en un link, es un 400.
- **El mail:** remitente `Fondo KinkyVibe <fondo@kinkyvibe.ar>` (no el de entradas de Ajustes;
  `deliver()` acepta un `from` fijo solo para esto; la dirección de respuesta y el pie siguen siendo
  los de Ajustes), asunto «Tu link para elegir cómo aparecés en el Fondo Kinky Vibe», un botón
  «Mecenas <nivel>: elegir cómo aparezco» por link y el aviso «No compartas este mail…». Es el único
  mail con más de un botón (uno por suscripción). Sale por `deliver()`, así que en un preview solo
  llega a `EMAIL_ALLOWLIST`.
- **Respuestas** (sin detalles, a lo sumo un código corto): `204` si salió (o se simuló o desvió en
  un preview), `400` si el pedido no es válido, `401` sin el secreto correcto, `429` (con
  `Retry-After`) si se pasó el tope, `502` si Resend o `deliver()` fallaron y `503` si no hay base
  para contar el tope.
- **Tope:** 30 mails por hora para todo el sitio (`rate_limits` de D1, clave `fondo:mi-link:global`),
  contados solo después de validar. Es grueso a propósito: el límite por mail y por IP lo hace el
  Fondo de su lado.
- **Logs:** nunca la dirección ni los links; solo el resultado y cuántos links.
- **El mismo secreto** autentica `GET /api/fondo/propinas-total`, el total de propinas al Fondo de
  un «mes Fondo» que pide fondo.kinkyvibe.ar para su porcentaje (ver
  [propinas.md](propinas.md#total-para-el-fondo-get-apifondopropinas-total)).

### Mails de la lista de espera

En construcción (interruptor `lista_espera`; [tickets.md](tickets.md#lista-de-espera-en-construcción)).
Los seis usan la plantilla común y tienen su plantilla editable (`waitlist_*`, general y por
evento, como los de entradas); en Mensajes → Plantillas y en la pestaña Mails de cada evento
aparecen con la etiqueta «prueba» mientras el interruptor está apagado.

- **Sin nombre:** la lista guarda solo el mail. Variables: `evento`, `fecha`, `tipo` (vacío si la
  lista es de todo el evento) y, en la oferta y el último aviso, `vence` (hasta cuándo se guarda el
  lugar; vacío si se le avisó a toda la lista).
- **Lo fijo** (lo pone el código): el evento con su fecha (y el tipo), el recuadro con hasta cuándo
  se guarda el lugar (o «Le avisamos a toda la lista a la vez: se lo queda quien compre primero»,
  o por qué cerró la lista), el botón con su link y, en el pie, **el link para salir de la lista**
  (en todos; en el de confirmar dice «Borrar el pedido ahora»).
- **Sin plantilla guardada** sale el texto de partida de cada plantilla (sus `defaults`, byte a byte
  la golden de `email.golden.json`, casos `waitlistEmailCases` de `email.fixtures.js`).
- **Envío:** el de confirmar sale en el momento por `deliver()` (`waitlistSender`, sin clave de
  idempotencia, como «Avisame si se repite»). Los otros cuatro los manda el cron con
  `sendWaitlistEntryMail` (`waitlistMail.js`): una fila de `waitlist_sends` por anotación, mail y
  ronda, con los estados de los envíos en tandas (`sendState.js`, que ahora también sirve para
  filas por anotación), y la clave de Resend `waitlist-<mail>-<anotación>-<ronda>`
  (`waitlist-closed-<anotación>` para el cierre).
- **Quién los dispara** (el motor, `sendWaitlistMails` en `waitlistEngine.js`): no hay cola aparte,
  lo que falta sale del estado de cada anotación y de `waitlist_sends`. La oferta, a cada oferta
  vigente sin su mail; el último aviso, con 3 h por delante de una reserva de 12 h o más y la oferta
  ya mandada; «se venció», si venció la reserva con la oferta ya mandada; «se terminó tu lugar»
  (`waitlist_ended`, mismo envío `expired` y mismo «Volver a anotarme»), si une admin terminó la
  reserva con «Mandarle un mail» marcada y la oferta ya había salido (el pedido es la fila de
  `waitlist_sends`, `queueEndedMail`); «se cerró la lista», al
  cerrar (cerca del comienzo, fin de la venta, «Cerrar la lista» en el panel) o si se cancela el
  evento. Los dos últimos, solo si pasó hace menos de 48 h. En el cron van **primero** en la tanda
  (`runMailQueueWith`, `sendWaitlist`) y comparten el «de a cuántos»; las acciones del panel y los
  empujones mandan los de ese evento en el momento.
- **Sin mail:** «Terminar la reserva y pasar a la siguiente» con la casilla destildada (o con la
  lista apagada), «Sacar de la lista» (panel), salir
  con el link, y un tipo de entrada que ya no existe ([decisión 0040](decisiones/0040-lista-de-espera.md)).
- **Si no sale** después de 3 intentos: una fila en «Para revisar» que lleva a Ventas › Lista de espera
  del evento, con «Volver a probar».
- **Links:** confirmar `/lista-de-espera/confirmar/<token>` (48 h); salir
  `/lista-de-espera/salir/<id>.<firma>` y volver `/lista-de-espera/volver/<id>.<firma>`, firmados con
  `waitlist_leave_key` (se crea sola en `ticket_settings`), cada uno con su propio mensaje; la oferta
  `/calendario/<slug>/entradas?lista=<token>`. GET solo muestra el botón y el POST hace el cambio
  (`MailLinkCard`), así los antivirus del correo no confirman ni sacan a nadie.
- **Las páginas de los links de los mails** (`MailLinkCard`: avisos de series, «Lo que sigo», lista
  de espera) van con `Referrer-Policy: same-origin`, nunca `no-referrer`: con no-referrer el
  navegador manda el POST de un formulario común con `Origin: null` y SvelteKit lo rechaza
  («Cross-site POST form submissions are forbidden»; gorrite, 12/10). Afuera no se manda nada
  igual. Lo controla `src/routes/referrer-forms.test.js` para todo el sitio. Las de confirmar
  (`auto`) mandan el formulario solas una vez al abrirse en un navegador (los antivirus casi nunca
  corren JavaScript; el GET nunca cambia nada y el botón queda por si no hay JavaScript); salir,
  darse de baja y volver a anotarse siguen pidiendo el botón.
- **Logs:** nunca el mail; solo el id de la anotación.

**Mail a compradores:** se manda en tandas (un Worker tiene un límite de pedidos a otros servicios
por pedido); la página pide tandas y muestra el progreso.

**Cambió la fecha («Avisar a les compradores»)** (`src/lib/server/tickets/dateChange.js`,
migración `0048_avisar_cambio_fecha.sql`):

- **Detectar el cambio.** Al guardar un evento en Editar (`editar/+page.server.js`), si el inicio o
  el fin cambiaron (se comparan instantes, con `eventEnd`), se anota en `event_date_changes`: una
  fila por evento con la fecha de antes, la nueva, cuándo y quién. No manda nada. Si el cambio
  anterior todavía no se avisó a nadie, «antes» sigue siendo la fecha original (dos cambios
  seguidos avisan «de la original a la última»), y volver a la original sin avisar borra el cambio.
- **Ofrecerlo.** Si hay compras aprobadas (con mail) de antes del cambio, arriba de todas las
  pestañas de la ficha aparece «Cambiaste la fecha. ¿Avisamos a las N personas que compraron?»
  con **Avisar a les compradores** y **No hace falta** (deja de mostrarse). No aparece con el
  evento cancelado o ya terminado. En **Mails → Mandar un aviso** está siempre la tarjeta **Avisar el
  cambio de fecha**, para usarla más tarde. El botón pide confirmación.
- **A quiénes.** Cada orden aprobada, con mail, de antes del cambio (las que compraron después ya
  recibieron la fecha nueva en sus entradas; una que se pasó desde otro evento cuenta desde que se
  pasó). Reembolsadas, canceladas y sin pagar no. Una vez por
  orden y versión (`date_change_sends`, con los estados de los envíos en tandas): tocar dos veces
  no manda dos veces, y un cambio nuevo se puede volver a avisar. Clave de Resend
  `datechange-<orden>-<versión>`.
- **En tandas.** El botón manda la primera («Mails por tanda») y deja el envío pedido
  (`send_requested_at`); el cron sigue con el resto después de los recordatorios y los links
  (`mailQueue.js`). Queda en Actividad (`event.date_change.send`, solo cuántos: nunca mails).
- **Los recordatorios, de nuevo** (auditoría de plata, D13): guardar con otro **inicio** (no solo
  otro fin) vuelve a dejar pendientes los recordatorios que ya salieron para la fecha de antes y que
  en la fecha nueva todavía no tocan (`reopenRemindersForNewStart` en `reminders.js`: borra esas
  filas `sent` de `reminder_sends`; en una parte de un taller, las de esa parte), así salen otra
  vez para la fecha nueva. Uno cuya hora nueva ya pasó no se toca, así no sale de nuevo enseguida
  (correr el evento una hora después del «faltan 2 días» no lo repite). No depende del botón
  «Avisar»: es automático al guardar. Un caso queda: si el evento se posterga y se vuelve a la
  fecha de antes antes de que salga el nuevo, el recordatorio sale otra vez (con la fecha buena).
- **El mail.** Asunto «Cambió la fecha: <evento>», la fecha nueva en un recuadro (hora argentina,
  con el fin: «sábado 21 de noviembre de 2026, 21:00 a 02:00») con el lugar, «Antes era: …», el
  `.ics` y el link «Agregar a Google Calendar» con el mismo UID y la **versión del cambio**: el
  minuto siguiente al guardado, así el `SEQUENCE` es más alto que el de cualquier mail anterior y
  el calendario reemplaza la entrada vieja. En un evento online, el link de la transmisión (recuadro
  y botón) si ya está, como en los demás mails. Plantilla `date_change` (variables: `nombre`,
  `evento`, `fecha`, `fecha_anterior`, `lugar`, `entradas`). El texto por defecto dice que lo comprado sigue valiendo y, debajo del botón, que si con la fecha nueva no puede, responda el mail y le devolvemos lo que pagó (como la política de devoluciones).

### Alguien dice que no le llegó la entrada

Es la única guía para este caso: seguí los pasos en orden.

1. **¿Salió?** En la ficha del evento → Órdenes, buscá la orden (por nombre, mail o el
   número de compra `KV-…`) y fijate si el mail figura como enviado. Si dice «el mail rebotó» (o
   «marcó el mail como spam»), Resend ya avisó qué pasó ([Rebotes y quejas](#rebotes-y-quejas)):
   seguí en el paso 4 o el 5. Si no salió y la orden tiene menos de 48 h, el cron la reintenta sola
   cada 15 minutos ([Reintento del mail de las entradas](#reintento-del-mail-de-las-entradas)).
2. **Spam y Promociones.** Pedile que busque en Spam y en Promociones (en Gmail, también en
   «Todos»), por «Tus entradas para» o por el nombre del evento.
3. **Qué dice Resend.** En Resend → Emails, buscá la dirección y mirá el estado del último mail:
   - `delivered`: el servidor de la persona lo aceptó. Si no lo ve, está en spam, en otra
     carpeta o en un filtro suyo.
   - `delivery_delayed`: el servidor de destino lo está demorando; Resend sigue intentando.
     Esperá un rato antes de reenviar.
   - `bounced`: rebotó. Casi siempre la dirección está mal escrita o no existe (paso 5).
   - `complained`: la persona (o su proveedor) lo marcó como spam. Desde ahí la dirección queda
     suprimida (paso 4).
   - `suppressed`: Resend no lo mandó porque la dirección está en la lista de supresión (paso 4).
4. **Si está suprimida** y la persona confirma que la dirección es suya y está bien escrita, sacala
   en Resend → Suppressions y recién ahí usá «Reenviar». Leé antes
   [La lista de supresión](#la-lista-de-supresión).
5. **Si rebotó por un error de tipeo** (`gmial.com`, `hotmail.con`…), reenviar a la misma
   dirección no sirve: en Órdenes usá «Corregir el mail…» con la dirección bien escrita, que
   cambia el mail de la orden y le manda las entradas ahí
   ([Tareas comunes](#tareas-comunes)). Si no llega a tiempo: en la puerta,
   buscá la orden por nombre («Buscar persona» en el control de ingreso) y dejala pasar con su
   nombre y su número de compra, sin QR.
6. **Reenviar.** «Reenviar» (en Órdenes o en «Para revisar») le pide a Resend que mande las
   entradas de nuevo, sin clave de idempotencia: sale aunque ya hubiera salido. Que Resend lo
   acepte no quiere decir que llegue: si la dirección está suprimida, no llega (paso 4).

Una orden gratis a una dirección que tocó «No fui yo» no sale nunca, tampoco con «Reenviar»
([No fui yo](#no-fui-yo)). Quien compró también ve sus entradas en la página de la compra
(`/entradas/<orden>/estado`), pero solo desde el navegador en que compró; con una sola entrada, el
botón del mail lleva directo a la entrada.

**Quién puede mirar Resend.** El panel de Resend lo ve quien tenga acceso a la cuenta de Resend del
sitio (hoy, quien administra el sitio). Si no lo tenés, pedíselo a gorrite; mientras tanto, los
pasos 1, 2 y 5 se hacen solo desde el panel del sitio.

### La lista de supresión

Resend guarda una lista de direcciones a las que no manda más: las que rebotaron de forma
permanente y las que marcaron un mail como spam. Hay que saber tres cosas:

- **Vale para todos los mails del sitio**, porque todos salen de la misma cuenta y el mismo
  dominio: una queja por un aviso de «Lo que sigo» o por una serie puede bloquear también las
  entradas de esa persona. Por eso los avisos salen de otra dirección (`avisos@`, ver
  [Remitentes](#remitentes)): los proveedores de correo miran la reputación de cada remitente, y
  una queja a un aviso no le pega a `entradas@`. La lista de Resend igual es una sola.
- **Sacar una dirección no arregla la causa.** Si la sacás de Resend → Suppressions y la dirección
  sigue rebotando o la persona vuelve a marcar spam, vuelve a quedar suprimida. Sacala solo cuando
  la persona confirmó que la dirección es suya y está bien escrita.
- **Es aparte de «No fui yo»**, que es una lista propia del sitio (`email_suppressions`, solo para
  órdenes gratis y reservas sin pagar). Sacar una dirección en Resend no la saca de «No fui yo», ni
  al revés.

### Antes de la primera preventa grande

Lista de control del ítem `lanzamiento-mails` del plan. El mail de las entradas sale apenas se
aprueba el pago (`sendOrderEmail` en `src/lib/server/tickets/index.js`), así que una preventa
grande es un pico de mails en pocas horas desde un dominio que hoy manda poco. Los proveedores
desconfían de esos picos: una parte puede ir a spam o demorarse (sobre todo en Outlook y Hotmail).

- **Calentar el dominio.** Una o dos semanas antes, mandá volumen chico y constante (recordatorios,
  avisos, ventas chicas), mejor que nada y después cientos de golpe.
- **Abrir la preventa por tramos**, por ejemplo un cupo por día o por horario, en vez de todo a la
  vez.
- **Cupo de Resend.** Confirmá en Resend → Usage que el cupo diario y mensual alcanza para las
  órdenes esperadas más los recordatorios (cada orden manda al menos el mail de las entradas y uno
  o dos recordatorios).
- **Los primeros días, mirá Resend → Metrics:** rebotes por debajo del 4 %, quejas por debajo del
  0,08 % y pocos `delivery_delayed`. Si suben, frená los envíos masivos («Mail a compradores»,
  avisos) y revisá qué direcciones rebotan
  ([Alguien dice que no le llegó la entrada](#alguien-dice-que-no-le-llegó-la-entrada)).
- **Probar antes** los mails en Gmail, Hotmail, Yahoo y un mail de trabajo (spam, `.ics`,
  recordatorio, cambio de fecha) con «Mandarme una prueba», y que SPF, DKIM y DMARC den PASS
  («Mostrar original» en Gmail).

## Configuración

| Qué                                | Dónde                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| Remitente y dirección de respuesta | Panel → Mensajes → Configuración (si está vacío, `TICKETS_FROM_EMAIL` / `TICKETS_REPLY_TO`) |
| Remitente de los avisos            | Fijo en el código: `AVISOS_FROM_EMAIL` en `tickets/settings.js` (ver Remitentes)            |
| Pie de los mails (contacto, firma) | Panel → Mensajes → Configuración (vacío = el de siempre)                                    |
| Recordatorios (cuándo)             | Panel → Mensajes → Configuración                                                            |
| Clave de Resend                    | `RESEND_API_KEY`, Secret en Cloudflare. Sin ella no sale ningún mail                        |
| Dominio                            | `kinkyvibe.ar` verificado en Resend (SPF/DKIM en Cloudflare DNS)                            |
| Secreto del cron                   | `CRON_SECRET`, Secret del Worker `kinkyvibe` (lo usan el cron y `/api/cron/*`)              |
| Secreto del mail del Fondo         | `FONDO_MAIL_SECRET`, Secret del Worker `kinkyvibe` (el mismo valor en el del Fondo)         |
| Rebotes y quejas (webhook)         | `RESEND_WEBHOOK_SECRET`, Secret del Worker `kinkyvibe` (rebotes y quejas, arriba)           |
| Previews                           | `EMAIL_ALLOWLIST` en el entorno Preview de Cloudflare                                       |
| Pausa de emergencia                | `MAILS_PAUSED`, Text del Worker `kinkyvibe` (ver arriba); vacía o ausente = apagada         |

### Remitentes

Dos direcciones, las dos con el nombre «KinkyVibe» (decisión de gorrite, 3/11/2026):

- **`entradas@kinkyvibe.ar`** (el de Mensajes → Configuración): todo lo transaccional. Tus
  entradas, la transferencia, el link de la transmisión, los recordatorios, el reembolso, el cambio
  de fecha, «Mail a compradores», el código para ingresar, las invitaciones a perfiles y «Mandarme
  una prueba».
- **`avisos@kinkyvibe.ar`** (`AVISOS_FROM_EMAIL` en `tickets/settings.js`, fijo): los avisos a
  los que la gente se anota. Series («Avisame si se repite»: la confirmación y «Hay nueva edición
  de…»), «Lo que sigo» (avisos y resumen) y todos los de la lista de espera (confirmar el mail,
  oferta, último aviso, vencida, terminada, cerrada). Lo ponen `seriesSender`
  (`series/web.js`, también lo usa `sigo/cron.js`) y `waitlistSender` (`tickets/waitlistMail.js`)
  con el `from` fijo de `deliver()`, como el del Fondo.

Así, si alguien marca un aviso como spam, la reputación de `entradas@` no se toca. La dirección de
respuesta es la misma para los dos (la de los ajustes). Las respuestas a `avisos@` llegan por
Cloudflare Email Routing (lo configuró gorrite); el dominio ya está verificado en Resend, así que
no hace falta nada ahí. Un aviso nuevo de ese tipo se manda por uno de esos dos `…Sender`. Pruebas:
`src/lib/server/email/remitentes.test.js`.

**El remitente solo puede ser @kinkyvibe.ar** (`MAIL_FROM_DOMAINS` en `tickets/settings.js`), el
único dominio verificado en Resend: con otro, Resend rechaza todos los mails (entradas, códigos,
recordatorios). El panel no deja guardar otro dominio, y si igual hay uno (un valor viejo en la
base o `TICKETS_FROM_EMAIL` mal cargada), `emailSettings` usa el de siempre y lo anota en la consola
(sin la dirección). Si algún día se verifica otro dominio o subdominio en Resend, se suma a esa
lista en el mismo PR.

**Respuestas automáticas.** Los mails que salen solos en tanda (recordatorios, cambio de fecha,
link de la transmisión, lista de espera, series y «Lo que sigo») llevan `Auto-Submitted:
auto-generated` (`autoSubmitted` en `tickets/email.js`), así los «estoy de vacaciones» no vuelven a
la casilla de respuesta, donde llegan los comprobantes. «Tus entradas», la transferencia y «Mail a
compradores» no lo llevan: ahí sí se espera que respondan.

Las respuestas a `entradas@kinkyvibe.ar` llegan al Gmail de la organización (Cloudflare Email
Routing). La bandeja dentro del panel es una decisión tomada (0010) pero todavía no existe.

## Cómo probar

- `npm run dev:tickets`: sin `RESEND_API_KEY`, cada mail se imprime en la consola en vez de
  mandarse.
- Recordatorios en local:
  `curl -X POST localhost:5173/api/cron/recordatorios -H "x-cron-secret: dev-cron-secret-solo-local"`
  (el secreto de prueba está en `.env.tickets`).
- Pruebas: `npx vitest run src/lib/server/tickets` (incluye `templates.test.js`, que compara cada
  mail con `email.golden.json`, `eventTemplates.test.js` (partes opcionales, orden evento →
  general → código, validación), `buyerMail.test.js`, `reminders.test.js`, `emailGuard.test.js`,
  `dateChange.test.js` y `dateChange.send.test.js`).
- En un preview: con `EMAIL_ALLOWLIST` cargada, comprá con cualquier mail y el mail llega a la
  primera dirección de la lista con `[DEMO]`. `GET /api/preview-status` muestra si está configurada.

## Tareas comunes

**Cambiar el texto de un mail.** Panel → Mensajes → Plantillas → el mail.
Vista previa con datos de ejemplo y "Mandarme una prueba". "Restaurar el original" borra la
fila y vuelve al del código.

**Cambiar un mail solo para un evento.** Ficha del evento → Mails → Plantillas → el mail. Lo
vacío sale como en la plantilla general. "Volver a la plantilla general" borra lo del evento (también guardar todo vacío); antes guarda
una copia en `panel_deletions`, así se recupera desde Ajustes › Actividad («Recuperar», decisión
0030).

**Evento con título sensible.** El asunto de los mails lleva el título del evento («Tus entradas
para …», «Recordatorio: …»), y se ve en la notificación del celu con la pantalla bloqueada, en
un buzón compartido o de trabajo y en la vista previa de la bandeja. Si el título es explícito,
poné un asunto propio sin esos términos en la ficha del evento → Mails → Plantillas → el mail →
Asunto (por ejemplo «Tus entradas · {{fecha}}» o con `{{referencia}}`), en el de entradas, el de
transferencia y los recordatorios. Revisá también el título de la tarjeta (el que va en grande),
que se ve en la vista previa. El remitente sigue siendo «KinkyVibe»: el dominio se ve igual, y un
nombre que la gente reconoce baja las quejas. El nombre del adjunto (`<slug>.ics`) y el cuerpo
todavía llevan el evento; una opción de mails discretos (una casilla en la compra que saque el
evento del asunto, del preencabezado y del adjunto) sería una etapa aparte, que necesita una
decisión de gorrite.

**Cambiar un mail desde el código.** Editá la función `build…Email` en `email.js` y regenerá los
goldens en el mismo PR, explicando el cambio. Si agregás una variable, sumala en
`emailTemplates.js`. Los goldens no se editan a mano:

```sh
UPDATE_EMAIL_GOLDEN=1 npx vitest run src/lib/server/tickets/templates.test.js src/lib/server/email/layout.test.js
npx vitest run src/lib/server/tickets src/lib/server/email   # después, sin la variable
git diff -- '*.json'                                          # solo los mails que cambiaste
```

`templates.test.js` escribe `email.golden.json` (HTML, asunto y texto de los mails de entradas y
de la lista de espera) y `layout.test.js` escribe `mails.text.json` (asunto y texto de todos los
mails), cada uno entero, con los builders y los fixtures de hoy (`src/lib/testing/golden.js`
mantiene el orden de las claves: regenerar sin cambios da un diff vacío). **Ante un conflicto en
un golden** (al actualizar desde main), tomá cualquiera de los dos lados y regenerá: el resultado
sale del código ya mezclado, no de los lados.

**Agregar un mail nuevo.** Armalo en `email.js`, mandalo con `deliver()` (nunca directo a
Resend) y, si es masivo, con una tabla de envíos que reserve a cada destinatarie antes de mandar
(como `buyerMail.js`). Nueva migración si hace falta tabla ([datos.md](datos.md)).

**A alguien no le llegaron las entradas («no me llegó»).** Ver
[Alguien dice que no le llegó la entrada](#alguien-dice-que-no-le-llegó-la-entrada).

**Quien compró escribió mal su mail.** En Órdenes, en la orden aprobada (paga o gratis),
«Corregir el mail…» → el mail nuevo → «Corregir el mail y reenviar» (acción `email` de
`src/lib/server/admin/eventActions.js`, solo admins). Cambia `buyer_email` (y los códigos combo de
la orden, que van atados a ese mail) y manda las entradas a la dirección nueva con una clave de
idempotencia propia (`tickets-<orden>-mail-<hora>`: la de siempre ya se usó con la otra
dirección). A la dirección vieja no le sale nada más: todos los mails leen `buyer_email`. Si la
nueva tocó «No fui yo», no se cambia ni se manda nada y el panel lo dice. Queda en Ajustes ›
Actividad («Corrigió el mail de …»), sin ninguna de las dos direcciones. Borra el rebote o la queja
de la dirección vieja (`email_problem`) y su `email_id`. Si Resend falla, la
dirección queda corregida y el mail como no enviado: «Reenviar mail» lo vuelve a intentar. La
orden que una cuenta veía solo por el mail (`cuentas/orders.js`) pasa a la cuenta de la dirección
nueva. Que quien compró
corrija su mail sola desde la página de la compra queda para más adelante (lo decide gorrite).

**Un recordatorio no salió.** Mirá los logs del Worker `kinkyvibe` en Cloudflare
(**Observability → Logs**, buscar `[recordatorios]`): 503 = falta `CRON_SECRET`.
