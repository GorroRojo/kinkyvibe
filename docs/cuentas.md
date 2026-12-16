# Cuentas del público

## Qué hace

Cualquier persona puede tener una cuenta en el sitio, **opcional**: entra en **"Entrar"**
(`/ingresar`) con un código de 6 números que le llega por mail o, si puso una, con su contraseña.
En **"Mi rincón"** (`/mi-rincon`) ve su mail, sus compras (también las de antes de tener cuenta),
sus datos guardados para comprar (ver "Datos guardados para la compra"), su velocidad de lectura
(ver "Velocidad de lectura"), pone, cambia o saca la
contraseña, ve dónde tiene la sesión abierta y cierra cada una (ver "Sesiones"), cierra sesión
(en ese navegador o en todos lados) o borra la
cuenta. Tocar la contraseña y borrar la
cuenta piden además un código fresco por mail (ver "Acciones delicadas").

Es la parte 1 del bloque "cuentas y perfiles" (decisión 0002); la parte 2 son los perfiles (ver
"Perfiles" más abajo). Las passkeys y la compra con cuenta vienen después. Les admins siguen entrando con GitHub en `/login`: son dos
cosas separadas (`locals.user` para admins, `locals.member` para cuentas) y una no toca a la otra.

Está **siempre prendido** (el interruptor `cuentas` quedó fijo, [interruptores.md](interruptores.md)):
el link "Entrar"/"Mi rincón" está en el encabezado (también en pantallas de menos de 330 px, donde es lo
único que queda al lado del logo) y en la columna "Tu cuenta" del pie de página. El pie de página
tiene además, abajo de todo, "Entrar al panel" (`/login`) para el equipo.

## Qué necesita

- **Ya no hay interruptor**: la variable `CUENTAS_ENABLED` y la fila `cuentas` de
  `feature_flags` no hacen nada.
- En producción: la migración `0013_cuentas.sql` (y las que siguen) y `RESEND_API_KEY`. En un
  preview, los códigos solo llegan a las direcciones de `EMAIL_ALLOWLIST` (ver [mails.md](mails.md)).
- En local: `npm run dev`. Sin `RESEND_API_KEY`, el mail no sale y el código se ve en la consola
  de `vite dev` (solo en dev).

## Lo que nunca se tiene que romper

- **La compra sigue funcionando sin cuenta.** Nada de esto cambia el checkout.
- **Ningún secreto en claro en la base:** del token de sesión y del código por mail se guarda
  solo el SHA-256; de la contraseña, PBKDF2. El mail no se guarda en `login_codes` ni en
  `rate_limits` (solo su hash) y la IP no se guarda nunca.
- **Ningún mensaje dice si un mail tiene cuenta o contraseña.** Pedir un código responde igual
  para cualquier mail (la cuenta se crea recién al verificarlo); con contraseña, el mismo
  "El mail o la contraseña no coinciden" en los tres casos, y cuesta el mismo tiempo (se calcula
  un PBKDF2 igual).
- **Al borrar la cuenta, las órdenes quedan** (decisión P7.6), desvinculadas: `orders.account_id`
  pasa a `NULL`. Se borran las sesiones y los códigos pendientes, y la fila de `accounts` queda
  sin ningún dato (sin mail, sin contraseña, con `deleted_at`).
  Es un **borrado suave**: la fila de `accounts` queda, así que los `ON DELETE CASCADE` de las
  tablas que apuntan a ella no corren nunca. `deleteAccount()` (`accounts.js`) limpia cada tabla a
  mano, en la misma tanda. Una tabla nueva con `account_id` (o con el hash del mail) se suma a
  esta lista y a `deleteAccount()` en el mismo PR:

  | Tabla                                                                                  | Al borrar la cuenta                                                                                                   |
  | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
  | `orders`                                                                               | Quedan, con `account_id = NULL`: son de la contabilidad y de la puerta (P7.6)                                         |
  | `account_sessions`, `login_codes`                                                      | Se borran                                                                                                             |
  | `free_order_choices`                                                                   | Se borran                                                                                                             |
  | `follows`, `follow_notifications`                                                      | Se borran (lo que sigue y los avisos ya mandados)                                                                     |
  | `telegram_chats`, `telegram_link_codes`                                                | Se borran (el chat vinculado y sus códigos)                                                                           |
  | `calendar_feeds`                                                                       | Se borran: el link del calendario personal deja de andar al toque                                                     |
  | `series_subscriptions` (con cuenta)                                                    | Se borran, con sus `series_notifications`                                                                             |
  | `series_subscriptions` (sin cuenta, por mail)                                          | Quedan: se hicieron sin la cuenta, con doble confirmación, y cada aviso trae su link de baja                          |
  | `profile_invites` a su mail                                                            | Se borran (por el hash del mail). Las que mandó las borra antes `releaseAccountProfiles()`                            |
  | `profile_managers`, `profile_member_invites`/`blocks`                                  | Los suelta `releaseAccountProfiles()` (abajo)                                                                         |
  | `profile_claims` («Es mi perfil»)                                                      | Los pendientes se borran (nadie los puede aprobar); los decididos quedan, sin el mensaje, como historia de moderación |
  | `person_notes` atadas a la cuenta (0045)                                               | Quedan: son notas internas del panel, hechas justo para las cuentas borradas                                          |
  | `admin_audit`                                                                          | Queda: es el registro de actividad del panel                                                                          |
  | `email_suppressions`                                                                   | Queda: es el pedido de no recibir más mails a esa dirección; borrarla los volvería a mandar                           |
  | `rate_limits`                                                                          | Quedan: solo hashes, y vencen solos en un día                                                                         |
  | Antes se sueltan sus perfiles (`closeAccount()` en `src/lib/server/cuentas/index.js` → |
  | `releaseAccountProfiles()` en `perfiles.js`):                                          |
  - sus **perfiles de persona** (también los que ya había borrado) **se vacían**: sin
    presentación, pronombres, links, imagen ni texto de búsqueda, con el nombre «Perfil borrado»,
    sin los proyectos de los que eran parte, sin su fila de gestión, sus bloqueos ni sus invitaciones
    de proyectos pendientes, **sin ninguna de sus versiones viejas del historial** (todas las de
    `object_revisions`: de Mi rincón, del panel, de una importación; queda solo la versión vacía de
    ese momento; decisión [0063](decisiones/0063-historial-en-todo-guardado.md)), y con
    `created_by` y `updated_by` = `cuenta:borrada` (el mismo para
    todas las cuentas borradas, así nada los vincula entre sí). La fila queda, borrada (borrado
    suave), solo para que la dirección no la use otra persona;
  - cada **proyecto** pasa a quien lo gestiona hace más tiempo, con sus datos (son del proyecto), o se
    borra (suave, con sus datos) si no queda nadie;
  - se borran las invitaciones que mandó.

  El código se verifica antes de empezar. Soltar los perfiles no entra en una sola tanda (cada
  perfil se guarda con `saveObject()`), así que está hecho para poder correrse de nuevo: si algo
  falla a la mitad, la cuenta sigue viva y el próximo intento termina; si otro guardado se cruza
  con un perfil, se vuelve a leer y se reintenta. La cuenta se borra recién al final, en una
  tanda.

- **Las compras se ven solo con el mail verificado** (P7.5): una orden aparece si tiene el
  `account_id` de la cuenta o si su `buyer_email` (sin importar mayúsculas) es el mail verificado.
  Solo lectura: no se modifica ninguna orden. Se muestran las aprobadas, las que esperan la
  transferencia y las reembolsadas. En un taller de varias partes con una sola entrada, la fecha
  es la de la parte que toca: la primera que no pasó o, si pasaron todas, la última (la misma
  regla que «Mis entradas» del bot, `ticketDate` en `src/lib/utils/partes.js`;
  [talleres-partes.md](talleres-partes.md)).
- **Las entradas gratis pedidas sin la sesión de la cuenta se preguntan** (decisión
  [0048](decisiones/0048-entradas-gratis-sin-sesion-se-preguntan.md), «No fui yo» parte 2 en
  [mails.md](mails.md#no-fui-yo)): cualquiera puede escribir un mail ajeno en el formulario de
  entradas gratis. Una orden `gratis` que llega solo por el mail (sin el `account_id` de la cuenta)
  no va en la lista de Mi rincón, ni en «Mis entradas» del bot, ni en el calendario personal: va
  arriba, en el bloque «¿Son tuyas?», con «Sí, son mías» (pasa a la lista) y «No es mía» (no se
  muestra más para esa cuenta). Lo pedido con la sesión de la cuenta de ese mail ya cuenta como
  «Sí» (`markFreeOrderMine`, desde la compra). Las compras pagas (Mercado Pago, transferencia) se
  ven siempre, y también las gratis que cargan les admins (la puerta, la carga a mano: `channel`
  distinto de `online`). Tampoco se pregunta por las de antes de la migración 0061: al aplicarse,
  escribe en `ticket_settings` la clave `free_order_choices_since` con la hora de la base, y solo
  se preguntan las creadas desde ese momento (sin la fila, ninguna: todo se ve como antes). Los
  avisos de «Lo que sigo» («ya tenés entrada», `accountsWithTickets`) siguen la misma regla.
  Código: `ordersForAccount`, `unconfirmedFreeOrders` y `chooseFreeOrder` en
  `src/lib/server/cuentas/orders.js`; la acción `?/elegirOrden` de Mi rincón. Lo elegido va en
  `free_order_choices` (migración 0061: cuenta, orden, `mine` 1 o 0); no se toca la orden. Al
  borrar la cuenta se borra lo elegido.

## Cómo funciona

### Tablas (`migrations/0013_cuentas.sql`)

| Tabla               | Qué guarda                                                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `accounts`          | id (UUID al azar), mail normalizado y único, cuándo se verificó, hash de la contraseña (opcional), preferencias (JSON), fechas y `deleted_at` |
| `account_sessions`  | hash del token, cuenta, cómo se entró (`code`, `password`; `passkey` reservado), creada y última vez vista; después, el navegador (0066)      |
| `login_codes`       | hash del mail, para qué es (`purpose`), hash del código, intentos, vencimiento y uso                                                          |
| `feature_flags`     | los interruptores del panel (`cuentas` fue el primero; quedó fijo)                                                                            |
| `orders.account_id` | columna nueva, para la compra con cuenta que viene; `ON DELETE SET NULL`                                                                      |

Después: `free_order_choices` (migración 0061), lo que eligió cada cuenta sobre una orden gratis
que le llegó por el mail («¿Son tuyas?», arriba), y `account_sessions.device` (migración 0066), el
nombre corto del navegador de cada sesión (ver "Sesiones").

Sin "nombre para mostrar" (P7.3): los nombres van a ir en los perfiles. Las **passkeys** van a
ir en una tabla propia (`account_passkeys`, apuntando a `accounts.id`); no hace falta cambiar
nada de estas tablas para sumarlas.

### Código por mail

- 6 cifras al azar (sin sesgo), **10 minutos**, **5 intentos** por código, un solo uso. Pedir
  otro anula el anterior del mismo `purpose`. Por eso los dos mails dicen «Si pediste más de un
  código, usá el último: los anteriores ya no sirven.», y `/ingresar`, en el paso del código, que
  puede tardar un par de minutos, que revise spam o promociones (con el asunto para buscarlo) y
  que vale solo el último.
- **«Vence en…» con la hora exacta** (pedido de gorrite): el mail dice «Vence en 10 minutos (a
  las 14:35, hora de Argentina y Uruguay)», porque no sabemos la zona de quien lo lee. En
  `/ingresar`, el servidor muestra esa misma hora de Argentina y, ya en el navegador, la cambia por
  la hora local de quien mira (`ExpiryTime.svelte`). Lo mismo para el link de «Avisame si se
  repite» (mail) y las páginas de la reserva por transferencia (`/entradas/…/estado` y
  `…/confirmar`). Helper puro: `src/lib/utils/expiry.js`.
- Cada código tiene un `purpose`: `login` (entrar), `password` (poner, cambiar o sacar la
  contraseña), `delete` (borrar la cuenta) o `grupo` (acciones de dueñes de un proyecto y borrarlo,
  ver "Perfiles"), y solo sirve para ese. Uno para entrar no confirma nada y uno de confirmación
  no sirve para entrar.
- Se guarda `SHA-256("<id de la fila>:<purpose>:<código>")`: el id, al azar, hace de sal.
- Cada intento suma al contador en la misma sentencia que busca el código, antes de comparar
  (dos intentos a la vez no pueden pasarse de 5). La comparación es en tiempo constante.
- El mail sale por el mismo camino que los de entradas (`deliverEmail` →
  `deliver()` de `src/lib/server/tickets/index.js`): Resend, remitente de Mensajes → Configuración y el
  filtro de los previews. El código no va en el asunto (se ve en las notificaciones del celu): se
  probó ponerlo y, en dos pruebas con mails reales en Gmail, no ayudó (11/10/2026). Cómo va armado
  para que se pueda copiar: [mails.md](mails.md#códigos-copiables).

### Límites de intentos (`rate_limits`)

| Qué                           | Límite                                      |
| ----------------------------- | ------------------------------------------- |
| Pedir código, por mail        | 5 cada 15 minutos y 10 por día              |
| Pedir código, mail + conexión | 3 cada 15 minutos y 4 por día               |
| Pedir código, por conexión    | 10 cada 15 minutos                          |
| Escribir código, por conexión | 20 cada 15 minutos (además de 5 por código) |
| Contraseña, por mail          | 10 cada 15 minutos                          |
| Contraseña, por conexión      | 20 cada 15 minutos                          |
| Mails de cuentas, en total    | 300 por hora (códigos y avisos)             |

Los topes de mail + conexión son más bajos que los del mail solo: desde una sola conexión nadie
gasta todo el cupo de un mail ajeno (quien pide sus propios códigos ve lo mismo de siempre: 3
seguidos).

"Por día" es en las últimas 24 horas (ventana móvil, por hora), no desde la medianoche.

"Conexión" es el `clientHash` de las entradas: la IP con una sal que cambia cada día, hasheada.
Una IPv6 cuenta por su red /64 entera (`clientNetwork` en `src/lib/server/tickets/safeguards.js`):
a cada casa o servidor le toca por lo menos una /64, así que contar cada dirección por separado
dejaría saltar los límites. Las IPv4 cuentan igual que antes.

El **tope global** (`src/lib/server/cuentas/mailCap.js`) suma todos los mails de cuentas que
salen (códigos para entrar, códigos para confirmar y avisos de invitación), de cualquier conexión
y a cualquier mail. Estos mails usan la misma cuenta de Resend que los de las entradas: el tope
acota cuánto gastan, pero es por hora y no garantiza que no se coman el cupo (ver «Límites
conocidos»). Cuenta solo los mails que pasaron los otros límites. Si se llega, pedir
un código responde "Estamos mandando muchos mails en este momento. Probá en un rato." (el mismo
texto para cualquier mail, así no dice nada de la dirección) y los avisos de invitación no salen
(la invitación se crea igual y aparece en Mi rincón).
Los límites se miran en orden (conexión, mail + conexión, mail cada 15 minutos, mail por día) y
cada uno suma solo si pasó el anterior: un pedido rechazado no gasta el cupo del mail, y una sola
conexión puede pedir como mucho 4 de los 10 códigos diarios de un mail, así no deja a otra persona
sin poder entrar. Los códigos para confirmar comparten estos mismos contadores.
Con 5 intentos por código y 10 códigos por día, adivinar un código tiene como mucho 50 chances
en un millón por día y por mail. Si alguien bloquea la contraseña de otra persona a propósito,
el código por mail sigue andando.

### Contraseña (`src/lib/server/cuentas/password.js`)

- **PBKDF2-HMAC-SHA256** con Web Crypto (anda en Workers sin módulos nativos).
- **100.000 iteraciones**: es el máximo que acepta Cloudflare Workers. OWASP recomienda 600.000
  para PBKDF2-SHA256; lo compensan los límites de arriba, el largo mínimo y que el código por mail
  es la vía principal. El formato guarda las iteraciones
  (`pbkdf2-sha256$100000$<sal>$<hash>`): si se pueden subir, los hashes viejos se rehacen solos
  la próxima vez que se entra.
- **Sal de 16 bytes** al azar por contraseña y **clave de 32 bytes**.
- Contraseñas de **10 a 200 caracteres**, normalizadas a Unicode NFC.
- Poner, cambiar o sacar la contraseña cierra las otras sesiones de la cuenta (la actual sigue
  abierta).

### Sesiones (`src/lib/server/cuentas/session.js`)

- Duran **hasta cerrar sesión** (P7.11): el servidor no las vence nunca.
- Cookie `kvRincon`: token al azar de 256 bits, `HttpOnly`, `Secure` (salvo http://localhost),
  `SameSite=Lax`, 400 días (el máximo de los navegadores). `last_seen_at` se actualiza como
  mucho una vez por día y, cuando pasa, la cookie se vuelve a mandar con 400 días más.
- **Limpieza en el cron nocturno** (`runSessionCleanup` en `src/lib/server/scheduled.js`, después
  del backup): borra las filas de sesiones con `last_seen_at` de hace más de 401 días
  (`src/lib/server/cuentas/sessionAge.js`). Esas ya no tienen cookie en ningún navegador (la
  cookie dura 400 días desde la última vez que se mandó), así que no se cierra la sesión de nadie:
  solo se van filas que nunca más se usan. Si falla, lo escribe en el log y la corrida sigue; en el
  log va solo cuántas borró.
- En Mi rincón, "Salir en todos lados" (`?/salirTodos`) cierra todas las sesiones de la
  cuenta, también la de ese navegador, desvincula el Telegram (`unlinkAccount`: el chat y los
  códigos pendientes) y anula el link del calendario personal (`revokeFeeds`; para volver a usarlo
  se crea uno nuevo), y vuelve a `/ingresar` con un aviso. No pide código: solo saca acceso.
- **«Dónde tenés la sesión abierta»** (Mi rincón, `#sesiones`): la lista de las sesiones de la
  cuenta (`listSessions`, hasta 50), la de ese navegador primero con la marca «esta». De cada una:
  el navegador («Firefox en Android»), cuándo y cómo se entró (código o contraseña) y la última vez,
  aproximada al día («hoy», «ayer», «el 12 de octubre»), porque `last_seen_at` se anota como mucho
  una vez por día. Cada una tiene «Cerrar esta» (`?/cerrarSesion`); en la de ese navegador es
  salir (vuelve al inicio con «Saliste de tu cuenta»). «Cerrar todas las demás» (`?/cerrarOtras`)
  deja solo la de ese navegador. Tampoco piden código: solo sacan acceso.
  - **Qué se guarda:** solo un nombre corto del navegador y el sistema, sacado del user agent al
    entrar (`deviceLabel()` en `src/lib/utils/userAgent.js`, columna `device`, migración 0066, de
    hasta 60 caracteres). Nunca el user agent entero, ni la IP, ni un lugar. Las sesiones de antes
    de la migración dicen «Navegador sin identificar».
  - **Solo la dueña ve y cierra las suyas:** la página no recibe el token ni su hash; cada sesión
    va con un id que sale del hash (`SHA-256("sesion:<hash>")`, 32 caracteres). `endSessionById`
    busca ese id solo entre las sesiones de la cuenta de la sesión actual: con el id de una sesión
    de otra cuenta no pasa nada (404). Cerrar borra la fila, así que esa cookie deja de abrir nada
    en el pedido siguiente (`getSessionAccount` busca la fila siempre).
- `hooks.server.js` carga `locals.member` (`{ id, email, readingSpeed, canHaveProfiles }`) solo
  si hay cookie (y base). La velocidad de lectura y el permiso de perfiles vienen en la misma
  consulta que la sesión (`getSessionAccount`), así el layout y Mi rincón no vuelven a leer la
  fila de la cuenta (la base está lejos: cada consulta es una ida y vuelta). Nunca `preferences`
  entero: ahí está el DNI guardado, que no viaja en `locals`. Lo prueba
  `src/routes/(content)/mi-rincon/rincon-consultas.test.js` (Mi rincón con una compra: de 9
  tandas en fila a 4).

### Otras protecciones

- Formularios con form actions de SvelteKit: el chequeo de origen de SvelteKit frena el CSRF.
- `?next=` en `/ingresar` pasa por `safeRedirect`: solo rutas de este sitio.
- `/ingresar` y `/mi-rincon` no se pueden mostrar dentro de un iframe
  (`src/lib/server/securityHeaders.js`), llevan `cache-control: private, no-store` y `noindex`.
- Borrar la cuenta pide escribir «borrar» en la misma página, además del código (abajo).

### Acciones delicadas: código fresco por mail

Como la sesión dura para siempre, tenerla no alcanza para poner, cambiar o sacar la contraseña
ni para borrar la cuenta: quien encuentre un navegador abierto no puede hacerlo sin el mail.

- En Mi rincón, el botón manda un código (`?/confirmar`, con `para=password` o `para=delete`):
  "Te mandamos un código a tu mail para confirmar", después el campo del código y después la
  acción, todo en la misma página, sin ventanas de confirmación.
- La acción verifica y gasta el código del `purpose` que corresponde. Antes chequea lo que no
  gasta el código (que las contraseñas coincidan, «borrar»), así un error de tipeo no obliga a
  pedir otro.
- Los mismos límites que los códigos para entrar, con los mismos contadores: los mails por
  dirección y los intentos por conexión se suman entre entrar y confirmar.
- En la página de un proyecto pasa lo mismo con hacer dueñe a alguien, sacarle la propiedad o sacar
  a otre dueñe, y borrar el proyecto (`para` no existe ahí: `?/confirmar` manda siempre uno de
  `grupo`; ver "Perfiles").

### Datos guardados para la compra

Con sesión, la compra de entradas completa «Tus datos» con
lo que la cuenta tiene guardado, y la persona elige qué se guarda.

- **Qué se completa:** nombre, pronombres y DNI guardados, y el **mail de la cuenta** (se puede
  cambiar en el formulario: es a donde van las entradas). La entrada 1 copia nombre y pronombres
  como siempre. Los pronombres son un campo de quien compra, no una pregunta de inscripción: no hay
  preguntas que completar. Si el servidor devolvió el formulario o hay un borrador en
  `sessionStorage`, mandan esos valores.
- **Dos casillas en «Tus datos»:** «Guardar mis datos para la próxima» (nombre y pronombres;
  **marcada** de entrada) y, aparte, «Recordar mi DNI» (**sin marcar**, salvo que ya haya un DNI
  guardado: así desmarcarla es la forma de sacarlo). Al comprar, lo que está marcado se guarda y
  **lo desmarcado se saca**. Se guarda recién cuando la orden se crea (una compra rechazada no
  guarda nada) y guardar nunca frena la compra.
- Un campo oculto `datos_cuenta=1` dice que el formulario mostró las casillas: sin él (por ejemplo,
  un formulario abierto antes de entrar) el servidor no guarda ni saca nada.
- **Mi rincón → «Mis datos»:** muestra lo guardado con el DNI tapado salvo los últimos 3
  (`•••••678`); «Mostrar» lo pide entero al servidor (`?/mostrarDni`), así no está en la página
  hasta que se toca. Se puede cambiar (nombre o pronombres vacíos se borran; el DNI vacío no
  cambia, para eso está «Borrar»), borrar cada dato o «Borrar todo».
- **Dónde se guardan:** `accounts.preferences`, clave `savedBuyer` (`{ name, pronouns, dni }`), la
  columna que la migración 0013 dejó para esto. **Sin migración nueva.** Al borrar la cuenta,
  `deleteAccount()` deja `preferences = '{}'` (un CHECK de la tabla lo exige), así que se van con
  ella.
- **Validación:** las mismas reglas que la compra (`checkName`, `checkPronouns` de
  `src/lib/utils/ticketBuyer.js` y `normalizeDni`); lo guardado se vuelve a limpiar al leerlo.
- **Privacidad del DNI:** solo lo ve la propia cuenta (la página de compra y Mi rincón, las dos con
  `cache-control: private, no-store`). Nunca se loguea (los errores se registran sin el detalle),
  nunca va en mails, y el panel de cuentas no lee `preferences`. La única otra lectura es
  «¿Es esta persona?» de la Puerta ([tickets.md](tickets.md#es-esta-persona)): solo el nombre y
  los pronombres guardados, para sugerir a la persona en una venta en la puerta (y completar sus pronombres); nunca el DNI (el DNI que la Puerta completa sale de sus compras, no de la cuenta). Les admins siguen viendo el DNI
  solo donde ya lo veían: en las órdenes.
- Código: `src/lib/utils/savedBuyer.js` (reglas puras: qué completar, qué guardar o sacar, editar,
  tapar el DNI) y `src/lib/server/cuentas/savedBuyer.js` (leer, guardar, lo que necesita la página
  de compra y lo que hace `?/buy` al final).

### Velocidad de lectura

Con qué velocidad se calcula el «X min de lectura» de los materiales y la Kinkipedia
([contenido.md](contenido.md), «Tiempo de lectura»).

- **Opciones:** «Más despacio» (150 palabras por minuto), «Predeterminado» (200, la de siempre), «Más
  rápido» (280) u «Otro» (un número de 80 a 600; fuera de ese rango se lleva al borde). Elegir
  «Predeterminado» saca lo guardado.
- **Dónde se elige:** en la explicación de «X min de lectura» («¿Leés más rápido o más lento?
  Ajustalo») y en **Mi rincón → «Velocidad de lectura»** (`?/velocidad`).
- **Dónde se guarda:** sin cuenta, en el navegador (`localStorage`, clave
  `kv-velocidad-de-lectura`; si el navegador no deja, vale la de siempre). Con cuenta, además en
  `accounts.preferences`, clave `readingSpeed` (un número), así vale en todos los dispositivos.
  **Sin migración nueva.** Desde la explicación se guarda con `POST /mi-rincon/velocidad-de-lectura`
  (solo JSON y con sesión; 401 sin sesión). `deleteAccount()` vacía `preferences`, así que se va
  con la cuenta.
- **Al entrar, la de la cuenta gana** sobre la del navegador (y queda también en el navegador). Si
  la cuenta no eligió ninguna, queda la del navegador. Al salir, queda la del navegador.
- El layout raíz (`src/routes/+layout.server.js`) manda `readingSpeed` (o `null`) solo con sesión:
  la que vino con la sesión (`locals.member.readingSpeed`), sin otra consulta. Al guardarla desde
  Mi rincón (`?/velocidad`), la acción la actualiza también en `locals.member`, así sin JavaScript
  el layout del mismo pedido ya muestra la nueva.
- Código: `getReadingSpeed`/`setReadingSpeed` en `src/lib/server/cuentas/accounts.js`, el
  navegador en `src/lib/utils/readingSpeed.js` y las reglas (rango, recálculo, texto) en
  `src/lib/utils/readingTime.js`.

### Evento que pide cuenta (P7.1)

Por ahora solo el hook: `eventRequiresAccount(meta)` en `src/lib/server/cuentas/index.js` lee
`requiere_cuenta: true` del frontmatter del evento. La compra todavía no lo usa.

### Suspender una cuenta

Para frenar a una cuenta concreta (por ejemplo, una que acosa con perfiles, invitaciones o «Es mi
perfil»), une admin la suspende desde su ficha (Comunidad › Cuentas › la cuenta → «Suspensión»,
o la misma ficha desde Personas). Solo admins (`requireAdmin` en cada action). Código:
`src/lib/server/cuentas/suspension.js`; las actions `?/suspender` y `?/levantarSuspension` en
`src/lib/server/admin/fichaRoutes.js`; migración `0065_cuentas_suspendidas.sql`
(`accounts.suspended_at`, `suspended_by`, `suspended_reason`).

- **Suspender** pide confirmación en la misma página (el diálogo del panel) y acepta un motivo
  opcional. En una tanda: marca la cuenta, **borra todas sus sesiones** y desvincula su Telegram
  (`telegram_chats` y los códigos de vincular). Además `getSessionAccount` no acepta ninguna
  sesión de una cuenta suspendida, así una que se cruzara con la suspensión tampoco vale.
- **No puede entrar por ningún camino**: con código por mail (`verifyCode`) ni con contraseña
  (`passwordLogin`) se abre una sesión, y el bot no la reconoce (`chatAccount`) ni la deja
  vincular de nuevo (`consumeLinkCode`). En `/ingresar` ve «Tu cuenta está suspendida. Si creés
  que es un error, escribinos a <contacto>» (`contactEmail()` de las entradas, que cae en
  `DEFAULT_CONTACT_EMAIL`), **recién después** de un código o una contraseña correctos: antes, la
  respuesta es la de siempre, así nadie se entera de que un mail tiene una cuenta suspendida.
- **El motivo es privado**: queda en `accounts.suspended_reason` y se ve solo en la ficha (para
  admins). Nunca va a la persona, a Actividad ni a una página pública
  (`src/lib/server/cuentas/suspension.test.js` falla si otro archivo lo lee). Al borrar la cuenta
  se borra.
- **Actividad**: `account.suspend` («Suspendió una cuenta», con cuántas sesiones se cerraron y si
  tenía Telegram) y `account.unsuspend`, con quién y cuándo; sin el mail ni el motivo.
- **Levantar la suspensión** (con confirmación) la deja entrar de nuevo y borra el motivo. Las
  sesiones y el Telegram no vuelven: la persona entra otra vez y, si quiere, vuelve a conectar el
  bot.
- **Lo que no toca**: sus **perfiles públicos no se ocultan solos** (moderarlos es aparte: ocultar
  o borrar desde Perfiles; la ficha lo dice), ni el permiso de perfiles, ni las compras: comprar
  con un mail sin entrar sigue andando como para cualquiera (no es una acción de la cuenta). El
  link del calendario personal y los avisos por mail de «Lo que sigo» siguen como estaban.
- **Admins**: entran con GitHub (`ADMINS` en `src/lib/server/auth.js`), aparte de las cuentas del
  sitio, así que suspender una cuenta nunca saca a nadie del panel (tampoco a la última admin).
  Igual, no se puede suspender la cuenta con la que une admin está en ese mismo navegador.
- En **Cuentas** la cuenta lleva la marca «Suspendida» y arriba se cuentan las suspendidas; en la
  ficha, la marca, cuándo y quién.

## Perfiles

Parte 2 del bloque (decisiones A2, E1 y B3 de gorrite). Una cuenta puede tener **varios
perfiles**, de dos tipos:

- **Persona**: separados entre sí y **nunca vinculados de forma visible**. Nada de lo que ve el
  público u otra cuenta dice que dos perfiles son de la misma cuenta.
- **Proyecto**: todo lo que no es una persona (marcas, productoras, emprendimientos, colectivos,
  fiestas), con une o varies integrantes. Lo gestionan varias cuentas. Mostrar sus integrantes es
  opcional por proyecto (`show_members`). **Quienes gestionan no se muestran nunca**, ni en
  público ni a otras cuentas: solo lo ven, en Mi rincón, las otras cuentas que gestionan ese mismo
  proyecto (y les admins).

Hasta la migración `0023_perfil_proyecto.sql` el proyecto se llamaba **grupo** (`kind: 'grupo'`).
La migración pasa los perfiles guardados a `proyecto`, y el código igual acepta el valor viejo: lo
lee como `proyecto` (`normalizeProfileKind` / `profileKindOf` en
`src/lib/server/objects/types/perfil.js`, el único lugar que lo decide) y, si se guarda una fila
vieja, se guarda ya como `proyecto` (`normalize` del tipo). El código por mail de las acciones de
dueñes sigue teniendo purpose `grupo` (está en un CHECK de `login_codes`; no se ve en ningún lado).

No hay "nombre para mostrar" aparte (E1): el nombre del perfil es el `title` del objeto. Los
lugares (B3) pueden sumarse más adelante como otro tipo de perfil; nada de esto lo impide.

### Permiso para tener perfiles (apagado por defecto)

Decisión de gorrite: **crear y gestionar perfiles no es para cualquier cuenta**. Cada cuenta tiene
el permiso "puede tener perfiles" (`accounts.can_have_profiles`, migración
`0015_permiso_perfiles.sql`), **apagado** al crearse. Lo prenden o apagan **solo les admins**,
desde el panel (Cuentas → la ficha de la cuenta → "Darle el permiso"), y cada cambio queda en
Actividad (`account.profiles_permission`, sin el mail). Va en una columna propia y no en
`preferences` porque eso lo puede cambiar la persona.

Sin el permiso, la cuenta **no ve nada de perfiles**:

- en Mi rincón no aparece la tarjeta "Tus perfiles" (ni la frase de perfiles al borrar la cuenta);
- `/mi-rincon/perfiles` y `/mi-rincon/perfiles/[slug]`, con sus actions, dan **404**
  (`requireMember` de `perfilesWeb.js`, la entrada de todas esas páginas);
- además, en `perfiles.js`: `listMyProfiles` y `getManagedProfile` (que usan casi todas las
  acciones) piden el permiso en la misma consulta, `createProfile` y `answerInvite` lo chequean
  antes, y `myInvites`, `listMyMemberInvites` y `listMyMemberships` no devuelven nada;
- `/imagenes` (subir, buscar y borrar imágenes de la biblioteca para un perfil) da **404**, aunque
  la cuenta siga anotada como gestora de un perfil (`imageAccess` de `src/lib/server/media/access.js`);
- las **invitaciones** (a gestionar un proyecto o a ser integrante) no se le muestran ni las puede
  aceptar o rechazar, y el aviso por mail no sale (`sendInviteNotice`, que corre después de
  responder). **Quien invita recibe exactamente la misma respuesta de siempre** y ve la
  pendiente como cualquier otra: no se entera de si la cuenta tiene el permiso. La invitación
  queda guardada (y vence sola); si la cuenta recibe el permiso antes de que venza, la ve.

Lo único de perfiles que sí ve una cuenta sin el permiso es la invitación de les admins a manejar
un perfil (ver «Invitar a manejar un perfil», abajo: aceptarla le da el permiso) y **«¿Es tu perfil?»** en la página
pública de un perfil (y en Mi rincón, la tarjeta «¿Ya estás en Amigues?» que lo explica): pide
hacerse cargo de un perfil que ya existe y une admin lo revisa; para aprobarlo, le da el permiso
antes ([amigues.md](amigues.md)). No hay ningún texto para pedir el permiso en sí.

**Tus pedidos de perfiles** (Mi rincón, con o sin el permiso): la tarjeta sale solo si la cuenta
pidió alguno, y lista **sus** pedidos «¿Es tu perfil?» (`myClaims` de
`src/lib/server/amigues/claims.js`, hasta 50, del más nuevo al más viejo, sin los de perfiles
borrados) con su estado: **Pendiente**, **Aprobado** o **No aprobado**, y cuándo se pidió y se
resolvió. Nada de quién lo resolvió ni de otros pedidos. El nombre lleva a la página del perfil
si no está oculto. En la página del perfil, si el último pedido de la cuenta no se aprobó, dice
«no aprobado» en vez de volver a ofrecer «¿Es tu perfil?» (`claimStatusOf`); si se aprobó y la
cuenta ya no lo gestiona, se puede volver a pedir. El servidor también lo frena: después de un
«no aprobado», `createClaim` contesta 409 («Pediste este perfil: no aprobado…») a un pedido nuevo
de esa cuenta para ese perfil, aunque llegue a mano. El aviso por mail al resolverse queda
pendiente (`rincon-pedidos-mail` en el plan).

Sacar el permiso **no borra nada**: los perfiles quedan y vuelven a verse si se prende de nuevo.
Les admins los siguen viendo en el panel. Si une dueñe de un proyecto pierde el permiso, sigue
contando como dueñe (el proyecto no queda sin dueñe en los datos), pero no lo puede gestionar.
Al borrar una cuenta el permiso vuelve a 0.

**Datos que ya estaban:** al aplicar la migración, todas las cuentas quedan sin permiso (también
la que ya tenía un perfil en producción): esa cuenta deja de ver su perfil hasta que une admin le
dé el permiso. El perfil sigue entero y se ve en el panel.

### Invitar a manejar un perfil (les admins)

Decisión de gorrite (Mesa, 29/11): les admins invitan a alguien de la comunidad a manejar su
perfil público. Todo en `src/lib/server/cuentas/invitarManejar.js` (las actions del panel en
`src/lib/server/admin/invitarManejar.js`).

- **Dónde:** en Comunidad › Perfiles, cada perfil vivo lleva «Invitar a manejarlo» (con el mail de
  sus datos ya puesto, o se escribe otro) y dice hasta cuándo vale la invitación pendiente.
  «Invitar en tanda» (`/admin/comunidad/perfiles/invitar`) lista los perfiles que se ven en Amigues,
  con mail en sus datos, sin ninguna cuenta que los maneje y sin invitación pendiente, cada uno con
  su mail; todos marcados salvo los de mail no válido. Le admin desmarca los que no van y toca
  «Mandar»: nada sale solo. Cada uno va a SU mail (el de los datos, no uno del formulario), y lo
  que dejó de ser candidato en el medio se saltea.
- **El mail sale ya**, tenga o no cuenta ese mail (le admin ya lo ve): asunto «Tu perfil en Kinky
  Vibe: ¿lo querés manejar vos?», con el link a Mi rincón (texto aprobado, sin plantilla editable;
  [mails.md](mails.md)). Si no sale, la invitación no queda y se puede volver a mandar.
- **Las mismas invitaciones** (`profile_invites`), sin migración: las de les admins son las que
  tienen `invited_by` NULL (les admins no son cuentas; las de los proyectos siempre llevan la cuenta
  que invitó). Vencen a los **30 días**; mientras está pendiente, no se vuelve a mandar al mismo
  mail para ese perfil, después sí. Si une dueñe de un proyecto invita al mismo mail, no la pisa.
  Mi rincón → Perfiles (`myInvites`, `answerInvite`) no las muestra ni las acepta.
- **Un perfil de persona tiene una sola cuenta:** si ya tiene quien lo maneje, no se ofrece el
  botón, no se invita ni se acepta. Un proyecto o un lugar sí (suma otre dueñe).
- **Aceptar, en Mi rincón** (la portada, tarjeta «Te invitamos a manejar un perfil», con o sin el
  permiso de perfiles): la persona entra con ese mail (la cuenta se crea al entrar con el código)
  y toca «Aceptar». En una sola tanda queda como **dueñe**, la cuenta recibe el permiso "puede
  tener perfiles" y la invitación se borra; la lleva al perfil en Mi rincón → Perfiles. «No,
  gracias» la saca. Una vencida, de otro mail o de un perfil borrado «ya no está».
- **Actividad sin mails:** «Invitó a manejar «…»» (`profile.manage_invite`), «Invitó a manejar N
  perfiles (en tanda)» (`profile.manage_invite_batch`, con los ids) y «Una cuenta aceptó manejar
  «…»» (`profile.manage_accept`, con el id de la cuenta y si recibió el permiso).

### En el panel

- **Cuentas** (`/admin/comunidad/cuentas`): todas las cuentas, con mail (les admins lo ven), cuándo se
  crearon, si verificaron el mail, si tienen contraseña, cuántos perfiles vivos gestionan, si
  pueden tener perfiles, si están suspendidas y si están borradas; búsqueda por mail. La ficha
  (`/admin/comunidad/cuentas/[id]`) muestra sus perfiles, el botón del permiso y «Suspensión» (ver
  "Suspender una cuenta").
- **Perfiles** (`/admin/comunidad/perfiles`, Comunidad › Perfiles; decisión de gorrite del 1/10: es la
  única lista de perfiles del panel, antes estaban "Amigues" y "Cuentas → Perfiles"): todos los
  perfiles, también ocultos y borrados (nombre, dirección, tipo, origen, visibilidad, creado,
  quiénes lo gestionan), con búsqueda, filtros por tipo (persona, proyecto, lugar), origen
  (importado de ficha, creado por una cuenta, creado en el panel) y estado (aprobado, para aprobar,
  rechazado, oculto, borrado, sin revisar), CSV de lo que se ve y las pestañas «Para aprobar» y
  «Pedidos "Es mi perfil"». Cada fila abre el editor del perfil; el link «ficha» (y los borrados)
  van a la ficha (`/admin/comunidad/cuentas/perfiles/[id]`): marcar como revisado, aprobar para /amigues,
  **ocultar** (visibilidad `hidden`, y le saca la aprobación para /amigues: ver
  [amigues.md](amigues.md)) o **borrar** (suave), las dos por `saveObject()` con la
  versión que se abrió (si alguien lo cambió en el medio, 409 y no se guarda nada). Los filtros y
  el origen/estado de cada perfil son puros, en `src/lib/admin/perfiles.js`.
- **Inicio:** "Se creó una cuenta nueva" y "Se creó el perfil «…» (persona/proyecto)" aparecen en la
  actividad y en "Desde tu última visita". Se anotan donde pasan (`upsertVerifiedAccount` cuando
  la cuenta es nueva, `createProfile`) en `admin_audit`, con el autor `cuentas (sitio)`
  (`src/lib/server/admin/accountEvents.js`), sin mails ni ids de cuenta en el texto.
- **Editar un perfil ya aprobado** desde Mi rincón: el cambio sale al toque (no vuelve a «Para
  aprobar», decisión [0022](decisiones/0022-lugares-desde-cuentas.md)) y deja ««…» editó su perfil
  (persona/proyecto/lugar)» en la actividad (`profile.account_edit`, `logProfileEdited`), con link
  al perfil; qué cambió se ve en su historial. Un perfil sin aprobar no deja aviso: ya está en
  «Para aprobar» (gorrite, Mesa `chica-532-revision-perfiles`).
- **Para revisar:** cada perfil creado por una cuenta queda en "Para revisar" del Inicio (y en el
  contador del menú, en Perfiles) hasta que une admin lo marca como revisado, lo oculta o lo
  borra. No hay columna nueva: la marca es la entrada de Actividad de esa acción
  (`profile.review`, `profile.hide` o `profile.delete`). Si son varios, van en una sola fila que
  lleva a Perfiles filtrado.

**Página pública:** `/amigues` (ver [amigues.md](amigues.md)): las fichas importadas, los perfiles aprobados por admins, "Es mi
perfil" y los lugares. Una cuenta puede crear personas, proyectos y **lugares** (decisión de
gorrite, [0022](decisiones/0022-lugares-desde-cuentas.md)); como todo perfil nuevo de una cuenta,
aparece en el sitio recién cuando une admin lo aprueba (los lugares, en Eventos → Lugares → "Para
aprobar").

### Páginas

- `/mi-rincon/perfiles`: los perfiles que gestiona la cuenta, crear uno (persona, proyecto o lugar,
  nombre y quién lo puede ver) y las invitaciones a gestionar proyectos que le llegaron.
- `/mi-rincon/perfiles/[slug]`: editar nombre, pronombres, presentación, links y visibilidad (un
  lugar, además: dirección, barrio, ciudad, ubicación en el mapa, accesibilidad, cómo llegar y qué
  se muestra de la dirección).
  - En un lugar, **«Buscar en el mapa»** al lado de la dirección completa la latitud y la longitud
    (lo mismo que en el panel; no se guarda hasta guardar el formulario). Busca en
    `POST /mi-rincon/geocodificar`: solo cuentas con sesión que gestionan al menos un lugar, 10
    búsquedas cada 10 minutos por cuenta y el pedido por segundo de todo el sitio a Nominatim.
    Detalle en [amigues.md](amigues.md) («Buscar en el mapa»).
  - En un proyecto: invitar integrantes (con la dirección del perfil de la persona), ver las
    invitaciones pendientes y retirarlas, sacar integrantes, ver quiénes lo gestionan, invitar a
    gestionar, cambiar roles, sacar gente, dejar de gestionar y borrar.
  - En una persona: los proyectos de los que es parte, salir de cada uno con un clic, y borrar.
- En `/mi-rincon/perfiles` también están:
  - las invitaciones de proyectos a tus perfiles de persona ("<proyecto> te invitó a sumarte"), con
    Aceptar y Rechazar;
  - todos los proyectos de los que son parte tus perfiles de persona, cada uno con su botón para
    salir;
  - la opción "No recibir invitaciones de proyectos" (de la cuenta, para todos sus perfiles de
    persona; va en `accounts.preferences`, `noGroupInvites`).
- Si la cuenta no gestiona ese perfil, da 404 (como si no existiera). Sin sesión, lleva a
  `/ingresar`.
- Sin ventanas de confirmación: borrar pide escribir el nombre del perfil en la misma página (y,
  si es un proyecto, el código por mail).

### Modelo

- El perfil es un objeto de tipo núcleo `perfil` ([objetos.md](objetos.md)) y se escribe **solo
  con `saveObject()`**. Visibilidad: la del modelo de objetos (`public`, `members`, `hidden`).
  Un perfil oculto lo ven solo les admins: para los perfiles, haberlo creado no da acceso
  (`NO_CREATOR_ACCESS` en `visibility.js`), porque quien creó un proyecto puede dejar de
  gestionarlo. Quienes lo gestionan lo ven igual en Mi rincón, porque esas lecturas pasan por
  `profile_managers` (ver abajo).
- **Quién gestiona qué** va en `profile_managers` (migración `0014_perfiles.sql`): las cuentas no
  son objetos, así que no puede ser un edge. Columnas: `profile_id` → `objects(id)` y
  `account_id` → `accounts(id)`, las dos con `ON DELETE CASCADE`, y `role`:
  - `owner` (dueñe): todo, incluso invitar, sacar gente, cambiar roles y borrar el perfil;
  - `manager`: edita el perfil, invita integrantes y los saca.

  Un perfil de persona tiene una sola fila (su dueñe). La fila de le dueñe se crea en la misma
  tanda que el perfil (opción `also` de `saveObject()`): o entran los dos o ninguno.

- **Historial**: todo guardado de un perfil deja su versión en `object_revisions` (la escribe
  `saveObject()`, decisión [0063](decisiones/0063-historial-en-todo-guardado.md)); lo de Mi rincón
  (también las imágenes que sube una cuenta) con `source = 'cuenta'`. Si alguien escribe algo en un
  perfil y después lo borra, les admins pueden ver qué decía (`historial` del conector) y
  deshacerlo. Al borrar la cuenta, **todas** las versiones viejas de sus perfiles de persona se
  borran y les saca la imagen (arriba): queda solo la versión vacía.

- **Invitaciones a gestionar** en `profile_invites`: solo el hash del mail (el mismo de
  `login_codes`), vencen a los 14 días. `invited_by` pasa a `NULL` si se borra de verdad la
  cuenta que invitó.
  - Les dueñes ven en la lista de pendientes quién mandó cada una (el mail de esa cuenta, que es
    otre dueñe del proyecto); nunca el mail invitado. Les `manager` no ven las invitaciones.
  - Si alguien deja de ser dueñe (le sacan la propiedad, le sacan de la gestión o se va), sus
    invitaciones pendientes se borran en la misma tanda. Al borrar una cuenta, también.
- **Invitaciones a ser integrante** en `profile_member_invites` (migración 0014): proyecto, perfil
  de persona, si está silenciada, cuándo se creó y cuándo vence (30 días). No es un edge ni va en
  el objeto de la persona: así la ven solo ella y quienes gestionan el proyecto, e invitar o retirar
  no le cambia la `version` al perfil de la persona (no le hace fallar lo que esté editando).
- **Integrantes**: edges `es_integrante_de` desde el perfil de una persona hacia el del proyecto, sin
  datos extra. Existen recién cuando la persona acepta: se escriben con `saveObject()` sobre su
  perfil, con la versión que está guardada en ese momento (si otro guardado se cruza, se vuelve a
  leer y se reintenta), y la invitación se borra en la misma tanda.
- **Bloqueo después de rechazar o irse** en `profile_member_blocks` (también en la migración
  0014): proyecto, perfil de persona y hasta cuándo, nada más. No es un edge porque los edges se leen
  con `getEdges()` y cualquiera que viera los dos perfiles se enteraría de que esa persona estuvo
  en el proyecto; no entra en `rate_limits` porque ahí nada dura más de 24 horas. Solo la usa
  `perfiles.js`, nunca se muestra, y las filas vencidas se borran al invitar desde ese proyecto.
- `created_by` y `updated_by` de los objetos solo los ven les admins (`forViewer()` en
  `src/lib/server/objects/read.js`): así ninguna lectura pública ni de cuentas vincula dos
  perfiles por quién los creó. Una cuenta figura como autora con el prefijo `cuenta:<id>`.

### Reglas (todas en `src/lib/server/cuentas/perfiles.js`; las páginas no deciden nada)

- Solo quien gestiona un perfil lo ve en Mi rincón y lo edita.
- Editar manda la `version` que se abrió. Si alguien guardó en el medio, no se guarda nada y
  aparece "Alguien lo cambió mientras tanto…", con lo que la persona había escrito aparte para
  que no lo pierda.
- **Sumar gestión por mail, sin revelar si ese mail tiene cuenta.** Une dueñe escribe un mail y
  la respuesta es siempre la misma (tenga cuenta, no la tenga, o ya gestione el proyecto). La
  cuenta que entra con ese mail **verificado** ve la invitación en Mi rincón → Perfiles y la
  acepta (queda como `manager`) o la rechaza.
- **Aviso por mail de la invitación.** Si hay una cuenta verificada y no borrada con ese mail (y
  todavía no gestiona el proyecto), le llega un aviso corto: "Te invitaron a gestionar un perfil en
  Kinky Vibe", con el nombre del proyecto y el link a `/mi-rincon/perfiles`. Nunca lleva el mail de
  quien invitó. Sale por el mismo camino y con el mismo remitente que los códigos para entrar
  (`deliverEmail`, que en los previews respeta `EMAIL_ALLOWLIST`).

  Cómo no revela nada: `inviteManager()` hace lo mismo antes de responder haya o no cuenta
  (permisos, límites, guardar la invitación) y **no busca la cuenta**. Buscarla, el límite por
  destinatarie y mandar el mail van en una tarea aparte (`sendInviteNotice()`) que se le pasa a
  `ctx.waitUntil`: la respuesta sale sin esperarla (`inviteNotice()` en `perfilesWeb.js`; sin
  `ctx`, como en `vite dev`, se la deja correr sin esperarla). Si el mail falla, queda en el log y
  la invitación sigue en Mi rincón igual.

- **Límites de invitaciones** (`INVITE_RATE_LIMITS`, tabla `rate_limits`), además de las 20
  pendientes por proyecto: 10 por hora por proyecto y 20 por hora por cuenta que invita (se cuentan
  siempre, así el "esperá un rato" no dice nada del mail), y 3 avisos por día a un mismo mail,
  de cualquier proyecto. Este último no se le muestra a quien invita: la invitación se crea igual y
  solo no sale el mail.
- **Integrantes: el proyecto invita y la persona acepta** (decisión de gorrite), con resguardos:
  - quien gestiona el proyecto (dueñe o manager) invita solo perfiles de persona que **puede ver**
    (`getObject` con su visibilidad), por la dirección del perfil, y **nunca uno oculto**, aunque
    sea propio. Para todo lo demás (oculto, de proyecto, borrado, inexistente) la respuesta es la
    misma: "No encontramos ese perfil de persona";
  - límites (`MEMBER_INVITE_RATE_LIMITS`): 20 invitaciones por hora por proyecto y 40 por hora por
    cuenta que invita, contadas antes de buscar el perfil;
  - hasta que acepta, la invitación la ven **solo ella** (Mi rincón → Perfiles: "<proyecto> te
    invitó a sumarte") **y quienes gestionan el proyecto** (como pendiente, y la pueden retirar).
    No aparece en el perfil del proyecto, ni en `getEdges`, ni en ningún lado más;
  - acepta o rechaza en Mi rincón; **se va con un clic cuando quiera**, sin aprobación de
    nadie, aunque el proyecto esté oculto o borrado;
  - si rechaza o se va, **ese proyecto no la puede volver a invitar por 30 días**
    (`profile_member_blocks`). Si el proyecto retira la invitación o la saca, no hay bloqueo;
  - **"No recibir invitaciones de proyectos"**: con la opción prendida, una invitación nueva se
    guarda silenciada (`silenced = 1`): ella nunca la ve ni la puede aceptar, y quien invita ve
    exactamente lo mismo que siempre (la misma respuesta y una pendiente que vence sola). Las
    invitaciones que ya tenía antes de prenderla siguen ahí para que las responda;
  - `show_members` muestra solo les integrantes que quien mira puede ver (`getEdges` pasa cada
    perfil por la visibilidad). Si une integrante pasa a oculto, deja de aparecer en todos lados,
    también en la lista de quienes gestionan el proyecto;
  - quienes gestionan no se muestran nunca, y nada vincula entre sí los perfiles de persona de
    una misma cuenta: cada uno es integrante por su lado. Solo la propia cuenta ve, en su Mi
    rincón, qué perfil suyo está en qué proyecto.
- **Acciones de dueñes con código fresco.** Hacer dueñe a alguien, sacarle la propiedad a otre
  dueñe, sacar a otre dueñe de la gestión y borrar un proyecto piden un código por mail (purpose
  `grupo`), con el mismo patrón que la contraseña en Mi rincón: "Mandame un código para
  confirmar", el campo del código y la acción, en la misma página. Así, con solo una sesión
  abierta ajena no se puede quedar con un proyecto. Lo decide `perfiles.js` (opción `stepUp` de
  `setManagerRole`, `removeManager` y `deleteProfile`), después de chequear permisos: un pedido
  sin permiso no gasta el código. Sacar a une manager, sacarse la propiedad a une misme, dejar de
  gestionar y borrar un perfil de persona no lo piden.
- **Siempre queda al menos une dueñe.** Le última dueñe no puede irse ni perder la propiedad:
  primero hace dueñe a otra persona. La condición va en la misma sentencia SQL, así dos cambios a
  la vez no pueden dejar al proyecto sin dueñe. Una cuenta borrada no cuenta como dueñe.
- Un perfil de persona no se "deja": se borra.
- Borrar es suave (`deleted_at` vía `saveObject()`), solo dueñes. Las filas de gestión y los
  edges quedan, para poder deshacerlo desde la base.
- Tope de 20 perfiles vivos por cuenta (propios y de proyectos, contando las invitaciones que
  acepta) y de 20 invitaciones pendientes por proyecto.
- Si el nombre de un perfil nuevo ya está usado (aunque sea por un perfil oculto ajeno), la
  dirección suma sola un sufijo corto al azar (por ejemplo `nombre-k3x9q`) en vez de avisar que
  existe otro. No es `-2`, `-3`…, que dirían cuántos perfiles hay con ese nombre. Cambiar el nombre después
  no cambia la dirección.

### Probarlo

- `npx vitest run src/lib/server/cuentas/permisoPerfiles.test.js "src/routes/(authed)/admin/comunidad/cuentas"`:
  el permiso apagado por defecto; sin él, 404 en todas las páginas y actions de perfiles, Mi rincón
  sin la tarjeta, invitaciones invisibles e inusables y la misma respuesta para quien invita; el
  panel (solo admins, el permiso y su registro, ocultar y borrar por `saveObject()`, "Para
  revisar" y la actividad).
- `npx vitest run src/lib/server/cuentas/perfiles.test.js "src/routes/(content)/mi-rincon/perfiles"`:
  migración y foreign keys, permisos, le última dueñe, el aviso de conflicto, invitaciones que no
  revelan cuentas (tampoco con el aviso por mail) y sus límites, integrantes (invitar, aceptar,
  rechazar, no poder invitar ocultos, irse, el bloqueo de 30 días, no recibir invitaciones, los
  límites, que invitar no cambia la versión de la persona, visibilidad), que ninguna lectura
  pública o de otra cuenta vincula perfiles ni muestra quién gestiona.

## Organizadores en el panel

Interruptor `rol_organizadore` (apagado; sin fila, apagado). Plan: `rol-organizadore`. Reemplaza
al prototipo en Mi rincón (#557). Sin migración.

- **Quién**: una cuenta con «puede tener perfiles» que gestiona (dueñe o gestore en
  `profile_managers`) un perfil que un evento **publicado** lista con el rol «Organiza». Es la
  misma regla que las respuestas de inscripción (decisión 0024). «Facilita», «Enseña» u otros
  roles no cuentan; un evento oculto o borrado, tampoco. `canManageEvent` en
  `src/lib/server/admin/organizadore.js` es la única regla.
- **Dónde**: en el panel (`/admin`), con un marco propio sin menú, buscador ni contadores.
  `/admin` lleva a «Tus eventos» (`/admin/organizo`). De cada evento suyo ve Resumen, Editar,
  Ventas (Totales y Órdenes, con el Fondo y la plata como la ven les admins), Códigos (solo los
  del evento) y la Puerta.
- **Qué puede hacer**: guardar el evento desde Editar (el mismo guardado del panel, al toque, sin
  aprobación; como `cuenta:<id>` y sin superadmin, así que el texto va con el HTML acotado,
  decisión 0004) y marcar o deshacer ingresos y entregar extras en la Puerta. Cada guardado queda
  en el historial del evento y en Actividad (`event.organizer_edit`); cada ingreso, como los de
  admins, con su cuenta.
- **Qué no** (404 aunque mande el POST a mano): reembolsar, confirmar o cancelar pagos, cargar
  entradas, vender en la puerta, ver el DNI completo, crear o pausar códigos, mails a compradores
  (Mails, el link de la transmisión, «Avisar a les compradores»), el CSV de órdenes, la lista de
  espera, Preguntas, Gastos y reparto, los links de puerta, Partes, crear o editar lugares,
  duplicar, borrar y todo el resto del panel. En «Lugar» solo elige entre los lugares públicos. Las
  imágenes, como en Mi rincón: sube y elige las suyas o las públicas.
- **Cómo se controla**: `hooks.server.js` llama a `organizerAccess` en cada pedido a `(authed)`
  (páginas, acciones y `+server.js`): ruta, método y acción tienen que estar en
  `ORGANIZER_ROUTES` y el evento tiene que ser suyo; si no, 404. Las rutas permitidas llaman a
  `requireAdminOrOrganizer`, que vuelve a mirar el evento. Una cuenta que no organiza nada, o con
  el interruptor apagado, ve el panel como siempre (sin sesión de admin, a `/login`).
- **Probarlo**: `npx vitest run src/lib/server/admin/organizadore.test.js` (otro evento, evento
  oculto, «Facilita», sin el permiso, slugs armados, POST directo a cada acción, cada ruta del
  panel, interruptor apagado, el guardado con HTML acotado y la Puerta sin ventas).

## Dónde está el código

- `src/lib/server/cuentas/`: `accounts.js` (cuentas, contraseña, borrado), `codes.js`,
  `session.js`, `orders.js` (compras de la cuenta), `savedBuyer.js` (datos guardados para la compra), `password.js`, `crypto.js`, `email.js`,
  `index.js` (los pasos de entrar con sus límites) y `web.js` (cookies, `locals.member`, mails).
- `src/lib/server/flags.js`: interruptores. Panel: `src/routes/(authed)/admin/ajustes/interruptores/`.
- Páginas: `src/routes/(content)/ingresar/` y `src/routes/(content)/mi-rincon/` (perfiles en
  `mi-rincon/perfiles/`).
- Perfiles: `src/lib/server/cuentas/perfiles.js` (reglas), `perfilesWeb.js` (formularios y
  sesión), tipo `src/lib/server/objects/types/perfil.js`, textos en `src/lib/utils/perfiles.js`.
- Permiso: `canHaveProfiles()` en `accounts.js`. Panel: `src/routes/(authed)/admin/comunidad/cuentas/`,
  lógica en `src/lib/server/admin/cuentas.js`, novedades en `src/lib/server/admin/accountEvents.js`.
- Link del encabezado y del pie de página: `accountLink` en `src/lib/utils/cuentas.js`, usado en
  `src/routes/(content)/+layout.svelte` y `src/lib/components/Footer.svelte`.

## Cómo probarlo

- `npx vitest run src/lib/server/cuentas src/lib/server/flags.test.js "src/routes/(content)/mi-rincon"`:
  códigos (vencimiento, intentos, límites), contraseñas, sesiones, borrado y compras por mail.
- `tests/cuentas.spec.js` (Playwright):
  `/ingresar` se ve y el encabezado (también a 320 px) y el pie de página llevan ahí.
- `tests/tickets/cuentas.spec.js` (juego de entradas, `vite dev`): de punta a punta, desde
  «Seguir» en `/wiki/BDSM` sin cuenta → `/ingresar` → código por mail (lo lee de la salida de
  `vite dev`, que `playwright.tickets.config.js` guarda en un archivo: `tests/tickets/devLog.js`)
  → un código equivocado no entra → el bueno vuelve a la etiqueta → «Seguir» → Mi rincón → Lo que
  sigo la muestra.
- A mano: `npm run dev`, pedir un código en `/ingresar` y copiarlo de la
  consola.

## Límites conocidos

Cosas que se sabe que no están resueltas del todo, o que se aceptaron así. Si cambia alguna,
actualizá esta lista.

- **Límites por conexión.** Alguien con muchas IPv4 distintas puede repartir pedidos entre ellas.
  El tope global de 300 mails por hora es el respaldo, pero también se puede llenar a propósito:
  mientras dure (como mucho una hora) nadie recibe códigos nuevos. Las sesiones abiertas no se
  ven afectadas. Además, como es por hora, en un día deja pasar muchos más mails que el cupo
  diario de algunos planes de Resend: un abuso sostenido podría agotar ese cupo y dejar sin mail
  las entradas hasta que se renueve. Cuánto margen hay depende del plan de Resend (lo decide
  gorrite); un tope diario atado al plan sería el arreglo.
- **Turnstile** (o una regla de rate limiting de Cloudflare en `/ingresar`) queda como opción para
  más adelante: necesita claves y configuración en el panel de Cloudflare.
- **Contraseña bloqueada por otres.** Diez contraseñas mal escritas para un mail, desde cualquier
  conexión, no dejan entrar con contraseña a ese mail por hasta 15 minutos. Entrar con
  código sigue andando.
- **Topes por día con ventana móvil.** Los topes «por día» suman las últimas 24 horas, por hora
  (`hitRateLimit` en `src/lib/server/db/rateLimit.js`), así que la medianoche ya no los reinicia.
  Un pedido rechazado no se anota (si no, seguir probando estiraría el bloqueo para siempre).
  Queda un borde: la sal de la «conexión» cambia a las 00:00 UTC, y los topes de mail + conexión
  vuelven a empezar con la sal nueva. Los topes por mail solo (10 por día) siguen contando, así
  que un mail recibe como mucho eso por día.
- **PBKDF2 con 100.000 iteraciones**, el máximo de Workers (OWASP pide 600.000). Ver "Contraseña".
- **Hash del mail sin secreto.** En `login_codes`, `rate_limits` y `profile_invites` se guarda
  `SHA-256` del mail con un prefijo fijo: con acceso a la base, se puede confirmar si un mail
  adivinado está ahí. Para que "no se guarda el mail" valga también contra eso, habría que usar
  un HMAC con una clave secreta del entorno.
- **Sesiones sin vencimiento** (P7.11). Para cortar todo: "Salir en todos lados" o cambiar
  o sacar la contraseña. Con una sesión abierta ajena se pueden ver los datos guardados (también
  el DNI, si se guardó): «Mostrar» no pide código por mail.
- **El nombre del proyecto va en el aviso de invitación.** Lo escribe quien gestiona el proyecto y llega
  con el remitente del sitio. Va escapado, pero algunos programas de mail convierten en link un
  dominio escrito ahí. Como mucho salen 3 avisos por día a un mismo mail.
- **Quienes gestionan un proyecto ven el mail de les demás**, también les `manager`. Les dueñes ven,
  además, quién mandó cada invitación pendiente.
- **Sufijo de dirección.** Si el nombre de un perfil nuevo ya está usado, el sufijo al azar no dice
  cuántos hay, pero que aparezca un sufijo sí dice que existe algún perfil (de cualquier
  visibilidad, también borrado) con esa dirección. Para que no diga nada habría que poner sufijo
  siempre, lo que cambia todas las direcciones.
- **Ids correlativos.** Quienes gestionan un proyecto ven el id de cada integrante (en el formulario
  para sacarle); dos perfiles creados seguidos por la misma cuenta tienen ids cercanos.
- **"Solo con cuenta" es cualquiera que se haga una**, con cualquier mail. Los textos de la
  visibilidad lo tienen que dejar claro.
- **Cookie sin prefijo `__Host-`.** Solo importaría si algún subdominio del sitio lo manejara otra
  gente.
- **Al borrar una cuenta**, lo que queda de ella: los proyectos que pasan a otra persona o que se
  borran por quedar sin nadie conservan sus datos y su `created_by`/`updated_by`; las invitaciones
  a gestionar para su mail se borran con la cuenta. Las filas borradas (suave) siguen en los
  backups.
- **Previews.** Cualquiera que entra a un preview es admin de demo y puede entrar con las cuentas
  de prueba en la base del preview (separada de producción, y los mails solo salen a
  `EMAIL_ALLOWLIST`).

## Pendiente (partes siguientes)

- Passkeys.
- Perfiles: página pública (con `getPublicProfile()`), subir imagen (el campo `avatar` ya existe,
  solo acepta imágenes del sitio) y lugares como tipo de perfil (B3).
- Compra con cuenta: guardar `orders.account_id` y los eventos con `requiere_cuenta` ("Recordar mi
  DNI" ya está: ver "Datos guardados para la compra").
