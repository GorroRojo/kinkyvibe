# Venta de entradas (fase 1)

> Referencia completa. Para la versión corta (qué no se puede romper, cómo probar, tareas comunes) ver [entradas.md](entradas.md); los mails, en [mails.md](mails.md); la base, en [datos.md](datos.md).

Permite que la gente compre entradas para un evento del calendario desde el sitio, pague con **Mercado Pago (Checkout Pro)** o **transferencia bancaria**, y reciba por email un **QR por entrada**. Hay **códigos de descuento**, el **Fondo KinkyVibe** (que cubre parte de cada entrada, y al que se puede aportar pagando una entrada solidaria), un **recargo por la comisión de Mercado Pago** y entradas **"a la gorra"** (cada quien elige cuánto paga; en eventos online, con el link de la transmisión en lugar de QR). Les organizadores ven quién compró en `/admin/ventas`, confirman transferencias, cargan el alias para transferir y la comisión en **Ajustes de venta** y controlan el ingreso en la puerta escaneando el QR (o tipeando el código corto de la entrada) con el celu.

> Estado: en producción, con Mercado Pago y Resend reales. El evento piloto ya vendió y los mails salieron (`lanzamiento-piloto` en el [plan](plan.md), 12/10). Lo que queda abierto antes de abrir la venta a todes está en [pendientes](#pendientes-antes-de-vender-de-verdad); los mails, en [mails.md](mails.md). En dev (`npm run dev:tickets`) los dos siguen simulados.

## Cómo se activa en un evento

Se agrega `tickets` a los datos del evento (en la base; el editor de eventos lo arma). Los eventos sin `tickets` siguen igual que siempre (con su `link` externo).

**Desde el panel (lo normal):** la sección **🎟️ Entradas** del editor de eventos, al crear o duplicar (`/admin/eventos/nuevo`) y al editar (pestaña **Editar** de la ficha del evento, `/admin/eventos/<slug>/editar`). Tiene:

- el interruptor "Vender entradas por el sitio" (apagado = sin `tickets`, se usa el `link` del evento);
- los tipos de entrada: nombre (el primero se propone como «General»), cupo **opcional** (vacío = sin límite) y **precio fijo**, **preventas** (tramos de precio: ver [Preventas escalonadas y tipos encadenados](#preventas-escalonadas-y-tipos-encadenados)) o **a la gorra** (mínimo y sugerido, con los botones rápidos que va a ver quien compra), y **«Se habilita»** (desde que abre la venta, o cuando se agote o cierre otro tipo), para agregar, quitar y reordenar. El diseño es primero para el celu (una columna) y se acomoda según el ancho del editor (container queries): en la compu, nombre y «Cómo se cobra» arriba, y precio, cupo y cierre propio en una fila pareja; los tramos se editan en `TicketTiersEditor.svelte`, uno por fila en pantallas anchas. Cada campo de un tramo cambia el tramo en su lugar y, en el modo legacy de Svelte 5, eso no le avisa al `bind:tiers` del padre: `TicketTiersEditor` reasigna la lista en cada `input` (antes, cambiar solo una fecha «Hasta» dejaba «Guardar» en «No hay cambios para guardar»; lo prueban `TicketsEditor.tramos.dom.test.js` y `tests/tickets/editor.spec.js`). Todo lo de la sección va en un `<div>` dentro del `<fieldset>`: en Chromium, si cambian los hijos directos del `<fieldset>` (por ejemplo, la lista de errores) a la vez que el contenido de una tarjeta con `container-type`, la tarjeta se queda sin contenido visible (pasaba al elegir «Preventas» con errores a la vista; lo prueba `tests/tickets/editor.spec.js`). El `id` de cada tipo sale del nombre al crearlo y **no cambia nunca** (las órdenes lo guardan), aunque se cambie el nombre;
- medios de pago, **horario de la venta** (apertura y cierre opcionales, con fecha y hora de Argentina; por defecto se puede comprar desde que se publica y hasta que empieza el evento) y el **cierre propio** opcional de cada tipo, modalidad (automática, presencial u online), **entradas en la puerta** (solo presenciales; ver abajo), recordatorios por mail y, en "Avanzado", la comisión de Mercado Pago del evento;
- **nada del Fondo**: es automático. Un aviso dice si el evento lo usa, según la etiqueta KinkyVibe, y cambia en vivo al prender o apagar "Lo organiza KinkyVibe".

Se valida en el navegador y otra vez en el servidor con las mismas reglas (`validateTicketsForm` en `src/lib/utils/ticketsEditor.js`, más `parseTicketConfig` sobre el archivo final): pesos enteros, precio > 0, mínimo ≤ sugerido, cupo entero o vacío, al menos un tipo y un medio de pago. **Al editar un evento que ya vendió** (se consultan las ventas en D1): no deja borrar un tipo con entradas vendidas o reservadas («Sacar» queda desactivado y la tarjeta dice por qué: se puede cerrar con el cupo o el cierre propio), bajar el cupo por debajo de eso ni apagar la venta (para cortarla: estado "Agotadas" o una fecha de cierre); cambiar un precio solo avisa que las compras hechas mantienen el suyo (también pasar un tipo que ya vendió de precio fijo a preventas: se acepta, y las compras hechas quedan con su precio). Si la base no responde, lo dice y el servidor vuelve a revisar al guardar. Cada tipo y cada tramo tiene una `key` local (la del `{#each}`, no se guarda) con un prefijo distinto por carga de la página, para que no choque con las de un borrador recuperado (si chocaban, el editor se colgaba). Solo se reescribe lo que cambió: comentarios, orden y claves que el editor no conoce se conservan (también dentro de cada tipo).

**A mano**, en el archivo:

```yaml
tags:
  - KinkyVibe # el Fondo KinkyVibe solo aplica a eventos con esta etiqueta (ver abajo)
tickets:
  - id: general # minúsculas, números, - o _ (va en la base de datos: no cambiarlo después de vender)
    name: General # lo que ve la gente
    price: 10000 # pesos, entero: el "Valor" de la planilla (precio COMPLETO, sin fondo)
    capacity: 40 # opcional: cupo de este tipo; sin `capacity` (o vacío) no tiene límite
  - id: anticipada
    name: Anticipada
    price: 8000 # el fondo aplica también acá
    capacity: 10
    close: 2026-10-09T23:59-03:00 # opcional: este tipo deja de venderse antes que el resto
  - id: gorra
    name: A la gorra
    a_la_gorra: { minimo: 0, sugerido: 5000 } # en lugar de `price` (ver "A la gorra")
    capacity: 100
  - id: fiesta
    name: Fiesta
    capacity: 25 # opcional, como siempre
    tiers: # en lugar de `price`: preventas (ver "Preventas escalonadas")
      - { id: preventa-1, name: Preventa 1, price: 8000, quantity: 5 } # los primeros 5
      - { id: preventa-2, name: Preventa 2, price: 9000, until: 2026-10-09T23:59-03:00 }
      - { id: fiesta, name: General, price: 10000 } # sin cantidad ni fecha: el resto
  - id: ultima-tanda
    name: Última tanda
    price: 12000
    after: fiesta # se habilita cuando «fiesta» se agota o cierra
    door_price: 14000 # opcional: precio en la puerta y en la carga a mano (si falta: el del último tramo o el fijo)
tickets_open: 2026-10-01T12:00-03:00 # opcional; antes de eso: "Abre el jueves 1/10 a las 12:00"
tickets_close: 2026-10-16T18:00-03:00 # opcional; si falta, la venta cierra cuando empieza el evento
payment_methods: [mercadopago, transferencia] # opcional; por defecto solo mercadopago
mp_fee_percent: 2 # opcional; si falta: Ajustes de venta, TICKETS_MP_FEE_PERCENT o 2 %
modalidad: online # opcional: online | presencial (ver "Eventos online")
puerta: true # opcional (presenciales): true = también en la puerta; false = "Solo anticipadas"; si falta, ver abajo
puerta_precio: $ 12.000, solo efectivo # opcional, con `puerta: true`: nota de texto libre para la página (un número solo se muestra como $); lo que se cobra es el `door_price` de cada tipo
meta_venta: plata:250000 # opcional: la meta de venta del panel (plata:<pesos netos de la comisión de MP> o entradas:<cantidad>); ver "Meta de venta"
```

- El precio que se cobra **siempre** sale de este frontmatter, leído en el servidor. El formulario solo manda el tipo, la cantidad, cómo quiere pagar (opción del fondo), el código y el medio de pago.
- **El Fondo KinkyVibe solo aplica a eventos con la etiqueta `KinkyVibe`** (decisión de la organización; también cuentan sus alias `Kinkyvibe` y `kinkyvibe`, que se resuelven con el árbol de etiquetas del sitio (de la base), no comparando texto: `isKinkyVibeEvent` en `config.js`). En un evento **sin** la etiqueta: precio de lista y nada más: no se muestra "¿Cómo querés pagar tu entrada?" (ni descuento del fondo ni solidaria / muy solidaria / Sugar), ni textos del Fondo, no se guarda fondo usado ni aportes (y el admin no muestra las columnas del fondo para ese evento, salvo que tenga órdenes viejas con montos del fondo). El servidor lo hace cumplir: `validatePurchase` ignora cualquier `option` que llegue en el POST y la orden queda `completo`, con `fondo_percent` NULL (hay tests unitarios y E2E con un POST armado). Las órdenes ya hechas no cambian.
- En los eventos KinkyVibe, **el fondo aplica a todos los tipos de entrada** y **es automático**: el porcentaje del mes sale de fondo.kinkyvibe.ar (ver [Descuento automático del Fondo](#descuento-automático-del-fondo)) y se aplica a todos los tipos con precio, redondeado al peso. **No hay fondo fijo por evento ni por tipo**: `fondo_percent` en el evento y `fondo` (pesos) en un tipo ya no existen y, si quedan en un frontmatter, se ignoran sin error. Los precios siguen a fondo.kinkyvibe.ar también durante una venta; cada orden guarda el porcentaje y los montos con los que se compró (las órdenes ya hechas no cambian). Si el porcentaje cambia entre que se cargó la página y la compra, no se cobra el nuevo sin avisar: ver [Descuento automático del Fondo](#descuento-automático-del-fondo). Los tipos **a la gorra** no tienen fondo (quien paga elige el monto). Se eligió así porque el Fondo KinkyVibe funciona como **un porcentaje de descuento sobre todo** (ver [El Fondo KinkyVibe](#el-fondo-kinkyvibe)). Con 100 % la entrada "con el descuento del fondo" queda gratis.
- `status: cancelado` o `status: agotadas` cierran la venta.
- **Cantidad:** un stepper compacto **− n +** al lado de la etiqueta (botones de 42 px, cómodos para el dedo; también se puede tipear), de 1 a `min(disponibles, 20)`: cada entrada lleva su bloque de datos y con más el formulario se vuelve inmanejable en el celu. El servidor rechaza más de 20. Cada entrada tiene su propio QR y su código corto.
- `transferencia` solo aparece si además hay datos para transferir (en **Ajustes de venta** o, si ahí está vacío, en `TICKETS_TRANSFER_INFO`); `mercadopago`, si hay `MP_ACCESS_TOKEN` (o el mock en dev). Para que no pase en silencio, si un evento tiene tildada «Transferencia» y no hay datos, el editor de eventos (sección Entradas) y el **Inicio** del panel (en «Para revisar», para los eventos que vienen y no están cancelados) avisan «Activaste transferencia pero faltan los datos en Ajustes → Cobros: por ahora no se ofrece», con link a `/admin/ajustes/cobros`. Solo reciben sí/no (`transferReady` / `transferReadyFromSettings` en `src/lib/server/tickets/index.js`), nunca los datos.
- En la página del evento, un evento sin `tickets` muestra el `link` después del texto con el mismo botón grande que «Comprar entradas» (`BotonCompra.svelte`); si es un link web, se abre en otra pestaña y dice «Se abre en <sitio>».
- En la página del evento, un evento con `tickets` no muestra el botón de inscripción del `link` (sigue al final del texto si tiene `link_text`): **después del texto** («De qué se trata»: el texto se lee antes de comprar, maqueta final de gorrite) hay un botón grande **Comprar entradas** (`src/lib/components/evento/Compra.svelte`) con el precio "desde" (con el fondo aplicado; "a la gorra" si hay tipos a la gorra) y cuántas quedan si son pocas, que lleva a la página de compra. Debajo, mientras se puede comprar (o anotarse en la lista de espera, o la venta todavía no abrió), la línea fija «Solo para personas mayores de 18 años. Puede pedirse documento en la puerta.» (`adultsOnlyText`; online, sin la puerta). La pone el código: el texto del evento no la puede sacar. El mail de las entradas lleva la misma línea, también fuera de la plantilla editable.
- **Cuántas quedan, en público:** solo se muestra un número cuando un tipo **con cupo** tiene **menos de 10** disponibles ("Quedan 7", "¡Últimas 3!", "¡Última!"; `publicLeft`/`leftText` en `src/lib/utils/tickets.js`); si no, no se muestra ni el cupo ni lo vendido. En el botón de la página del evento, solo si todos los tipos a la venta tienen cupo y entre todos quedan menos de 10. Agotado sigue diciendo "Agotada". La página de compra recibe por tipo `available` acotado a 20 (lo que se puede comprar de una vez), no el cupo real.
- **Sin cupo** (sin `capacity`): el tipo no se agota nunca. La reserva online, la venta en la puerta y la confirmación de transferencias vencidas no controlan cupo para ese tipo (`?N IS NULL OR …` en la misma sentencia); un pago aprobado tarde no queda "para revisar" por cupo; el admin muestra "vendidas (sin cupo)". `capacity: 0` sí es un cupo (agotado).
- **Entradas en la puerta** (`puerta` / `puerta_precio`, eventos presenciales; en los online se ignora), tres estados (`parseDoor` en `config.js`, `doorText` en `src/lib/utils/tickets.js`, `doorSalesOpen` en `door.js`):
  - **sin `puerta`** (los eventos de antes): todo sigue como siempre: el modo puerta ofrece **Vender en puerta** y la página pública **no dice nada** sobre la puerta;
  - **`puerta: true`**: se vende en la puerta y la página del evento y la de compra dicen "También hay entradas en la puerta: …". El precio es la nota `puerta_precio` si está (manda); si no, el que sale del «Precio en puerta» de los tipos (`doorPricesText` en `src/lib/utils/tickets.js`, con el mismo `doorPrice` que cobran la puerta y la carga a mano; gorrite, 12/10): un solo precio, «$ 12.000»; varios, «desde $ 10.000»; con tipos a la gorra, «… o a la gorra» (o solo «a la gorra»). Lo arma `getTicketsView` (`door.typesPrice`);
  - **`puerta: false`**: la página dice "Solo anticipadas: no hay entradas en la puerta." y el modo puerta **no ofrece** "Vender en puerta": en su lugar muestra "Solo anticipadas" y un botón secundario "Vender igual (pasa un límite)" (paso aparte); une admin puede vender igual confirmando el aviso (ver [Pasar límites desde el panel](#pasar-límites-desde-el-panel)); sin esa confirmación `sellAtDoor` devuelve `no-door`.
  - En el editor es la casilla "Hay entradas en la puerta", **prendida por defecto** (eventos nuevos y los que no tenían la clave). Al guardar un evento presencial con venta, siempre se escribe `puerta: true | false` explícito, así los eventos que se editan desde ahora quedan con una elección.
- Bajar el `capacity` por debajo de lo vendido no cancela nada: solo frena nuevas ventas.

## Cómo funciona

1. **Compra** (página propia: **`/calendario/<slug>/entradas`**, separada de la del evento para que el formulario no empuje hacia abajo el texto del evento; arriba, un encabezado compacto con título, fecha, lugar e imagen). Si el evento no vende por el sitio (se inscribe en otro lado o todavía no abrió la venta), la página redirige (302) a la del evento, que tiene el link real:
   - **Tres pasos: Entradas → Tus datos → Pagar.** **Entradas**: tipo (preventas/tandas), cómo pagarla (opciones del Fondo) o cuánto (a la gorra), cantidad y código de descuento. **Tus datos**: quien compra, cada entrada y las preguntas de inscripción. **Pagar**: medio de pago, condiciones, la casilla de +18 y el botón. La casilla cubre a todas las personas de las entradas, no solo a quien compra (`acceptLabel`: «La persona de esta entrada tiene…» con una, «Todas las personas de estas entradas tienen…» con varias); sigue obligatoria en el navegador y en el servidor. Arriba, un **indicador de pasos** (`StepIndicator.svelte`, el actual con `aria-current="step"`; los pasos ya hechos son botones para volver). Al cambiar de paso el foco va al título del paso.
   - **Mails mal escritos.** Al salir del campo de mail (en «Tus datos» y en la lista de espera), si el dominio parece mal escrito (`gmai.com`, `hotmial.com`, `gmail.con`…) aparece «¿Quisiste decir …@gmail.com?» con «Sí, corregilo» (`EmailTypoHint.svelte`, `src/lib/utils/emailTypos.js`: dominios válidos que nunca se tocan, un mapa exacto de errores, TLD imposibles a `.com` y una letra de distancia de los dominios grandes). Solo sugiere, en el navegador: no bloquea la compra y el servidor no rechaza nada por esto (rechazar es una decisión de gorrite). En «Pagar», antes del botón: «Te mandamos las entradas a <mail>. Revisá que esté bien.» con «Cambiarlo», que vuelve a «Tus datos».
   - **Resumen siempre a la vista** (`PurchaseSummary.svelte`): tipo, opción, cada línea del precio y el total. En pantallas anchas es una columna al costado (fija al bajar); en el celu, una barra arriba del formulario con el total y un botón **Ver detalle**. Es un solo bloque que cambia con CSS (container queries sobre el bloque de compra), así el total aparece una sola vez. Las líneas salen de `computePrice` vía `purchaseSummary` (`src/lib/utils/purchaseSteps.js`): no hay otra cuenta.
   - **Un solo formulario**: los pasos que no se ven quedan en la página con `hidden`, así ir y volver no pierde nada y se manda todo junto, igual que antes (las form actions `?/discount` y `?/buy` no cambiaron). **Sin JavaScript** se ven los tres pasos juntos (un `<noscript>` saca el `hidden` y esconde los botones de paso) y funciona como un formulario común.
   - **Validación por paso:** «Continuar» (o saltar adelante con el indicador) valida el paso con **las mismas funciones que el servidor** (`validateBuyer`, `validateHolders` en `src/lib/utils/ticketBuyer.js`, que `validatePurchase` re-exporta, y `validateAnswers`): si hay errores no avanza, los marca al lado de cada campo y lleva el foco al primero; mientras se corrige, los errores se actualizan. Con JavaScript el formulario va con `novalidate` (los avisos son los nuestros, en voseo). Al enviar se revisan los tres pasos; si el servidor devuelve errores, se abre el primer paso que los tiene (`firstStepWithErrors`).
   - **Quien compra** (uno por compra): nombre, **pronombres (obligatorios**, se guardan en la orden, `buyer_pronouns`), email (ahí van todas las entradas) y **DNI** (7 a 9 dígitos, se aceptan puntos; se guarda solo con dígitos).
   - **Con cuenta**: estos datos arrancan completados con lo guardado y el mail de la cuenta, y aparecen las casillas «Guardar mis datos para la próxima» y «Recordar mi DNI» (aparte, sin marcar). Ver [cuentas.md](cuentas.md), «Datos guardados para la compra». Sin cuenta, nada cambia.
   - **Cada entrada** (datos para el evento): nombre (como le conocen, no el del documento; «Tu nombre», el de quien compra, también lo aclara) y **pronombres (obligatorios**, hasta 40 letras; el servidor también lo exige). Al lado de "Pronombres" hay un **?** chiquito y gris (está por las dudas) que abre <https://pronombr.es> en **otra pestaña** (`target="_blank" rel="noopener"`), para no perder lo escrito. La entrada 1 copia el nombre y los pronombres de quien compra hasta que se editen ahí (sin JavaScript, si quedan vacíos se usan los de quien compra).
   - Tipo, **¿Cómo querés pagar tu entrada?** (ver [Precio](#precio-fondo-código-y-recargo)) o, en un tipo a la gorra, **¿Cuánto querés pagar por entrada?**, cantidad, código de descuento opcional (botón **Aplicar**, que valida en el servidor y muestra el total en el resumen; no aparece con un tipo a la gorra), medio de pago y la casilla de +18/condiciones.
   - **Medio de pago:** dos tarjetas del mismo alto, una al lado de la otra (en el celu, una debajo de la otra), y la explicación de cada medio debajo, en un lugar reservado (las dos explicaciones ocupan la misma celda y solo se ve la elegida): elegir uno no mueve nada (la línea del recargo también reserva su lugar). Hay un test E2E que mide que no cambie ninguna posición.
   - **Condiciones:** una sola lista con el mismo formato (`purchaseConditions` en `src/lib/utils/tickets.js`): +18 (con la puerta, que el documento se pide solo para confirmar la edad, que el nombre de la entrada no tiene que coincidir con el del documento y que no se lee en voz alta), una entrada por persona, cuándo llegan las entradas, cuánto se reserva el lugar y la política de devoluciones. Hasta qué día se puede pedir la devolución va aparte, a la vista, arriba de la casilla (ver [Política de devoluciones](#política-de-devoluciones)).
   - **Borrador en `sessionStorage`:** lo que se va completando (tipo, opción, cantidad, datos de quien compra —DNI incluido—, cada entrada, código, medio de pago y el paso, si los anteriores siguen bien) se guarda en `sessionStorage` y se restaura si la página se recarga; se borra cuando la compra sale bien (redirección a MP, a la transferencia o a las entradas). Se incluye el DNI porque `sessionStorage` es solo de esa pestaña, no se comparte con otras ni sobrevive a cerrarla, y no guarda nada que la persona no haya escrito ya en esa misma página; perder el DNI en una recarga era justamente lo molesto. **Nunca `localStorage`** (quedaría en la compu después de cerrar). La casilla de +18 no se guarda. Si el servidor devuelve el formulario con errores, mandan esos valores.
   - Con **Mercado Pago**: el servidor valida, **reserva cupo por 20 minutos** creando una orden `pending` y crea una _preferencia_ de Checkout Pro. La persona va al checkout de Mercado Pago. Solo se la manda a un link `https` de Mercado Pago (o de este sitio, el checkout simulado de dev), como con PayPal y las propinas (`isSafeCheckoutUrl`): si MP devolviera otro, la compra falla como si MP no respondiera (502 y la orden se cancela).
   - Con **transferencia**: ver [Transferencia](#transferencia).
   - Si el **total queda en $ 0** (código de 100 %, o $ 0 a la gorra con mínimo 0): no pasa por Mercado Pago; se emiten las entradas en el momento (con los mismos límites de intentos). **Una orden gratis por mail y evento** (aprobada o reservada vigente), salvo que la cuenta con sesión sea la de ese mail: la controla la misma sentencia que el cupo (`freeOnce` en `reserveOrder`) y la página responde «Con este mail ya se pidieron entradas gratis para este evento. Si es tu mail, entrá a tu cuenta con ese mail para pedir más.» (`FREE_ONCE_MESSAGE`). La puerta y la carga a mano no tienen este tope.
2. **Cupo sin sobreventa:** la reserva es una única sentencia `INSERT … SELECT … WHERE vendidas + reservadas + cantidad <= cupo` (o sin límite si el tipo no tiene cupo). D1 ejecuta cada sentencia de forma atómica y en serie, así que dos compras simultáneas no pueden pasarse. Cuentan las órdenes aprobadas y las reservas vigentes.
3. **Webhook** `POST /api/mercadopago/webhook`: verifica la firma `x-signature` con `MP_WEBHOOK_SECRET`, y **no confía en el contenido**: pide el pago a la API de MP (`GET /v1/payments/<id>`), busca la orden por `external_reference`, compara monto y moneda (ARS) y actualiza el estado de forma idempotente (las notificaciones se repiten y llegan desordenadas). Al aprobarse se crean las entradas (una por unidad, con un token aleatorio de 256 bits) y se manda el email. Si una lectura falla después de aprobar (releer la orden, revisar el cupo de un pago tardío, leer las entradas), se loguea y el webhook contesta 2xx igual: la aprobación ya quedó hecha; si no se pudo revisar el cupo de un pago tardío, la orden queda para revisar. Si el email falla, lo reintenta el cron ([mails.md](mails.md#reintento-del-mail-de-las-entradas)).
4. **Vuelta de MP** (`/entradas/<orden>/estado`): si el webhook todavía no llegó, vuelve a consultar el pago a la API igual que el webhook. Muestra el estado y, en el mismo navegador de la compra, los links a las entradas y el email completo (la cookie `kv_orders`, ver [Seguridad](#seguridad-resumen)). Mientras el pago sigue pendiente, la página vuelve a consultar sola, cada vez más espaciado (5, 10, 20 y después cada 30 segundos; 8 veces, unos 3 minutos: `nextOrderPollDelay` en `src/lib/utils/orderPolling.js`), y recarga solo la orden (`invalidate('kv:orden')`), no el layout del sitio. Después de leer la orden (y de re-consultar a MP), lo demás (la venta del evento, la cookie, las entradas, las partes del taller y los datos para transferir) se lee junto, no en fila. **Conciliación con Mercado Pago** (`reconcilePendingPayments` en `src/lib/server/tickets/reconcile.js`): si el webhook no llegó y la persona no volvió a esta página, el cron de cada 15 minutos le pregunta a MP (`findPaymentByOrder`) por las órdenes de Mercado Pago sin aprobar (pendientes, vencidas, rechazadas o canceladas sin pago) creadas hace entre 20 minutos y 72 horas, como mucho 20 por corrida. Cada orden se mira como mucho una vez por hora en sus primeras 6 horas y después cada 6 horas (un checkout abandonado no gasta un pedido por hora durante tres días); la marca es una fila de `rate_limits` con la clave `tickets:conc:<orden>`, sin columna nueva. Las ya miradas en su ventana quedan afuera en la consulta y las demás van de la mirada hace más tiempo (o nunca) a la más reciente, así ninguna queda sin mirar aunque haya muchas abandonadas. Una consulta que falla devuelve su marca (se reintenta en la corrida siguiente) y, después de 3 fallas seguidas (MP caído), la corrida deja de consultar para no demorar el resto del cron. El pago que encuentra se aplica con `processPayment`, el mismo camino idempotente del webhook (un pago ya aplicado no cambia nada; un pago tardío que pasa el cupo queda para revisar). La respuesta del cron suma `reconciled: { checked, approved, updated, failed }` (y `stopped` si cortó): `approved` son las órdenes que se aprobaron así, y cada una deja en el log `[conciliacion] orden …: pago … aplicado sin webhook (aprobada)`; `updated` son otros cambios de estado (rechazada, cancelada, reembolsada, para revisar), con su propia línea `estado actualizado sin webhook`. Si las aprobadas aparecen seguido, mirar en MP (Tus integraciones → Webhooks) los envíos fallidos.
5. **Email** (Resend): datos del evento y un QR por entrada (imagen GIF servida en `/entradas/t/<token>/qr.gif`, porque Gmail no muestra SVG) con su **código corto en grande al lado**, y link a `/entradas/t/<token>`. En eventos online, en lugar de QR: el link de la transmisión si ya está cargado, o el aviso de que llega antes del evento.
6. **Entrada** (`/entradas/t/<token>`): QR con el **código corto** al lado, en grande (ver abajo), nombre, pronombres, tipo y estado (válida / ya usada / anulada). No muestra datos de otras personas, ni la hora del ingreso (solo a admins): quien compró para acompañantes no ve a qué hora entró cada une. En eventos online muestra el link de la transmisión cuando está (solo con la compra aprobada). La tarjeta de la entrada en «Mis entradas» del bot usa la misma regla y manda el link por el chat ([telegram.md](telegram.md)). El día del evento, mientras está a la vista, avisa que está abierta para la Puerta (ver [Entrada abierta](#entrada-abierta)).
7. **Código corto de cada entrada** (`tickets.code`): 6 caracteres de un alfabeto sin ambiguos (`23456789ABCDEFGHJKMNPQRSTUVWXYZ`: sin 0/O, 1/I/L), único por evento (índice único en la base), al azar (31⁶ ≈ 887 millones). Se elige dentro del mismo `INSERT` que emite la entrada entre tres candidatos al azar no usados en el evento, así que un choque nunca hace fallar la aprobación de un pago. Sirve para tipearlo en la puerta si el QR no se puede escanear: el control de ingreso lo acepta con o sin "KV-", espacios o guiones, y lee O como 0 e I/L como 1 (letras que los códigos no usan). No reemplaza al token del QR para ver la entrada: solo lo usan les admins en el control de ingreso.
8. **Admin** (`/admin/ventas`): vendidas/cupo, reservas y recaudación bruta por tipo, y por evento **Fondo usado**, **Aportes al fondo** y **Neto del fondo**; por evento, la ficha `/admin/eventos/<slug>` con pestañas (Resumen, Editar, Ventas, Puerta, Códigos, Mails y Preguntas; Ventas tiene las vistas Totales con ventas por día y cómo pagaron y Órdenes (que también confirma las transferencias), y Mails las vistas Mandar un aviso y Plantillas, ver [panel.md](panel.md)): la lista de órdenes, exportar CSV (`/admin/eventos/<slug>/ordenes.csv`) y reenviar el mail. El control de ingreso es el modo puerta (punto 9).
9. **Modo puerta** (check-in): `/admin/checkin` elige el evento (hoy primero, después los próximos y los de los últimos 60 días, con cuántes entraron; con un solo evento hoy entra directo a ese, con «Otro evento» para volver a la lista, ver docs/panel.md) y abre `/admin/eventos/<slug>/ingreso`: pantalla completa y oscura, sin menús del panel (`bare: true`), con la pantalla siempre prendida (Screen Wake Lock, que se vuelve a pedir al volver a la pestaña). Arriba, el botón **?** abre la guía para quien está en la puerta ([Puerta: cómo hacerla](#puerta-cómo-hacerla)).
   - **Hoy se usa sobre todo en la compu** (gorrite, Mesa 8/12): la Puerta se abre más en una computadora que en el celu. Al diseñar o cambiar algo de la Puerta, que ande bien con mouse y teclado y en pantalla ancha, sin dejar de lado el celu (lo que dice «el celu» en esta sección vale también para la compu).
   - **En la compu, la lista al costado** (pantalla de 1100 px o más; pedido de gorrite, 22/11): todas las entradas del evento con buscador y «Faltan / Adentro / Todas», con ✨ en quienes vienen por primera vez y la hora de ingreso (`DoorList.svelte`). Sale de la lista que la Puerta ya guarda para sin conexión (`door.list`), así que no pide nada nuevo al servidor. Tocar una fila abre «Ver compra»; «Marcar» en una que falta la marca como un escaneo (con su código). En «Ver compra» (también en el celu), cada entrada que falta tiene «Marcar ingreso» y, si faltan varias, «Marcar a las N que faltan» (una detrás de la otra, como escaneos); las de quienes vienen por primera vez llevan ✨ «primera vez».
   - **Pauta del documento**: la tarjeta en verde (entra o se vendió) dice «Documento solo si dudás de la edad: el nombre no tiene que coincidir con el de la entrada y no se lee en voz alta.» (`DOOR_ID_GUIDELINE` en `src/lib/utils/tickets.js`, en `DoorResult.svelte`; la guía del botón **?** dice lo mismo en «Si hay un problema»). Las condiciones de compra llevan la misma aclaración.
   - **Con la entrada abierta ahora** (gorrite, Mesa, 22/11): debajo de los botones, «Con la entrada abierta ahora (N)» con el nombre y el tipo de quienes tienen la página de su entrada abierta en el celu desde hace menos de 5 minutos (probablemente están por llegar), sin les que ya entraron. Viene con la lista (`openNow` de `GET …/ingreso/lista` y de `/puerta/<slug>/lista`, cada 2 minutos), no se guarda en el celu y sin conexión no se muestra. Cómo se anota: [Entrada abierta](#entrada-abierta).
   - **Contador** "18 de 31 adentro" con el detalle por tipo y, abajo, «✨ 7 / 12 primerices ya llegaron»: cuántas personas que vienen por primera vez ya entraron, de cuántas tienen entrada aprobada (pedido de Pau, 22/11; `firstInsideCount` en `door.js`, `first` de los contadores; en una parte de un taller no va, y sin conexión lo cuenta el celu con su lista, `localCounts`). Solo aparece si de alguien se sabe; y **escáner** de QR con la cámara (API `BarcodeDetector`: Chrome en Android, Edge), con linterna y cambio de cámara si el celu los tiene. En iPhone (Safari no tiene `BarcodeDetector`) se puede escanear con la cámara del sistema: abre la página de la entrada, que a les admins les muestra el botón "Marcar ingreso" (a quien no es admin no: el form action llama a `requireAdmin`, hay tests).
   - **Resultado** en grande con vibración (y sonido opcional, apagado por defecto): verde "Adelante", amarillo "Ya ingresó" (hora y quién), rosa "Anulada", "De otro evento" o "QR inválido". Muestra la persona, pronombres, tipo, quién compró y su **email**, el **DNI parcial** (últimos 3; al tocarlo se ve completo y queda en el registro de actividad como `order.reveal_dni`, sin el número), el código y **"Primera vez en <serie>"**. "Deshacer" (queda como `checkin.undo`). Tocar el resultado abre la **compra completa**: estado, medio de pago, montos, fondo, descuento, todas las entradas de la orden con su ingreso, fechas y link a la orden.
   - **Serie de un evento** (`src/lib/server/tickets/series.js`): sus etiquetas de serie, las hijas (o nietas) de «evento recurrente», como en las páginas de series. Ya no se adivina por el slug: un evento sin etiqueta de serie no muestra nada. Es la primera vez de la persona si no hay, en ediciones anteriores de la serie (las que van antes en el orden de ediciones, por fecha), una entrada aprobada o con ingreso marcado con el mismo nombre (sin tildes ni mayúsculas) ni, si la entrada es de quien compró, una compra con el mismo email. Si ninguna edición anterior tiene entradas vendidas acá, no se muestra nada. **Antes que la historia gana el formulario**: si el evento tiene una pregunta de inscripción con «primera vez» en el texto, lo que contestó cada persona (sí/no, por entrada o por compra; `answeredFirstTime` en `series.js`) marca su entrada, en la puerta (`saidFirstTime` para un escaneo, la lista sin conexión) y en Órdenes; si no contestó, queda la historia.
   - **Escribir código** y **Buscar persona**: el código corto (ver arriba) o el link del QR; y un buscador con sugerencias mientras se escribe (desde 2 letras) por nombre y pronombres de la entrada, nombre, email y DNI de quien compró y código, sin distinguir tildes ni mayúsculas; cada sugerencia dice con qué campo coincidió (el DNI, parcial: la respuesta trae solo los últimos 3 dígitos, aunque se busque por el DNI completo, que se compara en el servidor; con un link de puerta se busca solo por el DNI entero o por sus últimos 3). Es un combobox accesible (flechas, Enter). Las sugerencias vienen de `GET /admin/eventos/<slug>/ingreso/buscar?q=` (con `requireAdmin`); el filtro se hace en el servidor en JS porque SQLite no ignora tildes. Tocar una persona marca su ingreso.
   - **Últimos escaneos**: los últimos 5 de este celu, con su estado y la hora.
   - **Sin conexión**: al entrar, el celu baja la lista de entradas del evento (`GET …/ingreso/lista`: hash SHA-256 del token, código, persona, tipo, estado, ingreso, quién compró, email, últimos 3 del DNI y primera vez; nunca el token ni el DNI completo) y la guarda en localStorage. Si se corta la conexión, valida los QR y códigos contra esa lista, marca el ingreso local y lo encola con la hora; un aviso muestra que no hay conexión, qué sigue andando (validar, buscar en la lista guardada y vender en la puerta, con la nota de que las ventas se mandan después) y qué necesita conexión (ver el DNI completo), y cuántas ventas e ingresos faltan sincronizar («2 ventas y 1 ingreso por sincronizar»). Con conexión, cuando la lista ya quedó guardada, un cartel chico verde dice «Listo para sin conexión» con la hora de la lista, para que quien está en la puerta sepa que puede seguir si se corta (`doorConnectionNote` en `src/lib/admin/doorOffline.js`). Al volver, los manda (acción `?/sync`): el servidor los aplica de forma idempotente (reintentar no duplica) y, si otra persona u otro celu ya había marcado esa entrada, gana el primer ingreso guardado y el celu muestra el conflicto. La hora del celu se acota a los últimos 3 días y a no más que ahora. La página tiene que abrirse con conexión (no hay service worker); si se recarga sin conexión no carga. Por eso, sin conexión, el aviso dice además «No cierres ni recargues esta pestaña: sin conexión no vuelve a cargar» (`keep` de `doorConnectionNote`), la flecha «←» pregunta antes de salir (diálogo en la página, «Salir igual») y la pantalla no tiene «tirar para recargar» (`overscroll-behavior-y: contain`) (auditoría de UX, V12). **La lista se borra sola del celu** (auditoría de comunidad, T21): viene con `keepUntil` (`doorListKeepUntil` en `src/lib/utils/doorListKeep.js`: 2 días después del final del evento, o de su comienzo, y nunca menos de 2 días desde que se bajó; también con un link) y, pasada esa fecha, `pruneOldDoorLists` (en `doorOffline.js`, al abrir el panel y al abrir /puerta con un link) borra la lista, los «Últimos escaneos» y lo demás guardado de esa puerta. **Nunca con algo sin sincronizar**: si queda un ingreso o una venta sin mandar, o una venta que el servidor no pudo registrar, no toca esa puerta (decisión 0035) y la borra una vez sincronizada. Una lista guardada por una versión anterior (sin `keepUntil`) se borra a los 14 días de bajada. En el navegador lo prueba `tests/tickets/puerta-sin-conexion.spec.js` (juego de entradas): con la lista guardada se corta la conexión, valida por código (y un código que no está da «Código no encontrado»), queda «1 ingreso por sincronizar» y, al volver, se sincroniza y la entrada figura como usada.
   - **Con señal pero el servidor caído** (auditoría de confiabilidad, OX1): si un escaneo no recibe respuesta en 8 segundos, o el servidor contesta con un error (500) o con «se cerró la sesión», y hay lista guardada, se valida con la lista igual que sin conexión y un cartel dice «El servidor no contesta: validando con la lista guardada de las HH:MM» (o «Se cerró la sesión (volvé a entrar para sincronizar)»), con «Sincronizar». Mientras tanto los escaneos van directo a la lista y cada 30 segundos uno vuelve a probar con el servidor; el cartel se va solo cuando el servidor contesta (un escaneo, «Sincronizar» o la sincronización de cada 2 minutos). Los ingresos quedan en la cola y se mandan solos (idempotente: lo que el servidor llegó a marcar no se duplica). Sin lista guardada, los mensajes de siempre. La decisión es una función pura, `scanFallback` en `src/lib/admin/doorFallback.js`. Antes, un error de red dejaba la puerta «sin conexión» hasta que el navegador avisara que volvió la red, cosa que no pasa si la red nunca se cortó.
   - **Colas largas** (auditoría de confiabilidad, OX2): la sincronización manda los ingresos en tandas de 500 y las ventas en tandas de 100 (lo más que acepta el servidor, `QUEUE_MAX_ITEMS` y `SALE_QUEUE_MAX_ITEMS` en `door.js`; antes una cola de más de 500 ingresos se rechazaba entera y no se sincronizaba nunca), en orden, aplicando el resultado de cada tanda al llegar. Si una tanda falla, se corta ahí, lo que queda sigue en la cola del celu y un aviso dice «No se pudo sincronizar: quedan N ingresos pendientes. Probá con «Sincronizar» o avisale a gorrite.» (`inBatches` en `src/lib/admin/doorFallback.js`).
   - **Vender en puerta** (en eventos con `puerta: false`, o pasando el cupo o las 10 entradas por venta, pide confirmar: ver [Pasar límites desde el panel](#pasar-límites-desde-el-panel)): tipo, cantidad (hasta 10 sin confirmar; tope técnico 100), **precio por entrada** (al lado de la cantidad, ya cargado con el de la puerta, `doorPrice`; se puede cambiar, ver abajo) y opción del fondo, o monto a la gorra (los montos se leen con `parseAmount`, como en la compra online: «5.000», «$ 5.000» o «5000,00» son $ 5.000, «5000.00» da error en vez de $ 500.000, y respetan el tope técnico de la compra), efectivo o transferencia ya recibida, nombre, y opcionales pronombres, DNI, email (y mandarle las entradas por mail), nombres de las otras personas y una **nota** («Agregar nota»). Crea una orden **ya aprobada** con `channel = 'puerta'` y `payment_method` `efectivo` o `transferencia` (quien vendió queda en `confirmed_by`), controla el **cupo en la misma sentencia** que la compra online (cuentan aprobadas y reservas vigentes: dos ventas a la vez no se pasan), emite las entradas y las marca adentro, todo en una transacción, y queda en el registro de actividad (`order.door_sale`). No aplica la ventana de venta, los topes por email ni códigos de descuento. Si se le mandan las entradas por mail y el evento tiene un combo, el mail lleva el código combo (ver [Códigos combo](#códigos-combo)).
     - **Una venta errada** (auditoría de UX, V12; gorrite, 26/10: **en la Puerta no hay «Anular» ni reembolso**, eso queda en el panel con su confirmación): el resultado de cada venta registrada dice «¿Te equivocaste? Ver la orden», que lleva a esa orden en Ventas › Órdenes (`orderHref` en `src/lib/admin/orderFormat.js`: `…/ordenes#orden-<id>`; la página baja hasta la orden, la marca y, si el filtro de estado la escondía, pasa a «Todas»). Una venta sin conexión que todavía no se sincronizó no tiene orden: ver «Descartar» abajo.
     - **Otro precio y nota** (gorrite, 12/10, probando la puerta con celus): en un tipo con precio, el precio por entrada se puede cambiar por lo que se cobró de verdad: entero de 0 a $ 100.000.000 (el tope de `price`; se lee con `parseAmount` a través de `parseDoorAmount` en `src/lib/admin/doorSale.js`; negativos, centavos o texto se rechazan) y el total de la venta dentro del tope técnico de la compra (`exceedsOrderMax`, como a la gorra). Se cobra como si fuera el `door_price` de esa venta: el Fondo sale de `parseDoorPrice` con el mismo porcentaje y el total de `computePrice` (sin recargo de Mercado Pago: en la puerta no hay). Si es distinto del de la puerta, el de la puerta queda en `orders.door_list_price` (migración 0063) y el panel dice «Precio cambiado en la puerta: $ 5.000 en vez de $ 12.000» (Órdenes, la hoja «Ver compra» y el resultado de la venta); el registro lo anota (`priceChanged: { from, to }` y «precio cambiado» en el resumen). **0 queda «sin cargo»** (`gratis`) como en la carga a mano, y con canal `manual`: la base solo acepta precio 0 en las manuales y a la gorra (CHECK de la migración 0010), y cambiar ese CHECK exige reconstruir `orders`, que hoy borraría en cascada `order_answers` (ítem `puerta-precio-cero-canal` del plan). Las entradas quedan adentro igual y va al registro como `order.door_sale`. Un 0 tiene que escribirlo quien vende: un `door_price: 0` de la configuración (el editor ya no lo deja guardar) sin precio escrito sigue avisando «cargala a mano», como dice arriba. La nota es la de la carga a mano: `orders.admin_note`, hasta 300 caracteres, solo en el panel (Órdenes, «Ver compra» y el resultado de la venta; nunca en mails); el registro anota solo que tiene nota (`withNote`).
   - **«¿Es esta persona?»** (gorrite, 8/12: en una fecha, 9 de 31 ventas en la puerta quedaron sin mail, sin mail de entradas ni encuesta). <a id="es-esta-persona"></a>En «Vender en puerta» del panel (solo admins, con conexión; con un link de puerta no aparece), mientras se escribe el nombre de quien compra, desde 3 letras y con una pausa, la pantalla pide `GET …/ingreso/persona?q=` y muestra hasta 5 personas con ese nombre: quienes ya compraron (órdenes aprobadas con mail, una por mail, el nombre más reciente que coincide) y las cuentas vivas con nombre guardado para la compra (`savedBuyer`, solo nombre y pronombres; ni borradas ni suspendidas). Coincide si cada palabra escrita es el comienzo de una palabra del nombre, sin tildes ni mayúsculas (`foldText`); primero las que empiezan así, después las más nuevas. Cada una muestra **solo** nombre, pronombres, «Último evento: …» y «tiene cuenta»: el pedido **nunca** trae mail, teléfono ni DNI completo, sino una referencia opaca (`o:<id de una orden>` o `a:<id de una cuenta>`) y, del DNI, solo los últimos 3 dígitos (`dniTail`, como en «Buscar persona»). Los pronombres son los de la compra que coincidió o, si estaba sin, los de su compra más nueva que los tenga o los guardados en su cuenta. Flechas y Enter eligen (en la compu), tocar elige (en el celu), Esc cierra la lista sin cerrar la hoja. Al elegir, el nombre (y los pronombres si estaban vacíos) se completan, el campo del mail se esconde y aparece «Es X: le llegan las entradas al mail que ya tenemos.» con «No es esta persona» (que saca los pronombres que se completaron, si nadie los cambió) y «Mandarle las entradas por mail» tildada. **DNI** (gorrite, 9/12): si ya tenemos su DNI, debajo del campo (que queda vacío y se puede escribir) dice «DNI: el que ya tenemos (termina en 123)» (`personDniHint`, `src/lib/admin/doorPerson.js`); el DNI completo no baja al navegador. Al vender, el servidor resuelve la referencia (`resolvePersonRef`, `src/lib/server/tickets/doorPerson.js`) y pone en la orden el mail de esa persona, su cuenta (`orders.account_id`, la de la orden si sigue viva o la cuenta con ese mail) y, **si el DNI quedó vacío**, el que ya tenemos (`storedDnis`: el de su compra aprobada más nueva que lo tenga; un DNI escrito manda, y sin DNI guardado queda vacío). El DNI sale solo de las órdenes, que les admins ya ven: el guardado en una cuenta («Recordar mi DNI») no se lee. Así recibe las entradas y después la encuesta como cualquiera. Un mail escrito a mano manda sobre la referencia; si la persona ya no está, la venta sale igual, sin mail, y el resultado lo dice. Ignorar la sugerencia (o escribir otro nombre después de elegir) deja la venta exactamente como antes. **Sin conexión no hay sugerencias** y la cola de ventas no lleva la referencia (`SALE_FIELD_RE`). Tope: 60 pedidos por minuto por admin (`rate_limits`, con un hash del login). En el registro, `order.door_sale` suma «persona sugerida» al resumen y `personMatch: 'compra' | 'cuenta'` al detalle, sin datos de la persona. Sin migración. Tests: `src/routes/(authed)/admin/eventos/[slug]/ingreso/persona.test.js`, `src/lib/admin/doorPerson.test.js` y `tests/tickets/puerta-persona.spec.js`.
   - **Vender en puerta sin conexión** ([decisión 0035](decisiones/0035-vender-en-puerta-sin-conexion.md)): el mismo formulario (con el precio por entrada y la nota), sin el DNI (sin conexión no se guarda en el celu) y, con transferencia, con la casilla «Vi que llegó la transferencia». Si con lo que sabe el celu (cupo de cuando había conexión, menos lo vendido sin conexión; 10 por venta; solo anticipadas) se pasaría un límite, avisa con el mismo diálogo, pero se puede guardar igual. La venta queda en la cola del celu (`localStorage`, `queueOfflineSale` en `src/lib/admin/doorOffline.js`) con un id del celu; sus entradas cuentan como adentro en ese celu y se ven como «pendiente de sincronizar». Al volver la conexión (o con «Sincronizar») se mandan **antes que los ingresos y en el orden en que se vendieron** (acción `?/syncSales`, `applyQueuedSales` en `door.js`): cada una pasa por la misma validación (`parseDoorSale`) y la misma función (`sellAtDoor`) que la venta con conexión, con la hora del celu (acotada como la de los ingresos); el precio cambiado y la nota viajan en la venta (`amount` y `note`), se validan otra vez al sincronizar y dan la misma orden que con conexión. Cambiar el precio **no es un límite**: no la manda a «Para revisar». Una venta guardada antes de que existiera el campo (sin `amount`) cobra el precio de la puerta; un precio inválido no se registra y queda a la vista en el celu. Es **idempotente**: el id del celu queda en `orders.client_sale_id` (índice único, migración 0051), así que un reintento devuelve la orden que ya existe. **Un límite no frena la venta**: si al sincronizar se pasa el cupo, se agotó el tipo, son más de 10, el evento es solo anticipadas o se canceló, se guarda igual con esos límites en `orders.offline_review`, sale en «Para revisar» («Venta sin conexión de … para revisar», con «Marcar como revisada» en Órdenes) y el celu muestra un aviso. **El precio es el de cuando se sincroniza**: la venta se registra con el precio en la puerta (salvo que quien vendía haya escrito otro) y el % del Fondo de ese momento, no con los de cuando se vendió. Por eso el celu manda lo que cobró (`charged_total`, el total que vio quien vendía) y, si el servidor la registra con otro total, también queda en `offline_review` (`{ kind: 'price', charged, recorded }`) y en «Para revisar»: «Se cobró $ 16.800; quedó registrada en $ 16.500». No se corrige sola: quien organiza decide. Una venta de un celu con una versión anterior (sin `charged_total`) no se compara. Si el servidor no la puede registrar (por ejemplo, un tipo que ya no existe), el celu la deja a la vista con sus datos («Cargala a mano») hasta que alguien descarta el aviso: nunca se borra sola. **Descartar una venta que todavía no se mandó** (auditoría de UX, V12): mientras está en la cola del celu, se puede descartar desde el resultado de la venta («¿Te equivocaste? Descartar esta venta»), desde «Ver compra» o desde «Opciones» › «Ventas sin sincronizar». Siempre pregunta antes con un diálogo en la página (nunca `window.confirm`) y solo la saca de la cola y de la lista local de este celu (`discardQueuedSale` en `doorOffline.js`, que sin `confirmed` no hace nada); no toca el servidor ni la plata (si se cobró, se devuelve a mano). Mientras se pregunta no se sincroniza, y con una sincronización en curso no se ofrece. Una venta que ya se sincronizó no se descarta en la Puerta: es una orden, con su «Ver la orden». Queda en el registro como `order.door_sale` (con `offline: true`) y, si pasó límites, `tickets.override`.

10. **Cargar entradas a mano** (`/admin/eventos/<slug>/ordenes/cargar`; link en el menú "Opciones" del modo puerta): invitaciones, cortesías o pagos que llegaron por otro lado. Tipo, cantidad, nombre y email (opcional) de quien recibe, nombre de cada entrada, **cómo se pagó** (cortesía / invitación, efectivo, transferencia u otro), **monto por entrada** (0 = sin cargo; la cortesía siempre es 0; se lee con `parseAmount`, igual que en la compra online y en la puerta) y una nota opcional (solo en el panel, `orders.admin_note`). Crea una orden **ya aprobada** con `channel = 'manual'` (`createManualOrder` en `src/lib/server/tickets/manual.js`, con la misma sentencia que la venta en la puerta: `insertApprovedOrder` de `door.js`), no marca el ingreso y, si hay email y se tilda, manda las entradas por mail (sin tildar no salen nunca solas: queda «mail no pedido», ver [mails.md](mails.md#reintento-del-mail-de-las-entradas)). Total 0 queda como `gratis`. Queda en el registro (`order.manual`). Límites (se pueden pasar confirmando): cupo, 20 por compra y venta cerrada (por horario, del tipo, agotadas o cancelado); "todavía no abrió" no es un límite. Migración 0010: canal `manual`, medio `otro`, precio 0 en las manuales y `admin_note`.

### Canal de venta: una sola regla

Todo lo que cuenta ventas por canal usa la misma función, `saleChannel` en
`src/lib/utils/saleChannel.js` (con `countByChannel` para sumar entradas), y cuatro columnas
(gorrite, Mesa `chica-536-canal-venta`, 4/11):

| Canal                                 | Qué entra                                                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Online**                            | la compra de la página (Mercado Pago o transferencia); una orden de antes de la columna `channel`, también |
| **En la puerta** (`puerta`)           | lo vendido con la pantalla de la puerta (`channel = 'puerta'`), también $ 0 a la gorra                     |
| **Cortesía / sin cargo** (`cortesia`) | lo que salió $ 0 (`payment_method = 'gratis'`): cortesías, $ 0 en la puerta en un tipo con precio, gratis  |
| **Cargadas a mano** (`manual`)        | cargadas a mano en el panel y cobradas (efectivo, transferencia u otro)                                    |

En ese orden se evalúa: primero la puerta, después $ 0, después la carga a mano; lo demás es
online. La usan el termómetro de Ventas de cada evento (`buildSalesChart` en
`src/lib/admin/salesChart.js`, una banda por canal), la tarjeta de ventas del Inicio
(`eventSalesTrend` en `src/lib/server/admin/inicio.js`: muestra los canales con entradas cuando
no es todo online) y la columna `canal` de `ordenes.csv` (`online`, `puerta`, `cortesía` o
`cargada a mano`). Antes había dos reglas: el termómetro ponía una cargada a mano y cobrada por
transferencia en «Cortesía», y el Inicio contaba como online todo lo que no era de la pantalla de
la puerta. Con la regla única cambia en qué columna caen algunas ventas viejas; el total no
cambia. El aviso «cada venta» del bot sigue mirando solo `channel = 'online'` (las compras de la
página, también las gratis): no cuenta ventas, dice de dónde vino la orden.

### Entrada abierta

«Con la entrada abierta ahora» en el modo puerta (gorrite, Mesa, 22/11): quién tiene la página de
su entrada abierta en el celu. `src/lib/server/tickets/presence.js`.

- **Quién avisa:** la página de la entrada (`/entradas/t/<token>`, a la que llevan el mail, Mi
  rincón y la página de la compra; es la única página con el QR: el del bot es una imagen y no
  avisa), con `POST /entradas/t/<token>/visto`, cada minuto mientras está
  a la vista (Page Visibility API: oculta, deja de avisar). Una captura de pantalla no avisa. Solo
  si el `load` dice `presence`: compra aprobada, sin ingreso, evento presencial, dentro de la
  ventana y sin ser admin (une admin que escanea el QR con la cámara no está «por llegar»).
- **El endpoint:** se autentica con el token, como la página; sin cuerpo; `no-store`. 204 si
  anotó (o ya estaba anotado), 410 si esa entrada no se anota (la página deja de avisar), 404 si no
  existe. Escribe **solo** con una entrada válida y sin ingreso, de un evento presencial, desde las
  00:00 del día en que empieza hasta el fin del día en que termina más 6 horas (como el link de
  puerta), y **como mucho una vez por minuto** por entrada: con un valor de hace menos de 50
  segundos ni lee el evento, y la escritura es condicional.
- **Qué se guarda:** solo la última vez, `tickets.last_seen_at` (migración 0086). «Abierta
  ahora» = vista en los últimos 5 minutos.
- **Se borra después del evento:** el cron de cada 15 minutos (`/api/cron/recordatorios`,
  `clearPresenceAfterEvents`) borra la de los eventos cuya ventana ya pasó (o que ya no existen) y
  cualquier valor de más de un día.
- **Sin la migración** la página avisa igual (el endpoint contesta 503 y sigue probando), la
  Puerta no muestra la sección y el cron no borra nada.

### Puerta: cómo hacerla

La guía corta para quien está en la puerta. En el modo puerta está en el botón **?** de arriba
(y en «Opciones» → «Cómo hacer la puerta»): es `src/lib/components/admin/door/DoorGuide.svelte`,
con el mismo texto que acá. Si cambia una, cambiá la otra.

**Antes de abrir**

- Abrí la pantalla **con conexión** y esperá el cartel verde «Listo para sin conexión»: la lista
  de entradas queda guardada en el celu por si se corta.
- Celu con batería (o cargador a mano) y el brillo alto. La pantalla no se apaga sola.
- Plan B en papel: si el celu se queda sin batería, anotá nombre y código de cada persona y
  cargalo después.

**Escanear**

- Apuntá la cámara al QR de la entrada (en el celu de la persona o impreso).
- **Verde «Adelante»**: pasa. Si te equivocaste de persona, «Deshacer».
- **Amarillo «Ya ingresó»**: esa entrada ya se usó (dice a qué hora y quién la marcó). No lo
  discutas en la fila: pedile el mail de la compra y avisale a une organizadore.
- **«Anulada», «De otro evento» o «QR inválido»**: no pasa con esa entrada. Probá con «Buscar
  persona» por si tiene otra a su nombre.
- En iPhone la cámara de la pantalla no lee QRs: «Escribir código» o «Buscar persona» (les
  admins también pueden abrir el QR con la app Cámara: la entrada muestra «Marcar ingreso»).

**Escribir código y buscar**

- **Escribir código**: las 6 letras y números de abajo del QR, o el link de la entrada.
- **Buscar persona**: por el nombre de la entrada, el de quien compró, el mail, el DNI o el
  código. Antes de marcar, confirmá que es esa persona (con el mail de la compra o los últimos
  números del DNI).
- No leas en voz alta el nombre del documento, el DNI ni el mail.

**Vender en la puerta** (si el evento vende en la puerta)

- «Vender en puerta»: tipo, cantidad y cómo pagó (efectivo o una transferencia que ya viste
  llegar). Las entradas quedan adentro al toque.
- Si cobraste otro precio, cambialo antes de registrar y anotá el motivo en «Agregar nota».
- Si pide confirmar (cupo lleno, más de 10 entradas o un evento solo anticipadas), frená y
  consultalo con une organizadore.

**Sin conexión**

- Si se corta, seguí igual: escanear, escribir el código, buscar en la lista guardada y vender
  siguen andando. Arriba dice cuánto queda por sincronizar.
- Cuando vuelve la conexión se manda solo; si no, «Sincronizar». **No cierres la pestaña ni
  borres los datos del navegador** con cosas pendientes.
- Si otro celu ya había marcado esa entrada, al sincronizar sale un aviso: cuenta el primer
  ingreso.

**Si hay un problema**

- La persona no aparece o la entrada no le funciona: no la dejes pasar ni la rechaces sola. Que
  espere a un costado y llamá a une organizadore.
- Dudas de edad: se puede pedir documento solo para ver la fecha de nacimiento. El nombre de la
  entrada no tiene que coincidir con el del documento.
- Si alguien está mal, se siente insegure o hay una situación de violencia, avisale enseguida a
  la persona de cuidado del evento.
- No prestes tu sesión de admin ni el celu con el panel abierto: si hace falta alguien más en la
  puerta, mejor un [link de puerta](#link-de-puerta).

Con un link de puerta la guía cambia en dos cosas: si una venta pasa un límite no se puede vender
desde ahí (llamá a une organizadore), y el link no se reenvía (si se pierde el celu, que une admin
lo revoque).

### Link de puerta

Para que alguien haga la puerta **sin cuenta de admin** ([decisión 0052](decisiones/0052-link-de-puerta.md);
auditoría de comunidad K28). Une admin lo crea en la ficha del evento (Resumen → **Links de
puerta**), solo en eventos presenciales con entradas: una etiqueta para reconocerlo («voluntarie
de la puerta») y hasta cuándo anda (por defecto, el fin del día en que termina el evento, en hora
de Argentina, más 6 horas; entre 10 minutos y 7 días desde ahora). El link se ve **una sola vez**,
al crearlo, con «Copiar». La ficha lista los links vivos (etiqueta, quién lo creó y cuándo, cuándo
vence y si ya se abrió) con **Revocar**, que lo corta al toque, también en los celus donde ya está
abierto. Como mucho 20 vivos por evento.

**Qué abre.** Solo `/puerta/<slug>` de ese evento: la misma pantalla que el modo puerta del panel
(`DoorScreen.svelte`, con la misma lógica en el servidor: `src/lib/server/tickets/doorScreen.js`)
con escanear, escribir el código, buscar, ver la compra, vender en la puerta, deshacer, la lista
sin conexión y sincronizar. Muestra lo mismo que la puerta del panel para hacer entrar a la gente
(nombre, pronombres, tipo, quién compró y su mail, los últimos 3 del DNI, la compra). **No**: el
DNI completo (`reveal` da 403), pasar límites (cupo, 10 por venta, solo anticipadas, evento
cancelado: la venta contesta «la tiene que confirmar une admin», sin diálogo, y una clave de
`override` no sirve), cobrar otro precio que el de la puerta o vender sin cargo en un tipo con
precio (a la gorra, cualquier monto desde el mínimo), qué evento es una entrada «De otro evento»,
ni ningún link al panel (volver a la ficha, órdenes, cargar a mano, otro evento). Tampoco ve lo
interno del panel: en «Ver compra» y en el resultado de una venta no van la nota interna, quién
confirmó la orden, el código de descuento ni el reembolso; el buscador no trae el token de las
entradas ni busca por su comienzo (marcar desde una sugerencia usa el código o `ticket:<id>`, una
entrada de ese evento); y donde dice quién marcó un ingreso, lo que marcó une admin dice «une
admin», sin su login de GitHub. Los [avisos de puerta](#avisos-de-puerta) le llegan solo en la
tarjeta de una entrada que escanea o marca con conexión; nunca en la lista sin conexión ni en la
búsqueda.

**Ventas sin conexión con un link.** Los límites del link valen también al sincronizar: una venta
de más de 10 entradas, de un evento sin venta en la puerta o cancelado, con otro precio o sin
cargo en un tipo con precio, vuelve al celu como rechazada (queda a la vista con el motivo, para
cargarla a mano). Solo el **cupo** sigue la regla de [0035](decisiones/0035-vender-en-puerta-sin-conexion.md):
la venta se guarda igual y queda en «Para revisar». El registro dice «con un link de puerta» y
lleva `doorLink`. Las ventas sincronizadas con un link no mandan el mail de compra.

**Topes por link** (por hora): 150 entradas vendidas (con conexión y sincronizadas; pasado el
tope, la venta se rechaza y la carga une admin) y 40 mails de compra (solo en ventas con
conexión; pasado el tope, la venta queda y el mail no sale, tampoco después: «mail no pedido»).
En iPhone se usa «Escribir código» o «Buscar persona» (abrir el QR con la app Cámara lleva a la
página de la entrada, que marca el ingreso solo para admins).

**Cómo funciona** (`src/lib/server/tickets/doorLinks.js`, tabla `door_links`, migración 0067):

- El token es al azar (32 bytes en base64url); en la base queda solo su SHA-256 (`token_hash`).
- El link es `https://kinkyvibe.ar/puerta#<token>`: el token va en el **fragmento**, que el
  navegador no manda al servidor, así que no queda en los registros de pedidos ni en el Referer.
  La página `/puerta` lo saca de la dirección y lo manda en el cuerpo de un POST (`?/entrar`,
  con tope de 20 intentos cada 10 minutos por conexión, con la IP anónima). Si es de un link vivo
  deja la cookie `kv_puerta` (httpOnly, `SameSite=Strict`, solo para `/puerta`, vence con el link)
  y abre `/puerta/<slug>`. «Cerrar la puerta en este celu» (Opciones) la borra, junto con la lista
  guardada en el celu (solo sin nada por sincronizar ni ventas sin registrar).
- **Lo guardado en el celu.** La puerta con link guarda aparte de la del panel
  (`kv-puerta-link:<slug>` y `kv-puerta-link-recent:<slug>` en localStorage; la del panel usa
  `kv-door:`), así lo que se borra de un link nunca toca lo del panel. Cuando el servidor contesta
  403 (el link venció o lo revocaron) o pasa el vencimiento del link (al abrir la pantalla y cada 30
  segundos, aunque no haya conexión), se borran la lista sin conexión (nombres, mails), los ingresos
  marcados sin conexión y los últimos escaneos, pero **nunca las ventas sin mandar** ni las que el
  servidor no pudo registrar (una venta que pasó no se pierde, [0035](decisiones/0035-vender-en-puerta-sin-conexion.md)):
  la pantalla avisa «Quedaron N ventas sin mandar: mostráselas a une admin para cargarlas», con
  «Ver las ventas». Si en ese celu se abre otro link vivo del mismo evento, se mandan con ese link
  (con sus límites; un reintento no duplica, `client_sale_id`). Con un link tampoco se ofrece
  «Descartar» una venta sin mandar ni «¿Te equivocaste? Ver la orden» (eso es de la puerta del
  panel). Abrir `/puerta` sin un link vivo
  hace lo mismo con todas las puertas con link guardadas, muestra las ventas que quedaron y deja
  borrarlas a mano («Ya las cargó une admin»). **Revocar no llega a un celu sin conexión**: ese
  celu sigue con la lista hasta que vence el link o vuelve a hablar con el servidor.
- En **cada** pedido de `/puerta/<slug>` (la página, cada acción y los tres GET: `buscar`,
  `compra`, `lista`) `requireDoorLink` vuelve a mirar la base: el link existe, es de **ese**
  evento, no venció y no se revocó; si no, 403 (y borra una cookie que ya no sirve). Además, un
  tope de 3000 pedidos por hora por link.
- La cookie no es una sesión de admin: no toca `locals.user`, así que el resto del panel
  (`requireAdmin`) no la reconoce y sigue pidiendo GitHub.
- Los ingresos y las ventas quedan a nombre de `puerta: <etiqueta>` (`checked_in_by`,
  `confirmed_by`). En el registro de actividad, cada acción hecha con un link (ingreso, «ya
  ingresó», deshacer, venta, sincronizar, ver una compra) queda como `puerta:<id del link>`, con
  `doorLink` en el detalle. Crear y revocar quedan como `door_link.create` y `door_link.revoke`.
  El token nunca se guarda ni se loguea.
- `/puerta` no se indexa, no se guarda en la caché del borde, no se cuenta en las visitas, no se
  puede meter en un iframe y no carga el beacon de Cloudflare Web Analytics (`hooks.server.js` lo
  saca del HTML, `src/lib/server/analyticsBeacon.js`), así ningún script de terceros ve el
  fragmento con el token.

Las pruebas (`src/routes/puerta/puerta-link.test.js`) cubren el token (solo el hash, cambiado,
cortado), vencido, revocado, de otro evento, cada acción y cada GET con un link ajeno, el DNI
completo, los límites (también al sincronizar ventas sin conexión), el precio, lo interno del panel
en «Ver compra», el buscador sin token, los topes de entradas y de mails, el beacon, que la puerta
del panel sigue igual, el registro sin el token, que la puerta del panel, la ficha, órdenes,
exportar, reembolsar y mails no reconocen la cookie, y que solo une admin crea y revoca.

### Extras

[Decisión 0056](decisiones/0056-extras-en-la-compra.md), plan `extras-compra`. Cosas que se suman a
la compra de entradas (tragos, una remera…), se pagan juntas y se entregan en la puerta o en la
barra. Sin interruptor: el que tenía (`extras`) se sacó porque ya estaba prendido en producción
(gorrite, Mesa 29/11: «ya no hace falta el interruptor»). Un evento sin extras no cambia nada (lo
que llegue en el formulario se ignora). El editor muestra la sección en crear, duplicar y editar,
no en la importación de la planilla.

**En el evento** (sección **Entradas** del editor, «Extras», dentro de `TicketsEditor.svelte` (prop `showExtras`) y
`src/lib/utils/extrasEditor.js`; en el evento, la clave `extras` junto a `tickets`):

```yaml
extras:
  - id: trago # sale del nombre al crearlo y no cambia nunca (va en las órdenes)
    name: Trago # hasta 40 letras
    price: 3000 # pesos, entero > 0
    description: Con o sin alcohol, en la barra # opcional, hasta 120
    capacity: 100 # opcional: tope total (aprobadas + reservas vigentes)
    per_order: 4 # opcional: máximo por compra (si falta, 20)
```

Hasta 10 por evento. **Un extra que ya vendió (o tiene reservas vigentes) no se puede sacar**, como un
tipo de entrada (gorrite, 5/11): la × de su tarjeta queda apagada con «Tiene vendidos o reservados:
no se puede sacar; para dejar de venderlo, poné el tope en 0.», y el servidor lo vuelve a revisar al
guardar con lo de la base (`extrasSalesFor` en `src/lib/server/tickets/editor.js`,
`extrasSoldErrors` en `ticketsEditor.js`). Para dejar de venderlo, el tope en 0 (aunque ya haya
vendido más). Se validan con las mismas reglas en el navegador y en el servidor
(`parseExtras` en `src/lib/utils/extras.js`); en la venta, unos extras que no se entienden quedan
en «sin extras» y nunca frenan la venta de entradas (`config.extras`).

**En la compra** (`/calendario/<slug>/entradas`, paso «Entradas», después del código): cada extra
con su precio, su descripción y un stepper − n + (0 por defecto; `ExtrasPicker.svelte`, campos
`extra_<id>`). El resumen suma una línea por extra («Trago (2 × $ 3.000)») y el total es lo que se
paga. El servidor vuelve a validar el máximo por compra y lo que queda.

**Precio** (`computePrice` con `extras`, la misma función en el formulario y en el servidor):

1. Las entradas como siempre: Fondo (u aporte) y código de descuento **solo sobre las entradas**.
2. Los extras a precio de lista (`extras` = Σ precio × cantidad): **sin Fondo ni código**.
3. Recargo de Mercado Pago sobre **entradas + extras** (todo lo que se paga por MP).
4. `total` = subtotal − descuento + recargo (lo de las entradas, con el recargo de todo) y
   `paid` = `total` + extras: lo que se paga.

La orden guarda `extras_amount` (migración 0077) y una fila por extra en `order_extras` (nombre y
precio copiados al comprar, cantidad y `delivered`). Los CHECK de `orders` no cambian: `total`
sigue cerrando como antes. Lo que se paga en total es `total + extras_amount` (`orderPaid`): eso
cobra la preferencia de MP (un solo ítem «… + extras») y eso compara el webhook; la transferencia
muestra y pide ese monto. Con extras siempre hay algo que pagar: una compra con un código de 100 %
y extras no es gratis.

**Tope sin sobreventa:** cada extra se inserta en la misma tanda que la orden con una sentencia
que mira lo tomado (aprobadas + reservas vigentes, como el cupo de las entradas). Si no alcanza,
inserta cantidad 0, el CHECK `extras_stock` falla y D1 deshace la tanda entera, con la orden: la
compra contesta «Se agotó un extra mientras comprabas: revisá los extras.» con lo que queda de cada
uno (`src/lib/server/tickets/extras.js`).

**Dónde se ven**:

- el mail de la compra y el de la transferencia: una línea por extra en el desglose
  («2 × Trago: $ 6.000») y el total pagado (`withOrderExtras` en `index.js`, `priceLines`);
- la página de estado de la compra y la de cada entrada («Extras de la compra: + 2 × Trago»);
- Ventas › Órdenes: suman a «Pagó $ 14.000» y van en el desglose de abajo («2 × Trago
  $ 6.000»; ver [La plata de cada orden en Órdenes](#la-plata-de-cada-orden-en-órdenes));
- `ordenes.csv`: dos columnas después de `total`, `extras` («2 × Trago (1 entregado)») y
  `monto_extras` (solo en la fila de la entrada 1, como los demás montos);
- Ventas › Totales: «Extras» aparte de «Recaudado» (que sigue siendo lo de las entradas), con
  vendidos, entregados y lo que sumó cada uno (`extrasSummary`, órdenes aprobadas).

**En la puerta y la carga a mano:** «Vender en puerta» y «Cargar entradas a mano» suman los extras
del evento, a precio de lista y con su tope (une admin que pasa límites, sin tope). En una
cortesía cargada a mano los extras van sin cargo. **Sin conexión, la puerta no vende extras** (el
bloque se esconde: la venta sin conexión no los llevaría).

**Canje («Entregar 1»):** al escanear una entrada con conexión en la puerta (la del panel y la del
link), la tarjeta muestra los extras de su compra («2 × Trago · 0 entregados») con **Entregar 1**.
Cada toque es un único `UPDATE` condicional (`delivered < quantity`, compra aprobada, entrada de
ese evento): dos celus a la vez nunca entregan de más. Cada entrega queda en Actividad
(`extras.deliver`, con el link si fue con uno).

#### Link de barra

Para pasarle la info a la barra sin cuenta: en la ficha del evento (Resumen → **Links de puerta**),
en un evento con extras, «Para» → **La barra (solo extras)** crea un
**link de barra**. Es el mismo modelo que el [link de puerta](#link-de-puerta) (token al azar en el
fragmento, `https://kinkyvibe.ar/barra#<token>`, en la base solo su hash, vencimiento, «Revocar»,
cada pedido mirado de nuevo, tope de pedidos) con otro alcance (`door_links.scope = 'barra'`,
cookie `kv_barra` solo para `/barra`):

- abre **solo** `/barra/<slug>` de ese evento: escanear el QR, escribir el código o buscar por el
  nombre de la entrada, y entregar extras de a uno;
- de la persona, **solo el nombre de la entrada**: nada de quien compró (ni mail ni DNI), ni
  ingresos, ni ventas, ni otro evento;
- arriba, el resumen por extra: «Trago: vendidos 34 · entregados 12»;
- un link de barra **no abre la puerta** y uno de puerta no abre la barra: el hash del token lleva
  un prefijo por alcance (el código de antes ni lo encuentra) y además se compara `scope`;
- cada entrega queda en Actividad como `barra:<id del link>`; `/barra` no se indexa, no se cachea,
  no se cuenta en las visitas, no va en un iframe y no carga el beacon, como `/puerta`.

Necesita conexión (no hay lista sin conexión).

**A CONFIRMAR** (decisiones de la sesión para avanzar, no de gorrite):

- los textos dicen «2 × Trago» (no «2 tragos»): el nombre lo escribe quien organiza y el plural en
  castellano no se adivina bien;
- en una cortesía cargada a mano los extras van sin cargo;
- la puerta sin conexión no vende extras;
- `refunded_amount` (reembolso parcial informado por MP) sigue con tope en `total`; un reembolso
  total devuelve todo lo pagado por MP (entradas y extras);

Pruebas: `src/lib/utils/extras.test.js` (precio, tope, textos, CSV),
`src/lib/server/db/migration0077.test.js` y `src/routes/barra/extras-barra.test.js` (reserva con
tope, pago de MP, compra con extras y CSV, «Entregar 1» en la puerta, link de barra).

### Pasar límites desde el panel

Decisión de gorrite: la producción de un evento es caótica y el sistema tiene que ser versátil. Une admin puede pasar **cualquier límite de venta** en tres lugares, siempre con aviso y confirmación explícita, y queda en el registro de actividad:

| Dónde                                                             | Qué se puede pasar                                                                                                                      |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Vender en puerta** (modo puerta)                                | cupo del tipo, 10 por venta, evento cancelado, evento solo anticipadas (`puerta: false`)                                                |
| **Confirmar una transferencia** que llegó tarde (reserva vencida) | cupo del tipo (los lugares ya se ocuparon)                                                                                              |
| **Cargar entradas a mano**                                        | cupo del tipo, 20 por compra, venta cerrada (horario, cierre del tipo, agotadas, cancelado), tipo encadenado que todavía no se habilitó |
| **Confirmar una transferencia** de un tramo de preventa           | cantidad del tramo (si se llenó mientras la reserva estaba vencida; el precio ya quedó fijo)                                            |
| **Confirmar una transferencia** de un evento cancelado            | evento cancelado («El evento está cancelado.»; nada se cancela ni reembolsa solo, decisión 0044)                                        |

Los topes por email y por conexión de la compra pública (`HOLD_LIMITS`, límites por cliente) no existen en estas acciones del panel: no hay nada que pasar.

Cómo funciona (`src/lib/server/tickets/overrides.js`):

1. El servidor calcula qué límites se pasarían (`doorSaleLimits`, `transferLimits`, `manualOrderLimits`).
2. Si se pasa alguno y el pedido no trae la confirmación, la acción contesta **409 con `needsConfirmation`**: la lista de límites con un mensaje ("El cupo de «General» ya está completo (50 / 50): quedarían 52 / 50, 2 entradas de más.") y una **clave** que describe exactamente esos límites.
3. La página muestra un **aviso en la página** (`OverrideDialog`, nunca `window.confirm`) con la lista de límites; alcanza con el botón que confirma (sin casilla extra; el foco arranca en "Cancelar"). Si le admin confirma, reenvía el formulario con `override=<clave>`. Si algo cambió entre el diálogo y la confirmación (otra venta), la clave ya no coincide y vuelve a preguntar.
4. Con la clave correcta, la función pasa `override: true` y la sentencia no controla el cupo. Se anota la acción de siempre (con `overrides` en el detalle) y una fila aparte `tickets.override`: "Pasó límites de entradas (venta en la puerta): cupo de «General» +2 (52 / 50)".

La **compra pública no cambia**: `override` solo lo leen acciones del panel después de `requireAdmin`; `reserveOrder` no tiene override, y mandar `override` en `?/buy` no hace nada (hay tests). Con más vendidas que cupo, el panel muestra "52 / 50" con una marca (`CapacityBar`) y "quedan" nunca es negativo.

### Avisos de puerta

Personas que la organización no admite en los eventos que organiza Kinky Vibe ([decisión 0053](decisiones/0053-avisos-de-puerta.md)). El sistema **avisa y nunca frena**: decide quien está en la puerta, después de hablar con la organización.

- **Dónde se cargan:** Comunidad › **Avisos de puerta** (`/admin/comunidad/avisos-de-puerta`), solo admins (`requireAdmin` en la página y en cada acción). Es el único lugar donde se ve el motivo.
- **Quién es:** un aviso es de un **mail** y, si el mail es de una cuenta (no borrada), también de esa **cuenta**; nunca de un nombre. Siempre se guarda el **hash** del mail (`email_hash`; `noticeEmailHash`: SHA-256 de `puerta:aviso:<mail normalizado>`, con un prefijo propio para que no se cruce con los otros hashes de mail de la base) y, si hay cuenta, también `account_id`. Coincide con las órdenes de esa cuenta y con las órdenes cuyo mail da el mismo hash (también el mail actual de la cuenta, si cambió). Para avisar alcanza con comparar, así que el mail no se guarda como texto, sino como código; el panel tampoco puede mostrarlo: la fila dice «Mail (guardado como código)» y se encuentra con «¿Hay un aviso para este mail?» (por POST, para que el mail no quede en la dirección). Límite conocido: quien tenga acceso a la base y sospeche de un mail puede confirmar si tiene aviso calculando el hash.
- **Coincide por quien compró, no por quien entra:** se mira la orden (su cuenta y su mail), porque las entradas solo tienen mail propio si se pasaron a otra persona ([Pasar una entrada](#pasar-una-entrada)) y eso no se mira. Todas las entradas de una compra hecha por una persona con aviso lo muestran (también las de sus amigues), y una persona con aviso que entra con una entrada comprada por otra persona no aparece. Lo dice «Cómo funciona» en el panel.
- **El mail se compara exacto**, salvo mayúsculas y espacios al principio y al final (`normalizeEmail`). Si la persona usa otras variantes de su mail, se carga un aviso por cada una.
- **Es un registro propio de la organización, con vencimiento:** borrar la cuenta (`deleteAccount`, que no se toca acá) no lo apaga. La cuenta queda marcada como borrada y sin mail, y las órdenes sin cuenta, pero el aviso sigue por el hash del mail (compras nuevas sin sesión con ese mail y las entradas que ya tenía) hasta que vence o une admin lo quita. Si la fila de la cuenta se borrara de verdad, `account_id` pasa a `NULL` y queda el hash.
- **Dos admins a la vez:** si dos cargan el mismo mail al mismo tiempo, el índice único deja entrar a uno y al otro le dice «Ya hay un aviso vigente…» (no un error).
- **Vence siempre:** 6 meses, 1 año o una fecha de hasta 2 años (`doorNoticeExpiry` en `src/lib/utils/doorNotices.js`). «Renovar» lo hace vencer de nuevo desde hoy. Uno vencido nunca avisa, aunque todavía esté en la tabla.
- **Cron** (el de los recordatorios, cada 15 minutos; `runDoorNoticesCron` en `src/lib/server/tickets/doorNotices.js`): borra los vencidos (cada uno queda en Actividad como `door_notice.expire`, «automático») y, **14 días antes** de que venza uno, manda **un** mail a la casilla de la organización (la de los comprobantes, `replyToAddress`) para renovarlo o dejarlo vencer, con las fechas y el link al panel, sin el motivo ni el mail de la persona. Se marca `reminded_at` antes de mandar: sale una sola vez; si el envío falla, se suelta para la corrida siguiente. Renovar vuelve a avisar antes del nuevo vencimiento.
- **Solo en eventos de Kinky Vibe:** la etiqueta KinkyVibe («Lo organiza KinkyVibe» en el editor), resuelta con el árbol de etiquetas por `isKinkyVibeEvent`, la misma regla del Fondo (`parseTicketConfig` la guarda como `fondoEnabled`; `isKinkyVibeDoor`). En los demás eventos nunca aparece.
- **En la puerta:** al escanear, buscar (sugerencias), validar sin conexión o vender en la puerta, la tarjeta de la entrada lleva `notice: true` si quien compró coincide (mail de la orden o cuenta de la orden) y la pantalla muestra solo **«Avisá a la organización antes de dejar pasar»** (`DOOR_NOTICE_TEXT`), en `DoorResult`, en las sugerencias de «Buscar persona» y en la puerta por Telegram (`notice` en la respuesta de la Mini App). Nada más del aviso viaja al celu: ni motivo, ni quién lo cargó, ni vencimiento. El ingreso se marca igual (si hace falta, «Deshacer»). La lista sin conexión lleva el mismo sí/no.
- **La marca en el celu vence:** la lista sin conexión trae `noticeUntil` (`doorNoticeKeepUntil`: 3 días después del final del evento, o de su comienzo, y nunca menos de 3 días desde que se bajó). Pasada esa fecha, el celu saca `notice` de lo guardado en localStorage (`stripStaleNotices` al leer y al guardar, y `pruneDoorNotices` en todas las listas guardadas cada vez que se abre el panel). El resto de la lista y lo que falta sincronizar no se tocan.
- **Con la cámara del celu** (`/entradas/t/[token]`, la página de la entrada): si la abre une admin y el evento es de Kinky Vibe, el bloque de admin muestra el mismo texto (`adminNotice` en el `load` y `notice` en la respuesta de «Marcar ingreso»; el texto llega del servidor, no está en el JavaScript de la página). Para quien no es admin, la respuesta es exactamente la de siempre: no lleva el campo ni hace la consulta de los avisos. La página no se guarda en cachés compartidas (`cache-control: private, no-store` de `src/routes/entradas/+layout.server.js`, y `/entradas` está fuera de la caché de 1 minuto, decisión 0049).
- **Cualquier pantalla de puerta nueva** usa `doorNoticeMatcher` + `ticketCard(…, { notice })` (en el modo puerta, `noticesFor` de `doorScreen.js`, que con un link solo los da para la tarjeta de un escaneo) y muestra solo `DOOR_NOTICE_TEXT`.
- **Link de puerta** (`/puerta/<slug>`, para quien no es admin; decisión 0052): como dice la decisión 0053, recibe `notice` **solo** en la tarjeta de una entrada que escanea o marca con conexión (`?/checkin`: el QR, el código o `ticket:<id>` desde una sugerencia), y `DoorResult` muestra el mismo cartel que ve une admin. Nunca en la lista sin conexión (que tampoco lleva `noticeUntil`), ni en las sugerencias de la búsqueda (`searchRows` con `forLink`), ni en la tarjeta de una venta en la puerta: ahí el servidor ni consulta los avisos (`noticesFor` en `src/lib/server/tickets/doorScreen.js` devuelve `null` con un link salvo para `checkinAction`) y no manda el campo, ni en `false`. Así, sin ser admin, no se puede bajar quién tiene aviso. El celu, por las dudas, tampoco guarda `notice` en la lista de un link (`stripStaleNotices` con `link`).
- **Privacidad:** el motivo (opcional, hasta 500 caracteres) solo se ve en la página del panel; nunca va a la puerta, a la entrada de la persona, a sus mails, a los CSV ni a Actividad. Cargar, renovar, quitar y vencer quedan en Actividad (`door_notice.add` / `renew` / `remove` / `expire`) con quién y cuándo, sin el mail ni el motivo (solo el id del aviso y el vencimiento). Los logs del cron llevan solo cuántos. Los backups de la base sí incluyen la tabla (son la copia para restaurar): un aviso quitado o vencido sigue en Time Travel de D1 (30 días) y en los backups (nocturnos 30 días, mensuales 12 meses y el del primero de cada año, que se guarda siempre; ver [workers-migracion.md](workers-migracion.md#backups-de-la-base)). El panel lo dice en «Cómo funciona».
- **Sin la migración** (`0068_avisos_puerta.sql`, tabla `door_notices`) la puerta anda como siempre, sin avisos, y la página del panel dice que falta.

### Preventas escalonadas y tipos encadenados

Decisión de gorrite (B6): las dos cosas. Lógica pura en `src/lib/utils/ticketTiers.js` (servidor y navegador), lectura del frontmatter en `config.js` (`parseTiers`, `withTier`, `typeAvailability`), reserva en `orders.js`.

**Tramos dentro de un tipo** (`tiers`, en lugar de `price`): una lista ordenada de 1 a 10 tramos `{ id, name, price, quantity?, until? }`.

- **El tramo vigente es el primero que todavía no llegó a su cantidad ni a su fecha.** Por cantidad ("los primeros 5 a $ 8.000"), por fecha ("hasta el 9/10 a $ 8.000") o las dos (lo que llegue primero). Un tramo sin cantidad ni fecha es "el resto" y tiene que ir último (si no, el editor y `parseTicketConfig` lo rechazan: los que siguen nunca se venderían). Si no queda ningún tramo vigente, el tipo está agotado.
- Cuentan las entradas **aprobadas y las reservas vigentes de ese tramo**, igual que el cupo. Si una reserva vence, su lugar vuelve a su tramo (puede volver a verse "Preventa 1" un rato).
- El `capacity` del tipo sigue siendo el cupo total (opcional). Lo que se puede comprar es el menor entre lo que queda del cupo y lo que queda del tramo.
- **Tramos que suman menos que el cupo** (todos con cantidad, ninguno «el resto»): online se venden como mucho la suma de los tramos; cuando se terminan, el tipo figura «Agotado» aunque quede cupo, y el resto solo se vende en la puerta o se carga a mano (las dos cuentan para el cupo y no gastan tramos). Puede ser a propósito, para guardar lugares para la puerta: el editor no lo bloquea, solo avisa cuántas se venden online y qué pasa con las otras (`tiersOnlineMax` en `ticketsEditor.js`; auditoría de plata, D25).
- `id` de cada tramo: como el de los tipos, sale del nombre al crearlo en el editor y **no cambia nunca** (las órdenes lo guardan en `orders.ticket_tier`, migración `0016_preventas.sql`). Con ventas, el editor no deja borrar un tramo vendido ni bajarle la cantidad por debajo de lo vendido o reservado; cambiar precios solo afecta compras nuevas.
- **Precio "pleno"**: en un tipo con tramos, `price` es el del **último** tramo. Lo usan las pantallas del panel. La venta en la puerta y la carga a mano **no gastan lugares de las preventas** (`ticket_tier` NULL), aunque sí cuentan para el cupo. _Confirmado por gorrite._
- **Precio en la puerta y en la carga a mano, por tipo** (decisión de gorrite: un evento puede tener varios precios en la puerta): cada tipo puede tener `door_price` (opcional, entero desde 0, mismo tope que `price`; a la gorra no). **Un precio en puerta de $ 0 no es una venta sin cargo**: si el precio de la configuración es 0 (y no es a la gorra) y quien vende no escribió un precio, `sellAtDoor` contesta `free-door` antes de tocar la base y la pantalla (con o sin conexión, y la cola al sincronizar) dice «Esta entrada es sin cargo en la puerta: cargala a mano.». Una entrada sin cargo en la puerta es una decisión de quien vende en esa venta: escribe $ 0 en el precio por entrada (ver «Otro precio y nota» arriba) y queda `gratis` con canal `manual`. El editor no deja guardar un «Precio en puerta» de $ 0; `parseDoorPrice` sigue leyendo un `door_price: 0` ya guardado (no apaga la venta en la puerta de un evento ya configurado). Se cobra `door_price` si está; si no, el del último tramo; en un tipo sin tramos, su precio fijo. Los eventos sin `door_price` siguen igual. Una sola función pura, `doorPrice(type)` en `ticketTiers.js`, que usan la venta en la puerta (`sellAtDoor` y la pantalla del modo puerta, que muestra el precio de cada tipo), el monto sugerido de la carga a mano y el editor («Precio en puerta» en cada tipo, con lo que se va a cobrar). El Fondo se calcula sobre el precio que se cobra (`parseDoorPrice` en `config.js`). El `puerta_precio` del evento es **solo una nota** para la página: no cambia lo que se cobra.
- **El Fondo** se calcula sobre el precio de cada tramo (`round(precio × % / 100)`), y los códigos de descuento y el recargo de MP van sobre ese subtotal, como siempre. A la gorra no puede tener tramos.

**Precio en el servidor, sin carreras:**

1. `?/buy` toma un solo "ahora" y lee lo tomado por tipo y por tramo (`getTaken`); elige el tramo vigente (`typeAvailability`) y arma el tipo "efectivo" (`withTier`: precio y fondo del tramo).
2. El formulario manda el id del tramo que vio la persona (`tier`, campo oculto) **solo para avisar**: si no coincide con el vigente, no se reserva y se contesta "El precio cambió: «General» ahora está en «Preventa 2» ($ 9.000). Revisá y confirmá de nuevo." Nunca se cobra otro precio sin que la persona lo vea. Toda respuesta con error de `?/buy` para un tipo con tramos lleva el tramo vigente (`tier`: id, nombre, precio y fondo) y la página de compra muestra ese tramo y ese precio y lo manda en el campo oculto (`withCurrentTier` en `src/lib/utils/tickets.js`; SvelteKit no vuelve a cargar la página después de un error), así confirmar de nuevo pasa sin recargar. Un `tier` inventado o el de un tramo más barato no sirve de nada (el precio lo elige el servidor).
3. **Una compra entra entera en un tramo** (un solo precio por orden, que es lo que guardan `unit_price` y sus `CHECK`): si pide más de lo que queda a ese precio, contesta "En «Preventa 1» quedan 2 entradas a este precio: comprá esas ahora y, si querés más, hacé otra compra." La página ya limita la cantidad a lo que queda en el tramo. _Confirmado por gorrite_ (la alternativa, partir una compra en dos precios, cambia el esquema de órdenes).
4. `reserveOrder` controla **en la misma sentencia** `INSERT … SELECT … WHERE` el cupo del tipo y la cantidad del tramo (aprobadas + reservas vigentes con ese `ticket_tier`), así que dos compras simultáneas no pueden pasarse de un tramo. La fecha del tramo se mira con el mismo "ahora". Si el tramo se llenó en el medio devuelve `reason: 'tier'` y `?/buy` vuelve a elegir y avisa del precio nuevo.
5. Un pago de Mercado Pago que llega tarde se acepta como siempre (con el precio de su orden); solo se marca para revisar si pasa el cupo del tipo, no por el tramo ni por los usos máximos del código: esos se pasan en silencio ([0016](decisiones/0016-pago-tardio.md)). Una **transferencia vencida** cuyo tramo se llenó mientras tanto pide pasar ese límite al confirmarla (ver arriba).

**Lo que ve quien compra** (sin complicarse): el nombre del tipo, una etiqueta con el tramo vigente ("Preventa 2"), su precio y, si quedan menos de 10 en el tramo, "¡Últimas 3! a este precio"; si el tramo es por fecha y hay muchas, "Preventa 1 hasta el viernes 9/10 a las 23:59". No se muestran los tramos que vienen.

**Tipos encadenados** (`after: <id de otro tipo>`): el tipo se puede comprar recién cuando el otro está **agotado** (sin cupo o sin tramos vigentes) o **cerrado** (por horario). Mientras tanto la página lo muestra deshabilitado con "Se habilita cuando se agote «General»" y `?/buy` lo rechaza. No puede apuntarse a sí mismo ni formar círculos (lo rechazan el editor y `parseTicketConfig`); el editor avisa si el tipo del que depende no tiene cupo, ni último tramo con cantidad, ni cierre propio (puede no habilitarse nunca). La habilitación se decide al comprar con lo vendido y reservado de ese momento: si entre la lectura y la reserva vence una reserva del tipo anterior, lo peor que pasa es que alguien compre el encadenado al precio que vio (no hay sobreventa: el cupo de cada tipo sigue en la sentencia). La carga a mano de un encadenado que no se habilitó pide pasar ese límite (`not_active`).

Estados de una orden: `pending` / `awaiting_transfer` → `approved` / `rejected` / `cancelled` / `expired`, y `approved` → `refunded`. Un pago aprobado gana siempre (aunque la reserva haya vencido: la plata entró; queda un aviso en el log por posible sobreventa), un rechazo o "pendiente" tardío nunca pisa una aprobación, y una orden aprobada solo pasa a `refunded` por el mismo pago que la aprobó. Un reembolso anula las entradas en el control de ingreso.

### Precio: fondo, código y recargo

Todos los precios que se ven normalmente (tarjetas de tipo, lista cuando la venta está cerrada) son **con el fondo ya aplicado**; en las tarjetas el precio completo aparece chiquito y tachado. Después del tipo, el formulario pregunta **"¿Cómo querés pagar tu entrada?"** (`FONDO_OPTIONS` en `src/lib/utils/tickets.js`), con el precio por entrada de cada opción:

| Opción (`fondo_option`)                     | Precio por entrada       | Se guarda                      |
| ------------------------------------------- | ------------------------ | ------------------------------ |
| **Con el descuento del fondo** (`fondo`)    | precio − fondo           | `fondo_amount` = fondo × cant. |
| **Precio completo** (`completo`)            | precio                   | —                              |
| **Entrada solidaria** (`solidaria`)         | precio + 10 % del precio | `fondo_contribution`           |
| **Entrada muy solidaria** (`muy-solidaria`) | precio + 30 % del precio | `fondo_contribution`           |
| **Entrada Sugar** (`sugar`)                 | precio + 50 % del precio | `fondo_contribution`           |

- Por defecto está marcada la primera. Si el fondo es 0 (porcentaje 0 %), la primera **no aparece** y la marcada es **Precio completo** (el servidor también: una opción `fondo` sin fondo se guarda como `completo`).
- Los porcentajes son sobre el **precio completo**, redondeados al peso **por entrada** (0,5 hacia arriba) y multiplicados por la cantidad. El formulario aclara que lo que se paga de más va entero al Fondo KinkyVibe. "Sugar" coincide con el nombre de un nivel de Mecenas del fondo.

El servidor calcula todo (`computePrice`; el formulario usa la misma función solo para mostrar). Orden:

1. **Opción del fondo** por entrada × cantidad: `subtotal = precio × cant. − fondo usado + aporte`.
2. **Código de descuento** sobre ese subtotal: porcentaje (redondeado al peso) o monto fijo en pesos **por compra**; nunca deja el total por debajo de 0.
3. **Recargo de Mercado Pago** (solo si se paga con MP y queda algo por pagar): `bruto = ⌈base / (1 − tasa)⌉` en pesos enteros, para que después de la comisión quede la base. La tasa sale, en orden, de `mp_fee_percent` del evento, de **Ajustes → Cobros** (`/admin/ajustes/cobros`), de `TICKETS_MP_FEE_PERCENT` o, si no hay ninguna, **2 %** (valor por defecto que eligió la organización). **La comisión real varía** (depende del plan y del plazo de acreditación de la cuenta de MP): les organizadores la ajustan en Ajustes de venta; con `0`, sin recargo. Transferencia paga la base, sin recargo.
4. `total = subtotal − descuento + recargo`.

Ejemplo: $ 10.000 con 20 % de fondo, 2 entradas solidarias, código 20 %, Mercado Pago 2 %: 2 × $ 11.000 = $ 22.000 (aporte $ 2.000) → −$ 4.400 = $ 17.600 → recargo $ 360 → **$ 17.960**.

El formulario muestra "Entradas (n × $X) · 💜 Ya descontado: el Fondo cubre $F / 💜 Incluye $A de aporte al Fondo KinkyVibe · Código −$D · Recargo Mercado Pago $Y · Total $Z" y cambia en vivo.

La orden guarda `unit_price` (precio completo), `fondo_option`, `fondo_amount` (fondo usado, ≥ 0, solo con `fondo`), `fondo_contribution` (aporte, ≥ 0, solo con las solidarias), `subtotal`, `discount_code`, `discount_amount`, `surcharge_amount` y `total` (con `CHECK` en la base que obligan a que cierren las cuentas: `migrations/0002_tickets.sql`). `/admin/ventas` muestra por evento **Fondo usado**, **Aportes al fondo** y **Neto del fondo** = aportes − fondo usado (solo órdenes aprobadas; con signo: verde "+" si entró más de lo que cubrió el fondo, rojo "−" si el fondo puso más); la página de cada evento, las tres columnas por tipo y en el total; el CSV, `opcion_fondo`, `fondo` y `aporte_fondo`. Si una compra solidaria usa además un código, el aporte guardado es el nominal (el código lo pone la organización: lo tomamos como un costo de la organización, no del fondo; decisión [0044](decisiones/0044-reglas-de-la-venta-de-entradas.md)). Con fondo, aporte, código o recargo, la preferencia de MP lleva un solo ítem por el total (MP no acepta ítems negativos) y el webhook compara lo pagado con `total`.

#### Ventas › Órdenes: Compras y Respuestas

`/admin/eventos/<slug>/ordenes` (gorrite, 22/11: «todo a la vista», sin filas que se abren). Un
interruptor arriba elige la vista y queda en la URL (`?vista=respuestas`); las cuentas y los
filtros son funciones puras en `src/lib/admin/ordersView.js` y las partes, componentes en
`src/lib/components/admin/ordenes/`.

- **Compras**: una tarjeta por compra (`OrderCard`) con quien compró (nombre, pronombres, mail,
  DNI con «Mostrar»), el estado, la plata con su desglose (ver abajo), reembolso parcial, precio
  cambiado en la puerta, la nota, las respuestas de la compra y **cada entrada** con su nombre,
  pronombres, si ingresó (✓), «primera vez» y sus respuestas. Las respuestas largas van en una
  línea y se abren al tocarlas (tocar no filtra); las de opciones llevan «ver quiénes respondieron
  igual». Abajo, siempre la misma fila de botones con solo los que corresponden: «Llegó la
  transferencia ✓» (resaltada) y «Cancelar» en una transferencia por confirmar, «Reenviar mail» en
  una aprobada, «Deshacer rechazo» en una transferencia cancelada por une admin, la casilla
  «Facturada» si la compra se factura, «Editar» en todas (ver
  [Editar una compra](#editar-una-compra)) y, en «Más», «Corregir el mail…», «Pasar a otro
  evento…» (ver [Pasar una compra a otro evento](#pasar-una-compra-a-otro-evento)) y
  «Reembolsar…» (con su paso de confirmación). Una casilla por compra elige varias para la barra (ver
  [Varias compras a la vez](#varias-compras-a-la-vez)).
- **Filtros**: el estado, una sola opción con «🧾 compras · 👥 personas» (Transferencias por
  confirmar, Aprobadas, Pendientes MP, Reembolsadas, Todas; en la URL, `?estado=`): arranca en
  las transferencias por confirmar si hay, si no en las aprobadas. «Filtros» suma interruptores
  (Sin facturar, Con nota, Primera vez si se sabe, Usó el Fondo, Aportó al Fondo). Las opciones
  sin nada no se muestran. «Ordenar» (`?orden=`) y el buscador (nombre, mail, KV-…, personas,
  respuestas y DNI, este en el servidor). Un evento chico (hasta 5 compras) muestra todas, sin
  filtros ni «Ordenar».
- **Respuestas**: una tarjeta por pregunta de inscripción, en el orden del formulario
  (`fieldsForEvent`: las generales elegidas y después las del evento), con las compras aprobadas.
  Las de opciones, lista, varias opciones, casilla y puntaje, con barras y todas sus opciones (las
  que nadie eligió, al final; el puntaje, del 1 al 5; 👥 si se pregunta por entrada, 🧾 si por
  compra): tocar una barra va a Compras filtrado por esa respuesta (en «Varias opciones», las que
  la eligieron entre otras), con un chip para sacarlo. Las de texto, número y fecha listan solo a quienes escribieron algo, con
  nombre (lleva a su compra), pronombres y «primera vez», y «Copiar para el equipo» copia
  «Nombre (pronombres): respuesta», una por línea. Las respuestas a preguntas que ya no están van
  al final, juntas por el texto con que se guardaron. Si la pregunta tiene un nombre corto, se usa
  ese.
- **Transferencias** (antes una vista aparte, `/transferencias`, que ahora redirige a
  `ordenes?estado=transferencias`): se confirman en su tarjeta. Las que esperan el pago o vencieron
  hace menos de 7 días (`pendingTransfers`) dicen «reservada hasta …» o «reserva vencida el …»;
  confirmar pregunta antes y, si pasa el cupo, abre el aviso de los límites (sin JavaScript, «Sí,
  confirmar igual» arriba de la página: por eso la página manda `Referrer-Policy: same-origin`).
  El resultado queda en la tarjeta aunque el filtro ya no la muestre.
- **Link a una orden** (`#orden-<id>`): pasa a Compras, saca los filtros que la esconden, baja
  hasta ella y la marca.

#### Editar una compra

«Editar» en cada tarjeta de Compras (solo admins, como todo Órdenes; plan `ordenes-editar`) abre
en la misma tarjeta (`OrderEditor`) los datos de quien compró (nombre, pronombres, mail), de cada
entrada (nombre y pronombres) y las respuestas a las preguntas que aplican a la compra, una vez o
una por entrada. Las preguntas usan los mismos campos que la compra (`SignupFieldInputs`, que
dibuja `FormQuestions`): cada tipo de pregunta de inscripción se edita como se responde (en «Varias
opciones», una casilla por opción, leídas con `getAll`), se valida con `validateAnswer` (la misma
`validateAnswerValue` de la compra) y se guarda como en la compra, con `kind` en los tipos nuevos.
Lo guardado vuelve al formulario con `answerFormValue`. Sirve en cualquier estado de la orden.

- **Qué se valida** (A CONFIRMAR): solo lo que cambió, con las reglas de la compra (`checkName`,
  `checkPronouns`, `normalizeBuyerEmail` y `validateAnswer` por tipo). Un dato viejo que hoy no
  pasaría (una venta en la puerta sin pronombres, una obligatoria que se sumó después) no frena
  corregir otro. Un mail que tocó «No fui yo» no se pone.
- **Dónde se guarda:** en el mismo lugar que siempre (`orders`, `tickets` o, si todavía no se
  emitieron, `orders.holders`, y `order_answers`), así lo corregido se ve en las dos vistas de
  Órdenes (barras y cuentas incluidas), el CSV, la puerta, lo que ven les organizadores y la ficha
  de la persona. (El resumen del bot del día después no lee respuestas; el aviso «Cada venta» ya
  salió.) Las respuestas a preguntas que ya no están no se tocan.
- **Mails:** editar no manda nada. Cambiar el mail no toca las entradas: sus links van por su
  token y siguen andando; el mail que ya salió no se reenvía (para eso, «Corregir el mail…» o
  «Reenviar mail») y los avisos que salgan después (recordatorios, cambios de fecha, el link de
  la transmisión) van a la dirección nueva. El código combo que salió de la compra sigue al mail.
  La compra aparece en Mi rincón de la cuenta con el mail nuevo (y sigue en la de antes si estaba
  atada a esa cuenta).
- **Historial** (tabla `order_edits`, migración 0085): cada guardado deja una fila con quién,
  cuándo y cada dato con lo que había y lo que quedó (`orderEdits.js`). La tarjeta dice «Editado
  por X el dd/mm» y, al tocarlo, la lista (`OrderHistory`). Va en una tabla propia y no en
  Actividad porque guarda datos de quien compró; Actividad anota `order.edit` y
  `order.edit_undo` con qué se cambió, sin los valores.
- **Deshacer:** cada cambio todavía no deshecho tiene «Deshacer», que vuelve cada dato a lo que
  había y queda como otro cambio (también se deshace). Si un dato cambió después, pide deshacer
  primero lo más nuevo; un cambio se deshace una sola vez. Si otre admin guardó en el medio,
  «Guardar» no lo pisa y pide volver a abrir «Editar».

#### Pasar una compra a otro evento

«Pasar a otro evento…», en «Más» de una compra aprobada (solo admins; decisiones
[0060](decisiones/0060-pasar-una-compra-a-otro-evento.md) y
[0062](decisiones/0062-diferencia-al-pasar-una-compra.md), planes `mover-compra-evento` y
`mover-compra-diferencia`; código en
`src/lib/server/admin/orderMove.js` y `OrderMove.svelte`). **No es público**: nada en el sitio, los
textos de políticas ni los mails a quien compra lo ofrece.

- **Elegir**: al abrirlo, la tarjeta pide `ordenes/mover` (los eventos con entradas, sin el de la
  compra: los próximos primero y después los que ya pasaron, sin límite de tiempo) y se elige el
  evento, el tipo y el tramo. «Revisar» (acción `move` sin `confirm`) muestra los dos precios de
  lista de las entradas, los extras (cuáles pasan), lo pagado (y lo ya devuelto), lo que costaría
  en el evento nuevo y la diferencia, y el cupo del tipo (y del tramo) en el evento nuevo, con los
  límites que pasaría. No se puede sin aprobar, al mismo evento ni si la cuenta de alguno de los
  dos eventos está cerrada en Gastos y reparto.
- **La diferencia** (`movePlan`): precio de lista de las entradas en el evento nuevo menos el que
  se pagó, menos lo no entregado de los extras que no pasan. El Fondo, el aporte, el descuento y
  el recargo quedan como se pagaron (A CONFIRMAR, decisión 0062). A la gorra no hay diferencia.
  La parte de las entradas nunca pasa de lo que se pagó por ellas (`total` sin el recargo ni el
  aporte al Fondo: con un código o el descuento del Fondo puede ser menos que la diferencia de
  lista), y lo devuelto nunca pasa de lo que `refunded_amount` puede anotar (`total` menos lo ya
  devuelto).
  **Pasarla de nuevo da lo mismo que pasarla directo**: lo que ya se le devolvió en pases
  anteriores (también lo anotado para devolver a mano, y los extras que quedaron) vuelve a sumar en
  la diferencia (`returned`), así no se devuelve dos veces y, si vuelve a un evento más caro, se
  puede cobrar. Sale del historial (`moveRefunds`: «Diferencia devuelta», una vez por clave), no de
  `refunded_amount`, que también tiene los reembolsos parciales hechos a mano en Mercado Pago: esos
  solo bajan lo que queda para devolver.
- **Más barato** (dos botones): «Devolver la diferencia ($ X)» (`difference=refund`) o «No
  devolver». Lo devuelto nunca pasa de lo que queda de la compra (lo pagado menos lo ya devuelto).
  - Mercado Pago (con número de pago): reembolso **parcial** por la API (`refundPayment` con
    `amount`) **antes** de pasarla, con la clave `move-diff-<orden>-<n>` (n: cuántos pases tuvo;
    la misma hasta que el pase sale). Si MP da error, se le pregunta por el pago: si lo
    reembolsado ya lo incluye, cuenta como hecho; si no, no cambia nada. Sale el mail «Te
    devolvimos la diferencia» (`buildDifferenceRefundEmail`), aparte del de las entradas.
  - Transferencia, efectivo, PayPal u otro: no se llama a nadie; la tarjeta dice cuánto devolver a
    mano.
  - En los dos, la misma tanda del pase anota lo devuelto en `orders.refunded_amount` (la tarjeta lo
    muestra como «Reembolso parcial») y el historial tiene «Diferencia devuelta» (a mano, «Diferencia
    para devolver a mano»: queda anotado y restado, pero devolverlo lo hace le admin). La tanda deja
    `refunded_amount` en lo visto al revisar más la diferencia (no suma a lo que haya): si el aviso
    de MP del reembolso parcial llegó antes y ya anotó el total de MP, el pase sale igual y no se
    cuenta dos veces. Si la tanda no
    pasa después de devolver por MP (otra compra ocupó el lugar), se anota igual, una vez, con una
    fila «Diferencia devuelta (el pase no salió)» y `order.move_refund` en Actividad; reintentar
    con la misma diferencia no le pide de nuevo a MP. Si en cambio pasa a uno que no sale más
    barato, lo ya devuelto entra en la diferencia a cobrar.
- **Más caro** (dos botones): «Cobrar la diferencia ($ X)» (`difference=charge`) o «Pasar igual,
  sin cobrar la diferencia». Cobrarla (`src/lib/server/tickets/charges.js`, tabla
  `order_charges`, migración 0090):
  - En la misma tanda del pase se crea un cobro pendiente por **exactamente** la diferencia, atado
    a la orden y a la fila del historial («Diferencia a cobrar»). Hace falta que la compra tenga
    mail.
  - Después se crea la preferencia de Checkout Pro (la misma integración de las entradas y las
    propinas: `external_reference` `diferencia:<id>`, un ítem, vuelta a `/entradas/<orden>/estado`,
    vence a los 14 días, A CONFIRMAR) con la clave `charge-<id>-<vence>`, y sale el mail «Falta
    pagar la diferencia» con el botón «Pagar $ X» (`buildDifferenceChargeEmail`).
  - La tarjeta muestra «Diferencia a cobrar: $ X, pendiente» con «Copiar link» y «Reenviar link»
    (acción `chargeLink`: crea el link si no se pudo al pasarla, lo renueva si venció y lo vuelve
    a mandar; queda `order.charge_link` en Actividad).
  - El webhook de MP reconoce `diferencia:` (como `propina:`) y lo aplica al cobro
    (`applyChargePayment`: monto y moneda exactos, la máquina de estados de las órdenes,
    idempotente). Pagada: «Diferencia cobrada» en el historial y `order.charge_paid` en Actividad.
    La compra no cambia: si no se paga, no cambia nada más.
  - Las cuentas: lo cobrado queda sumado en la orden (`charged_amount`, menos lo devuelto del
    cobro en MP; `charged_fee_amount`, la comisión que cobró MP), en la misma tanda que el cambio
    del cobro (`syncOrderChargesStatement`). Con eso suma en «Recaudado» (`REVENUE_SQL`; Ventas ›
    Totales dice «con $ X de diferencias cobradas aparte»), lo neto y la meta (`MP_FEE_SQL`),
    Estadísticas, «Entradas este mes», Gastos y reparto y la ganancia (fila «Diferencias cobradas
    al pasar compras (Mercado Pago)», sin recargo: su comisión se resta), Personas, el CSV
    (`diferencia_cobrada`, `comision_mp_diferencia`) y el conector (`diferencia_cobrada`). El aviso
    de MP guarda la comisión y un reembolso parcial del cobro; uno total o un contracargo lo pasa a
    reembolsado y deja de sumar. Se pagó con un pago aparte: lo de facturar y lo que se puede
    devolver del pago de la orden siguen siendo solo lo suyo (`PAYMENT_REVENUE_SQL`).
  - Compras para facturar: cada cobro aprobado es otra fila («Diferencia», en el mes en que se
    pagó) con su casilla (`order.charge_invoiced` en Actividad).
  - «Reembolsar…» y «Reembolsar todas»: con la orden reembolsada, cada diferencia cobrada se
    devuelve por MP (reembolso total del pago, clave `refund-charge-<id>`) y las pendientes se
    anulan; el mensaje lo dice, y si MP no acepta, queda cobrada para hacerla a mano. En la lista
    «Para devolver a mano» se ve lo cobrado aparte.
  - Pasarla de nuevo: lo pagado aparte está en «Se pagó» y se resta de la diferencia nueva; una
    diferencia sin pagar se anula (la reemplaza la del pase nuevo; «Diferencia a cobrar anulada» en
    el historial, no se deshace).
  - **Pagos de más**: el link de un cobro anulado sigue andando en Mercado Pago, y el mismo link se
    puede pagar dos veces. Si se paga un cobro anulado, uno ya pagado (o reembolsado) o uno de una
    compra que ya no está aprobada, **no se devuelve solo**: la compra queda «Para revisar»
    (`duplicate_payment`, con el monto y el número del pago en `review_detail`; `chargeReview.js`) y
    sale «Fallas en compras» por Telegram (`diferencia_de_mas`), y une admin decide y lo devuelve
    desde Mercado Pago. En las cuentas (`charged_amount`) cada pago entra a lo sumo una vez: el de un
    cobro anulado queda en ese cobro y suma, porque la plata está, hasta que se devuelva en MP (el
    aviso lo resta); un segundo pago del mismo cobro no suma, como el pago duplicado de una compra.
    En una compra reembolsada o donada no suma en «Recaudado» (sí se lista en Compras para facturar
    hasta que se devuelva). Un reembolso o contracargo de la compra que
    llega por el webhook anula las diferencias pendientes, igual que «Reembolsar…».
- **El resto de la plata**: la orden queda con sus montos y, como todo suma por
  `orders.event_slug`, pasa entera al evento nuevo, menos lo devuelto: Ventas, Estadísticas (por
  fecha de compra), «Entradas este mes» (el mes del evento nuevo), Gastos y reparto y la ganancia
  (que restan `refunded_amount`), el conector (`reembolso_parcial`) y el CSV (`reembolso_parcial`).
  Los extras que se quedan en el evento de antes también cuentan, con la orden, en el nuevo (Órdenes,
  CSV, Gastos y Ventas › Totales los listan por el evento de la orden); la barra sigue mirando el
  evento del extra. Los reembolsos de MP siguen andando (van por
  la orden y devuelven lo que queda). El código de descuento cuenta igual (va por código).
- **Extras**: los que el evento nuevo tiene (mismo id) y le alcanza el tope pasan con la compra
  (`order_extras.event_slug`, con lo entregado). Los demás quedan en el evento de antes (ya no se
  canjean: la entrada es de otro evento) y lo no entregado entra en la diferencia. La tanda no
  pasa si mientras tanto se entregó un extra o cambió lo devuelto.
- **Cupo**: en la misma sentencia que pasa la orden (como `reserveOrder`); si no alcanza, se
  confirma con la clave de «Pasar límites» y queda `tickets.override` en Actividad. El lugar
  liberado empuja la lista de espera del evento de antes (`queueWaitlistAdvance`).
- **Entradas**: mismo id y mismo token (el QR sigue valiendo); el código corto cambia solo si
  choca con otro del evento nuevo. Si una ya ingresó (también a una parte de un taller,
  `ticket_part_checkins`), el ingreso se borra para que pueda entrar al evento nuevo.
- **Recordatorios**: se borran las filas de `reminder_sends` y `date_change_sends` de la orden,
  así el evento nuevo le manda los suyos. Cuenta desde que se pasó, no desde que se compró
  (`JOINED_EVENT_SQL` en `sendState.js`, sale del historial): un recordatorio que ya había vencido o
  un cambio de fecha de antes del pase no le llegan, porque acaba de recibir las entradas con la fecha
  buena. Las respuestas a las preguntas de inscripción quedan
  como estaban (pueden no coincidir con las del evento nuevo).
- **Mail**: sale enseguida el de las entradas, del evento nuevo y con su .ics (el mismo de
  «Reenviar mail»). Si no salió, la tarjeta lo dice.
- **Historial y Deshacer**: una fila en `order_edits` (sin migración) con el evento, la entrada,
  los códigos cambiados y los ingresos borrados (con fecha y quién); lo que hace falta para volver
  va guardado en la misma fila y no se muestra. Las filas de la orden pasan al evento nuevo, así
  la tarjeta sigue mostrando su historial. «Deshacer» la vuelve al evento de antes con los mismos
  controles (y el mismo diálogo si pasa un límite), le devuelve los ingresos, los códigos (si
  siguen libres; no a una entrada que se pasó a otra persona después, ver
  [Pasar una entrada](#pasar-una-entrada)) y los extras que pasaron, y vuelve a mandar el mail.
  Actividad anota `order.move` (con lo devuelto o cobrado y los extras). **Un pase con plata
  devuelta o con una diferencia a cobrar no se deshace** (tampoco la fila «Diferencia cobrada»):
  el historial dice «se devolvió plata: no se deshace» o «se cobra una diferencia: no se
  deshace» y el servidor lo rechaza.
- Después de pasarla, la página va a Órdenes del evento nuevo, a esa compra, con el aviso arriba.

#### Pasar una entrada

«Pasar la entrada» en cada entrada de una compra aprobada que no ingresó (solo admins, como todo
Órdenes; plan `pasar-entrada`, gorrite 29/11; `src/lib/server/tickets/pass.js`): nombre,
pronombres y mail de la persona nueva (obligatorios, con las reglas de la compra) y un paso de
confirmación. Antes de cambiar nada se revisa que el mail pueda llegar («No fui yo», dominio que no
recibe correo). En una sola tanda:

- La entrada queda a nombre de la persona nueva, con su mail en `tickets.holder_email` (migración
  0088), y sale con **token y código nuevos**: el QR, el link y el código de antes dejan de andar
  (en la puerta con conexión y en la página de la entrada). Un celu de la puerta sin conexión con la
  lista vieja todavía reconoce el QR de antes hasta que la vuelve a bajar.
- `tickets.link_version + 1`: el link de los formularios de esa entrada cambia y el de antes deja de
  andar ([formularios.md](formularios.md#el-link-personal)); se borra su marca de «ya respondió».
- Se borran las respuestas de esa entrada a las preguntas de inscripción (eran de la persona de
  antes): las de «una vez por entrada» y, en una compra de una sola entrada, también las de «una vez
  por compra».
- Queda en el historial de la compra («Editado por…», con lo de antes y lo de después y la marca
  «entrada pasada») y **no se deshace**: el QR de antes ya no anda y a la persona nueva ya le llegó
  el suyo; para volver atrás, se pasa de nuevo. Actividad anota `ticket.pass` con el número de
  entrada, sin el nombre ni el mail.

Después le sale **en el momento** el mail «Te pasaron una entrada» (plantilla `pass`, editable como
las demás; `sendPassEmail` en `index.js`): su entrada con el QR nuevo, sin el precio ni los códigos
combo (son de quien compró) y, en «Antes del evento», el link para responder sus preguntas (si el
evento tiene) y su link a cada formulario «quienes tenían entrada» del evento que ya le salió a esa
compra y está abierto. Si el mail no sale, el panel lo
dice: se reintenta pasándosela de nuevo.

**Sus preguntas** (`/entradas/t/<token>/preguntas`): solo para una entrada pasada (si no, 404), con
las preguntas de esa entrada, los mismos campos (`SignupFieldInputs`) y la misma validación que la
compra; se guardan en `order_answers` como las de la compra (las ven Órdenes, el CSV, la puerta y
les organizadores). La protege el token de la entrada, como su página. Se pueden cambiar mientras la
compra esté aprobada.

**Quien compró** deja de ver esa entrada en sus mails (reenviar, recordatorios, cambio de fecha,
link de la transmisión), en la página de la compra y en «Mis entradas» del bot (`buyerTickets` en
`orders.js`; si todas se pasaron, esos mails no le salen). **Límite:** los mails automáticos que
salen después (recordatorios, cambio de fecha, link de la transmisión, formularios) no le llegan a
la persona nueva: van por compra a quien compró. El link de la transmisión está en la página de su
entrada.

**Con «Pasar a otro evento»:** una compra con una entrada pasada se mueve con su titular, su mail,
su token y su versión (el `UPDATE` de `orderMove.js` no los toca). Si una entrada se pasó después de
mover la compra, «Deshacer» el pase de evento no le devuelve el código ni los ingresos de antes (eran
de la persona de antes): el pase guarda el `link_version` de cada entrada (`versions`, en la misma
fila del historial) y los compara al volver.

#### Varias compras a la vez

En «Compras» cada tarjeta tiene una casilla y, arriba de la lista, «Elegir todas las que se ven»
elige las que muestran los filtros y el buscador de ese momento (plan `ordenes-editar`; lo puro
en `src/lib/admin/orderBulk.js`, el servidor en `src/lib/server/admin/orderActions.js`). La
selección queda solo con las que se ven: cambiar un filtro saca las que se esconden; volver a
leer las órdenes (después de una acción o de «Mostrar») no la pierde.

Con alguna elegida aparece abajo, pegada, la barra (`OrderBulkBar`) con cuántas y solo las
acciones que aplican a alguna (entre paréntesis, a cuántas, si no son todas):

- **Marcar facturadas** / **Desmarcar facturadas**: la casilla «Facturada» (`invoicedFromPanel`).
- **Marcar revisadas**: las que están en «Para revisar» (`reviewOrderFromPanel`).
- **Reenviar mail**: el de las entradas, solo a las aprobadas (`resendOrderFromPanel`); pregunta
  antes y dice cuántas se saltean. Va de a 5 por pedido; si Resend pide esperar (cupo o tasa),
  corta y las que faltan quedan salteadas.
- **CSV**: el mismo de «CSV (una fila por entrada)», solo con las elegidas (POST a
  `ordenes.csv`, así la lista de ids no va en la URL).
- **Copiar mails**: los de quienes compraron, sin repetir, separados por coma.

Cada acción pasa por la misma función que su botón en la tarjeta (las reglas son las mismas) y
deja en Actividad una línea por compra, como si se hubiera tocado su botón (con `bulk: true` en
el detalle). La página manda tandas (`?/bulk`, 50 por pedido; 5 al reenviar) y al final dice
«3 hechas, 2 salteadas (1 ya facturada; 1 sin pago para facturar)». **Nada de plata**: ni
reembolsos, ni cancelar, ni confirmar transferencias (siguen de a una en su tarjeta).

#### Compras nuevas sin que salte la lista

Mientras la página está abierta y a la vista, cada 30 segundos (y al volver a la pestaña)
pregunta a `ordenes/nuevas?desde=<ms>` qué compras aprobadas o transferencias reservadas
cambiaron desde que se leyeron las órdenes (`loadedAt`; devuelve solo ids y estados). Las que la
página no tiene así (nuevas, o una reserva que se pagó) no se meten en la lista: arriba aparece
«2 compras nuevas · Mostrar» y «Mostrar» vuelve a leer las órdenes, sin perder la selección ni
dónde estabas (`src/lib/admin/newOrders.js`).

#### La plata de cada orden en Órdenes

En Ventas › Órdenes cada orden muestra la plata en dos líneas (opción A de gorrite;
`orderMoneyLines` en `src/lib/admin/orderFormat.js`):

- arriba, «1 × General · Pagó $ 13.776 · te quedan $ 13.528», y después el medio de pago y quiénes
  ingresaron. «Pagó» es `total` más los extras; «te quedan» es eso menos la comisión que informó
  MP (`mp_fee_amount`), y no aparece si MP no la informó (o no es MP). Una orden sin cobrar
  (pendiente, vencida, rechazada, cancelada) dice «Total» en lugar de «Pagó»;
- abajo, chico y gris, solo lo que corresponde: «$ 1.500 del Fondo · recargo MP $ 276 · MP se quedó
  $ 248», más la gorra, el aporte al Fondo, el código de descuento y cada extra («2 × Trago
  $ 4.000»). Lo entregado de cada extra se ve en la puerta y en la barra.

### Meta de venta

El panel mostraba el avance de cada evento contra **vender todas las entradas** (el cupo), algo
que casi nunca pasa. Ahora cada evento puede tener **una** meta (decisión de gorrite):

- **`meta_venta: plata:250000`**: pesos **netos**, después de la comisión de Mercado Pago. Neto =
  lo recaudado de las órdenes aprobadas (el «Recaudado» del panel: su `total` menos los reembolsos
  parciales hechos en MP, ver [Reembolsos](#reembolsos)) **menos la comisión de MP de las que se
  pagaron con Mercado Pago**. Esa comisión es, por orden (gorrite, Mesa `plata-numeros-panel`):
  - la que **cobró MP**, si el pago la informó: el aviso de MP guarda en `mp_fee_amount` (migración 0069) la suma de `fee_details[].amount` con `fee_payer = 'collector'` del pago (`GET
/v1/payments/{id}`; los campos, verificados con la búsqueda de documentación de MP el
    2026-10-26). La financiación de las cuotas la paga quien compra y no cuenta;
  - si no, la **estimada**: el recargo guardado en la orden (`surcharge_amount`), que se calcula al
    comprar con la tasa vigente (`mp_fee_percent` del evento, Ajustes → Cobros,
    `TICKETS_MP_FEE_PERCENT` o 2 %) justo para que, después de la comisión, quede la base (ver
    [Precio](#precio-fondo-código-y-recargo)).

  Con algo estimado, el panel lo dice: «netos **estimados**» en la meta (y el detalle al pasar el
  mouse: cuánto de la comisión es estimado), «Neto estimado» si toda la comisión es estimada y, si
  es una mezcla, «Neto (comisión estimada en parte: $ X de $ Y)» en «Entradas este mes» del Inicio
  y en «Recaudado» de la ficha; Estadísticas › Ventas muestra por mes la comisión cobrada por MP y
  la estimada por separado. Las órdenes por transferencia, en la puerta, cargadas a mano o sin
  cargo no tienen comisión. Una sola definición: `REVENUE_SQL` / `orderRevenue`, `MP_FEE_SQL` /
  `orderMpFee`, `MP_FEE_ESTIMATED_SQL` / `orderMpFeeEstimated`, `netRevenue` y `netEstimate` en
  `src/lib/utils/salesGoal.js`.

- **`meta_venta: entradas:30`**: entradas vendidas (órdenes aprobadas, sin las reservadas). La
  comisión no cuenta.
- **`meta_venta: ganancia:150000`** (Mesa 24/11): la ganancia del evento ([Gastos y
  reparto](#gastos-y-reparto), `eventProfit`): la estimada mientras la cuenta está abierta («$
  80.000 de ganancia estimada de $ 150.000 (53 %)», con el detalle al pasar el mouse) y la del
  cierre después. Con pérdida, la barra queda en 0 y el texto dice el monto con signo. El editor
  de eventos ofrece «Ganancia (pesos)» (la importación de la planilla no; una meta ya guardada se
  sigue viendo para poder cambiarla); sin datos de la ganancia, una meta de ganancia se ve como
  «sin meta» (el cupo). Es texto, como las otras: sin migración.
- Sin `meta_venta`: como siempre, contra el cupo.
- También se acepta, escrita a mano, la forma de mapa (`meta_venta: { entradas: 30 }`, una sola
  clave). Una meta que no se entiende es «sin meta»: nunca frena la venta ni el panel. El número es
  un entero mayor a 0 (topes: $ 1.000.000.000 en plata y en ganancia, y 100.000 entradas).
- Con `contenido_db` es la misma clave dentro de `extra` del objeto `evento` (como `tickets`).
  No hay migración.

**Dónde se edita.** En el editor del evento (crear, duplicar y editar), sección **Entradas** ›
**Meta de venta**: «Sin meta», «Plata (pesos)», «Entradas» o «Ganancia (pesos)» y el
número. Solo con la venta prendida; se escribe solo si cambió (`applyTicketsForm`, `SalesGoalField.svelte`). **Duplicar** un
evento (el formulario, la carga rápida de la agenda o la importación de la planilla) copia la meta
del original como cualquier otro campo; en el formulario se puede cambiar antes de guardar.

**Dónde se ve.** Con meta, el avance contra la meta («$ 180.000 netos de $ 250.000 (72 %)» o «23
de 30 entradas»; verde y «meta cumplida» al llegar, sin la marca roja del cupo: pasarse es bueno).
Sin meta, el cupo, como antes:

- Panel → Eventos (la columna de ventas de cada evento; el CSV suma la columna «meta»);
- Inicio: la lista de próximos (y su CSV), «Hoy» y la tarjeta de ventas del próximo evento;
- la ficha del evento › Ventas: la tarjeta «Meta de plata» / «Meta de entradas» y el termómetro
  (el texto arriba y, si la meta es en entradas, una línea «meta N»; el gráfico es de entradas);
- Ventas → Todas las ventas: debajo del título de cada evento.

El cupo no cambia en ningún lado: sigue siendo el límite de la venta y se sigue mostrando como
número («vendidas / cupo») donde ya estaba. «Recaudado» sigue siendo antes de la comisión (sin los
reembolsos parciales hechos en MP).

Código: `src/lib/utils/salesGoal.js` (leer, formulario, lo neto, `goalProgress`; con pruebas en
`salesGoal.test.js`), `goal` en `EventTickets` (`parseTicketConfig`), `mpFee` en `getCounts`
(`tickets/orders.js`), `getAllCounts` y `progress`/`net` en `summarizeEvent` (`admin/sales.js`),
`ticketTotals` y `upcomingEvents` (`admin/inicio.js`), `goal`/`revenue`/`mpFee` en las filas de
Panel → Eventos (`panelList.js`), y los componentes `GoalProgress.svelte` y `SalesGoalField.svelte`.

### Gastos y reparto

Pedido de gorrite (27/10: «gastos y reparto de la plata en el sitio para la mayoría de los
eventos»; ítem `gastos-reparto` del [plan](plan.md)). El prototipo (#549) se rehízo con lo que
decidió gorrite en la Mesa (3 y 4/11). Solo admins. Sin interruptor: el que tenía
(`gastos_reparto`) se sacó porque ya estaba prendido en producción (gorrite, Mesa 29/11: «ya no hace
falta el interruptor»; [interruptores.md](interruptores.md)). Migración `0078_gastos_reparto.sql`
([datos.md](datos.md)).

- **Para qué eventos:** solo los que venden entradas por el sitio. Las cuentas del Club de Hosts
  (fichines, barra) son otro caso, para más adelante (`club-hosts-cuentas` en el plan). IIBB y
  facturas, todavía no (esperan a quien lleva la facturación).
- **Dónde:** la ficha del evento › Ventas › **Gastos y reparto** (`/admin/eventos/<slug>/gastos`)
  y **Ventas › Cuentas del año** (`/admin/ventas/cuentas`, el botón está en Ventas).
- **Lo que entró** sale de las órdenes del evento (`eventIncome` en `src/lib/admin/reparto.js`):
  solo las aprobadas, por fuente (MP online, transferencias online, la puerta por medio de pago, lo
  cargado a mano), con **preventa** (online y a mano) y **puerta** sin la **comisión de MP** ni los
  aportes al Fondo. La comisión es **la que cobró Mercado Pago (o PayPal) de verdad** en cada pago
  (`mp_fee_amount`, la que guarda el aviso de MP desde la migración 0069), la misma de la meta neta
  (`paymentMpFee`; la de las diferencias cobradas aparte, `charged_fee_amount`, va en su propia
  fila y se resta una sola vez); si el pago no la informó (compras de antes de la 0069, o un aviso sin
  `fee_details`), el recargo que pagó quien compró (`surcharge_amount`), como antes. La página lo
  dice: «Sin la comisión que cobró Mercado Pago ($ X)», con la parte que es recargo si la hay; si
  es todo recargo, la frase de antes. Hasta el 9/12/2026 se restaba siempre el recargo (gorrite,
  Mesa 9/12: «pasamos a la real»; [decisión 0065](decisiones/0065-comision-real-en-gastos.md)).
  Las **cuentas cerradas** no cambian: su ganancia, «Cuentas del año» y lo que muestra la página
  salen de la foto del cierre; si se reabre, se vuelve a calcular con la comisión real. Las reembolsadas y las transferencias sin
  confirmar no cuentan (se dice cuántas son). Lo devuelto de una compra que sigue aprobada
  (`refunded_amount`: un reembolso parcial de MP o la diferencia de un pase a otro evento) se resta
  de lo de las entradas (aunque sea de un extra; tope `total`, como «Recaudado») y la página dice cuánto: «Ya se restaron
  $ X devueltos de N compras que siguen en pie…». Antes no se restaba: una cuenta cerrada con un
  reembolso parcial puede avisar que cambiaron las ventas.
- **El Fondo**, sin casillas, orden por orden: con el descuento del Fondo, el Fondo pone lo que
  cubrió (`fondo_amount`); con una solidaria, el aporte es del Fondo (`fondo_contribution`); el
  resto, nada. Una línea con el neto: «Fondo: cubrió $ X en descuentos − recibió $ Y en aportes =
  el Fondo le pasa $ Z al evento» (o «el evento le pasa $ Z al Fondo»).
- **Ingresos por entradas** = preventa + puerta + lo que cubrió el Fondo. Es la base del
  porcentaje del lugar («IIBB con fondo» de las planillas); la página lo dice.
- **Extras** (gorrite, 5/11: «gastos y reparto tiene que considerar extras ahora»; ver
  [Extras](#extras)): lo que se pagó por los extras de las órdenes aprobadas (`extras_amount`:
  online, vendidos en la puerta, con el link de puerta o cargados a mano), a precio de lista. Es un
  renglón propio de Ingresos («Extras», con el detalle por extra de `order_extras`: «2 × Trago
  $ 4.000»; las cortesías a $ 0 no suman) y entran en «Ingresos». **No se cuentan dos veces:**
  `total` es lo de las entradas con el recargo de MP de **todo** (entradas y extras) y la comisión
  de MP es de todo el pago, así que preventa y puerta son `total − comisión − aporte` y los extras
  se suman aparte, a precio de lista. La plata de los extras entró con el mismo pago: la tiene quien tiene esa fuente (la
  cuenta de MP, la caja de la puerta…); la tabla de Ingresos la suma en «Cobrado» y la página dice
  cuánto de cada fuente es de extras. Lo entregado (en la puerta o en la barra) no cambia nada:
  cuenta lo pagado. Las reembolsadas y las transferencias sin confirmar no cuentan, con sus extras.
  El link de barra solo entrega: no vende, así que no hay extras «vendidos en la barra» aparte.
  `gross` (lo que se compara para avisar si cambiaron las ventas) sigue siendo lo de las entradas;
  los extras se comparan aparte, solo en las fotos que los tienen.
- **Adónde van los extras** (gorrite, #642: «¿puedo elegir adónde van los extras? Por ejemplo,
  en Gancho Fácil todos los extras van directo al lugar»): en un evento con extras, en Gastos ›
  Lugar, **«Los extras van:»** (de cada evento, `extrasTo` en el JSON de la cuenta; no se guarda
  en la regla del lugar):
  - **«Al reparto»** (por defecto): son ingresos como el resto y el % del lugar no los toca;
  - **«Todos al lugar»**: todo lo de los extras es del lugar. Es un gasto más del Lugar («Extras:
    $ X, todo para el lugar»; «Lugar: $ …» y el `venue` del cierre lo suman), así que no llega a
    la ganancia. En «Quién le pasa a quién», quien tiene esa plata se la pasa al lugar (aunque lo
    del lugar por su regla ya esté pagado);
  - **«El lugar cobra su % también sobre los extras»**: los extras suman a la base del % del lugar
    (con un monto fijo o por hora no cambia nada, y la página lo dice).

  Las cuentas guardadas con la casilla de antes («El lugar también cobra sobre los extras»,
  `venueOnExtras: true`) pasan a «El lugar cobra su % también sobre los extras» al leerlas
  (`cleanAccount`). **Otros ingresos**
  (barra, sponsor, efectivo que no se cargó en la puerta): concepto, monto y quién lo tiene; suman
  a los ingresos pero no a la base del lugar.

- **Lugar**, cuatro formas: monto fijo; por hora (horas × precio); porcentaje de los ingresos por
  entradas; porcentaje con un mínimo (fijo o por hora). Se carga en cada evento; si el lugar
  vinculado («Sucede en») tiene una regla guardada, la cuenta nueva arranca con esa. «Guardar como
  regla de <lugar>» la guarda en `venue_cost_rules` (aparte de los datos del perfil, que se ven en
  su página y los edita quien lo gestiona; las horas no se guardan). Sin regla: 30 % (talleres).
- **Contrataciones** (quien cobra un monto fijo: Monitorea, Anfitrione, Fotografía, Técnica, con
  atajos; gorrite, Mesa 5/11): concepto, monto, «Es del equipo de KV» y, si lo es, «Cobra» o «Lo
  deja en la caja» (entonces va a la Caja KV). Cada contratación cobra un **Monto fijo** o un **% de
  las ventas** con un «Mínimo (opcional)»: lo mayor de los dos, la misma cuenta que el lugar con
  mínimo (`feeCost` en `reparto.js`, con `venueCost`; gorrite, Mesa: «Sí, así»). «Qué entradas
  cuentan»: «Todas» o solo las que marques, y cada tipo marcado cuenta entero o en parte (un pase
  que cubre otros bloques). Al marcar un tipo, la página propone cuánto cuenta según los precios de
  hoy (`suggestShare`: si el taller vale $ 25.000 y el pase cubre además un bloque de $ 15.000, el
  pase cuenta 25 / (25 + 15) = 62,5 %); se puede cambiar. La parte se aplica a lo que pagó cada
  pase, así que los tramos de preventa no importan. **Las ventas que cuentan** de cada tipo
  (`income.sales`, por `ticket_type`): lo que pagó la gente (online, a mano y en la puerta, con el
  descuento de su código, y la diferencia cobrada aparte al pasarla a otro evento, sin su comisión) más lo que cubrió el Fondo, sin el aporte de las solidarias, la comisión
  que cobró Mercado Pago (o el recargo si MP no la informó) ni lo devuelto (entero o parcial); sin los extras; antes de lo del lugar. Con
  «Todas», lo mismo que la base del % del lugar sin extras. La página muestra el monto y cómo salió
  («Ventas que cuentan: $ 76.875 · 35 % de $ 76.875 = $ 26.906; cobra el mínimo») y se actualiza
  con cada venta; cuenta en la cuenta, el cierre, la ganancia estimada y el conector, que también la carga
  (`editar_evento` con `cambios.gastos`, [conector-claude.md](conector-claude.md#gastos-y-reparto)). Al cerrar, lo
  que cobró queda en la foto (en su `amount`, y las ventas por tipo en `income.sales`); las fotos
  de antes se leen igual que antes. Sin migración: va en el JSON de `event_accounts`.
  **Otros gastos**: concepto
  y monto, con atajos. Cada gasto, el lugar y cada contratación: quién pagó (Caja KV, une
  facilitadore o «Falta pagarlo») y «pagado el». Nunca alias ni CBU.
- **Reparto** (gorrite, 5/11: «que el reparto sea más flexible… que se pueda hacer cualquier
  cosa»): ganancia = ingresos − lugar − contrataciones − otros gastos, y se reparte entre una lista
  libre de **partes** (una persona, la producción, la Caja KV, otra organización), que se suman,
  sacan y reordenan. Cada parte tiene nombre, «Es del equipo de KV» (lo suyo va a la Caja KV) y una
  regla: **Porcentaje** (de la ganancia), **Monto fijo** o **Lo que sobra** (las de «lo que sobra»
  se reparten en partes iguales lo que queda después de los porcentajes y los montos fijos). Cada
  parte se redondea para abajo; la Caja KV se queda con los pesos del redondeo, y con todo si no
  hay partes. La parte «Caja KV» (id `caja`) es la de la Caja misma. Avisos (y entonces no reparte
  ni deja cerrar): porcentajes que pasan de 100 %, montos fijos (o fijos más porcentajes) que pasan
  de la ganancia, y «Sin repartir: $ X» si sobra plata y ninguna parte se lleva lo que sobra.
  Atajos: **Lo de siempre** (la regla de talleres: 30 % para la producción, entre la Caja KV y
  quienes co-producen en partes iguales, y lo que sobra entre les facilitadores; si ya hay partes,
  pregunta), «+ Facilitadore» (lo que sobra), «+ Co-produce» (un porcentaje), «+ Caja KV» y «+ Otra
  parte». «Facilita» y «Co-produce» son solo marcas de la parte (para los atajos y el nombre que se
  ve si no tiene: «Facilitadore 1», «Co-productore 1», «Parte 1»); no cambian la cuenta. Ejemplo
  con lo de siempre: Mel (equipo) + Memi → Memi 35 %, Caja KV 65 %. **Con pérdida** («Si hay
  pérdida, la ponen»): **Solo las marcadas** («Pone si hay pérdida»; lo de siempre marca la Caja
  KV y quienes co-producen, como decidió gorrite en la Mesa 4/11) o **Todas las partes**, cada una
  según su parte: su porcentaje; las de «lo que sobra» se reparten el porcentaje que queda; un
  monto fijo no pone (lo que se paga igual va en Contrataciones); si ninguna elegida tiene parte,
  en partes iguales; sin ninguna marcada, la pone la Caja KV. Se ve como «pone $ …» en el reparto y
  en «Quién le pasa a quién»; la Caja KV pone los pesos del redondeo y lo de las partes del equipo.
- **Cuentas guardadas antes de las partes** (con `split`, `people` y `coproducers`):
  `cleanAccount` las pasa a partes al leerlas (`legacyParts`; el JSON de `event_accounts` no
  cambia de tabla, no hizo falta migración) y dan los mismos números: la Caja KV con
  `productionPct` × lo que le quedaba de la producción, cada co-productore con `productionPct` × su
  parte, cada facilitadore con «lo que sobra» (partes iguales) o `(100 − productionPct)` × su
  porcentaje; sin facilitadores, la Caja KV se lleva lo que sobra y cada co-productore su parte del
  total. «Quienes producen» pasa a «Solo las marcadas» (Caja KV y co-productores marcades) y
  «Todes, como la ganancia» a «Todas las partes». Lo que antes era un error (porcentajes de
  facilitadores que no sumaban 100, co-productores de más de 100 %) sigue avisando. En casos de
  redondeo raros (ganancias que no dan pesos enteros) una parte puede variar en un peso a favor o
  en contra de la Caja KV. Al guardar, ya se guarda con partes.
- **Quién le pasa a quién:** cada fuente de plata y cada otro ingreso lo tiene alguien (sin
  elegir, la Caja KV). Saldo = lo que le toca + lo que puso − la plata del evento que tiene; el
  Fondo, el lugar sin pagar y cada gasto o contratación sin pagar entran como una parte más. El
  que más debe le paga al que más le deben (a lo sumo una transferencia menos que las partes).
- **Guardar** guarda todo en `event_accounts` (un JSON por evento, con versión: si otre admin
  guardó en el medio, no se pisa y avisa). **Cerrar la cuenta** guarda, congela los números y
  escribe el resumen en `event_account_closings` (entradas, preventa, puerta, Fondo neto, otros
  ingresos, lugar, contrataciones, otros gastos, gastos, Caja KV, ganancia, y la foto de la cuenta).
  Los **extras** no tienen columna (no hizo falta migración): van en la foto (`income.extras`) y
  `listClosings`/`getClosing` los leen de ahí (`json_extract`); «Ingresos» ya los suma. Las
  cuentas cerradas antes de los extras se ven igual que antes, con «Extras $ 0» (`cleanIncome`).
  El resumen no tiene una columna de facilitadores (las planillas no la tenían y con partes libres
  no siempre hay): «Caja KV» es todo lo que termina en la Caja (su parte, la de las partes del
  equipo, los pesos del redondeo y las contrataciones que se dejaron en la caja); lo de cada parte
  queda en la foto.
  Cerrada, la página muestra la foto y avisa si después cambiaron las ventas; **Reabrir la cuenta**
  borra el cierre. Todo queda en Actividad (`event_account.save`, `.close`, `.reopen`,
  `venue.cost_rule`).
- **Cuentas del año:** los cierres de un año por el mes del evento, con el renglón del año y la
  lista de eventos. La columna «Extras» va después de «Fondo neto». **Descargar CSV** baja una fila
  por cierre (fecha, evento, ingresos, gastos, ganancia, Caja KV; `CLOSINGS_CSV_COLUMNS`), sin nada
  de las partes. **Lo que le tocó a cada parte** suma el año por parte (`yearShares`): la Caja KV
  con su columna del cierre y cada parte de afuera del equipo por nombre (sin distinguir
  mayúsculas), con la cuenta vuelta a hacer desde la foto; con pérdida, lo que puso resta. Tiene
  nombres de personas: solo en esta página de admins, nunca en un CSV.
- **La ganancia en todo el panel** (gorrite, 6/11 y Mesa 24/11: «Ganancia en todo el panel: Todo,
  con ganancia estimada antes de cerrar»; `estadisticas-ganancia` en el plan). **Un solo
  número** para todas las páginas: `eventProfit` en
  `src/lib/admin/ganancia.js`.
  - **Cuenta cerrada:** la ganancia del cierre, «Ganancia».
  - **Cuenta abierta o sin empezar:** «Ganancia estimada» = la misma cuenta de esta página
    (`computeAccount`) con lo que entró hasta ahora (`eventIncome`: sin la comisión de MP, el Fondo
    orden por orden, los extras) y **lo guardado** de la cuenta (lugar, contrataciones, otros
    gastos, otros ingresos). Sin nada guardado, **lo mismo que muestra esta página** para una
    cuenta sin guardar (`shownAccount` en `reparto.js`: la regla por defecto del lugar del evento
    o, si no tiene, la de talleres, 30 %; gorrite, 24/11), con la pista «con la regla del lugar»;
    si ni así hay gastos (por ejemplo, una regla de monto fijo en $ 0), «sin gastos cargados». De
    un evento que ya pasó, además, «falta cerrar la cuenta».
  - Para las listas, `src/lib/server/tickets/ganancia.js` (`profitsQuery`): **una** consulta de
    cuatro sentencias para todos los eventos (las órdenes sumadas en SQL por evento, canal, medio
    de pago y tipo de entrada, que dan lo mismo que una por una, también para las contrataciones
    con un % de las ventas de algunos tipos: lo prueba `ganancia.test.js`; `event_accounts`; `event_account_closings`; la regla
    por defecto del lugar de cada evento, `venue_cost_rules`, con `eventVenueRulesStatement` de
    `amigues/venues.js`), que sale en la misma tanda que las otras lecturas de la página.
  - **Dónde se ve:** la ficha › **Resumen**, tarjeta «La cuenta» (cerrada, sus números; abierta,
    «Gastos cargados» y «Ganancia estimada»; sin ventas, «—»); la ficha › **Ventas**, la tarjeta
    «Ganancia estimada» / «Ganancia» junto a «Recaudado» (lleva a esta página); el **Inicio**: en
    cada próximo con entradas («Ganancia est.» bajo lo recaudado, y en su CSV), en la tarjeta de
    ventas, una línea en «Entradas este mes» con la ganancia de los eventos del mes y la tarjeta
    «Ganancia de los últimos eventos» (los que vendieron entradas en los últimos 30 días, con su
    ganancia o «falta cerrar la cuenta»); **Panel › Eventos**: la de los que ya pasaron (y las
    columnas «ganancia» y «ganancia es» del CSV); **Ventas › Todas las ventas**: debajo de cada
    evento; **Estadísticas › Asistencia** › «Asistencia por evento»: la ganancia y la ganancia por
    persona que entró (y en su CSV); el **conector** de Claude (`ventas`: `resumen.ganancia`); el
    **bot**: el resumen del día después ([telegram.md](telegram.md)); y la **meta de ganancia**
    ([Meta de venta](#meta-de-venta)).
  - Estadísticas › Ventas › **Fondo y finanzas**: «Ingresos de la cuenta», «Gastos» y «Ganancia o
    pérdida» de los eventos del período (y la serie): los cerrados con su cierre y los que ya
    pasaron sin cerrar con su ganancia estimada (entonces la tarjeta dice «Ganancia estimada» y
    «X de Y eventos con cuenta cerrada · Z suman su ganancia estimada»), y el gráfico y la tabla
    **Ganancia por mes** (`profitByMonth` en `statsPages.js`, por el mes del evento; un mes sin
    cierres ni estimadas queda vacío; el CSV suma la columna «estimadas»). «Ingresos de la cuenta»
    no es «Cobrado»: no tiene el recargo de MP y suma lo cargado a mano.
  - Lo que no cambió, a propósito: «Recaudado» / «Cobrado» siguen siendo lo cobrado (son ventas, no
    ganancia), los avisos de cada venta del bot dicen lo neto de esa venta, y **Cuentas del año**
    sigue siendo de las cuentas cerradas (es el libro de los cierres).
- **La página** (gorrite, Mesa 5/11: más compacta): arriba, ingresos, gastos, ganancia o pérdida y
  Caja KV; abajo, cuatro tarjetas: **Ingresos** (lo que entró y otros ingresos), **Gastos** (lugar,
  contrataciones y otros gastos), **Reparto** (cada parte: nombre y lo suyo; su regla; sus marcas,
  y subir, bajar o sacar) y **Quién le pasa a quién**. En la compu van en dos
  columnas (ingresos y reparto a la izquierda, gastos y quién le pasa a quién a la derecha); en el
  celu, una, en ese orden. Cada renglón de gasto va en una línea si entra.
- **Cada total dice qué suma** (gorrite, Mesa 5/11), igual en la página, en el resumen de la cuenta
  cerrada y en Cuentas del año: «Extras», «Otros ingresos: $ …», «Ingresos», «Lugar: $ …», «Contrataciones:
  $ …», «Otros gastos: $ …», «Gastos» y «Ganancia» o «Pérdida» (sin signo; en la tabla del año,
  «Ganancia o pérdida» con signo). Nunca un «Total» a secas.

### Lista de espera (en construcción)

Cuando un evento (o un tipo de entrada) se agota, la gente se anota en una lista; si se libera un
lugar, se le avisa por mail a la próxima persona y se le guarda un rato. Detrás del interruptor
`lista_espera` (apagado, [interruptores.md](interruptores.md)) y de la clave `lista_espera` de cada
evento. Se construye en partes, en ramas que se juntan en `claude/lista-espera` y entran a `main`
como un solo PR (decisión [0001](decisiones/0001-ritmo-y-orden.md)). Lo que eligió gorrite está en
la decisión [0040](decisiones/0040-lista-de-espera.md).

**Ya está (parte 1, datos y reglas).** Nada de esto se ve todavía ni toca la venta.

- Migración `0053_lista_de_espera.sql`: `waitlist_entries` (una fila por anotación) y
  `waitlist_sends` (mails por ronda). Ver [datos.md](datos.md).
- Por evento, `lista_espera` en el frontmatter (o en `extra`): `evento` o `tipo` (atajo), o
  `{ alcance: evento | tipo, todes_a_la_vez: true }`. Queda en `config.waitlist`
  (`parseTicketConfig`); lo que no se entiende cuenta como sin lista y nunca frena la venta (como
  `meta_venta`). Los tiempos de reserva no se eligen por evento (gorrite, 12/10): unos `reservas`
  de antes se ignoran.
- Tiempos fijos en el código (`WAITLIST_SETTINGS`; gorrite, 12/10: sin página de Ajustes, cambiarlos
  es un PR; una clave `waitlist` vieja en `ticket_settings` no se lee). De a una persona por vez;
  la reserva dura 24 h si faltan 7 días o más para el comienzo, 12 h si faltan 48 h o más, 2 h si
  faltan 6 h o más; con menos de 6 h se le avisa a toda la lista a la vez (sin lugar guardado). La
  lista cierra en `min(comienzo − 30 min, cierre de la venta)` y ninguna reserva pasa de ahí. Reglas
  puras en `src/lib/utils/waitlistHold.js` (`holdUntil`).
- Cambios de estado en `src/lib/server/tickets/waitlist.js`: anotarse (con cuenta y el mail
  verificado, entra directo a la fila), confirmar por mail, volver a anotarse después de vencer
  (al final y sin confirmar otra vez), salir, que le saque une admin, terminar, comprar con la
  oferta y borrar las anotaciones sin confirmar a las 48 h.
- **Por evento, la fila cuenta contra el lugar libre total del evento** (la suma de lo que queda en
  sus tipos con cupo), no contra cada tipo: una persona esperando guarda un solo lugar. Por tipo,
  contra el lugar libre de ese tipo.

**Ya está (parte 2, anotarse, confirmar, salir y los mails).** Con el interruptor apagado no se ve
nada (las páginas de confirmar y volver y `?/waitlist` dan 404).

- **Anotarse:** `?/waitlist` en la página de compra
  (`(content)/calendario/[event]/entradas/+page.server.js`, lógica en
  `src/lib/server/tickets/waitlistSignup.js`). Solo el mail (y, por tipo, cuál). Con una cuenta con
  sesión y ese mismo mail verificado, entra directo a la fila; si no, le mandamos el mail de
  confirmar (48 h). La respuesta es la misma esté o no el mail anotado (si ya está en la fila, no se
  le manda nada). Límites (`WAITLIST_SIGNUP_LIMITS`): 10 pedidos por hora por conexión, 3 mails de
  confirmar por día a una misma dirección, el tope por día de mails a una dirección sin confirmar
  entre formularios (`unconfirmedMailAllowed`, ver [mails.md](mails.md#no-fui-yo)), el tope global
  de mails de Resend (`accountMailAllowed`) y 5 anotaciones vivas por evento desde una misma
  conexión. La anotación guarda el `client_hash` (como `orders`, sin IP). El mail de confirmar lleva
  el link «No fui yo» y no sale a una dirección que lo usó (la anotación queda igual).
- **Cuándo se puede** (`waitlistJoinStates`): solo en un alcance agotado; con la venta sin abrir,
  la lista cerrada (`holdUntil` da `closed`: comienzo − 30 min o cierre de la venta, el del tipo en
  una lista por tipo) o el evento cancelado, no. `agotadas` a mano cuenta como agotado. La fila
  cuenta como vendido: por evento, quienes esperan (y los lugares guardados vigentes) se restan del
  lugar libre total del evento; un tipo sin cupo abierto hace que el evento nunca se agote. La
  página muestra un formulario mínimo («Lista de espera», `WaitlistSignup.svelte`) debajo de la
  compra cuando hay dónde anotarse.
- **Links de los mails** (GET muestra el botón, POST hace el cambio, con `MailLinkCard`; en un
  navegador, confirmar se manda solo una vez al abrir; `Referrer-Policy: same-origin`, ver
  [mails.md](mails.md)):
  `/lista-de-espera/confirmar/<token>` (entra a la fila; vencido o usado, no),
  `/lista-de-espera/salir/<id>.<firma>` (sale: `cancelled` por `left`, o se borra si no había
  confirmado; anda siempre, también con el interruptor apagado) y
  `/lista-de-espera/volver/<id>.<firma>` («Volver a anotarme» del mail de vencida o de terminada
  por admin: al final de la fila sin confirmar, solo si la lista sigue abierta). Salir y volver van firmados con
  `waitlist_leave_key`, cada uno con su mensaje (`waitlistMail.js`). No se cuentan en las
  estadísticas (`classify.js`).
- **Los seis mails** con sus plantillas editables (`waitlist_confirm`, `waitlist_offer`,
  `waitlist_reminder`, `waitlist_expired`, `waitlist_ended`, `waitlist_closed`), en
  `waitlistEmail.js`; todos con el
  link para salir. La oferta lleva el link `/calendario/<slug>/entradas?lista=<token>` (el token lo
  arma el motor). Ver [mails.md](mails.md#mails-de-la-lista-de-espera).
- **`waitlist_sends`:** `sendState.js` ahora sirve también para filas por anotación (clave
  `entry_id` + `kind` + `round`), y `sendWaitlistEntryMail` manda cada mail del cron una sola vez
  por anotación, mail y ronda.

**Ya está (parte 3, la fila en la compra y la compra con el link de la oferta).** Con el interruptor
apagado (o el evento sin lista) la sentencia de la compra es la de siempre y `lista` no hace nada.

- **La fila guarda lugares en la compra online** (`src/lib/server/tickets/waitlistPurchase.js`):
  cada persona que espera y cada una con un lugar guardado vigente guarda un lugar; el público
  compra lo que sobra. Por evento, contra el lugar libre total (los tipos a la venta; con uno sin
  límite, el evento no se agota y la fila no guarda nada); por tipo, contra el de ese tipo. Es la
  misma cuenta que `waitlistJoinStates`: «se puede comprar» y «se puede anotar» nunca dicen las dos
  cosas a la vez.
- **En la misma sentencia que crea la orden** (`reserveOrder` con `waitlist`, armado por
  `waitlistGuard`): por cada tipo del alcance va hasta cuánto puede llegar lo tomado y la sentencia
  vuelve a contar lo tomado y la fila en el momento, así dos compras a la vez no se pasan. Si no
  entra por la fila, `reason: 'waitlist'` («Por ahora los lugares que se liberan son para la lista
  de espera. Anotate y te avisamos.», o «Solo quedan N entradas a la venta…» si sobra algo).
- **Una reserva vencida deja de guardar en el acto** (`hold_until <= now`), sin esperar al cron,
  como `expires_at` en las órdenes. El aviso a toda la lista (`hold_until` NULL) no guarda nada:
  compite con el público.
- **Comprar con el link de la oferta** (`/calendario/<slug>/entradas?lista=<token>`): la página
  muestra arriba hasta cuándo le guardamos el lugar (`WaitlistOffer.svelte`) y lo que puede comprar
  esa persona: todo lo libre menos los lugares guardados vigentes de otras personas. El token va en
  un campo oculto `lista`; `buyAction` lo vuelve a mirar (`findOffer`), y `reserveOrder` controla
  que la oferta siga vigente y en la misma tanda pasa la anotación a `purchased` con la orden (un
  link no se usa dos veces). El mail de quien compra puede ser otro (puede comprar para alguien
  más). Un link vencido, usado o inventado: «El link de la lista de espera ya no vale…» (la página
  lo dice arriba y la compra sigue como la del resto). En una lista por tipo, el link es para su
  tipo. Si justo se vendió el lugar en la puerta, se lo dice y la oferta sigue hasta que venza.
- **La puerta, la carga a mano y la confirmación de transferencias no miran la lista** (venden
  aunque haya gente esperando, como decidió gorrite; solo avisan, ver la parte 5).
- La página del evento (botón «Comprar entradas») también resta la fila. Las tarjetas de las
  listas de eventos no llevan botón de compra (gorrite, 5/11: se compra desde la página del
  evento, después del texto); solo «Agotadas» o «Venta cerrada».
- **«Agotadas» no pierde a la persona** (gorrite, 6/11). Donde se ve «Agotadas» (tarjetas
  `PostListItem`, carrusel del inicio, tarjeta del bot, inline y Mini App) hay un link a la
  **página del evento**, nunca directo a comprar: con la lista de espera prendida (interruptor
  `lista_espera` y `waitlist` en el evento; `waitlist: true` en el estado de la lista,
  `listStates.js`) lleva a `#entradas` con «Anotate en la lista de espera»; sin lista, a `#seguir`
  (la tarjeta de la serie en la página, ver [lo-que-sigo.md](lo-que-sigo.md)) con «Avisame la
  próxima». Sale de `ticketCta` (`followUp`, `soldOutFollowUp`). El estado de las listas no mira
  si todavía queda un alcance donde anotarse (sería una consulta por evento): si ya no, la página
  dice «Agotadas.» sin formulario. En las tarjetas del sitio el link se suma recién al montar (un
  `<a>` dentro del `<a>` de la tarjeta no es HTML válido); «Agotadas» queda siempre como aviso.

**Ya está (parte 4, el motor).** Con el interruptor apagado no corre nada (ni la pasada del cron,
ni los mails, ni los empujones).

- **`advanceWaitlist`** (`src/lib/server/tickets/waitlistEngine.js`), una pasada sobre un evento,
  idempotente: (1) vence las reservas pasadas (`expired`, `hold_expired`); (2) devuelve a
  `offered` a quien compró con su oferta y no pagó (la orden se canceló o venció), con el mismo
  link y el mismo vencimiento, sin tiempo extra; una orden rechazada de Mercado Pago sigue
  guardando su lugar hasta que vence (se puede reintentar el pago), así que vuelve recién ahí; (3) mira lo libre de cada alcance y
  no ofrece nada si la venta no está abierta (`agotadas` a mano, todavía no abrió); (4) si hay
  lugar y nadie tiene uno guardado vigente, se lo ofrece a la primera de la fila (`ORDER BY
confirmed_at, id`) con una sola sentencia que vuelve a mirar todo: dos corridas a la vez nunca
  ofrecen dos veces; en el aviso a todes (faltan menos de 6 h, o «todes a la vez»), a toda la fila,
  sin lugar guardado; (5) pasado el cierre de la lista (comienzo − 30 min o el cierre de la venta)
  o con el evento cancelado, cierra lo vivo (`closed` / `event_cancelled`), también a quien
  confirmó después del cierre; (6) borra las anotaciones sin confirmar de más de 48 h. Si el evento
  ya no vende entradas o no tiene lista, solo hace 1, 2 y 6 (nunca cierra por una configuración que
  no se pudo leer). Anotaciones de un alcance que ya no existe (tipo borrado o alcance cambiado a
  mano): `expired` / `type_removed`, sin mail.
- **El link de la oferta** lleva un token de 256 bits que no se guarda: la firma HMAC de
  `offer:<id>:<ronda>` con la clave `waitlist_offer_key` (`offerToken`, se crea sola en
  `ticket_settings`); en la base queda solo su SHA-256. El mail de la oferta, sus reintentos y el
  último aviso llevan el mismo link.
- **Cron:** `runWaitlistCron` en `POST /api/cron/recordatorios` (el de cada 15 minutos; no hay
  cron nuevo), antes de la tanda de mails y en su propio try/catch: pasa por cada evento con
  anotaciones vivas (o con una compra de oferta abandonada). La respuesta trae `waitlistAdvance`
  (cuentas) y `waitlist` (la tanda de sus mails).
- **Mails** (`sendWaitlistMails`): no hay cola aparte, lo que falta sale del estado y de
  `waitlist_sends` (una vez por anotación, mail y ronda; un fallo se reintenta hasta 3 veces). En
  orden: la oferta (cada oferta vigente sin su mail), el último aviso (reservas de 12 h o más, con
  3 h por delante y la oferta ya mandada; nunca en el aviso a todes), «se venció» (con la oferta ya
  mandada) y «se cerró la lista»; los dos últimos solo si pasó hace menos de 48 h. En el cron van
  **primero** en la tanda (`runMailQueueWith`, `sendWaitlist`) y comparten el «de a cuántos».
- **Empujones** (`queueWaitlistAdvance`): en segundo plano (`waitUntil`), como mucho uno por
  minuto y evento (`hitRateLimit`, `waitlist:advance:<slug>`) y solo si el evento tiene a alguien
  esperando o con oferta; avanza la lista y manda los mails de ese evento. Lo garantiza el cron;
  el empujón solo adelanta. Desde: reembolso y cancelación de transferencia en la ficha del evento,
  cancelación desde la bandeja de transferencias, reembolso / contracargo / pago cancelado de
  Mercado Pago (`processPayment`), la preferencia de MP que falla (`cancelPendingOrder`), cada
  carga de la página de compra (las reservas de MP y de transferencia vencen sin aviso), «Guardar»
  en el editor del evento (más cupo, dejó de estar agotado, otra fecha, cancelado), y los links de
  los mails: salir con un lugar guardado, confirmar y volver a anotarse.

**Ya está (parte 5, el panel y la puerta).**

- **Editor del evento** (Entradas → «Lista de espera», `WaitlistField.svelte`; reglas en
  `src/lib/utils/ticketsEditor.js`): sin lista, por evento o por tipo de entrada; «Avisar a todes a
  la vez desde el principio» (los tiempos de reserva son los de Ajustes; ya no hay «Avanzado»).
  Escribe `lista_espera` solo si cambió (una que no se entiende queda como está; con la venta
  apagada no se toca, como la meta). **Con gente anotada** (sin confirmar, esperando o con oferta)
  no deja apagarla, cambiar el alcance, ni borrar o dejar sin cupo el tipo de una lista por tipo:
  «cerrá la lista primero». Lo controla con las anotaciones de la base (`waitlistLiveErrors`,
  también al guardar en el servidor), no con el archivo de antes. Avisa si el interruptor está
  apagado. Duplicar un evento copia la clave (y el importador la lee, `TICKET_META_KEYS`).
- **Ventas › Lista de espera, en la ficha** (`/admin/eventos/<slug>/lista-espera`; se ve con el
  interruptor prendido, o si el evento tiene lista o gente anotada; el contador son las anotaciones
  vivas, y el Resumen muestra «Lista de espera: N»): cuentas por alcance (esperando, con lugar
  guardado hasta HH:MM, avisades a la vez, compraron, terminaron, salieron, sin confirmar), la fila
  en orden y lo terminado (las últimas 200; el resto en el CSV). Acciones, cada una con
  confirmación y en el registro de actividad sin mails (`waitlist.*`, solo el id de la anotación y
  cuentas): «Terminar la reserva y pasar a la siguiente» (`expired` / `admin`, y la lista avanza
  ya; el diálogo pregunta «¿Le avisamos por mail?» con la casilla «Mandarle un mail» marcada, y
  con la casilla sale «se terminó tu lugar», ver abajo; Actividad dice «con mail» o «sin mail»), «Sacar de la lista» (si tenía oferta, avanza), «Ofrecer ahora» (`advanceWaitlist`
  directo, sin el límite del empujón; con el interruptor apagado, no), «Cerrar la lista» (quien
  espera o tiene oferta → `expired` / `closed` con su mail; sin confirmar se borra; y además la
  apaga: saca `lista_espera` del archivo del evento con `turnOffEventWaitlist`,
  `src/lib/server/tickets/waitlistOff.js`, antes de cerrar; si no puede, no cierra nada) y «Volver a probar» los mails que no salieron. CSV en
  `/admin/eventos/<slug>/lista-espera.csv` (con los mails: dato personal). Lecturas en
  `src/lib/server/tickets/waitlistAdmin.js`.
- **Puerta y carga a mano:** «Vender en puerta» y «Cargar entradas a mano» muestran una nota que no
  frena nada (`WaitlistDoorNote.svelte`): «Hay 4 personas en la lista de espera (1 con lugar
  guardado hasta las 21:30). Podés vender igual; si vendés ese lugar, esa persona puede quedarse
  sin entrada.» `sellAtDoor` y `createManualOrder` no cambian.
- **«Para revisar»:** una fila con los mails de la lista que no salieron después de 3 intentos
  (`waitlist_sends.status = 'failed'`), que lleva a la pestaña del evento (ahí «Volver a probar»).
- **Tarjetas de las listas de eventos** (`listStates.js`): restan la fila como la página del
  evento (una consulta más para todos los eventos con lista). La configuración de la venta de
  todos los eventos de la lista sale en una tanda (`getEventTicketsMany` en `events.js`: los
  eventos y cuáles tienen lugar, dos consultas para toda la lista; antes, dos por tarjeta).
- **En la compra, por tipo:** cada tipo agotado con lista dice «Agotadas · Anotate en la lista de
  espera», que baja al formulario con ese tipo elegido.
- **En la página del evento** (gorrite, 12/10): agotado y con dónde anotarse (la misma cuenta que
  el formulario de la compra, `waitlistJoinStates` con algún alcance `open`), el bloque de compra
  (`Compra.svelte`) muestra en vez de «Agotadas.» el botón grande «Agotadas · Anotate en la lista
  de espera», que lleva a `/calendario/<slug>/entradas#lista-espera`. La carga
  (`calendario/[event]/+page.server.js`) suma `waitlist: true` al resumen de la venta solo en ese
  caso; con el interruptor apagado, el evento sin lista o nada donde anotarse, la página queda
  igual que antes. Antes el formulario solo se encontraba entrando a la página de compra.

**Prueba de punta a punta** (`tests/tickets/lista-espera.spec.js`, con
`playwright.tickets.config.js`): cada prueba crea su evento (cupo 1, lista por evento); agotar,
anotarse y confirmar (GET no confirma), la misma respuesta para un mail ya anotado, reembolso, el
cron ofrece, el público no puede comprar el lugar guardado, «Terminar la reserva» pasa a la
siguiente (el link viejo ya no vale), compra con el link (después «ya usaste este link»), CSV, la
nota en la puerta y en la carga a mano, «Sacar de la lista» y «Cerrar la lista» (que además la apaga: el público ya no puede
anotarse).
Los mails en dev no muestran los links: la prueba los arma con la base local (el de confirmar,
cambiando el hash del token por el de uno propio; el de la oferta, con la misma firma que el
motor). El vencimiento por tiempo (y el paso a la siguiente por el cron) lo cubren las pruebas
unitarias del motor (`waitlistEngine.test.js`, con reloj fijo).

**Lo que falta antes del merge a `main`:** que gorrite aplique la 0053 en preview y producción
(0028).

**«Se terminó tu lugar»** (`waitlist_ended`, gorrite 12/10): al terminar una reserva desde el
panel, le admin elige si avisarle (casilla marcada de entrada; `src/lib/admin/waitlistConfirm.js`).
Sin migración: el pedido es la fila del envío en `waitlist_sends` (`expired`, la ronda de la oferta,
en `retry` y sin intentos; `queueEndedMail` en `waitlistEngine.js`), y la tanda manda «se terminó»
en vez de «se venció» cuando el motivo es `admin`. No sale con la lista de espera apagada (el
diálogo no muestra la casilla y lo dice), ni si nunca salió el mail de la oferta. «Volver a probar»
no borra esa fila (la vuelve a `retry`), y su «Volver a anotarme» anda igual que el de vencida.

### Horario de la venta

- `tickets_open` (opcional): antes de ese momento la venta no abrió; la página del evento y la de compra dicen "Abre el jueves 1/10 a las 12:00".
- `tickets_close` (opcional; si falta, el inicio del evento): desde ese instante no se puede comprar. Mientras tanto se muestra "La venta cierra el viernes 2/10 a las 20:00"; después, "Venta cerrada".
- `close` en un tipo (opcional): ese tipo deja de venderse antes (por ejemplo, la anticipada); nunca después del cierre del evento. Si todos los tipos cerraron, la venta está cerrada.
- Formato: con zona (`2026-10-02T20:00-03:00`, lo que escribe el editor) o sin zona (se toma la hora de Argentina, `America/Argentina/Buenos_Aires`, UTC−3 sin horario de verano). **Una fecha sola** (`2026-10-02`, como se usaba antes) en un cierre significa **hasta el fin de ese día** en Argentina; en la apertura, desde el principio del día. (Un YAML importado puede traer esa fecha como `2026-10-02T00:00:00.000Z`; `parseSaleTime` toma la medianoche UTC exacta con `Z` como fecha sola, así que para cerrar justo a las 21:00 del día anterior hay que escribir `2026-10-01T21:00-03:00`.) Un valor que no se entiende deja al evento sin venta (y se loguea).
- El servidor lo controla en cada compra (`salesState`, `typeOpen` y `validatePurchase` en `config.js`). Lo que ya estaba en curso al cerrar se completa: un pago de Mercado Pago que llega después, una transferencia reservada antes que se confirma o la confirmación de la reserva desde el mail.

### Pausa de emergencia de la venta

`TICKETS_PAUSED` (variable del Worker, en el panel de Cloudflare; vacía = apagada) frena la venta
online de todos los eventos de golpe: la página del evento y la de compra muestran su texto (p. ej.
«Volvemos en un rato») en lugar de los botones (`getTicketsView` devuelve `reason: 'paused'` y
`pausedMessage`; un evento cancelado sigue diciendo que se canceló; las tarjetas de las listas no
muestran nada de la venta, ni «Comprar entradas» ni «Venta no disponible»: `listStates.js` da
`reason: 'paused'` y `ticketCta` lo vuelve `none`), y `?/buy` contesta 503 con ese
texto **antes de tocar la base**: no se crea ninguna orden de Mercado Pago, transferencia ni
gratis, ni con el link de una oferta de la lista de espera. La lista de espera no avanza.

Sigue igual todo lo que no es una compra nueva desde el sitio: la puerta (con y sin conexión), la
carga a mano, los webhooks de Mercado Pago (una orden ya creada se aprueba cuando llega su pago y
manda sus entradas), la página de estado, confirmar o cancelar transferencias, los reembolsos y
salir de la lista de espera. Cómo prenderla y apagarla:
[interruptores.md](interruptores.md#pausas-de-emergencia). Lo prueban
`src/lib/server/tickets/pausa-venta.test.js` y `src/lib/server/emergencia.test.js` (que además
controla que la pausa solo se mire en la compra pública, la lista de espera y el cron).

### A la gorra

Un tipo de entrada con `a_la_gorra: { minimo, sugerido }` en lugar de `price`:

- `minimo` (entero, puede ser 0) es un mínimo duro; `sugerido` (entero, desde el mínimo) se muestra y es el valor por defecto (campo vacío = sugerido). Botones rápidos (`gorraQuickAmounts`): el mínimo (solo si es mayor a 0), el sugerido, 1,5 × el sugerido (redondeado a los $ 100) y el doble, sin repetidos.
- No hay "mínimo recomendado": con el mínimo (que se exige) y el sugerido alcanza. Un `minimo_recomendado` que haya quedado en algún frontmatter se ignora (no rompe nada, no se muestra) y el editor lo saca la próxima vez que se cambia ese tipo de entrada.
- **No hay monto máximo** (decisión de la organización: a la gorra cada quien paga lo que quiera). Solo hay un tope técnico contra errores de tipeo y números absurdos: el total de la orden (monto × cantidad) no puede pasar de `ORDER_MAX_TOTAL` = $ 100.000.000; si pasa, el formulario y el servidor dicen "Ese monto parece un error de tipeo…". La documentación de Mercado Pago consultada no indica un monto máximo por pago (puede depender de la cuenta y del medio de pago).
- La persona escribe el monto **por entrada** (se aceptan `5000`, `5.000`, `$ 5.000`). El servidor lo vuelve a validar (`validatePurchase`: entero, ≥ mínimo, total de la orden ≤ tope técnico) y es lo único del formulario que usa para el precio; `computePrice` recibe `option: 'gorra'` y ese monto como precio unitario.
- **No aplican** las opciones del Fondo (no se muestra "¿Cómo querés pagar tu entrada?") ni los **códigos de descuento** (no se muestra el campo, y el formulario explica por qué: pagás el monto que elijas; el servidor ignora un código que llegue igual). El **recargo de MP sí** se suma al pagar con Mercado Pago. Monto 0 (con mínimo 0) = camino sin pago ("Confirmar entradas sin cargo").
- La orden guarda `fondo_option = 'gorra'` y `unit_price` = el monto elegido (la base permite `unit_price = 0` solo en ese caso, y un `CHECK` impide código de descuento en órdenes a la gorra).

### Eventos online

La venta decide si un evento es online con **la misma regla que la página** (`isOnlineEvent(meta, { hasVenue })` = `eventMode(...) === 'online'`, en `src/lib/utils/eventPlace.js`; ver [amigues.md](amigues.md) «Online o presencial: una sola regla»): un lugar vinculado manda (presencial); si no, `modalidad: online | presencial`; si no, un «Dónde» que dice solo «Online», «Zoom»… es online y cualquier otro «Dónde» (también solo `location_name`) presencial; sin «Dónde», la etiqueta **Online** (o «virtual»). El lugar vinculado lo lee `getEventTickets`/`listTicketedEvents` (`eventsWithVenue` de `src/lib/server/amigues/venues.js`) y se lo pasa a `parseTicketConfig` (`options.hasVenue`); el editor de entradas lo sabe por el «Lugar» elegido. Antes la venta tenía su propia regla (la etiqueta Online sin `location`, sin mirar `location_name`, el lugar vinculado ni las palabras «Online»/«Zoom» del «Dónde»); gorrite decidió unificarla (octubre de 2026), cuando ningún evento con venta cambiaba de modalidad. Los mails, la página de compra y la de cada entrada dicen «Online» cuando la venta lo dice y, si no, «Nombre · Dirección» (`salePlaceText`). En esos eventos:

- Las entradas llevan **el link de la transmisión en lugar de un QR**, y no hay control de ingreso.
- El link **no va en el repo** (es público): une admin lo carga en la ficha del evento (`/admin/eventos/<slug>`, pestaña Resumen) → **Link de la transmisión** (se guarda en D1, `event_ticket_settings`; tiene que ser `https://`).
- Si el link ya está al aprobarse una compra, va en el mail de las entradas. Si se carga o cambia después, el botón **Enviar el link a todes (N personas)** lo manda por mail a cada compra aprobada (con mail) que todavía no recibió **ese** link. Es idempotente por valor del link (`stream_link_sends`: orden + SHA-256 del link, reservado antes de mandar, así dos clicks o dos admins no duplican). Si el link cambia, se puede mandar el nuevo a todes. Manda **en tandas** (ver "Envíos en tandas" abajo): el botón manda la primera y deja el envío pedido (`event_ticket_settings.stream_send_hash`); el resto lo manda el cron en las próximas vueltas (o otro toque del botón). El botón también reintenta a quienes habían fallado todos sus intentos.
- La página de la entrada muestra el link cuando existe (solo si la compra está aprobada).

### El Fondo KinkyVibe

Resumen de lo que explica <https://fondo.kinkyvibe.ar> (consultado el 2026-09-29):

- Es un fondo de **Mecenas** (aportes mensuales o de una vez) para que KinkyVibe pueda sostener su trabajo (talleres de sexualidad, kink/BDSM, géneros, reducción de riesgos e historia cuir; fanzines y material digital; eventos con sesiones en vivo, performance, poesía, ferias y cine porno cuir; la comunidad ¡AUCH! con grupos de apoyo y equipo de moderación/monitores; y la tienda y ferias de emprendimientos disidentes) sin cobrarle todo a quien participa.
- **Cómo baja los precios:** tiene un objetivo mensual (a diciembre de 2025, **$ 4.000.000 por mes**, que se actualiza cada 6 meses por inflación). **Por cada 10 % del objetivo que se recauda, baja un 10 % el precio de todos los talleres, eventos y materiales, para todo el mundo** (no solo para Mecenas). Con el 100 %, todo es gratis. Por eso el descuento del fondo es un porcentaje parejo sobre todo (el mismo para todos los eventos KinkyVibe).
- **Niveles de Mecenas** (mensual): Visitante $ 1.500, Casual $ 3.000, Regular $ 7.500 (nombre en el sitio), Sugar $ 15.000, Estrella $ 30.000 y Leyenda $ 45.000 (nombre con link); hay "Super Mecenas" y donaciones mayores aparte.
- El sitio no habla de entradas solidarias: los aportes de las opciones solidaria / muy solidaria / Sugar son una forma más de sumar al fondo desde la compra (el nombre "Sugar" coincide con un nivel). Esos aportes suman al total del mes del Fondo, igual que las propinas al Fondo, sin anotar a nadie como Mecenas (decisión [0044](decisiones/0044-reglas-de-la-venta-de-entradas.md)); falta que `/api/fondo/propinas-total` los sume (`fondo-aportes-entradas` en el [plan](plan.md)).

### Códigos de descuento

Admin en `/admin/ventas/codigos` (link desde `/admin/ventas` y el panel): lista con usos, crear, activar/desactivar. Cada código: texto (sin distinguir mayúsculas), porcentaje o monto fijo, evento (o todos), vigencia opcional desde/hasta (hora de Argentina), usos máximos opcionales y entradas por compra opcionales. **Un uso es una compra entera, no una entrada**: un código de 100 % deja sin cargo todas las entradas de esa compra, y «usos máximos» cuenta compras (el panel lo dice al crearlo).

- **Entradas por compra** (`max_tickets`, migración `0058_discount_max_tickets.sql`; vacío = sin límite, como los códigos de antes): cuántas entradas puede tener, como mucho, una compra con el código. Sirve para una cortesía de 100 % para una persona: con `max_tickets = 1` no cubre una compra de varias. «Aplicar» (si ya se eligió la cantidad) y la compra responden «Ese código vale para hasta N entrada(s) por compra.»; el `INSERT` de la orden también lo controla. Las listas del panel muestran «hasta N entradas» y el CSV la columna.

- Un **uso** es una compra (no una entrada) aprobada o con la reserva vigente; si la reserva vence o se cancela, el uso se libera. Los usos se cuentan sin distinguir mayúsculas (`COLLATE NOCASE`), por si alguna orden guardó el código distinto.
- "Aplicar" es informativo. Al crear la orden el código se **vuelve a validar dentro del mismo `INSERT`** que reserva el cupo (activo, vigente, del evento, mismo tipo/valor, usos < máximo, cantidad ≤ entradas por compra), así que compras simultáneas no se pasan de `max_uses` (test con 25 compras concurrentes).
- Un código de otro evento responde "Ese código no existe" (no confirma que exista). Los intentos de "Aplicar" tienen límite por IP (anónimo, con hash).

### Códigos combo

Pedido de gorrite (10/10: «dos eventos a un precio especial si se compran juntos»; 12/10 eligió esta versión chica). Detrás del interruptor **`combo_codigos`** (apagado por defecto; [interruptores.md](interruptores.md)) y de la migración `0056_combo_codigos.sql`. Código: `src/lib/server/tickets/combos.js`.

- **Armarlo:** en la ficha del evento A, pestaña **Códigos**, la tarjeta **Combo con otro evento** (`ComboCodes.svelte`): el evento B (otro que vende entradas con la venta abierta o por abrir), el descuento (porcentaje o monto fijo por compra, como los códigos) y un vencimiento opcional (vacío = hasta que cierre la venta de B). Un combo por par de eventos (tabla `ticket_combos`); guardarlo de nuevo cambia el descuento de los códigos que se generen desde ahí (los ya generados quedan como estaban). **Apagar** frena los códigos nuevos; los ya mandados siguen valiendo. Queda en Actividad (`combo.save`, `combo.activate`, `combo.deactivate`). La tarjeta muestra por combo cuántos códigos se generaron, cuántos se usaron (y en reserva) y cuántos se anularon por reembolso.
- **Generar:** al mandar el mail de las entradas de **cualquier venta aprobada** de A (online con Mercado Pago, transferencia confirmada o sin cargo; en la puerta; cargada a mano, cortesías incluidas), se crea un código común en `discount_codes` para B: `COMBO-` + 6 caracteres al azar del alfabeto de los códigos de entrada, **un solo uso y una sola entrada** (`max_uses = 1`, `max_tickets = 1`: una compra de varias entradas con el código no entra), **solo para el mail de quien compró** (`buyer_email`) y atado a esa orden (`source_order_id`). Uno por orden y evento B (índice único): reenviar el mail o dos envíos a la vez muestran el mismo código. No se genera si B ya cerró la venta, se canceló o está marcada agotada, ni si el combo venció o está apagado. Si algo falla, el mail sale igual, sin el bloque.
- **Todas las ventas generan código** (gorrite, 12/10), también las de la puerta y las cargadas a mano. El código va siempre atado al email de quien compró, así que una venta **sin email** (algunas de la puerta) o en la que no se tilda «mandarle las entradas por mail» no genera nada: no hay a quién mandárselo. La pantalla de la puerta no lo muestra (sería otro camino para un código personal sin mail que lo respalde).
- **El mail** (`comboBlocks` en `email.js`) suma, después de las entradas, el bloque «Un descuento para otro evento: Con tu entrada a A tenés X en B: usá el código …», con el link a la compra de B y «Es personal: vale para una compra con este mismo email, hasta el … Completá tus datos con este email antes de aplicarlo.». Nunca dice el mail. Sin combos, el mail sale igual que siempre, byte a byte.
- **Usarlo en B:** es un código más (mismo campo, mismo cálculo, mismo control dentro del `INSERT`). `discountGuardSql` y `checkDiscountCode` además exigen que el mail de la compra sea el del código (sin distinguir mayúsculas ni espacios) y que la orden de origen siga aprobada. Sin email todavía o con otro, «Aplicar» responde «Ese código no existe», igual que un código que no existe: el código solo no dice si existe. Por eso el mail pide completar los datos antes de aplicarlo (el formulario manda todos los pasos juntos, así que «Aplicar» ve el email aunque esté en «Tus datos»); igual, la compra lo valida con el email aunque no se haya tocado «Aplicar».
- **Límite conocido y aceptado:** nada verifica que el email que se escribe al comprar sea de quien lo escribe, así que con el código y el email alcanza para usarlo. Es un descuento, no un acceso: se acepta.
- **Reembolso de A:** si el código no se usó, **deja de valer** («Ese código ya no está activo»): no hace falta tocarlo, el control mira el estado de la orden de origen (sirve para el reembolso del panel, el de Mercado Pago por webhook y cualquier otro cambio de estado). Si ya se usó, la compra de B queda como está: cada compra es su propia orden, así que el combo **no toca el Fondo ni los reembolsos** (reembolsar B devuelve lo que se pagó por B).
- **Listas:** los códigos combo no aparecen en Ventas › Códigos ni en la pestaña Códigos de B (serían uno por compra); en la lista de órdenes de B se reconocen por el prefijo `COMBO-`.
- **Interruptor apagado:** no se ve la tarjeta, sus actions dan 404 y no se generan códigos nuevos ni se agrega el bloque al mail. Los códigos ya mandados siguen valiendo en B.

### Descuento automático del Fondo

El porcentaje del Fondo KinkyVibe se lee de `GET https://fondo.kinkyvibe.ar/api/porcentaje` (`{ percent, collected, goal, step, updatedAt }`, `percent` de 0 a 100 en pasos de 10; la URL se puede cambiar con `FONDO_PERCENT_URL`) en `src/lib/server/tickets/fondo.js`, con 3 s de timeout y memoria de 10 minutos en el isolate (un fallo se recuerda 1 minuto, para no insistir). Orden de precedencia:

1. el porcentaje fijado a mano en **Ajustes de venta** ("vacío = automático"): es el recurso de emergencia si fondo.kinkyvibe.ar no anda;
2. solo en `vite dev`: `FONDO_PERCENT_OVERRIDE` (en `.env.tickets`, 20), para probar sin red;
3. el de la API (en vivo: si cambia durante una venta, cambian los precios);
4. si la API no responde (o devuelve algo raro): el último valor que se obtuvo bien, guardado en D1 (`ticket_settings`, clave `fondo_percent_last`), con un aviso en el log;
5. 0 (sin descuento). **Nunca frena la venta.**

No hay porcentaje por evento ni monto por tipo (`fondo_percent` y `fondo` en el frontmatter se ignoran): siempre es este porcentaje. Solo aplica a eventos con la etiqueta KinkyVibe.

**La página del evento no espera a la API.** El botón «Comprar entradas» de `/calendario/<evento>` solo muestra el precio: pide el porcentaje con `staleOk` y, si la memoria de 10 minutos venció pero hay uno conocido (la memoria vencida o el guardado en D1), lo usa sin esperar a fondo.kinkyvibe.ar y lo actualiza en segundo plano (`ctx.waitUntil`, una actualización a la vez por isolate). Sin porcentaje conocido, espera como siempre. La página de compra (`/entradas`) y `?/buy` **siempre esperan el valor de siempre** (memoria de 10 minutos o la API): el aviso «El descuento del Fondo cambió» sigue protegiendo lo que se cobra.

El porcentaje se busca solo si el evento vende entradas y usa el Fondo, y a la par de la lectura de su lugar: el evento se lee una sola vez (`eventTicketsWithFondo` en `src/lib/server/tickets/checkout.js`, con `options.fondo` de `getEventTickets`). Lo prueba `venta-consultas.test.js`, que fija cuántas consultas y cuántas tandas en fila hace la venta (la base está lejos: cada consulta que espera a otra es una ida y vuelta). Apenas se sabe que el evento vende entradas, `getTicketsView` lee a la par del lugar y del Fondo lo vendido, la fila de la lista de espera, los ajustes y las preguntas de inscripción (`salesReads`).

La página de compra (`/calendario/<slug>/entradas`) hace lo mismo: el evento, las partes del taller y el interruptor de la lista de espera a la par; después, en este orden, el 404 si el evento no se ve y el redirect al taller (una parte oculta da 404 sin contar de qué taller es); y la venta, el lugar y los datos guardados de la cuenta, a la par. Los datos de la cuenta solo vuelven (y la página solo se marca `private, no-store`) con la venta abierta, como siempre. Lo fija `entradas-consultas.test.js` (con venta, de 18 tandas en fila a 8).

`fondo = round(precio × porcentaje / 100)` por entrada, en todos los tipos con precio (no en los a la gorra) de los eventos KinkyVibe. El precio que se muestra y el que se cobra se calculan en el servidor; el que se cobra, al crear la orden, que guarda el porcentaje usado en `orders.fondo_percent` (columna `orders.fondo_percent`; también en el CSV, `porcentaje_fondo`). Ajustes de venta muestra "Descuento del Fondo ahora: X %", de dónde sale y cuándo se actualizó.

**El porcentaje que se cobra es el que se vio.** Como con los tramos de preventa, el formulario manda el porcentaje que mostró (`fondo_percent`, campo oculto, solo con «Con el descuento del fondo» elegido) **solo para avisar**: si no coincide con el vigente al comprar, `?/buy` no reserva y contesta 409 «El descuento del Fondo cambió: ahora es X %. Revisá el total y volvé a confirmar.». Toda respuesta con error de `?/buy` en un evento con Fondo lleva el porcentaje de ahora (`fondoPercent`) y la página de compra rearma los precios con él (`withFondoPercent` en `src/lib/utils/tickets.js`), así confirmar de nuevo pasa sin recargar. Sin el campo (o vacío: formularios viejos, precio completo o solidarias, eventos sin Fondo) no se frena nada.

#### Precios con el Fondo en el editor

En **Entradas** del editor de eventos (crear y editar), si el evento tiene la etiqueta KinkyVibe y el porcentaje de hoy es mayor que 0, debajo de cada precio (el fijo, el de cada tramo de preventa y el «Precio en puerta», si está) se ve cuánto sale con el Fondo, con el corazón violeta de siempre («💜 -20% = $ 11.200»), y cambia mientras se escribe. Un lector de pantalla lee «Con el descuento del Fondo (20 %): $ 11.200» (el emoji va con `aria-hidden`). El resumen de los tramos también lo dice («Preventa 1 ($ 14.000 · 💜 -20% = $ 11.200, hasta el 7/11) → …») y avisa una vez «El descuento del Fondo hoy es 20 %: puede cambiar.». Al lado, **Copiar precios** copia una línea por tramo para la agenda y los flyers («Preventa 1: $ 14.000 · 💜 -20% = $ 11.200 · hasta el 7/11», y «En la puerta: $ 20.000 · 💜 -20% = $ 16.000» si el tipo tiene precio en puerta propio); sin Fondo, sin la parte del corazón. Si el portapapeles no anda, el texto queda a la vista, seleccionado. Las cuentas son las de la compra (`fondoFor` y `unitPrice`, en `src/lib/utils/fondoPrices.js`). El porcentaje llega del load con `editorFondoPercent` (`src/lib/server/tickets/fondo.js`): el último conocido (`staleOk`, se actualiza en segundo plano) y, si no hay ninguno, espera a la API como mucho 0,8 s; si no llega o falla, el editor no muestra esas líneas. Es solo para mostrar: lo que se cobra lo decide la compra con el porcentaje de ese momento.

### Reembolsos

En la pestaña **Órdenes** de la ficha (`/admin/eventos/<slug>/ordenes`), cada orden aprobada tiene **Reembolsar…**, que abre un paso de confirmación con el monto, quién compró y sus entradas:

- **Mercado Pago:** pide el reembolso **total** del pago con `POST /v1/payments/{id}/refunds` y el body vacío (doc de Checkout Pro "Configurar reembolsos y cancelaciones", consultada con la búsqueda de documentación de MP el 2026-09-29), con `X-Idempotency-Key: refund-<orden>` (doble click = el mismo reembolso). MP pide saldo suficiente en la cuenta y como máximo 180 días desde la aprobación; si lo rechaza, no se cambia nada y se muestra el aviso. En modo simulado, el mock marca el pago como reembolsado.
- **Transferencia:** "Marcar como reembolsada (transferencia devuelta a mano)" hace la misma contabilidad sin llamar a MP. **Sin cargo:** "Anular las entradas".
- Después, `refundOrder` (un único `UPDATE … WHERE status = 'approved'`) pasa la orden a `refunded` y guarda quién y cuándo (`refunded_by`, `refunded_at`). Una orden reembolsada no cuenta para el cupo, los usos de códigos ni los totales (cobrado, fondo usado, aportes); sus entradas quedan anuladas (el control de ingreso dice "Entrada anulada" y la página de la entrada, "Reembolsada"). Se le manda un mail corto a quien compró.
- **Idempotente:** un segundo click (o una pestaña vieja) responde "ya estaba reembolsada". Si el reembolso se hace desde el panel de MP, llega por el webhook (`refunded` / `charged_back`), la orden pasa a `refunded` (sin `refunded_by`) y se manda el mismo mail; si el webhook llega después de un reembolso hecho desde el admin, no cambia nada. Un **contracargo** (`charged_back`: el banco de quien compró revirtió el cobro) también deja la orden en `refunded` y libera el lugar para la lista de espera, pero **no** manda el mail de reembolso (no lo devolvimos nosotres): queda un `console.warn` con la orden y el pago, y les admins que prendieron «Cada venta» en «🔔 Mis avisos» de Telegram reciben «⚠️ Contracargo en Mercado Pago…» con la referencia de la orden, el evento y el total (docs/telegram.md). El contracargo en sí no se marca «Para revisar».
- **Contracargo resuelto a favor** (`plata-contracargo-a-favor`; auditoría de plata 2026-12, C): si el banco le da la razón a la organización, MP devuelve la plata y el pago queda `charged_back` con `status_detail = 'reimbursed'` («el monto fue acreditado al vendedor», documentación de MP de los estados de la transacción). `mapPaymentStatus` lo cuenta como aprobado y `applyPayment` (`reinstateAfterChargeback` en `orders.js`), solo para la orden de Mercado Pago que quedó reembolsada **por MP** con **ese mismo pago** (`refunded_by` vacío: un reembolso de une admin no vuelve nunca; uno hecho en MP deja el pago en `refunded` para siempre), en una sola transacción la vuelve a `approved`, borra `refunded_at`, emite las entradas que falten (las que tenía vuelven a valer en la puerta) y la marca **«Para revisar»**: mientras estuvo reembolsada su lugar quedó libre y se pudo vender de nuevo. Como `needs_review` solo acepta pago tardío y pago duplicado (sumar un motivo pediría rehacer la tabla `orders`), se guarda como `late_payment` con `review_detail = 'contracargo:<pago>'` (`reviewReason` en `src/lib/utils/tickets.js`), y el panel lo muestra aparte: «Contracargo resuelto a favor: compra de …» en el Inicio, el texto propio en «Para revisar» de Órdenes y «contracargo resuelto a favor» en la ficha. No pisa otra marca que ya tenga, no cambia `updated_at` (el momento de la venta) y **no le manda nada a quien compró**; les admins con «Cada venta» reciben «✅ Contracargo resuelto a favor…» (docs/telegram.md). Es idempotente: un reintento del webhook encuentra la orden aprobada y no cambia nada. Un `approved` a secas sobre una orden reembolsada sigue sin revivirla (puede ser una lectura vieja del pago, y no se guarda si el reembolso vino de un contracargo). Un `charged_back` / `reimbursed` sobre una orden que seguía aprobada (si nunca llegó el aviso del contracargo) tampoco la toca.
- **Contracargo o reembolso en MP de una compra donada al Fondo** (`donated_at`): la orden sigue donada, con sus entradas anuladas, pero `donated_amount` baja a lo que de verdad quedó (casi siempre, 0), así el Fondo no cuenta plata que se fue; si el contracargo se resuelve a favor, vuelve a ser el de antes (`adjustDonation` en `orders.js`). Les admins con «Cada venta» reciben el aviso de contracargo de siempre. Lo mismo con un reembolso hecho en PayPal.
- No hay reembolsos parciales (por entrada) desde el panel: se hacen desde el panel de MP
  (decisión 0044). Cuando MP avisa un pago que sigue aprobado con algo reembolsado
  (`transaction_amount_refunded`), el aviso lo **anota solo** en la orden (`refunded_amount`,
  migración 0069; el acumulado, idempotente) sin cambiar nada más: la orden sigue aprobada, las
  entradas siguen valiendo y no se manda ningún mail. En la pestaña Órdenes la orden dice
  «Reembolso parcial en Mercado Pago: $ X (quedan $ Y)» (y, si MP la informó, «MP se quedó
  $ Z» en el desglose); el CSV de órdenes lo trae en `reembolso_parcial`, y se resta de «Recaudado», de lo neto, de los totales del panel y de Estadísticas, y de Gastos y reparto y la ganancia (`eventIncome`, que dice cuánto se restó)
  (`REVENUE_SQL`). Un reembolso total sigue pasando la orden a `refunded`, como siempre.
  Código: `paymentAmounts` y `recordPaymentAmounts` en `src/lib/server/tickets/orders.js`.
- **«Reembolsar todas» (evento cancelado, decisión [0051](decisiones/0051-reembolsar-todas-evento-cancelado.md)):** en la pestaña Órdenes de un evento con `status: cancelado`, arriba, un bloque con cuántas órdenes de Mercado Pago quedan sin reembolsar y por cuánto en total (`refundAllPreview` en `src/lib/server/admin/refunds.js`: aprobadas, `payment_method = 'mercadopago'`, con número de pago y compradas online). El total, cada orden del resumen y la Actividad usan **lo que queda por devolver** de cada orden: lo que se pagó, entradas **y extras** (`total + extras_amount`, lo que cobró el pago de MP), menos el reembolso parcial ya hecho en MP (`refunded_amount`; `orderLeftToRefund` / `LEFT_TO_REFUND_SQL` en `salesGoal.js`; auditoría de plata 2026-12, R1), más lo cobrado aparte con «Cobrar la diferencia» que no se devolvió (`charged_amount`, que «Reembolsar todas» devuelve por MP aparte; `leftToRefund` en `refunds.js`); una orden a la que no le queda nada no se cuenta ni se le pide a MP (una con las entradas en $ 0 por un código y extras pagados sí se devuelve). El pedido a MP sigue siendo el reembolso total (body vacío): MP no deja que lo reembolsado de un pago pase lo pagado, así que nunca devuelve de más. Lo mismo en «Reembolsar…» de una orden (el monto que muestra es lo que queda; en una compra en efectivo u «otro» con plata dice que se devuelve a mano, no «sin cargo») y en el mail «Reembolsamos tu compra» (el monto es lo que devuelve este reembolso). Solo admins. «Reembolsar todas…» abre la confirmación en la misma página: hay que escribir **REEMBOLSAR**, y el servidor rechaza si el evento no está cancelado o si la cantidad o el total que vio le admin ya no son los de ahora. La acción `refundAll` (`eventActions.js`) las reembolsa **de a 10 por pedido** (`REFUND_ALL_BATCH`), una después de otra y en orden de compra, cada una con **el mismo paso que «Reembolsar…»** (`refundFromPanel`: MP con `refund-<orden>` y después `refundOrder`; `afterRefund`: Actividad `order.refund`, el mismo mail «Reembolsamos tu compra» y la lista de espera). Si quedan más, «Seguir con las N que faltan» continúa después de la última vista. Nunca reembolsa dos veces (lo reembolsado no se vuelve a pedir; dos pedidos a la vez mandan la misma clave a MP y marcan la orden una vez). Si `refundPayment` da error (o se corta), se consulta el pago (`getPayment`): si MP ya lo tiene reembolsado, la orden se marca con el mismo `refundOrder` y cuenta como hecha; si no, se vuelve a leer la orden (si el webhook la marcó mientras tanto, «ya estaba»). Esto vale también para «Reembolsar…» de una orden. Lo que MP rechaza queda aprobado y el resumen pide revisar el pago en Mercado Pago antes de devolverlo a mano (para no pagarlo dos veces). Un error en una orden no corta la tanda (queda «not-marked», para revisar), y el resumen y la Actividad se anotan igual. Un «Seguir» con una orden que no es de este evento se rechaza (400) en vez de volver a empezar sin el control de cantidad y total; cada tanda queda en Actividad (`event.refund_all`) y en el log. Las aprobadas que no son de MP online (puerta, carga a mano, transferencia) se listan aparte como **«Para devolver a mano»** y no se tocan; las sin cargo solo se cuentan.

### Donar una entrada al Fondo

Decisión [0071](decisiones/0071-donar-una-entrada-al-fondo.md). Quien pagó y no puede ir dona su
compra al Fondo Kinky Vibe en vez de pedir la devolución:

- **Panel:** Ventas › Órdenes, en «Más» de una orden aprobada con algo pagado, **Donar al
  Fondo…** abre un paso de confirmación con lo que va al Fondo. Solo admins (`donate` en
  `eventActions.js`); queda en Actividad (`order.donate`).
- **«Tu entrada»** (`/entradas/t/<token>`): **No puedo ir: donala al Fondo** con su confirmación,
  solo si ninguna entrada de la compra se pasó a otra persona (donar anula todas), la compra está
  aprobada y pagada, el evento no empezó y ninguna entrada de la compra ingresó
  (`buyerDonation` en `src/lib/server/tickets/donation.js`). La llave es la de siempre de esa
  página (el link con el token); una compra de **varias** entradas pide además la cookie firmada
  de la compra (`rememberedOrders`): el link de una sola entrada no alcanza para anular las de
  les demás. Queda en Actividad con «quien compró».
- **Lo que hace** (`donateOrder` en `orders.js`, un único `UPDATE … WHERE status = 'approved'`):
  la orden pasa a `refunded` (las entradas quedan anuladas, el cupo y el uso del código se
  liberan, un aviso repetido de MP no la vuelve a aprobar) **sin devolver nada**, y guarda
  `donated_at`, `donated_by` (vacío si la donó quien compró) y `donated_amount` (migración 0098). En la misma tanda se anula una diferencia sin pagar de «Cobrar la diferencia» (como al reembolsar): si el link se paga tarde, sigue el camino de un cobro de una orden reembolsada.
  Después (`afterDonation`): Actividad, un mail corto a quien compró («Gracias por donar tu
  compra», `buildDonationEmail`, con Resend como los otros) y la lista de espera sigue.
- **Cómo se ve:** «Donada al Fondo» (no «Reembolsada») en Órdenes, la ficha, Mi rincón y la compra
  que muestra la puerta; el CSV suma `donada_el` y `donado_al_fondo`. «Reembolsar» sobre una donada
  (una pestaña vieja) no le pide nada a MP y lo dice.
- **La plata** ($lib/utils/donation.js): `donated_amount` es lo pagado (entradas y extras, menos
  un reembolso parcial; `LEFT_TO_REFUND_SQL`; más una diferencia cobrada aparte, `charged_amount`) menos la comisión de MP o PayPal de todo eso (`MP_FEE_SQL`), lo
  que de verdad quedó. Como la orden ya no está aprobada, sale de «Recaudado», de lo neto, de los
  ingresos y de la ganancia del evento, y su comisión no se cuenta en ningún lado más (ya está
  restada de lo donado). Cuenta como **aporte al Fondo** donde cuentan los de las entradas
  solidarias (`FONDO_CONTRIBUTION_SQL` / `orderFondoContribution`): «Aportes al fondo» y el neto del
  Fondo de Ventas, del panel de Ventas, de Inicio (también el del mes) y de Estadísticas, con su
  fila «Donadas al Fondo» en Ventas › Fondo. En Gastos y reparto (`eventIncome`) lo cobrado y la
  comisión siguen en su fuente (la plata está en esa cuenta) y lo donado va en `fondoContributed`:
  la ganancia no cambia y «quién le pasa a quién» le pasa lo donado al Fondo. Lo que cubrió el
  descuento del Fondo en esa compra deja de contar como «Fondo usado».
- En Personas y en la ficha, una donada cuenta en «Gastado» (lo pagó) y no como reembolsada. En
  Órdenes, la ficha, Inicio y la página de la compra dice «Donada al Fondo».
- `/api/fondo/propinas-total` todavía no suma los aportes de las solidarias
  (`fondo-aportes-entradas`); cuando los sume, tiene que sumar también lo donado
  (`FONDO_CONTRIBUTION_SQL`, por `donated_at` en el mes Fondo).

### Compras para facturar

Una casilla **«Facturada»** por compra, para que quien factura (una de les admins) sepa cuáles le
faltan. Solo admins: ni les organizadores ni la página pública la ven. Código:
`src/lib/server/admin/invoiced.js`; migración 0076 (`orders.invoiced_at`, `orders.invoiced_by`).

- **Qué compra es para facturar** (`TO_INVOICE_SQL` / `countsForInvoicing`): aprobada
  (`status = 'approved'`), con `total > 0` y que no se devolvió entera. El monto, el que muestra
  cada compra en la lista (`INVOICE_AMOUNT_SQL`), es **lo de las entradas**: `total` (con el
  recargo de MP) menos lo devuelto (`refunded_amount`, `PAYMENT_REVENUE_SQL`), sin lo cobrado
  aparte con «Cobrar la diferencia» (cada cobro es su propia fila). **Los extras no se
  facturan** (gorrite, Mesa 9/12: «los extras van a la barra directamente comúnmente, así que no
  haría falta facturarlos»): una compra con las entradas en $ 0 (código 100 %) y solo extras
  pagados no aparece. Lo devuelto en un reembolso parcial se resta primero de las entradas (la
  regla de «Recaudado»; gorrite, Mesa 18/12, `plata-reembolso-parcial-extras`). Antes la
  lista mostraba `total` entero, sin restar el reembolso parcial (auditoría de plata 2026-12, R2).
  Cualquier canal y medio: online, puerta
  y cargada a mano cobrada. No entran las cortesías ni lo que salió $ 0 a la gorra (el canal
  `cortesia` de la [regla de canales](#canal-de-venta-una-sola-regla)), las reservas sin pagar ni
  las reembolsadas.
- **Ventas › Órdenes** de cada evento: cada compra para facturar tiene la casilla; se guarda apenas
  se toca (acción `invoiced`, también sin JavaScript con «Guardar») y marcada dice «Facturada el
  2/11/26 13:43 por gorrite». Se puede desmarcar. «Mostrar» tiene «Sin facturar».
- **Ventas › Compras para facturar** (`/admin/ventas/facturar`, botón «Para facturar» con el número
  en Ventas): las que faltan de todos los eventos, de la más vieja a la más nueva y agrupadas por
  **mes de compra** (hora de Argentina; no el mes del evento), con la misma casilla. Cada mes puede
  mostrar también sus facturadas (`?mes=AAAA-MM`); los meses al día van abajo. Muestra las 500 más
  viejas como mucho.
- Cada cambio queda en Actividad (`order.invoiced` / `order.uninvoiced`, «Marcó como facturada la
  orden KV-…» / «Desmarcó como facturada la orden KV-…»). Marcar no toca `updated_at` (que el
  panel y el bot usan como el momento de la venta).
- El CSV de órdenes trae la columna `facturada` (la fecha, o vacía).

### Mails y recordatorios

- **Remitente y respuesta:** por defecto `KinkyVibe <entradas@kinkyvibe.ar>` y `entradas@kinkyvibe.ar` (la organización redirige esa dirección a su Gmail con Cloudflare Email Routing). Se cambian en **Mensajes → Configuración** (donde también se editan los textos de cada mail: ver [mails.md](mails.md)); si ahí están vacíos, `TICKETS_FROM_EMAIL` / `TICKETS_REPLY_TO`. El contacto de la política de devoluciones sigue siendo `TICKETS_CONTACT_EMAIL` (kinkyvibe.talleres@gmail.com). Los mails se mandan con Resend (`RESEND_API_KEY`).
- **Cambio de fecha** (`src/lib/server/tickets/dateChange.js`, migración `0048_avisar_cambio_fecha.sql`): guardar el evento con otro inicio o fin anota el cambio, y la ficha ofrece **Avisar a les compradores** (aviso arriba de las pestañas y tarjeta en Mails → Mandar un aviso). Nunca sale solo: hace falta tocar el botón y confirmar. Le llega una vez por versión a cada orden aprobada de antes del cambio, con la fecha nueva y el `.ics` actualizado (mismo UID, `SEQUENCE` más alto). Ver [mails.md](mails.md).
- **«No fui yo»** (`src/lib/server/email/suppressions.js`, migración `0060_email_suppressions.sql`): el mail de entradas gratis y el de los datos para transferir llevan en el pie un link para que quien lo recibe diga que no fue. Desde ahí, a esa dirección no le sale ningún mail de una orden gratis o de una reserva sin pagar (la orden se crea y se aprueba igual); los de una compra pagada salen siempre. Ver [mails.md](mails.md#no-fui-yo).
- **Recordatorios** (`src/lib/server/tickets/reminders.js`): lista configurable en Ajustes de venta (activado + cuándo: "N horas antes" del inicio, o "N días antes a las HH:MM" en hora de Argentina, UTC−3 fijo). Por defecto: **2 días antes** (48 h) y **el mismo día a las 9:00**. Un «el mismo día» de un evento que empieza antes de esa hora (o a esa hora) sale **el día anterior a las 20:00**, con el mismo id y «es mañana» (`reminderSchedule`; detalle en [mails.md](mails.md)). Un evento no los manda con `recordatorios: false` en el frontmatter, y a una compra sin mail (cargada a mano o en la puerta) no le toca ninguno: no cuenta como envío que falló. El mail lleva cuándo y dónde, el link y el código de cada entrada o, en eventos online, el link de la transmisión si ya está.
- **Quién los manda:** `POST /api/cron/recordatorios` con el header `x-cron-secret` = `CRON_SECRET` (comparado en tiempo constante; sin `CRON_SECRET` responde 503). Lo llama cada 15 minutos el cron del propio Worker (`src/lib/server/scheduled.js`, horario en `[triggers]` de `wrangler.toml`), sin salir a internet. Es idempotente: `reminder_sends` (orden + id del recordatorio) se reserva antes de mandar (ver "Envíos en tandas"). Solo a órdenes aprobadas (no canceladas ni reembolsadas), de eventos que no empezaron ni se cancelaron, y compradas antes de la hora del recordatorio.
- **Envíos en tandas** (`src/lib/server/tickets/sendState.js`, `mailQueue.js`, migración `0011_send_batches.sql`): cada corrida del cron manda como mucho **"Mails por tanda"** (Mensajes → Configuración; de 5 a 200, vacío = 40): primero los recordatorios que tocan (del evento más cercano al más lejano) y, con lo que sobre, lo que quede de cada "Enviar el link a todes" y de cada «Avisar a les compradores» (cambio de fecha). Lo demás sigue en la próxima corrida, así un evento grande no se corta por los límites de un pedido del Worker. Los botones mandan su primera tanda en el mismo pedido (lo que sale por un botón sale ya, gorrite 28/11; ver [mails.md](mails.md)). Cada fila de `reminder_sends` / `stream_link_sends` tiene un estado: `sending` (reservada; si queda así más de 10 minutos, el Worker se cortó y se retoma), `sent`, `retry` (falló: se reintenta en la próxima corrida) o `failed` (falló 3 veces: no se reintenta solo). Dos corridas a la vez no duplican nada (la reserva es atómica) y cada mail lleva además una clave de idempotencia de Resend. Los `failed` aparecen en **Para revisar** del Inicio: los recordatorios con **Reintentar** (vuelven a la cola), el link con un acceso al evento (el botón los reintenta).

### Ajustes de venta

Tres páginas del panel (menú **Ajustes**; `requireAdmin` en cada `load` y action) sobre la misma tabla de D1 (`ticket_settings`). Cada una guarda solo sus campos (no borra los de las otras). `getSalesSettings` los lee una sola vez por pedido de lectura (la venta los pide para el Fondo, la transferencia y la comisión); en un `POST` solo se comparte la lectura en camino, así lo leído después de guardar es lo nuevo (`oncePerRequest`):

- **Cobros** (`/admin/ajustes/cobros`):
  - **Datos para transferir:** Alias, CBU/CVU, Titular y Banco (texto libre; se muestran los campos completos, como "Alias: …" en líneas). Si están todos vacíos se usa `TICKETS_TRANSFER_INFO`; si tampoco hay, no se ofrece transferencia.
  - **Comisión de Mercado Pago** (%): vacío = `TICKETS_MP_FEE_PERCENT` o 2 %. El campo viene completo con el valor que se está usando.
- **Fondo** (`/admin/ajustes/fondo`): el porcentaje de ahora y un campo para fijarlo a mano (vacío = automático).
- **Configuración de los mails** (Mensajes → Configuración, `/admin/mensajes/configuracion`; `/admin/ajustes/mails` redirige ahí): remitente, dirección de respuesta, los **recordatorios**, **Mails por tanda** (ver arriba) y, en `/admin/mensajes/plantillas`, el texto de cada mail (tabla `email_templates`; ver [mails.md](mails.md)).

Además, **Admins** (`/admin/ajustes/admins`) muestra quién puede entrar al panel (la lista de `src/lib/server/auth.js`; por ahora solo lectura).

### PayPal

Con el interruptor `paypal`, las credenciales y una cotización reciente, cada evento ofrece «PayPal»
como medio de pago (en dólares, al dólar MEP del día con el ajuste de Ajustes › PayPal; se ve el
monto en dólares en «Pagar» antes de ir a PayPal). Es una **opción por evento** (casilla en Medios
de pago, prendida por defecto; `paypal: false` en el evento la apaga). Extras, Fondo, códigos y
links de la lista de espera andan igual (es el mismo `buyAction`). **Con recargo**: quien compra
paga la comisión de PayPal, como el recargo de MP (`surcharge_amount`). La orden tiene
`payment_method = 'paypal'` (migración 0082) y entra por el mismo `processPayment` que MP:
entradas, mail, «Cada venta», reportes y «PayPal (online)» en Gastos y reparto. Reembolsar (una o
«Reembolsar todas») pide el reembolso a PayPal. Todo, con la lista para prenderlo, en
[paypal.md](paypal.md).

### Transferencia

Opt-in por evento (`payment_methods`) y requiere datos para transferir (Ajustes de venta o `TICKETS_TRANSFER_INFO`; **nunca en el repo**).

1. La orden queda `awaiting_transfer` y **guarda el lugar hasta las 20:00 (hora de Argentina) del segundo día hábil después del día de la compra**, o hasta que empieza el evento si es antes ([decisión 0031](decisiones/0031-reserva-transferencia-dias-habiles.md)). Los días hábiles son de martes a sábado (de 14 a 20); el día de la compra nunca cuenta y los feriados no se tienen en cuenta. Ejemplos: domingo → miércoles 20:00; martes 15:00 → jueves 20:00; viernes → martes 20:00; sábado → miércoles 20:00; lunes → miércoles 20:00. La cuenta es `transferDeadline(creada, comienzo)` en `src/lib/utils/transferDeadline.js` (pura; los días y la hora de cierre son constantes de ese archivo); el comienzo es el mismo que cierra la venta por defecto (`start`). No hay paso de confirmar: el formulario (con la fecha exacta si se compra ahora), las condiciones de compra, la página de estado y el mail dicen hasta cuándo, con día y hora. Cuenta para el cupo y para los usos de códigos igual que las demás reservas; al vencer se libera. Los links «Confirmar mi reserva» de mails viejos (`/entradas/<orden>/confirmar?k=…`, firmados) siguen andando: muestran «Tu reserva ya está guardada hasta…» o «Tu reserva ya venció» y no cambian nada. Las reservas que ya existían quedan con su vencimiento.
2. La persona ve (en `/entradas/<orden>/estado`) el monto, los datos para transferir, una **referencia** `KV-XXXXXXXX` para el concepto y cómo mandar el comprobante (respondiendo el mail o escribiendo a `TICKETS_REPLY_TO`/`TICKETS_CONTACT_EMAIL`). Se le manda un mail con lo mismo.
3. En la bandeja **Ventas › Transferencias** (`/admin/ventas/transferencias`, las de todos los eventos, la que vence antes arriba, con filtro por evento) o en Ventas › Órdenes de la ficha (`/admin/eventos/<slug>/ordenes?estado=transferencias`, filtro «Transferencias por confirmar»; la vieja dirección `/transferencias` lleva ahí): **Confirmar pago** (en la ficha, «Llegó la transferencia ✓») aprueba, emite las entradas y las manda por mail, en una transacción idempotente (dos clicks o dos pestañas: se emite una vez). Las dos pantallas y el conector de Claude (`confirmar_transferencia`, que nunca pasa un límite: [conector-claude.md](conector-claude.md#confirmar-una-transferencia)) confirman por la misma función, `confirmTransferPayment` en `src/lib/server/admin/transfers.js` (límites, `confirmTransfer`, Actividad, el mail, el embudo y el aviso «Cada venta»), así no se separan. **Cancelar** libera el cupo. Se siguen mostrando 7 días las reservas vencidas: confirmar una vencida solo funciona si todavía hay cupo (comprobado en la misma sentencia); en ese caso no se vuelve a mirar el máximo de usos del código. **Deshacer rechazo** (solo admins): una transferencia cancelada en los últimos 7 días (bandeja: «Rechazadas en los últimos 7 días»; ficha: en la tarjeta de la orden cancelada, filtro «Todas») vuelve a «esperando comprobante» con una reserva nueva contada desde ese momento con la misma regla (`transferDeadline`), solo si todavía hay lugar en su tipo y su tramo (`reopenLimits` + `reopenTransfer`, en la misma sentencia); si no, el mismo aviso para pasar el límite. Queda en el registro (`transfer.reopen`) y no le manda nada a quien compró.
4. **No hay verificación automática:** no existe una API confiable y accesible para enterarse de transferencias entrantes a una cuenta bancaria o CVU común (los bancos no ofrecen webhooks a particulares/pequeñas organizaciones, y leer extractos o mails del banco sería frágil e inseguro). Alguien tiene que mirar la cuenta y confirmar a mano.

### Política de devoluciones

Se muestra en "Condiciones de compra y devoluciones" del formulario y al pie de los mails (la dirección es `TICKETS_CONTACT_EMAIL`, por defecto `kinkyvibe.talleres@gmail.com`):

> **Devoluciones y cambios**
> Si no podés venir, escribinos a kinkyvibe.talleres@gmail.com hasta 5 días hábiles antes del evento y te devolvemos lo que pagaste. Si preferís, en lugar de la devolución te ofrecemos un taller grabado de los que haya en la tienda en ese momento.
>
> Si le pasás tu entrada a otra persona, escribinos a kinkyvibe.talleres@gmail.com con su nombre, sus pronombres y su email.

(Reescrita para que se lea más clara, con el mismo sentido que el texto original de la organización. En el formulario va dentro de la misma lista que las demás condiciones. El «5» es la constante `REFUND_WORKING_DAYS` de `src/lib/utils/refundDeadline.js`.)

**La fecha exacta, a la vista** (gorrite, 3/12: muchas personas pedían la devolución fuera de plazo). `refundDeadline(comienzo)` en `src/lib/utils/refundDeadline.js` (pura) cuenta hasta cuándo se puede pedir:

- hasta el final del día (23:59:59, hora de Argentina) del **5.º día hábil antes del día del evento**; el día del evento no cuenta: se cuenta para atrás desde el día anterior;
- los días hábiles son los de la transferencia (`TRANSFER_WORKING_DAYS`, de martes a sábado, [decisión 0031](decisiones/0031-reserva-transferencia-dias-habiles.md)) y, como ahí, los feriados no se tienen en cuenta;
- en un taller en varias partes, se cuenta desde el evento que se compra (la parte 1);
- ejemplo: evento el sábado 5/12 → hasta el sábado 28/11 (vie 4, jue 3, mié 2, mar 1, sáb 28).

Dónde se ve, solo en las compras con plata (a la gorra también; nunca en las gratis):

- **Paso «Pagar»** (`PayStep.svelte`), arriba de la casilla de +18 y fuera de las condiciones: «Podés pedir la devolución hasta el sábado 28 de noviembre.» o, si ya pasó, «Esta compra ya no tiene devolución.». El servidor manda el vencimiento y su día en palabras (`refund` en la vista de la venta, `refundInfo`); la línea se arma al mostrar el paso, con la hora del navegador.
- **Mails de las entradas y recordatorios**, después de la fecha, el lugar y el precio, con el texto normal (no al pie): «Podés pedir la devolución hasta el sábado 28 de noviembre.», solo si todavía se puede cuando sale el mail; si no, no dicen nada (un mail nunca dice «ya no tiene devolución»). El recordatorio de una parte de un taller cuenta desde el taller (`purchaseStart`). Al pie sigue la política completa.
- La fecha lleva el año («de 2027») solo si no es el del evento.

### Cancelar un evento con entradas vendidas

Receta (auditoría de confiabilidad, O24), siguiendo las decisiones
[0044](decisiones/0044-reglas-de-la-venta-de-entradas.md) y
[0051](decisiones/0051-reembolsar-todas-evento-cancelado.md): se le devuelve todo a todes desde el
panel o, si la persona lo prefiere, un taller grabado. Cancelar no reembolsa ni avisa solo.

1. **Editar el evento → estado `cancelado`.** Cierra la venta, saltea los recordatorios y cierra la
   lista de espera (con su mail).
2. **Avisar:** ficha del evento → Mail → «Mail a compradores», con un texto que ofrezca las dos
   salidas (la devolución o un taller grabado) y diga cómo pedir el taller.
3. **Devolver:** Ventas › Órdenes. Las de Mercado Pago, con «Reembolsar todas» (de a 10, hay que
   escribir REEMBOLSAR) o una por una con «Reembolsar…»; cada reembolso manda su mail. Las que MP
   rechace (sin saldo, más de 180 días) quedan aprobadas: anotarlas y reintentar, o devolver a mano
   después de mirar el pago en MP. Las de la puerta, carga a mano o transferencia van en «Para
   devolver a mano». Quien eligió el taller grabado: no se reembolsa; anotarlo (por ejemplo, en una nota interna de la persona).
4. **Transferencias pendientes:** Ventas › Transferencias (o Órdenes del evento, «Transferencias por confirmar») → Cancelar cada una.
5. Mientras quede algo por devolver, el evento sale en «Para revisar» del Inicio.

### Evento de prueba

`prueba-entradas-2026-12` (en la semilla de contenido, `src/lib/server/semilla/calendario.json`; en producción ya está borrado) es un evento **oculto** (`force_unlisted`) con entradas (General y Anticipada, con fondo en las dos), los dos medios de pago, y en el cuerpo las instrucciones paso a paso para probar todo. `prueba-entradas-gorra-2026-12` es otro, online y a la gorra.

### Archivos

| Qué                                              | Dónde                                                                                              |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Tablas de entradas (y resguardos)                | `migrations/0002_tickets.sql`, `0003_ticket_safeguards.sql`, `0016_preventas.sql` (tramo)          |
| Ajustes de venta                                 | `src/lib/server/tickets/settings.js`, `admin/ajustes/*`                                            |
| Link de la transmisión (online)                  | `src/lib/server/tickets/stream.js`                                                                 |
| Control de ingreso: código y sugerencias         | `src/lib/server/tickets/checkin.js`, `ingreso/buscar`                                              |
| Modo puerta (panel y link) y links de puerta     | `src/lib/server/tickets/doorScreen.js`, `doorLinks.js`, `DoorScreen.svelte`, `src/routes/puerta/`  |
| Extras y link de barra                           | `src/lib/utils/extras.js`, `src/lib/server/tickets/extras.js`, `barra.js`, `src/routes/barra/`     |
| Cálculo de precio, DNI, política (compartido)    | `src/lib/utils/tickets.js`                                                                         |
| Preventas (tramos) y tipos encadenados           | `src/lib/utils/ticketTiers.js`, `config.js` (`parseTiers`, `withTier`), `TicketTiersEditor.svelte` |
| Códigos de descuento                             | `src/lib/server/tickets/discounts.js`, `admin/ventas/codigos`                                      |
| Códigos combo (entre eventos)                    | `src/lib/server/tickets/combos.js`, `admin/ComboCodes.svelte`, pestaña Códigos de la ficha         |
| Configuración desde el frontmatter y validación  | `src/lib/server/tickets/config.js`, `events.js`                                                    |
| Editor de eventos: sección Entradas              | `src/lib/utils/ticketsEditor.js`, `admin/TicketsEditor.svelte`, `src/lib/server/tickets/editor.js` |
| Órdenes, cupo, estados, check-in (SQL)           | `src/lib/server/tickets/orders.js`                                                                 |
| Cliente de Mercado Pago y firma del webhook      | `src/lib/server/tickets/mercadopago.js`                                                            |
| Email (Resend) y QR                              | `src/lib/server/tickets/email.js`, `qr.js`                                                         |
| Variables, mocks y envío del email               | `src/lib/server/tickets/index.js`, `mock.js` (solo dev)                                            |
| Form action de compra                            | `src/lib/server/tickets/checkout.js`                                                               |
| Página y formulario de compra                    | `(content)/calendario/[event]/entradas/`, `TicketPurchase.svelte`, `components/purchase/`          |
| Webhook                                          | `src/routes/api/mercadopago/webhook/+server.js`                                                    |
| Páginas públicas (estado, entrada, QR, simulado) | `src/routes/entradas/`                                                                             |
| Admin y control de ingreso                       | `src/routes/(authed)/admin/ventas/`, `admin/eventos/[slug]/`, `DoorScanner.svelte`                 |
| Tests                                            | `src/lib/server/tickets/*.test.js`, `tests/tickets/` (E2E)                                         |

## Variables de entorno

En producción van en Cloudflare: **Workers & Pages → (proyecto) → Settings → Variables and Secrets**, como _Secret_ las que lo son. En local, en un archivo `.env` (ignorado por git). Para probar entradas está `npm run dev:tickets` (ver abajo), que además lee `.env.tickets`.

| Variable                 | Qué es                                                                                                                                                                                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MP_ACCESS_TOKEN`        | Secret. Access token de la aplicación de Mercado Pago (primero el de la **cuenta de prueba vendedora**).                                                                                                                                                                    |
| `PAYPAL_*`               | PayPal (`PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_ENV`; `PAYPAL_MOCK=1` solo en dev): ver [paypal.md](paypal.md).                                                                                                                            |
| `MP_WEBHOOK_SECRET`      | Secret. "Clave secreta" de la sección Webhooks de la aplicación de MP. Sin ella todos los webhooks se rechazan (503).                                                                                                                                                       |
| `RESEND_API_KEY`         | Secret. API key de Resend con permiso de envío. Sin ella no se mandan mails (en producción se loguea un error).                                                                                                                                                             |
| `EMAIL_ALLOWLIST`        | Solo previews. Direcciones (separadas por comas) que pueden recibir mails reales desde un preview; cualquier otra se desvía a la primera, con `[DEMO]` en el asunto. Sin ella, un preview no manda mails. Estado del entorno: `GET /api/preview-status` (solo en previews). |
| `TICKETS_FROM_EMAIL`     | Respaldo del remitente si en Ajustes de venta está vacío (por defecto `KinkyVibe <entradas@kinkyvibe.ar>`). El dominio tiene que estar verificado en Resend.                                                                                                                |
| `CRON_SECRET`            | Secret. Clave del cron del Worker para `POST /api/cron/recordatorios` (16 caracteres o más). Sin ella no se mandan recordatorios.                                                                                                                                           |
| `FONDO_MAIL_SECRET`      | Secret. Clave compartida con fondo.kinkyvibe.ar para `POST /api/fondo/mi-link` y `GET /api/fondo/propinas-total` (header `x-fondo-secret`, 16 caracteres o más; ver [mails.md](mails.md) y [propinas.md](propinas.md)). Sin ella esos endpoints contestan 401 siempre.      |
| `TICKETS_REPLY_TO`       | Opcional. Respaldo de la dirección de respuesta si en Ajustes de venta está vacía (por defecto `entradas@kinkyvibe.ar`).                                                                                                                                                    |
| `TICKETS_CONTACT_EMAIL`  | Opcional. Contacto público de la política de devoluciones y cambios de titular. Por defecto `kinkyvibe.talleres@gmail.com`.                                                                                                                                                 |
| `TICKETS_TRANSFER_INFO`  | Respaldo de los datos para transferir si en Ajustes de venta están vacíos; texto libre, saltos de línea reales o escritos `\n`. **No commitear.**                                                                                                                           |
| `TICKETS_MP_FEE_PERCENT` | Opcional. Respaldo de la comisión de MP si en Ajustes de venta está vacía (sin ninguna: 2 %). `0` = sin recargo.                                                                                                                                                            |
| `FONDO_PERCENT_URL`      | Opcional. De dónde se lee el porcentaje del Fondo (por defecto `https://fondo.kinkyvibe.ar/api/porcentaje`).                                                                                                                                                                |
| `SITE_URL`               | Opcional. Origen público (`https://kinkyvibe.ar`) para los links de mails y las URLs que se le pasan a MP. Si falta, se usa el del pedido.                                                                                                                                  |
| `TICKETS_CLIENT_SALT`    | Opcional, Secret. Sal del hash de cliente de los límites anti-abuso (sin ella se usa una fija que igual rota cada día). Cualquier texto largo al azar.                                                                                                                      |
| `TICKETS_PAUSED`         | Opcional, solo en una emergencia. Prendida (cualquier texto que no sea `0`), frena la venta online y ese texto es lo que ve el público (`1` = un texto por defecto). Ver [Pausa de emergencia de la venta](#pausa-de-emergencia-de-la-venta).                               |
| `MAILS_PAUSED`           | Opcional, solo en una emergencia. Prendida, frena los mails en tanda (los de cada compra salen igual). Ver [interruptores.md](interruptores.md#pausas-de-emergencia).                                                                                                       |

Solo en desarrollo (`vite dev`; en el build de producción este código no existe):

| Variable                         | Qué hace                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MP_MOCK=1`                      | Usa el Mercado Pago simulado aunque haya `MP_ACCESS_TOKEN`. Sin `MP_ACCESS_TOKEN` también se simula.                                                                                                                                                                                                                                                                  |
| `TICKETS_DEV_FIXTURE=slug`       | Agrega entradas de prueba (fondo 20 % en todos los tipos: General $10000 sin cupo, Anticipada $8000 cupo 3; MP y transferencia; entradas en la puerta a $ 12.000) a esos eventos sin tocar su archivo. Separar varios con comas. Con la cookie `kv-dev-hoy=<slug>`, ese evento empieza hoy a las 23 (para probar la Puerta que entra directo al único evento de hoy). |
| `TICKETS_DEV_FIXTURE_GORRA=slug` | Lo mismo con un evento online a la gorra (A la gorra: mínimo $1000, sugerido $5000; Libre: mínimo $0, sugerido $3000).                                                                                                                                                                                                                                                |
| `FONDO_PERCENT_OVERRIDE=20`      | Porcentaje del Fondo fijo, sin pedirlo a fondo.kinkyvibe.ar (está en `.env.tickets`).                                                                                                                                                                                                                                                                                 |
| `ADMIN_DEV_MOCK=1`               | Sesión de admin falsa (sin GitHub).                                                                                                                                                                                                                                                                                                                                   |

## Probar en local (sin cuentas de nada)

```sh
npm ci
npm run dev:tickets
```

`dev:tickets` es `vite dev --mode tickets`: Vite y SvelteKit (`$env/dynamic/private`) leen además el archivo **`.env.tickets`**, que está en el repo y tiene solo flags de desarrollo, nada secreto: `MP_MOCK=1`, `ADMIN_DEV_MOCK=1`, `TICKETS_MP_FEE_PERCENT=2`, `FONDO_PERCENT_OVERRIDE=20` y un `TICKETS_TRANSFER_INFO` con un alias inventado. Funciona igual en Windows, Mac y Linux (no hace falta escribir variables delante del comando). Para cambiar algo solo en tu compu, creá `.env.tickets.local` (lo ignora git); las variables del entorno de la terminal pisan a las de los archivos. Como siempre en dev, antes aplica las migraciones locales de D1.

Con eso ya funciona el evento de prueba `http://localhost:5173/calendario/prueba-entradas-2026-12` (el puerto lo muestra la terminal; su página tiene la guía paso a paso). Para probar con otro evento sin tocar su archivo, agregar `TICKETS_DEV_FIXTURE=<slug>` a `.env.tickets.local`.

1. Abrir la página del evento, tocar **Comprar entradas** (lleva a `/calendario/<slug>/entradas`), completar e "Ir a pagar con Mercado Pago" (o "Reservar y ver cómo transferir").
2. Se abre el **checkout simulado** (`/entradas/simular-pago/<orden>`): aprobar, rechazar, dejar pendiente o "aprobar sin webhook" (para ver que la página de estado re-consulta sola). Cada botón manda una notificación **firmada** al webhook igual que MP.
3. Sin `RESEND_API_KEY` el mail no se manda: se loguea en la consola (con los tokens recortados).
4. Admin: `http://localhost:5173/admin/ventas` (ventas de todos los eventos), `http://localhost:5173/admin/ventas/transferencias` (transferencias pendientes de todos los eventos), `http://localhost:5173/admin/ventas/codigos` y `http://localhost:5173/admin/ajustes/cobros` (y `/fondo`, `/mails`).

Tests:

```sh
npx vitest run src/lib/server/tickets                  # unitarios (D1 real en memoria)
npx playwright test -c playwright.tickets.config.js    # E2E: levanta `npm run dev:tickets` en el puerto 5371
# opcional: PW_CHROMIUM=/ruta/a/chrome  TICKETS_SHOTS_DIR=/carpeta/para/capturas
```

En el panel de ventas, `tests/tickets/ordenes-filtros-mover.spec.js` recorre Órdenes (el estado, con
«ver en Todas» cuando no hay ninguna, «Filtros › Con nota», «Ordenar», que queda en `?orden=`, y
el buscador), «Pasar a otro evento…» con una cortesía (sin plata) y su «Deshacer», y la pestaña
Códigos del evento (crear, apagar, y la compra lo rechaza, y prender).

Para mirar la base local: `npx wrangler d1 execute kinkyvibe --local --command "SELECT id, status, buyer_email FROM orders"`.

## Probar con Mercado Pago de verdad (credenciales de prueba primero)

> Pasos según la documentación de Mercado Pago Developers tal como la conocemos; los nombres de las pantallas cambian seguido. Verificarlos en <https://www.mercadopago.com.ar/developers/es/docs/checkout-pro/landing>.

1. Con la cuenta de MP de la organización, entrar a **Tus integraciones** en Mercado Pago Developers y **crear una aplicación** (producto: Checkout Pro / pagos online).
2. En la aplicación, **Cuentas de prueba → crear** una cuenta **vendedora** y una **compradora** (país Argentina). Anotar usuarios y contraseñas en un gestor de contraseñas, no en el repo.
3. Iniciar sesión (en una ventana de incógnito) con la **cuenta de prueba vendedora**, crear ahí una aplicación y copiar sus **credenciales de producción** (así las llama MP aunque sean de una cuenta de prueba): ese Access Token es el `MP_ACCESS_TOKEN` de prueba.
4. En la aplicación: **Webhooks → Configurar notificaciones**: URL `https://<tu-deploy-de-preview>/api/mercadopago/webhook`, evento **Pagos**. Copiar la **clave secreta** que muestra → `MP_WEBHOOK_SECRET`. Esta URL es **la única** vía de notificaciones: las preferencias no mandan `notification_url` (tendría prioridad sobre esta URL, la doc no dice que venga firmada y con credenciales de prueba no envía nada). Con el botón **Simular** de esa pantalla se puede mandar una notificación de prueba firmada.
5. Cargar las variables en un deploy de **Preview** de Cloudflare (con su propia base D1) y comprar con la **cuenta compradora de prueba** usando las tarjetas de prueba de la documentación (titular `APRO` = aprobado, `OTHE` = rechazado).
6. MP no puede llegar a `localhost`: para probar el webhook desde la compu hace falta un túnel (p. ej. `cloudflared tunnel --url http://localhost:5173`), cargar esa URL en **Webhooks → Configurar notificaciones** y `SITE_URL` con esa URL (para las `back_urls`: la doc pide no usar `localhost` ni `127.0.0.1` ahí, o el checkout termina en "Algo ha salido mal").
7. Recién cuando todo eso funcione: credenciales de la cuenta real, en Production.

## Resend

1. Crear cuenta en <https://resend.com>, **Domains → Add domain** `kinkyvibe.ar` y cargar los registros DNS (SPF/DKIM) que indica en Cloudflare DNS.
2. **API Keys → Create** con permiso _Sending access_ (idealmente limitada al dominio) → `RESEND_API_KEY`.
3. `TICKETS_FROM_EMAIL` con una dirección de ese dominio (por defecto `KinkyVibe <entradas@kinkyvibe.ar>`).

## Producción: base de datos

Ver [datos.md](datos.md). Antes de deployar código que trae una migración nueva, correr:

```sh
npm run db:migrate:remote        # = npx wrangler d1 migrations apply kinkyvibe --remote
```

Aplica solo las migraciones que falten (se puede correr cuantas veces se quiera). En producción ya están aplicadas de `0001` a `0010` (30/9/2026). Cada cambio de esquema va en una migración nueva.

(y lo mismo contra la base de preview, `kinkyvibe-preview`). Consultas útiles (solo lectura; los datos de producción son de personas reales, no se copian a issues ni PRs):

```sh
npx wrangler d1 execute kinkyvibe --remote --command "SELECT event_slug, status, COUNT(*) FROM orders GROUP BY 1, 2"
```

## Seguridad (resumen)

- **Precio:** solo desde el frontmatter en el servidor; el webhook además compara el monto y la moneda del pago con el total guardado en la orden.
- **Webhook:** firma HMAC-SHA256 con comparación de tiempo constante y `ts` de hasta 15 minutos; aun con firma válida, el estado se toma de la API de MP con nuestro token, nunca del body. Las notificaciones IPN viejas (`?topic=…`, sin firma) se ignoran.
- **Sobreventa:** reserva atómica (ver arriba); test con 30 compras concurrentes. Los tramos de preventa se controlan en la misma sentencia (tests de carrera con filas precargadas en `tiers.test.js`). Un pago de Mercado Pago aprobado después de vencida la reserva se acepta (la plata entró), pero si con eso el tipo pasa su cupo la orden queda **para revisar** (`needs_review = 'late_payment'`); otro pago aprobado para una orden ya pagada queda como `duplicate_payment` (posible cobro doble; el aviso dice el monto, que es el total de la orden, y el número del otro pago). Las dos se ven en `/admin/ventas` y en la página del evento ("⚠️ Para revisar", con "Marcar como revisada"). "Marcar como revisada" saca la marca de la orden (y su detalle); lo que decía, con el número del otro pago, queda en Actividad (`order.reviewed`).
- **Reservas y abuso:** límites en capas en `?/buy` (`CHECKOUT_RATE_LIMITS` en `checkout.js`): primero por cliente (hash con sal de la conexión que rota cada día, `safeguards.js`; la IP no se guarda; una IPv6 cuenta por su red /64), un techo general holgado por evento y por email. Topes de reservas abiertas a la vez por evento (`HOLD_LIMITS` en `orders.js`, en la misma sentencia atómica que el cupo): por email (2 reservas y 20 entradas) y por cliente (40 entradas). Las transferencias arrancan con una reserva corta que se extiende al confirmarla desde el mail. Como mucho 3 mails de reserva o de entradas gratis por hora a una misma dirección y, si no es la dirección de la cuenta con sesión, 5 por día sumando todos los formularios que mandan mails a una dirección sin confirmar (`UNCONFIRMED_MAIL_CAP`; si la base falla, no sale). Una orden gratis por mail y evento salvo con la cuenta de ese mail. Los nombres no aceptan links ni caracteres de control. `TICKETS_CLIENT_SALT` (opcional, secreto) hace secreta la sal del hash de cliente.
- **Eventos de prueba:** los `prueba-entradas-*` del repo solo venden en `vite dev` (`isTestEventSlug` en `events.js`); en el sitio publicado no tienen venta.
- **Tokens:** 256 bits aleatorios (`crypto.getRandomValues`), únicos; el check-in es un único `UPDATE` condicional (dos escaneos simultáneos: gana uno). Las páginas con tokens o ids de orden mandan `Referrer-Policy: no-referrer`, `noindex` y `no-store`; las que tienen un formulario POST común (sin `use:enhance`), como los links de los mails y el gracias de las propinas, van con `same-origin` (con no-referrer el POST sale con `Origin: null` y SvelteKit lo rechaza; ver [mails.md](mails.md)).
- **Compras de este navegador:** la cookie httpOnly `kv_orders` (`path=/entradas`, 7 días) guarda las últimas 5 órdenes como `<orden>.<firma>`, separadas por `~`; la firma es `signLink` con la clave `orders_cookie_key` (se crea sola en `ticket_settings`, ver `signedLinks.js`), cortada a 16 caracteres. `rememberedOrders` (`checkout.js`) solo cuenta las entradas con la firma que puso el servidor; las demás se ignoran (las cookies viejas, sin firma, dejan de contar y la página de estado muestra la compra como a cualquiera: sin entradas y con el email enmascarado).
- **Admin:** cada `load`, cada form action y el CSV llaman a `requireAdmin` en el servidor (las form actions y los `+server.js` no pasan por el layout).
- **Mocks:** detrás de `dev` de `$app/environment`, que es `false` en el build: el módulo del mock, la sesión falsa y el fixture no llegan al worker de producción.
- **CSV:** se arma con `toCsv`/`csvResponse` (`$lib/admin/csv.js`), como los demás del panel: celdas que empiezan con `= + - @` se escapan (inyección de fórmulas), un texto con forma de notación científica (un código corto como `234E56`, que Excel y Sheets volverían número) va con `'` adelante, y las fechas (`fecha`, `ingreso`, `reembolsada_el`, `facturada`) van en hora de Argentina, `2026-10-02 22:30`. El `estado` de `ordenes.csv` es el que muestra el panel (una reserva vencida que todavía no se marcó sale `expired`) y, antes de `pago_mp` y `confirmo` (que sigue siendo la última columna fija, antes de las preguntas), van `canal` (online, puerta, cortesía o cargada a mano: la regla de [Canal de venta](#canal-de-venta-una-sola-regla)), `nota` (la de la carga a mano o la puerta), `reembolsada_el`, `reembolsada_por` («Mercado Pago» si llegó por el webhook) y `facturada` (cuándo se marcó «Facturada», o vacía; [Compras para facturar](#compras-para-facturar)).
- **Privacidad:** de quien compra, nombre, pronombres, email y DNI; de cada entrada, nombre y pronombres. En el navegador, el borrador del formulario (DNI incluido) vive solo en `sessionStorage` de esa pestaña y se borra al comprar (con Mercado Pago, cuando la página de estado ve la compra aprobada: un pago rechazado vuelve al formulario con los datos cargados); nunca en `localStorage`. El DNI nunca va en mails, logs, URLs ni en la página pública de la entrada (que muestra nombre y pronombres); solo lo ven les admins en las órdenes, el CSV y el control de ingreso. En el control de ingreso, lo que baja al celu (las sugerencias de «Buscar persona», la lista sin conexión, el resultado del escaneo) lleva solo los últimos 3 dígitos; el DNI completo se pide aparte con «ver completo», que queda en el registro de actividad (`order.reveal_dni`). Los datos por entrada viajan en la orden hasta que se emiten las entradas y ahí se borran de la orden.
- **Códigos:** revalidados en la misma sentencia atómica que el cupo; límite de intentos por cliente y evento, el mismo contador para "Aplicar" y para comprar con un código.
- **Transferencias:** confirmación solo de admins, idempotente, sin sobreventa al confirmar reservas vencidas.
- **Entradas:** quien tiene el link de una entrada no puede marcarse el ingreso (el form action `?/checkin` llama a `requireAdmin`: sin sesión redirige a `/login`, con sesión no admin a `/`; y la página no muestra el botón): tests en `src/routes/entradas/t/[token]/security.test.js`. El checkout simulado responde 404 fuera de `vite dev` con el mock (test en `simular-pago/[order]/gate.test.js`).
- **Links de barra:** solo ver y entregar los extras de un evento, con el nombre de la entrada y nada más; un link de barra no abre la puerta ni uno de puerta la barra. Ver [Link de barra](#link-de-barra).
- **Links de puerta:** solo la puerta de un evento, con un link vivo de ese evento mirado en cada pedido; ni el DNI completo, ni límites, ni el resto del panel. Ver [Link de puerta](#link-de-puerta).
- **Link de transmisión:** solo en D1, nunca en el repo; se muestra solo en entradas de compras aprobadas.

## Verificación contra la documentación de Mercado Pago

Contrastado el 2026-09-29 con la documentación oficial de Mercado Pago Developers (español, Argentina), vía su buscador de documentación. Páginas (todas bajo `https://www.mercadopago.com/developers/es/docs/`):

- **[N]** `checkout-pro-preferences/payment-notifications` (Configurar notificaciones de pago)
- **[V]** `checkout-pro-preferences/additional-settings/term-of-preference` (Definir vigencia de preferencia)
- **[P]** `checkout-bricks/wallet-brick/advanced-features/preferences` (Configuraciones de preferencia: ejemplo completo, modo binario, vigencia, `statement_descriptor`, medios de pago)
- **[C]** `checkout-pro-preferences/create-payment-preference` (Crear y configurar una preferencia de pago)
- **[R]** `checkout-pro-preferences/configure-back-urls` (Configurar URLs de retorno)
- **[A]** `checkout-pro-preferences/additional-settings/opening-schema` (redirección con `init_point`)
- **[M]** `[[EXTEND]]/configure-payment-methods/checkout-pro` (tipos de pago en Argentina: `ticket` = Rapipago/Pago Fácil)
- **[S]** `checkout-api-payments/response-handling/query-results` (valores de `status` y `status_detail`)
- **[G]** `subscriptions/additional-content/payment-management` (`GET /v1/payments/{id}` y `/v1/payments/search`)
- **[I]** `checkout-bricks/payment-brick/payment-submission/cards` (header `X-Idempotency-Key`)

**Verificado (coincide con el código):**

- **Firma del webhook [N]:** header `x-signature` con formato `ts=…,v1=…` (se separa por `,` y cada parte por `=`); manifiesto `id:[data.id_url];request-id:[x-request-id_header];ts:[ts_header];`, con `data.id` tomado de los **query params** de la URL; si `data.id` es alfanumérico en mayúsculas va en minúsculas; si falta `data.id` o `x-request-id` se quita esa parte del manifiesto; HMAC-SHA256 con la clave secreta, en hex. Query params de la notificación: `data.id` y `type` (`type=payment`); el body trae `action`, `data.id`, `type`, etc. Hay que responder 200/201 en menos de 22 s.
- **`ts` [N]:** la doc dice "en milisegundos" y su ejemplo principal es `ts=1742505638683`, aunque otros ejemplos de la misma doc muestran `ts` en segundos (`1781009491`). El código acepta los dos; el checkout simulado ahora firma en milisegundos.
- **Canal firmado [N]:** la firma se documenta para la URL configurada en **Tus integraciones → Webhooks** (la clave secreta sale de ahí). La `notification_url` de la preferencia "tiene prioridad" sobre esa URL, la doc no dice que venga firmada, y "los pagos de prueba, creados con credenciales de prueba, no enviarán notificaciones" por esa vía. **Corregido:** la preferencia ya no manda `notification_url`.
- **Preferencia [P][C][V]:** `items[].id/title/quantity/unit_price/currency_id`; `payer.name` y `payer.email`; `external_reference`; `back_urls.success/failure/pending`; `auto_return: "approved"`; `expires: true` con `expiration_date_from`/`expiration_date_to` en ISO 8601 con milisegundos y huso (`2017-02-01T12:00:00.000-04:00`; usamos `-03:00`); `binary_mode: true` (solo aprobado o rechazado); `payment_methods.excluded_payment_types: [{ id: "ticket" }]` e `installments` (cuotas máximas); `statement_descriptor`. Para MLC la doc pide `unit_price` entero; nuestros precios ya son enteros.
- **Respuesta de la preferencia [C][A]:** `id` (p. ej. `787997534-6dad21a1-…`) e `init_point`, que es la URL a la que se redirige al comprador.
- **Pago [G][S]:** `GET /v1/payments/{id}` devuelve `status`, `status_detail`, `currency_id`, etc. Valores de `status`: `approved`, `authorized`, `in_process`, `pending`, `rejected`, `cancelled`, `refunded`, `charged_back`, `in_mediation` (todos mapeados en `mapPaymentStatus`).
- **Búsqueda [G]:** `GET /v1/payments/search` con `external_reference`, `sort`, `criteria` (`asc`/`desc`) y `limit` (máx. 50); la respuesta trae `paging` y `results`.
- **Parámetros de las back_urls [R]:** llegan por GET `collection_id`, `collection_status`, `payment_id`, `status`, `external_reference`, `payment_type`, `merchant_order_id`, `preference_id`, `site_id`… Usamos `payment_id` (o `collection_id`) solo para saber qué pago consultar, y comprobamos su `external_reference`.
- **Idempotencia [I]:** el header se llama `X-Idempotency-Key` (documentado para `POST /v1/payments`).

**Sigue sin verificar** (la doc consultada no lo dice):

- Si `POST /checkout/preferences` usa o ignora `X-Idempotency-Key` (solo está documentado para pagos; mandarlo no hace daño).
- Si `/v1/payments/search` acepta `sort=date_created` (la doc muestra `date_last_updated`, `id` y `external_reference`; igual se prioriza el pago aprobado entre los resultados).
- El id de tipo de pago `atm` en Argentina (la doc lo muestra solo para México y Perú; en Argentina el efectivo es `ticket`). El largo máximo de `statement_descriptor`.
- `sandbox_init_point`: la doc actual de Checkout Pro no lo menciona; se prueba con credenciales de producción de la cuenta de prueba vendedora y se usa `init_point`.
- Si los reintentos de un webhook (a los 15 min, 30 min, 6 h…, según [N]) conservan el `ts` original. Si lo conservan, un reintento posterior a 15 minutos se rechaza por viejo: el webhook se pierde, pero la página de estado vuelve a consultar el pago. Revisarlo en el historial de notificaciones de la aplicación cuando se pruebe.
- La API de pago en sí no se probó en vivo: los nombres de campos `external_reference` y `transaction_amount` en la respuesta de `GET /v1/payments/{id}` no aparecen en el extracto de la doc consultado (sí en la referencia de la API, que no se pudo abrir).
- **Resend** (`POST https://api.resend.com/emails`): campos `from`, `to`, `subject`, `html`, `text`, `reply_to`, y el header `Idempotency-Key`.

## Pendientes antes de vender de verdad

**Legal y comercial (Argentina)** — consultar con alguien que sepa; esto es una lista, no asesoramiento:

- **Defensa del Consumidor (Ley 24.240):** datos del proveedor visibles (razón social o nombre, CUIT, domicilio), precio final con impuestos, y el **botón de arrepentimiento** (Res. SCI 424/2020) en la home si se vende online, con su procedimiento. Revisar si aplica a entradas para eventos con fecha (hay excepciones discutidas).
- **Términos y condiciones** de compra y **política de reembolsos/cambios** (cancelación del evento, reprogramación, no-show, cambio de titular), enlazados desde el bloque de compra. Las condiciones que muestra hoy son un borrador. Qué pasa si se cancela o se reprograma ya está decidido ([0044](decisiones/0044-reglas-de-la-venta-de-entradas.md)); el piloto abre sin `/legales`, que se retoma después.
- **Facturas:** facturas individuales solo a pedido, fuera del sitio (el sitio no emite ni promete facturas).
- **Datos personales (Ley 25.326):** aviso de privacidad (qué se guarda, para qué, cómo pedir la baja). Ahora también se guarda el DNI de quien compra.
- Verificación de edad: la casilla +18 es una declaración; el control real es en la puerta.

**Mercado Pago:**

- Elegir el **plazo de acreditación** (dinero disponible al instante con comisión más alta, o a 14/30 días con comisión menor) en la cuenta, y **cargar esa tasa en Ajustes de venta** (por defecto 2 %). gorrite decidió el plazo más largo que les sirva a les organizadores, para que el recargo de quien compra sea el más bajo (decisión [0044](decisiones/0044-reglas-de-la-venta-de-entradas.md)); gorrite lo eligió en la cuenta y cargó la comisión el 12/10 (`mp-plazo-comision` en el [plan](plan.md)). Si la comisión real es distinta, la organización recibe un poco más o menos que la base.
- Monto mínimo de un pago en MP: no verificado (afecta compras con descuentos grandes que dejan un total muy chico).
- **Reembolsos:** hay botón en el admin (reembolso total). Reembolsa cualquier admin y queda en Actividad; sin reembolsos parciales desde el panel por ahora: se hacen desde Mercado Pago y se anotan (decisión [0044](decisiones/0044-reglas-de-la-venta-de-entradas.md)).
- Probar contracargos (también uno resuelto a favor) y pagos aprobados después de vencida la reserva (hoy se aceptan y se loguea un aviso).

**Operación:**

- **Transferencias:** alguien tiene que revisar la cuenta y confirmar a mano (no hay verificación automática). Una reserva por transferencia bloquea cupo hasta las 20:00 del segundo día hábil (decisión 0031): con muchos mails distintos alguien podría bloquear el cupo (los topes por email y por cliente lo limitan); si pasa, cancelar desde el admin.
- **Borrar los eventos de prueba** (`prueba-entradas-2026-12.md` y `prueba-entradas-gorra-2026-12.md`) antes de vender de verdad.
- Una persona "dueña" de las credenciales y de revisar los logs (Cloudflare → Workers & Pages → Logs) durante las ventas.
- Probar el escaneo en la puerta con los celulares reales (Android/Chrome anda con la página; en iPhone, con la cámara del sistema) y con poca señal.

## Fase 2: productores amigues (marketplace)

Idea: que otres productores vendan en el sitio y el dinero vaya directo a su cuenta de MP, con una comisión para KinkyVibe. **Sin verificar contra la documentación actual:** Mercado Pago tiene un modelo _marketplace_ en el que el vendedor vincula su cuenta por **OAuth** (la plataforma obtiene un access token del vendedor), se crean las preferencias con ese token y se indica `marketplace_fee` para la comisión de la plataforma. Habría que confirmar requisitos (aprobación de MP, tipo de cuenta), cómo se renuevan los tokens, cómo se hacen reembolsos y la facturación de cada parte, y guardar los tokens cifrados (no en el repo ni en texto plano).

## Preguntas para les organizadores

Respondidas por gorrite el 12/10 (decisión [0044](decisiones/0044-reglas-de-la-venta-de-entradas.md)):

- **Evento cancelado:** se le devuelve todo a todes desde el panel (Reembolsar en cada orden, o «Reembolsar todas» para las de Mercado Pago, decisión [0051](decisiones/0051-reembolsar-todas-evento-cancelado.md)), o, si la persona prefiere, un taller grabado, como dice la política de devoluciones. Cancelar el evento no reembolsa solo ni manda un aviso: cada reembolso manda su mail. Para que no quede nada sin devolver, mientras un evento cancelado tenga órdenes aprobadas (sin reembolsar) o transferencias esperando comprobante todavía vigentes, el **Inicio** del panel lo muestra en «Para revisar», una fila por evento: «‹evento› está cancelado: 1 orden aprobada ($ 10.000) y 1 transferencia pendiente», con link a Órdenes (filtrada en las transferencias por confirmar si solo quedan transferencias). Aparece aunque la fecha del evento ya haya pasado y se va sola cuando no queda nada; también vuelve si entra un pago después de cancelar (`cancelledLeftoversQuery` en `src/lib/server/admin/inicio.js`, `cancelledEventItems` en `review.js`). Solo avisa: no reembolsa ni cancela nada. Confirmar una transferencia de un evento cancelado (bandeja o ficha) se puede, pero pregunta antes con el aviso de los límites («El evento está cancelado.», `cancelledLimit` en `overrides.js`); confirmarlo no pasa por encima del cupo, que si hace falta se confirma aparte en el mismo aviso.
- **Evento reprogramado:** la entrada vale para la nueva fecha (es lo que dice el mail «Cambió la fecha»). Quien no pueda ir pide la devolución con el mismo plazo de siempre: hasta 5 días hábiles antes de la nueva fecha.
- **Plazo de acreditación de MP:** el más largo que les sirva a les organizadores, para que el recargo de quien compra sea el más bajo. gorrite ya lo eligió en la cuenta y cargó esa comisión en Ajustes › Cobros (12/10).
- **Tope del Fondo por evento:** sin tope, como hoy (cubre todas las entradas vendidas que elijan «con el descuento del fondo»). El panel muestra el Fondo usado en cada evento; si algún día hace falta un tope, se suma.
- **Aportes de las entradas solidarias / Sugar:** suman al total del mes del Fondo (y así al % de descuento), igual que las propinas al Fondo, sin anotar a nadie como Mecenas ni mostrarlos con nombre en fondo.kinkyvibe.ar. Falta que `/api/fondo/propinas-total` los sume, coordinado con kv-fondo (issue #265).
- **Solidaria pagada con un código de descuento:** el aporte es el completo (el código lo pone la organización), como hoy.
- **Cierre de la venta online:** al empezar el evento, como hoy. Cada evento puede cerrar antes (o cerrar un tipo antes) desde Editar › Entradas, y la puerta sigue vendiendo (modo puerta → «Vender en puerta», descuenta del cupo; `puerta: false` la apaga).
- **Quién reembolsa:** cualquier admin, como hoy (queda en Actividad como `order.refund`). Sin reembolsos parciales por ahora: se hacen desde Mercado Pago y se anotan.

Sigue abierto: el monto mínimo de un pago en MP (ver [Mercado Pago](#pendientes-antes-de-vender-de-verdad), arriba).
