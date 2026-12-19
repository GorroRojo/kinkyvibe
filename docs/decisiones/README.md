# Registro de decisiones

Acá quedan anotadas las decisiones de producto y de arquitectura de kinkyvibe: qué se decidió, por
qué y qué se descartó. Con muchos agentes trabajando en paralelo, es lo que evita que uno deshaga
lo que decidió otro.

No hay decisiones legales acá: eso queda para abogades.

## Reglas

- **Antes de tocar un área, leé las decisiones que la cubren** (mirá el índice de abajo).
- Un cambio que contradice una decisión necesita **una decisión nueva**, no una edición
  silenciosa. La nueva explica qué cambia y la vieja pasa a "Reemplazada por NNNN". Si la nueva
  cambia o completa solo una parte, la vieja lo dice en su "Estado".
- Lo que ya se hizo se anota en una sección **"Cómo va"** al final, con los números de PR. Eso no
  cambia lo decidido.
- Las decisiones las toma gorrite (o les superadmins). Si una no está clara, preguntá antes de
  inventar.
- **Lo que decide una sesión sin la confirmación de gorrite** (porque había que elegir algo para
  avanzar) no es una decisión de acá: va en el doc del área marcado **A CONFIRMAR**, en mayúsculas
  (así lo encuentra `grep -r "A CONFIRMAR" docs`), y su lugar se suma a la línea de
  `docs-a-confirmar` en [plan.md](../plan.md). Cuando gorrite lo confirma, se saca la marca (y, si
  hace falta, se escribe la decisión).
- Nada privado: sin datos de personas de la comunidad, secretos ni detalles de vulnerabilidades.
  El repo es público.

## Cómo agregar una

1. Copiá la plantilla en `NNNN-tema-corto.md`, con el número siguiente.
2. Completala en español, corta y concreta.
3. Sumala al índice en el mismo PR.

```md
# NNNN. Título

- Fecha: AAAA-MM-DD
- Estado: Aceptada | Reemplazada por NNNN

## Contexto

Qué pasaba y por qué había que decidir.

## Decisión

Qué se decidió, en frases cortas.

## Descartado

Qué opciones no se eligieron y por qué.

## Consecuencias

Qué implica para el código, el panel o el trabajo que viene.
```

Una decisión puede agrupar varias respuestas del mismo tema.

## Índice

Por área. Todas están aceptadas; la fecha es la del día en que se decidió.

### Plan y forma de trabajo

- [0001](0001-ritmo-y-orden.md): Ritmo y orden del plan (30/9; el orden lo reemplaza 0026)
- [0026](0026-orden-1-10.md): Orden del plan (1/10)
- [0027](0027-merges-de-noche.md): Qué se mergea de noche (1/10)
- [0028](0028-migraciones-antes-del-merge.md): Las migraciones van a producción antes del merge
  (1/10)

### Infraestructura

- [0009](0009-infraestructura.md): Infraestructura, backups, pagos y documentación (30/9)
- [0049](0049-cache-de-1-minuto-sin-sesion.md): Caché de 1 minuto para quien no tiene sesión;
  quien tiene sesión siempre ve la página recién hecha (25/10)

### Cuentas, perfiles y permisos

- [0002](0002-cuentas-y-perfiles.md): Cuentas y perfiles (30/9)
- [0003](0003-superadmins-y-permisos.md): Superadmins y permisos (30/9)
- [0019](0019-proyecto.md): "Proyecto" reemplaza a "grupo" (1/10)
- [0048](0048-entradas-gratis-sin-sesion-se-preguntan.md): Las entradas gratis pedidas sin la
  sesión de la cuenta se preguntan en Mi rincón («¿Son tuyas?») (25/10)
- [0050](0050-entrar-no-ingresar.md): «Entrar», no «Ingresar», en los textos de la cuenta; la
  dirección `/ingresar` no cambia (26/10)
- [0052](0052-link-de-puerta.md): Link de puerta por evento: solo la puerta de ese evento, sin
  cuenta, con vencimiento y revocable (26/10)

### Contenido, objetos y etiquetas

- [0004](0004-modelo-de-contenido.md): Modelo de contenido, propuesta 6 (30/9; cuándo se borran los
  `.md` lo reemplaza 0032; el historial de una cuenta borrada, 0063)
- [0011](0011-etiquetas.md): Sistema de etiquetas (30/9)
- [0032](0032-borrar-los-md.md): Los `.md` se borran ya, no un mes después (11/10)
- [0063](0063-historial-en-todo-guardado.md): Todo guardado de todo objeto deja su versión en el
  historial (se puede deshacer); al borrar una cuenta se borran las versiones viejas de sus
  perfiles de persona; cambia en parte 0004 (9/12)
- [0064](0064-eventos-por-id.md): Los eventos se nombran por su id; el slug queda solo como
  dirección (**propuesta, espera gorrite**; 9/12)

### Series, lugares, roles y campos

- [0005](0005-series-lugares-roles-campos.md): Series, lugares, roles y campos personalizados
  (30/9)
- [0020](0020-evento-lugar-en-la-base.md): El vínculo entre evento y lugar vive en la base (1/10)
- [0021](0021-lugar-sin-nivel.md): Lugar sin nivel de privacidad: dirección completa (1/10)
- [0022](0022-lugares-desde-cuentas.md): Las cuentas también pueden crear lugares (1/10)
- [0023](0023-contacto-publico.md): Se muestra el contacto que ya era público (1/10)
- [0024](0024-organizadores-ven-respuestas.md): Les organizadores ven las respuestas de
  inscripción (1/10)
- [0057](0057-formularios.md): Formularios: quién responde, privacidad en tres modos (con nombre,
  anónimo, que cada persona elija), quién ve las respuestas (sin mínimo) y la encuesta después del
  evento (5/11)

### Entradas

- [0006](0006-entradas.md): Entradas: cupo, puerta, preventas y límites (30/9)
- [0012](0012-precio-de-puerta-por-tipo.md): Precio de puerta por tipo de entrada (1/10)
- [0013](0013-un-pedido-un-tramo.md): Un pedido entra en un solo tramo (1/10)
- [0014](0014-reserva-vencida.md): Una reserva vencida devuelve el lugar a su tramo (1/10)
- [0015](0015-encadenado-al-comprar.md): Los tipos encadenados se deciden al comprar (1/10)
- [0016](0016-pago-tardio.md): Un pago tardío se acepta al precio de la orden (1/10)
- [0031](0031-reserva-transferencia-dias-habiles.md): La reserva por transferencia dura 2 días
  hábiles (11/10)
- [0035](0035-vender-en-puerta-sin-conexion.md): La puerta vende sin conexión (11/10)
- [0040](0040-lista-de-espera.md): Lista de espera por evento o por tipo de entrada (11/10)
- [0044](0044-reglas-de-la-venta-de-entradas.md): Reglas de la venta para el lanzamiento:
  cancelación, reprogramación, Fondo, cierre, reembolsos y plazo de MP; y otras respuestas del día
  (12/10)
- [0051](0051-reembolsar-todas-evento-cancelado.md): «Reembolsar todas» para un evento cancelado:
  solo admins, con confirmación escrita, de a tandas y por el mismo paso que «Reembolsar…»; la
  puerta y la carga a mano se devuelven a mano (26/10)
- [0053](0053-avisos-de-puerta.md): Avisos de puerta para personas que la organización no admite:
  avisan y nunca frenan, solo en eventos de Kinky Vibe, vencen siempre (27/10)
- [0056](0056-extras-en-la-compra.md): Extras en la compra: el Fondo y los códigos solo para las
  entradas, el recargo de MP sobre todo; canje de a uno en la puerta o con un «Link de barra»
  (4/11)
- [0060](0060-pasar-una-compra-a-otro-evento.md): Pasar una compra a otro evento sin reembolso:
  solo admins desde Órdenes, no público, la plata queda como se pagó y pasa al evento nuevo;
  cambia en parte 0044 (29/11)
- [0062](0062-diferencia-al-pasar-una-compra.md): La diferencia al pasar una compra a otro evento:
  devolverla (MP por la API, el resto a mano) o cobrarla con un link de pago; los extras pasan si
  el evento nuevo los tiene; cambia 0060 (8/12)
- [0065](0065-comision-real-en-gastos.md): Gastos y reparto y la ganancia restan la comisión que
  cobró Mercado Pago de verdad, no el recargo; las cuentas cerradas no cambian (9/12)
- [0071](0071-donar-una-entrada-al-fondo.md): «Donar al Fondo»: quien pagó y no puede ir dona su
  compra al Fondo (panel y «Tu entrada»); la orden queda `refunded` sin devolver nada y lo pagado
  sin la comisión cuenta como aporte al Fondo, fuera de los ingresos del evento (18/12)

### Propinas

- [0017](0017-destino-de-la-propina.md): La persona elige el destino de su propina (1/10)
- [0018](0018-propinas-al-fondo.md): Las propinas al Fondo suman al total del Fondo (1/10)
- [0054](0054-paypal-en-las-propinas.md): PayPal en las propinas: una app compartida con el Fondo,
  en dólares netos, con una cotización propia (MEP «compra» + un ajuste de gorrite) y retiros para
  comparar (2/11)
- [0055](0055-cotizacion-sin-interruptor.md): la cotización para kv-fondo anda aunque el interruptor `paypal` esté apagado.
- [0059](0059-paypal-en-todo-lo-que-se-cobra.md): PayPal también en las entradas: opción por
  evento (prendida por defecto), con recargo de la comisión como MP, al dólar del día (6/11)

### Comunidad y suscripciones

- [0007](0007-amistades-guardados-suscripciones.md): Amistades, asistencia, guardados y
  suscripciones (30/9)
- [0025](0025-lo-que-sigo.md): "Lo que sigo" (1/10)
- [0029](0029-bot-de-telegram.md): Un bot de Telegram como otra vista del sitio (1/10)
- [0034](0034-bot-seguir-y-token.md): El bot de Telegram: «Seguir» como primera acción que
  escribe, y el webhook usa el token (11/10)
- [0036](0036-seguir-en-el-bot-prende-avisos.md): Seguir desde el bot prende los avisos por
  Telegram (11/10)
- [0037](0037-puerta-por-telegram.md): La puerta por Telegram: les admins marcan ingresos desde
  el bot (11/10)
- [0041](0041-telegram-para-admins.md): Telegram para admins: estado de la venta y avisos
  (organizadores, más adelante) (12/10)
- [0061](0061-bot-tarjeta-compacta.md): El bot manda la tarjeta compacta (como un ítem de las
  listas del sitio), no el texto de la página; cambia en parte 0029 (8/12)
- [0058](0058-detalle-de-cada-venta.md): El aviso «Cada venta» por Telegram lleva el detalle de
  la compra (cambia en parte 0041) (5/11)
- [0043](0043-lo-que-sigo-en-el-panel.md): «Lo que sigo» en el panel: les admins ven lo que sigue
  cada persona en su ficha y, en Mensajes › Lo que sigo, «Lo más seguido» con el número exacto y
  quiénes siguen cada cosa (12/10)
- [0045](0045-estadisticas-del-bot.md): Estadísticas de uso del bot: quién y cuánto, y para qué
  solo sumado (12/10)
- [0046](0046-sintaxis-de-busqueda.md): Una sola forma de escribir una búsqueda en el sitio, el
  bot y el panel, y dónde se explica (12/10)
- [0047](0047-cuerpos-enlazados.md): Los cuerpos de todos los objetos como una red de páginas
  enlazadas, con sintaxis ya conocida (Markdown, Obsidian, directivas) (12/10)

### Panel y CRM

- [0008](0008-crm.md): El panel como CRM (30/9)
- [0010](0010-panel.md): Panel: tema, formularios, Inicio y detalles (30/9)
- [0030](0030-para-revisar-y-recuperar.md): «Para revisar» cuenta cada fila; etiquetas, series y
  mails por evento se recuperan (9/10)
- [0033](0033-borrados-recuperables.md): Preguntas de inscripción, roles y notas internas se
  recuperan (11/10)
- [0038](0038-navegacion-del-panel-opcion-c.md): Navegación del panel: opción C (8 secciones,
  Puerta propia, «Ir a…» y Recientes) (11/10)
- [0039](0039-navegacion-del-panel-opcion-c-parte-2.md): Navegación del panel, opción C parte 2
  (Fijados, «+ Crear», Puerta fuera de la barra, pestañas con contadores) (11/10)
- [0042](0042-ajustes-portada-con-grupos.md): Ajustes: una portada con 4 grupos de tarjetas en vez
  de pestañas (12/10)
- [0070](0070-conector-todo-menos-mover-plata.md): El conector de Claude hace todo menos mover
  plata (lee todo, edita lo que no mueve plata, como Gastos y reparto; sin mails) (18/12)

### Tienda

- [0066](0066-espejo-de-la-tienda.md): Espejo de los productos de la tienda (Tiendanube) en D1; los
  avisos de la tienda solo dicen «cambió» y se vuelve a pedir el producto (16/12)
- [0067](0067-avisos-de-la-tienda.md): Avisos de la tienda a admins por Telegram (ventas con nombre,
  mail y envío; bajas; sin stock; resumen diario), sin guardar órdenes (16/12)
- [0069](0069-pedidos-de-la-tienda.md): Las órdenes de la tienda se guardan en D1 (solo nombre y mail
  de quien compró), Ventas › Tienda › Ventas y «Compras en la tienda» en la ficha, solo admins (16/12)
