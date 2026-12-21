# Conector de Claude

## Qué hace

Les admins pueden sumar el sitio como **conector** en claude.ai (o en Claude Code) y pedirle a
Claude cosas del sitio en palabras: «¿cuántas entradas vendimos para la fiesta del sábado?»,
«mostrame el perfil de tal persona», «¿qué eventos hay este mes?». Claude busca y lee lo mismo que
une admin ve en el panel, **sin cambiar nada**, sin SQL a mano y sin ids: todo se pide por nombre o
por la dirección (slug).

- Solo para les admins de la lista (`ADMINS` en `src/lib/server/auth.js`): cada une conecta con su
  propia cuenta de GitHub, la misma del panel.
- Cada pedido de Claude queda en **Actividad** a nombre de le admin (familia «Conector de Claude»).
- Está detrás del interruptor `conector_claude` (Ajustes → Interruptores), **apagado**. Apagado,
  no existe (404).
- Con un segundo interruptor, `conector_claude_edicion` (**apagado**), Claude además puede
  **cambiar** lo que edita el panel (eventos, material, perfiles, lugares, etiquetas y la
  Kinkipedia), crear borradores sin publicar y **deshacer** cualquier cambio, siempre en dos pasos
  (ver [Cambios](#cambios) y [Deshacer](#deshacer)). gorrite, 3/11: «editar todo, siempre que se
  pueda deshacer».
- Claude también lee los **formularios** y sus **respuestas** (como su página Respuestas del
  panel; gorrite, 8/12) y, con los cambios, los crea (cerrados), los edita y
  **manda o programa el link** de uno «quienes tenían entrada» (ver [Formularios](#formularios) y
  [Mandar un formulario](#mandar-un-formulario)).
- Es la parte 1 y 2 de tres (plan: `conector-claude-lectura`, `conector-claude-edicion`,
  `conector-claude-borradores`); lo de plata (`proto-conector-claude`) va después. Decisión [0003](decisiones/0003-superadmins-y-permisos.md):
  «Claude puede operar el panel con un conector, siempre con permiso».

## Lo que nunca se tiene que romper

- **Nunca una llamada sin token válido de admin.** `/mcp` contesta 401 a cualquier pedido sin un
  token de acceso firmado por el sitio, para `/mcp`, sin vencer, de un id que siga en `ADMINS` y
  emitido después de su último «Cerrar mis conexiones». Le admin de prueba ([demo.md](demo.md))
  solo puede autorizar en un preview, nunca en producción.
- **Leer no cambia nada.** Las herramientas de lectura no escriben nada (salvo el registro en
  Actividad y el límite de pedidos) y van marcadas `readOnlyHint`.
- **Cambiar, solo lo que el panel ya hace y por su mismo código**, nunca SQL a mano: el «Guardar»
  de la pestaña Editar de un evento, del editor de material, del editor de perfiles (también los
  lugares), de una etiqueta y de la entrada de la Kinkipedia; las altas de borradores (Agenda,
  Nuevo material, Nuevo perfil) y de códigos (Ventas → Códigos). Con su validación, el control de
  que nadie guardó en el medio, el historial y lo que sigue a un guardado (lugar, lista de espera,
  aviso de cambio de fecha).
- **Todo cambio se puede deshacer**: cada guardado deja una versión en el historial, con sus
  relaciones, y `deshacer` vuelve a cualquiera por el mismo guardado (ver [Deshacer](#deshacer)).
- **Todo menos mover plata, y sin mails** (gorrite, 18/12, decisión
  [0070](decisiones/0070-conector-todo-menos-mover-plata.md); antes, «nada de plata ni mails»): ni
  cobrar, ni reembolsar, ni donar, ni envíos, ni cancelar un evento (ver
  [Lo que no hace](#lo-que-no-hace)). Anotar la cuenta de Gastos y reparto sí (ver
  [Gastos y reparto](#gastos-y-reparto)). **Dos excepciones** a «sin mails ni plata», siempre después de la vista previa:
  `confirmar_transferencia` (gorrite, 26/11), confirmar que llegó el pago de una transferencia,
  por la misma función que «Confirmar pago» del panel y **sin pasar nunca un límite** (ver
  [Confirmar una transferencia](#confirmar-una-transferencia)); y `mandar_formulario` /
  `cancelar_envio_formulario` (pedido de Gancho Fácil con el sí de gorrite, 29/11), mandar ya,
  programar o cancelar el link de un formulario «quienes tenían entrada», por las mismas acciones
  que los botones de su página del panel (ver [Mandar un formulario](#mandar-un-formulario)).
- **Lo que se aplica es exactamente lo que se vio**: `aplicar` no guarda si lo que había cambió
  desde la vista previa o si las entradas no son las mismas.
- **Sin SQL ni ids en las entradas.** Las herramientas reciben texto, un slug o un nombre; el
  servidor resuelve. Si un nombre coincide con varios, devuelve las opciones para volver a pedir.
- **Muestra lo mismo que el panel le muestra a le admin** que usa el conector, ni más ni menos
  (gorrite, 3/11/2026). Una orden, como la pestaña Ventas › Órdenes: del DNI, los últimos 3
  dígitos, como la lista (el completo se pide aparte en el panel, con «Mostrar»); el pago de
  Mercado Pago, la nota, las entradas y las respuestas a las preguntas, como ahí. Un objeto, con
  todos sus datos, como el editor. Lo que el panel no muestra, el conector tampoco. Los mails de
  amigues son públicos a propósito (decisión 0010), como en el panel.
- **Subir solo suma a la biblioteca** (ver [Subir a la biblioteca](#subir-a-la-biblioteca)):
  nada público cambia hasta que algo la usa, y usarla es un cambio con vista previa. El sitio nunca
  baja nada de otra dirección: los bytes llegan en el pedido.
- **Dos migraciones**: `0072` (las llaves para rutinas y «confirmado por» en el historial) y
  `0073` (las relaciones de cada versión del historial, para deshacer). La lectura no las necesita.

## Cómo sumarlo en claude.ai (gorrite, una vez prendido)

1. En el sitio: Ajustes → Interruptores → prender **«Conector de Claude (solo lectura)»** (primero
   en un preview, ver abajo). Tarda hasta 30 s.
2. En [claude.ai](https://claude.ai): **Personalizar → Conectores → «Agregar conector
   personalizado»** (en inglés, _Customize → Connectors → Add custom connector_). En un plan de
   equipo, le Owner lo agrega en la configuración de la organización y cada admin lo conecta.
3. Nombre: `KinkyVibe`. URL: **`https://kinkyvibe.ar/mcp`** (también está para copiar en Ajustes →
   Admins → «Conector de Claude»). La «Configuración avanzada» se deja vacía: Claude se registra
   solo. Si la pide, el ID de cliente es `kinkyvibe-claude`, sin secreto.
4. «Conectar»: se abre el sitio. Si no tenés sesión, entrás con GitHub; después, la pantalla
   «¿Conectar Claude?» dice qué va a poder leer (y cambiar, si Claude pidió el permiso
   `edicion`) y a dónde vuelve (`claude.ai`). «Permitir».
   Permitilo solo si recién lo pediste vos desde Claude: si alguien te pasa un link a esa
   pantalla, cancelá (la pantalla lo avisa, y no se puede mostrar dentro de otra página).
5. En una conversación, prendé el conector (menú de herramientas) y pedí: «¿cómo viene la venta de
   la fiesta de noviembre?». La primera vez, Claude pregunta antes de usar cada herramienta.

**Claude Code**: `claude mcp add --transport http kinkyvibe https://kinkyvibe.ar/mcp` y después
`/mcp` para conectar. La pantalla de permiso avisa que vuelve «a un programa en esta compu»
(`localhost`): permitilo solo si lo abriste vos recién.

**En un preview**: la URL es la del preview más `/mcp`. El login con GitHub anda solo en
kinkyvibe.ar, así que ahí se entra con «🧪 Entrar como admin de prueba» ([demo.md](demo.md)) y
se autoriza como `demo` (solo en previews). Prender el interruptor en el panel del preview. La base
de preview es otra (datos inventados): las conexiones de un preview no valen en producción.

## Cómo cortarlo

| Para                             | Hacé                                                                                                                                                             |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desconectar Claude de tu cuenta  | Ajustes → Admins → «Cerrar mis conexiones de Claude» (ningún token tuyo de antes vale). En claude.ai, además, «Desconectar» en el conector.                      |
| Desconectar a todes              | Ajustes → Admins → «Cerrar las de todes» (cambia la clave de las firmas: ningún token de nadie vale).                                                            |
| Apagarlo                         | Ajustes → Interruptores → apagar «Conector de Claude». De golpe y sin panel: variable `CONECTOR_CLAUDE_ENABLED=0` en Cloudflare.                                 |
| Que une ex admin no pueda usarlo | Sacarle de `ADMINS`: sus tokens dejan de valer en el siguiente pedido.                                                                                           |
| Que Claude no cambie nada        | Ajustes → Interruptores → apagar «Conector de Claude: cambios» (sigue leyendo). De golpe: `CONECTOR_CLAUDE_EDICION_ENABLED=0`.                                   |
| Cortar una rutina                | Ajustes → Admins → «Llaves para rutinas» → «Revocar» (o «Revocar todas mis llaves»). «Cerrar mis conexiones» y «Cerrar las de todes» también revocan las llaves. |

Además, una conexión dura como mucho 30 días; después Claude pide «Conectar» otra vez. Si no se
usa en 20 horas, también (el token de renovación vence).

## Las herramientas

| Herramienta        | Qué recibe                                                                                                                                                                        | Qué devuelve                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buscar`           | `texto`; opcional `tipo` (evento, material, perfil, etiqueta, lugar, pregunta_general) y `limite`                                                                                 | tipo, slug, título, visibilidad y enlaces (al sitio y al panel) de lo que coincide, también lo oculto. Usa el índice de búsqueda de la base (`searchObjects`, sin tildes, cada palabra como comienzo). Con `tipo: pregunta_general`, las preguntas generales que coinciden con todo lo que las define, `en_eventos_nuevos` y cuántos eventos las usan; sin `tipo`, también salen en una fila corta (`tipo: pregunta_general`, `id`, `titulo`, `en_eventos_nuevos`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `leer`             | `nombre` (slug o nombre); opcional `tipo`                                                                                                                                         | todos los datos del objeto, como el editor del panel, quién y cuándo lo creó y editó, sus relaciones y sus enlaces (de un evento, también `preguntas_de_compra`: las preguntas del formulario de compra, con su `id` y `general: true` las generales, con `en_eventos_nuevos`, nunca las respuestas); o las opciones si hay varios. Con `tipo: pregunta_general`, una pregunta general por su id o su texto (ver [Preguntas generales](#preguntas-generales)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `ventas`           | `evento` (slug o nombre); opcional `estado` (todas, aprobadas, pendientes, reembolsadas, donadas, vencidas, canceladas) y `limite` (hasta 500)                                    | el resumen de la pestaña Ventas (vendidas, reservadas, cupo, recaudado, neto sin la comisión de MP, Fondo, la ganancia con Gastos y reparto prendido, por tipo, órdenes por estado) y las órdenes como en la pestaña Órdenes: referencia, nombre, últimos 3 del DNI, mail, montos, su estado, pago MP, nota y respuestas. Una aprobada a la que se le devolvió algo (reembolso parcial de MP o la diferencia de un pase a otro evento) trae `reembolso_parcial`; una que pagó aparte la diferencia de un pase a un evento más caro trae `diferencia_cobrada` (ya sumada en recaudado y en la ganancia). Una donada al Fondo (decisión 0071) dice `estado: donada al Fondo` y `donada_al_fondo` (cuándo, quién y cuánto fue al Fondo); `aportes_al_fondo` ya la suma y el resumen trae `donadas_al_fondo`. Cada transferencia que espera el pago (o vencida) trae además `a_transferir` (el monto exacto que se le pidió) y `vence` / `vence_texto`. De una aprobada, `mail` dice cómo le fue al mail con las entradas y por qué no llegó: `enviado`, lo que avisó Resend (rebotó, spam), `sin mail` (la compra no tiene dirección, como una venta en la puerta: no hay a quién mandárselo) o `no salió` (se reintenta solo 48 h; después, «Reenviar mail»). |
| `eventos_proximos` | opcional `dias` (hasta 365) y `limite`                                                                                                                                            | los eventos desde hoy: slug, título, fechas, lugar, si está oculto, sin publicar o es borrador (con la marca y todavía oculto: uno que se hizo visible sin «Confirmar» ya no cuenta), y si vende entradas, vendidas, reservadas y cupo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `historial`        | `tipo` (evento, material, perfil, lugar, etiqueta, kinkipedia, imagen), `objeto` (slug o nombre); opcional `limite` (hasta 50)                                                    | `version_actual` y `versiones`: `[{ version, cuando, quien, origen, cambios, es_la_actual?, deshacer_vuelve_aca?, sin_relaciones_guardadas? }]`. `cambios` son los nombres de los campos que cambiaron, no los valores.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `mails`            | `evento` (slug o nombre); opcional `limite` (avisos, hasta 100)                                                                                                                   | `avisos` (Mails › Mandar un aviso, más nuevos primero): cuándo, quién, asunto y texto tal como se escribieron, cómo salió el asunto, a quiénes, cuántos salieron y fallaron, y si terminó. `automaticos`: `entradas` (el mail con las entradas: compras aprobadas, enviados, `sin_mail`, `no_salieron`, rebotaron y spam, en cantidades; cuál es cuál, en `ventas`) y, por tanda, recordatorios, links de formularios (de uno pedido o programado, también `envio`: para cuándo, o cuándo se pidió y a cuántas compras les falta), link de la transmisión, cambio de fecha y lista de espera, con cuántos salieron, fallaron o faltan, el primero y el último, y la plantilla de hoy (variables sin llenar). Nunca a quién le llegó.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `cuentas`          | opcional `cuenta` (id o mail exacto), `buscar` (parte del mail) y `limite` (hasta 500)                                                                                            | sin `cuenta`: los totales y la lista como Comunidad › Cuentas (mail, verificada, con contraseña, creada, último ingreso, perfiles, cuántas cosas sigue, suspendida o borrada). Con `cuenta`: esa cuenta con sus perfiles y su rol, lo que sigue (con qué avisos), sus «Avisame si se repite» y sus compras. Nunca contraseñas, códigos ni sesiones.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `actividad`        | opcional `semanas` (hasta 52) y `limite`                                                                                                                                          | altas por semana (hora de Buenos Aires), cuántas cuentas entraron en el último día, 7 y 30 días, lo más seguido (con cuántes piden mail o Telegram) y los «Avisame si se repite» por serie. Sin mails ni nombres.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `lista_de_espera`  | `evento` (slug o nombre)                                                                                                                                                          | como Ventas › Lista de espera del evento (`waitlistPanel`): si la lista está prendida, su alcance, las cuentas por alcance (esperando, con lugar ofrecido, compraron, terminaron, salieron, sacades, sin confirmar, mails que no salieron) y cada anotación con su mail, estado, lugar en la fila, la oferta, su compra y cómo terminó (de las terminadas, las últimas 200).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `codigos`          | opcional `evento` (slug o nombre) y `codigo` (exacto)                                                                                                                             | como Ventas › Códigos (`listDiscountCodes`): cada código con su estado (como la tabla), descuento, evento, fechas, límites y usos (aprobados, en reserva, descontado). Con `evento`, como la pestaña Códigos de la ficha: los suyos, los de todos y, con `combo_codigos` prendido, los combos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `propinas`         | opcional `destino` (kinkyvibe, fondo) y `limite` (hasta 200)                                                                                                                      | como Estadísticas › Propinas y Ajustes › Fondo (`tipSummary`, `listTips`, `resolveFondoPercent` y, con `paypal` prendido, `loadPaypalPanel`): el porcentaje del Fondo de ahora y de dónde sale; las de Mercado Pago aprobadas en total, por destino, por mes y por publicación, y cuántas no se aprobaron; la lista (monto, estado, destino, publicación y mensaje; nunca quién la dio ni ids de pago) y, con PayPal, el reparto por mes Fondo, la cotización y los retiros.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `perfiles`         | opcional `vista` (lista, pedidos, invitar), `estado` (para-aprobar, sin-revisar, aprobado, rechazado, oculto, borrado), `tipo`, `origen`, `texto`, `todos` y `limite` (hasta 200) | como Comunidad › Perfiles (`listProfiles`, `pendingManageInvites`, `listClaims`, `listBatchCandidates`). `lista`: las cuentas de la lista y cada perfil con su estado, origen, mail, quiénes lo manejan y la invitación de les admins pendiente. `pedidos`: los «Es mi perfil» (con `todos`, también los decididos), con el mail y el mensaje de quien pidió. `invitar`: los de «Invitar en tanda».                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `gastos`           | opcional `evento` (slug o nombre) o `anio`                                                                                                                                        | con `evento`, como su pestaña Gastos (`eventIncome`, `getAccount`/`shownAccount` o la foto del cierre, y `computeAccount`): lo que entró por fuente (con `donadas_al_fondo`: lo donado, ya en `aportes_al_fondo`), la cuenta cargada (lugar; contrataciones, gastos y otros ingresos, cada renglón con su `id`, y cada contratación con `cobra: fijo \| ventas` y, con `ventas`, `porcentaje`, `minimo`, `entradas` (`todas` o `[{ tipo, cuenta }]`), `ventas_que_cuentan` y `cuenta`; las partes, quién tiene la plata) y la cuenta hecha (ganancia, lo de cada parte, Caja KV, quién le pasa a quién). Sin `evento`, como Ventas › Cuentas del año (`listClosings`, `yearSummary`, `yearShares`). Nunca alias ni CBU (la cuenta no los guarda).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `persona`          | `persona`: el mail exacto, o parte del nombre o del mail de quien compró                                                                                                          | como su ficha de Comunidad › Personas (`loadFicha`): el resumen, las notas de les admins, su cuenta (si está suspendida, sin el motivo, que queda solo en la ficha; y solo cuántas sesiones), sus compras (una donada al Fondo dice `donada al Fondo` y cuánto fue al Fondo, y cuenta en `gastado`), perfiles, pedidos «Es mi perfil», invitaciones a manejar un perfil y lo hecho sobre ella en Actividad. Del DNI nunca el número (la ficha lo muestra solo con «Mostrar», que queda en Actividad): solo si la compra tiene uno. Actividad anota el id corto de la ficha, nunca el mail. Con `tienda_compradores`, `compras_en_la_tienda` (como la ficha).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `registro`         | opcional `admin`, `tipo` (acción o familia), `objeto`, `evento` (slug o nombre) y `limite` (hasta 500)                                                                            | como Ajustes › Actividad (`queryAudit`, `auditFacets`, `listRecoverable`): cuándo, quién, la acción, sobre qué y el resumen; les admins que aparecen; lo borrado que se puede recuperar. Sin el detalle de cada entrada (la página tampoco lo muestra).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `interruptores`    | nada                                                                                                                                                                              | como Ajustes › Interruptores (`listFlags`, `emergencyPauses`): cada uno prendido o no, si una variable lo fuerza, quién lo cambió y cuándo, y las dos pausas de emergencia.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `salud`            | nada                                                                                                                                                                              | como Ajustes › Automatizaciones y el chequeo de «Para revisar» (`loadAutomations`, `lastIntegrityRun`): lo que corre solo, cuándo corrió y corre, sus avisos, y los problemas del último chequeo nocturno. Las cuentas de errores y de los crons que solo van a los avisos de Telegram (`error_counts`, `cron_heartbeats`) no: el panel no las muestra.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `uso_del_bot`      | opcional `periodo` (7d, 30d, 90d) y `semana`                                                                                                                                      | como Estadísticas › Bot (`loadBotUsage`): quiénes lo usaron (nombre, usuario, su cuenta si la vinculó, veces, último día), las semanas y, si la semana pasa el umbral, qué se buscó y qué se abrió. Nunca el id de Telegram.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `visitas`          | opcional `periodo` (7d, 30d, 90d) o `pagina` (una dirección del sitio)                                                                                                            | como Estadísticas › Visitas (`loadVisits` o `loadPageVisits`): visitas en total, por día y por mes, páginas, de dónde vienen, países, dispositivos y el embudo de compra de cada evento. Sin las credenciales de Cloudflare, qué falta (como la página).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

`buscar` también encuentra formularios (sin `tipo` o con `tipo: formulario`) y `leer` con
`tipo: formulario` da uno, y `respuestas` sus respuestas (ver [Formularios](#formularios)).

Fuera de `vite dev`, los eventos de prueba de la venta (`prueba-entradas-*`) no aparecen, como en
el buscador del panel. Cada herramienta anota en Actividad `conector.<herramienta>` con un resumen
(«Claude: miró las ventas de «…»»), sin datos de compradores. Autorizar (`conector.autorizar`) y
cerrar conexiones (`conector.cerrar`, `conector.cerrar_todes`) también quedan.

## Cambios

Con `conector_claude` y `conector_claude_edicion` prendidos, y una conexión con el permiso
`edicion` (ver «Permisos» abajo), aparecen dos herramientas más. Todo
cambio va en dos pasos: `vista_previa` muestra exactamente qué va a cambiar (lo que el bot del
equipo muestra para pedir el ✅) y `aplicar` lo guarda, con las mismas entradas más la huella y la
versión de la vista previa. En un chat con une admin pueden ir una atrás de la otra; lo que importa
es que `aplicar` nunca guarda algo distinto de lo que alguien vio.

| Herramienta    | Qué recibe                                                                                                       | Qué devuelve                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vista_previa` | `operacion` y, según la operación, `tipo`, `objeto`, `evento`, `a_version`, `cambios`                            | `resumen` (el antes y después en un texto corto), `cambios` (`[{ campo, antes, despues }]`), `avisos`, `hash`, `version`, `objetivo`, `titulo`, `enlaces`. No guarda nada.                                                                                                                                                                                                                                                               |
| `aplicar`      | lo mismo, más `hash` y `version` de la vista previa; opcional `confirmado_por` (hasta 40) y `pedido` (hasta 500) | `aplicado: true`, `resumen`, `avisos`, `confirmado_por`, `enlaces` (y `creado`, la dirección de un borrador); o `aplicado: false` con `motivo` (`cambió`, `no coincide`, `el panel no lo guardó`; en `confirmar_transferencia`, también `ya estaba`, `hay que pasar un límite: confirmalo en el panel` y los de [Confirmar una transferencia](#confirmar-una-transferencia); en `mandar_formulario`, `el panel no lo hizo`) y `mensaje`. |

Operaciones (`operacion`):

- **`editar_objeto`**: `tipo` (evento, material, perfil, lugar, etiqueta, kinkipedia), `objeto`
  (slug o nombre; una etiqueta, también su nombre exacto) y `cambios`, alguno de los campos de
  abajo. Cada tipo se guarda por el «Guardar» de su editor del panel.
- **`editar_evento`** (de #607, sigue igual): lo mismo que `editar_objeto` con `tipo: evento`; el
  evento va en `evento`. También las preguntas de compra, solas (ver
  [Preguntas de compra](#preguntas-de-compra)).
- **`crear_borrador`**: `tipo` (evento, material, perfil, lugar, etiqueta) y `cambios` (ver
  [Borradores](#borradores)); una etiqueta nueva se publica al toque.
- **`deshacer`**: `tipo`, `objeto` y opcional `a_version` (ver [Deshacer](#deshacer)). Sin
  `cambios`.
- **`editar_preguntas_generales`**: `cambios: { crear?, editar?, borrar? }`, sin `tipo` ni
  `objeto` (ver [Preguntas generales](#preguntas-generales)).
- **`crear_codigo`** (`evento` opcional: sin él, vale para todos). `cambios`: `codigo`, `tipo`
  (`porcentaje` o `monto`), `valor`, y si hace falta `desde`, `hasta` (`AAAA-MM-DDTHH:MM`),
  `usos_maximos`, `entradas_maximas`. Los mismos campos y la misma validación que el formulario.
- **`confirmar_transferencia`**: `evento` (slug o nombre) y `orden` (la referencia `KV-XXXXXXXX`
  o el id de la orden). Sin `cambios`. Ver [Confirmar una transferencia](#confirmar-una-transferencia).
- **`mandar_formulario`** y **`cancelar_envio_formulario`**:
  `objeto` (el formulario) y, para programar, `cuando`. Sin `cambios`. Ver
  [Mandar un formulario](#mandar-un-formulario).

Los `cambios` de cada tipo (lo que no se manda queda como está; fechas `AAAA-MM-DDTHH:MM`, hora de
Argentina):

| Tipo              | Campos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| evento y material | `titulo`; `descripcion` (markdown, con las reglas de HTML de le admin que autorizó: HTML libre, ver abajo); `resumen`; `etiquetas` (la lista entera); `personas` (`[{ nombre, rol }]`: `nombre` es la dirección de un perfil, que va como perfil, o un nombre libre; la lista entera); `visibilidad` (`listado` o `no_listado`); `imagen` (la dirección o el nombre de una imagen de la biblioteca; vacío la saca); `link`, `texto_del_link`; `propiedades` (`{ clave: valor }` para otras propiedades del texto, como `original_published_date` o `redirect`; `null` la saca; las que tienen su campo, o las de la venta, no van acá) |
| evento (además)   | `inicio` y `fin` (`fin` vacío saca la hora de fin; si cambia `inicio` sin `fin`, el fin se mueve igual, como en el editor); `lugar` (nombre o slug de un lugar que ya existe; vacío, sin lugar); `estado` (`anunciado`, `abierto` o `agotadas`; cancelar, no: ver abajo); `precios` (`[{ tipo, precio }]`, como en #607: un tipo que ya existe, con precio fijo); `entradas` (`[{ tipo, precio? \| a_la_gorra?: { minimo, sugerido } \| tandas?: [{ nombre, precio, cantidad?, hasta? }], cupo? }]`: un tipo que no existe se suma; `cupo: null`, sin límite; una tanda que ya existe se reconoce por su nombre)                       |
| perfil y lugar    | `titulo`; `tipo_de_perfil` (persona, proyecto, lugar; un lugar no cambia de tipo); `visibilidad` (`listado` o `no_listado`); `quien_lo_ve` (`publico`, `miembres`, `oculto`); `bio`, `descripcion`, `pronombres`, `link_de_pronombres`, `texto_del_link`, `email`, `telefono`, `cumpleanos`, `identidad_de_genero`, `que_hace`, `direccion`, `barrio`, `ciudad`, `accesibilidad`, `como_llegar`; `links`, `etiquetas`, `autores` (listas); `no_indexar`, `mostrar_miembres` (sí/no); `latitud`, `longitud`; `privacidad` (la del lugar); `imagen`                                                                                      |
| etiqueta          | `nombre_visible`, `icono`, `color`, `descripcion`, `imagen` (un archivo de la biblioteca vieja, como en el panel). Renombrar, mover, fusionar y los alias, desde el panel: cambian muchas publicaciones y deshacerlos no es volver una versión atrás                                                                                                                                                                                                                                                                                                                                                                                   |
| kinkipedia        | `titulo`, `resumen`, `autores`, `etiquetas`, `texto` (la entrada de la wiki de una etiqueta que ya existe)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

- **La huella** (`hash`) cubre la operación, el objetivo, las entradas ya normalizadas (con los
  nombres resueltos en el servidor) y la versión de lo que había; la firma el servidor con su
  clave. La **versión** de un evento o un material es la del objeto más el sha de su texto; la de
  un perfil, una etiqueta o una entrada de la Kinkipedia, la del objeto (sube con cada guardado);
  la de un código o un borrador, «nuevo».
- **«Confirmado por»**: el historial del objeto guarda quién guardó (le admin dueñe de la conexión),
  que fue por Claude y quién lo confirmó; la pestaña Editar del evento muestra «Última edición: …,
  Claude, confirmado por Mel (autorizó @login)», o solo «Claude» si no vino `confirmado_por` (el
  chat de le propie admin). En Actividad: `conector.aplicar`, a nombre de le admin, con «Claude,
  confirmado por Mel: editó el evento «…» (título, precio de «General»)». El texto del `pedido` no
  se guarda en Actividad. Cada vista previa queda también (`conector.vista_previa`).
- **HTML libre** (gorrite, 3/11: «html libre está bien, sólo lo hacemos nosotres por ahora»): lo
  que guarda el conector usa las mismas reglas de HTML que cuando le admin que autorizó guarda en el
  panel. Les admins del panel son superadmins ([0003](decisiones/0003-superadmins-y-permisos.md)),
  así que una descripción nueva queda con HTML libre ([0004](decisiones/0004-modelo-de-contenido.md));
  también se puede cambiar la de un evento que ya tenía HTML libre.
- **Sin tope de cambios** (gorrite, 3/11: «Sin tope: aviso por Telegram si hay muchos cambios en
  una hora»). Cuando en la última hora (ventana móvil) se aplicaron **20 cambios o más**
  (`BURST_THRESHOLD` en `src/lib/server/mcp/avisoCambios.js`; es una constante, no una variable),
  les admins que prendieron **«Cambios de Claude»** en «🔔 Mis avisos» del bot (apagado por
  defecto, como todos los avisos de admins; [telegram.md](telegram.md)) reciben por Telegram:

  > ⚠️ Claude aplicó 20 cambios en la última hora desde el conector.
  > Autorizó: @login
  > Confirmado por: Mel, Juan

  «Autorizó» son les admins dueñes de las conexiones que aplicaron; «Confirmado por», los nombres
  de `confirmado_por` (la línea no sale si no vino ninguno). Nada del pedido ni de compradores.
  Cuenta las filas `conector.aplicar` de Actividad con `detail.aplicado` (los rechazados no
  cuentan). Sale **una vez por hora como mucho**: antes de mandar se toma una fila del bucket
  `mcp-aviso-cambios` de `rate_limits` solo si no hay otra de la última hora; si no le llegó a nadie
  (Telegram falló), se suelta y el próximo cambio reintenta. Corre en segundo plano después de
  guardar (`waitUntil`): sin el bot, sin «Telegram para admins», sin `TELEGRAM_BOT_TOKEN` o con
  Telegram caído, el cambio se guarda igual y el problema solo queda en el log.

## Preguntas de compra

Lo que pregunta un evento al comprar (la pestaña Preguntas de su ficha; [personas-eventos.md](personas-eventos.md)):
`editar_evento` (o `editar_objeto` con `tipo: evento`) con `cambios.preguntas_de_compra`, **solo**
(otro cambio del evento va en otra vista previa). Una de estas formas:

- **`generales`**: las preguntas generales que usa el evento (se definen en Eventos › Roles y
  preguntas), **la lista entera**: la que no está se deja de usar. Cada una `{ pregunta,
solo_para_tipos? }` (el texto, o el `id` que da `leer`; `solo_para_tipos`: nombres o ids de tipos
  de entrada, sin él aplica a todas) o solo el texto. Lo mismo que «Guardar elección».
- **`propias`**: las preguntas del evento, **la lista entera y en orden**: la que no está se borra
  (borrado suave: se recupera desde Actividad, como en el panel). Cada una `{ id?, pregunta, tipo,
obligatoria?, opciones?, ayuda?, bajo?, alto?, minimo?, maximo?, etiqueta_corta?,
una_por_entrada?, solo_para_tipos? }`; `tipo` como en los formularios, sin `foto` (también vale
  el que muestra `leer`: `text`, `choice`…). Con `id` (el de `leer`) se mantiene la pregunta; sin
  él, toma el de una de ahora con el mismo texto. Lo mismo que «Guardar preguntas».
- **`copiar_de`**: otro evento (slug o nombre). Deja las generales y las propias como las tiene
  ese, reemplazando las de este. Los tipos de entrada se buscan por id y, si no, por nombre; la
  vista previa avisa los que este evento no tiene (si una pregunta era solo para tipos que no
  están, queda para todas las entradas).

`generales` y `propias` pueden ir juntas; `copiar_de` va solo. La validación es la del panel
(`validateFieldList` en `src/lib/server/personas/admin.js`) y `aplicar` guarda por las mismas
acciones de la pestaña (`setGeneral` y `saveFields`), con su anotación en Actividad. Como en el
panel, también en eventos que todavía no venden entradas (se preparan antes de abrir la venta; sin
tipos de entrada, aplican a todas).

- **El resumen** dice cada general que se suma, se deja de usar o cambia de entradas, cada propia
  nueva, cambiada o que se saca (con su tipo, si es obligatoria, sus opciones y a qué entradas
  aplica) y el orden.
- **Las respuestas** ya guardadas no cambian: cada compra tiene las preguntas como estaban al
  comprar. El panel no frena por eso y esto tampoco; si el evento ya tiene compras con respuestas,
  la vista previa lo avisa.
- **La versión** es una huella de las propias (id, cuándo se editó, lugar) y de la elección de
  generales; con `copiar_de`, también las del otro evento.
- **No se deshacen con `deshacer`**: las preguntas no están en el historial del evento. Para
  volver atrás, otra vista previa con lo de antes (el resumen lo muestra).

## Preguntas generales

Las que se definen en Eventos › Roles y preguntas y cada evento elige si usa (con `editar_evento`,
ver [Preguntas de compra](#preguntas-de-compra)). Decisión 0070 (#873): el conector hace «todo
menos mover plata». `editar_preguntas_generales` con `cambios`, una o más de estas listas:

- **`crear`**: `[{ pregunta, tipo, obligatoria?, opciones?, ayuda?, bajo?, alto?, minimo?,
maximo?, etiqueta_corta?, una_por_entrada?, en_eventos_nuevos? }]`; `tipo` como en las preguntas
  de compra. Se suman al final.
- **`editar`**: `[{ general, …lo que cambia }]`. `general` es el `id` que dan `leer` y `buscar`, o
  el texto de ahora; lo que no se manda queda igual (`minimo` / `maximo` en `null` se sacan).
  También **«Usar en los eventos nuevos»**: `en_eventos_nuevos: true` o `false`.
- **`borrar`**: `[general]`. El borrado suave del panel: se recupera desde Actividad, y los
  eventos que la usaban dejan de preguntarla (sus respuestas quedan en las órdenes).

Con eso se arma la lista entera como quedaría (en el orden de ahora, las nuevas al final), se
valida con lo del panel (`validateFieldList`, hasta 30 generales) y `aplicar` la guarda por la misma
acción, «Guardar preguntas» de Roles y preguntas (`saveFieldsAction`), con su anotación en
Actividad (`signup_field.save`).

- **El resumen** dice cada general nueva, cambiada o que se saca, con su tipo, si es obligatoria,
  sus opciones y si se usa en los eventos nuevos.
- **Los avisos**: cuántos eventos usan una general que cambia o se saca (el cambio vale para
  todos; las respuestas ya guardadas no cambian), y que una general con `en_eventos_nuevos` se suma
  sola a cada evento nuevo, para todas las entradas; los eventos que ya existen no cambian.
- **Leer**: `leer` con `tipo: pregunta_general` (id o texto) y `buscar` con el mismo tipo dan la
  pregunta con `en_eventos_nuevos` y `eventos_que_la_usan`; en `preguntas_de_compra` de un evento,
  cada general trae `en_eventos_nuevos`.
- **La versión** es una huella de las generales (id, cuándo se editó, lugar, el interruptor).
- **No se deshacen con `deshacer`** (no tienen historial): para volver atrás, otra vista previa.

## Gastos y reparto

La cuenta de un evento que vende entradas (la pestaña Gastos y reparto; [tickets.md](tickets.md#gastos-y-reparto)):
`editar_evento` con `cambios.gastos`, **solo** (otro cambio del evento va en otra vista previa).
Es anotar la cuenta, no mover plata (decisión [0070](decisiones/0070-conector-todo-menos-mover-plata.md)).
`gastos: { contrataciones?, otros_gastos?, otros_ingresos? }`, cada una **la lista entera**: el
renglón que falta se saca. Con el `id` que da `gastos`, el renglón se mantiene y lo que no se manda
queda como estaba (para cambiar un monto, alcanza con `{ id, monto }` y los demás con su `id`).

- **Contratación**: `{ id?, concepto, cobra: fijo | ventas, monto?, porcentaje?, minimo?,
entradas?, del_equipo?, lo_deja_en_la_caja?, pago?, pagado_el? }`. Con `cobra: ventas` cobra el
  `porcentaje` de las ventas que cuentan y nunca menos que `minimo` (`feeCost`, como en la página).
  `entradas`: `todas` (por defecto) o una lista de tipos por nombre (o id), cada uno `tipo` o
  `{ tipo, cuenta }`: `cuenta` es la parte en % (un pase que cubre otros bloques); sin ella, la que
  sugiere la página según los precios (`suggestShare`, en el orden de la lista).
- **Otro gasto**: `{ id?, concepto, monto, pago?, pagado_el? }`. **Otro ingreso**: `{ id?, concepto,
monto, lo_tiene? }`.
- `pago` y `lo_tiene`: «Caja KV», el nombre de una parte del reparto u otro nombre; vacío, falta
  pagar. `pagado_el`: AAAA-MM-DD. Nunca alias ni CBU.
- **La vista previa** dice cada renglón nuevo, cambiado o que se saca, con lo que cobra hoy cada
  contratación con un % («35 % de las ventas de Taller y Pase completo (62,5 %) · mínimo $ 35.000 ·
  cobra el mínimo → hoy $ 35.000»), y cómo quedan los totales y la ganancia estimada. Avisa si la
  cuenta no estaba guardada (se guarda con la regla del lugar que muestra el panel) o si el reparto
  queda con un problema.
- **`aplicar`** guarda por la acción «Guardar» de la página (`guardar`: la validación
  `cleanAccount`, el control de versión y la anotación `event_account.save` en Actividad). La
  versión es la de la cuenta guardada (`gastos:N`).
- **Con la cuenta cerrada, no**: se reabre en el panel. El lugar, el reparto, quién tiene la plata,
  cerrar y reabrir siguen en el panel por ahora. No se deshace con `deshacer` (la cuenta no está en
  el historial): otra vista previa con lo de antes.

## Confirmar una transferencia

La única excepción de plata del conector (gorrite, 26/11): `confirmar_transferencia` confirma que
llegó el pago de una transferencia, como el botón «Confirmar pago» del panel. Nada más: ni
reembolsos, ni cancelar, ni cambiar montos, ni deshacer un rechazo, ni órdenes de Mercado Pago o
PayPal. Código: `src/lib/server/mcp/confirmarTransferencia.js`.

- **Encontrar la orden**: `ventas` con `estado: pendientes` (o `vencidas`) muestra de cada
  transferencia su `referencia`, `a_transferir` (el monto exacto que se le pidió: las entradas con
  el aporte al Fondo y los recargos, más los extras; `orderPaid`, lo mismo que el mail «Datos para
  transferir» y la bandeja del panel) y `vence` / `vence_texto`, para compararlos con el
  comprobante.
- **`vista_previa`** (`operacion: confirmar_transferencia`, `evento`, `orden`): no guarda nada.
  `orden` es la referencia (`KV-1A2B3C4D`, también sin `KV-`) o el id; se busca **solo en ese
  evento**, y si la referencia coincide con más de una orden no adivina (manda al panel). Devuelve
  el `resumen`, `transferencia` (`referencia`, `nombre`, `tipo`, `cantidad`,
  `monto_a_transferir` y su texto, `vence`, `vence_texto`, `vencida`, `se_puede_confirmar`),
  `hash` y `version` (el estado de la orden y cuándo cambió por última vez). Cada límite que
  miraría el panel (`confirmLimits`: el cupo o el tramo de una reserva vencida, el evento
  cancelado) vuelve como **aviso**, más uno que dice que así no se confirma desde el conector, con
  el link a Órdenes del evento. Una ya confirmada, una de Mercado Pago o PayPal, una cancelada
  (rechazada) o reembolsada da error, sin vista previa.
- **`aplicar`** (lo mismo más `hash`, `version`, `confirmado_por` y `pedido`): corre
  `confirmTransferPayment` (`src/lib/server/admin/transfers.js`), la **misma función** que usan la
  pestaña Órdenes del evento y la bandeja de transferencias: `confirmTransfer` (aprueba y emite las
  entradas en una transacción), Actividad, el mail de las entradas (`sendOrderEmail`), el embudo y
  el aviso «Cada venta» por Telegram. La orden queda «confirmada por» `Claude, confirmado por Mel
(@login)`.
- **Nunca pasa un límite**: no hay entrada de `override`. Si hay que pasar uno (también si apareció
  entre la vista previa y `aplicar`), contesta `aplicado: false`, `motivo: "hay que pasar un
límite: confirmalo en el panel"` y `enlaces.panel` (Órdenes del evento), sin tocar nada.
- **Solo transferencias** esperando el pago, o vencidas que todavía entran sin pasar un límite. Lo
  demás se rechaza con su `motivo`: `no es transferencia`, `cancelada`, `reembolsada`,
  `no está pendiente`.
- **Idempotente**: una ya confirmada contesta `aplicado: false`, `motivo: "ya estaba"` (no es un
  error) y no manda nada; también un `aplicar` repetido con la misma huella. Dos `aplicar` a la vez
  mandan un solo mail: el UPDATE condicional de `confirmTransfer` deja que lo apruebe uno solo, y
  solo esa llamada manda el mail.
- **Actividad**: `transfer.confirm` (como desde el panel) con «… desde el conector (Claude,
  confirmado por Mel)» y en el detalle `origen: conector`, `confirmado_por` y `pedido_largo` (el
  texto del pedido no se guarda, como en los demás cambios); y `conector.aplicar` con «Claude,
  confirmado por Mel: confirmó la transferencia KV-… de «…»», sin datos de quien compró. Cuenta
  para el aviso de muchos cambios en una hora.

## Mandar un formulario

La otra excepción de mails (pedido 4 de Gancho Fácil, con el sí de gorrite en la Mesa, 29/11):
mandar el link de un formulario «quienes tenían entrada» a las compras confirmadas de su evento,
ya o programado, y cancelar un envío programado. Es lo mismo que «Mandar el link a quienes tienen
entrada», «Programar para más tarde» y «Cancelar el envío programado» de la página del formulario
en el panel, y nada más: ni la encuesta de un evento (sale sola), ni a una compra suelta, ni otros
mails. Con los interruptores de cambios del conector. Código: `src/lib/server/mcp/mandarFormulario.js`.

- **`vista_previa`** (`operacion: mandar_formulario`, `objeto`: la dirección o el nombre del
  formulario; con `cuando`, «AAAA-MM-DDTHH:MM» en hora de Buenos Aires, lo programa): no manda ni
  anota nada. Devuelve el `resumen` y `envio_formulario`: el formulario, el evento, `accion`
  (`mandar ya` o `programar`), `le_llegaria_ahora` (las compras confirmadas con mail que todavía no
  lo tienen: las mismas que manda el panel), `ya_lo_tienen`, `fallaron`, `saliendo`, `abierto` y,
  si se programa, `programado_para` y su texto. Los avisos: que sale apenas se aplica (y que las
  compras que lleguen después no lo reciben), si ya se pidió antes, si a algunas no les salió, el
  de los dos mails si el evento también tiene la encuesta prendida (`SURVEY_OVERLAP_WARNING`) y si
  los mails están en pausa. Mandarlo (o programarlo) lo **abre**, como en el panel: la vista previa
  lo muestra como un cambio.
- **Las reglas del panel**: solo un formulario «quienes tenían entrada» (no encuesta ni plantilla)
  con su evento y al menos una pregunta; `cuando`, más de un minuto para adelante y hasta 60 días
  (`FORM_SCHEDULE_MAX_MS`, el mismo tope del panel). Mandar ya sin nadie a quien mandarle da error
  (no anota un pedido vacío). `cancelar_envio_formulario`, solo si hay uno programado que todavía
  no salió.
- **`aplicar`** (lo mismo más `hash`, `version`, `confirmado_por` y `pedido`) corre la **acción del
  panel** (`send`, `schedule` o `unschedule` de la página del formulario): `requestFormSend`,
  `sendFormNow` (lo pidió una persona, así que la primera tanda sale en el mismo pedido, como el
  botón; lo que quede sigue con el cron), `cancelScheduledSend`, la pausa de emergencia
  (`MAILS_PAUSED`: queda pedido y no sale nada) y la fila de Actividad del panel (`form.send`,
  `form.schedule`, `form.unschedule`) a nombre de le admin. Devuelve el mensaje del panel y
  `envio` (`enviados_ahora`, `enviados`, `fallaron`, `saliendo`, `faltan`; o `programado_para`).
- **Una vez por compra**: las reservas de `form_sends` (las mismas del cron y del panel) no dejan
  que una compra lo reciba dos veces. La **versión** es la fecha del último guardado del formulario,
  que pedir, programar o cancelar cambian: un `aplicar` repetido no vuelve a mandar (da «no hay a
  quién» o `cambió`).
- **A cuántas les llegó, nunca a quién**: `leer` de un formulario «quienes tenían entrada» trae
  `envio` (enviados, fallaron, saliendo, usados, y si está programado o pedido y a cuántas les
  falta) y `mails` del evento lo muestra por formulario, también uno programado que todavía no
  mandó nada.
- **Actividad**: la fila del panel y `conector.aplicar` con «Claude, confirmado por Mel: mandó el
  link del formulario «…» a quienes tienen entrada para «…» (salió a N compras)» (o «programó…»,
  «canceló…»), con solo cantidades en el detalle; nunca mails ni nombres. Cuenta para el aviso de
  muchos cambios en una hora.

## Deshacer

`deshacer` vuelve un objeto a una versión anterior de su historial, con el mismo par
`vista_previa` y `aplicar` y por el mismo guardado del panel que una edición (con su validación,
el control de que nadie guardó en el medio y lo que sigue a un guardado). Lo que se guarda es una
**versión nueva**, de Claude y con «confirmado por», así que un deshacer también se deshace.

- **A qué versión**: sin `a_version`, a la de antes del último guardado; con `a_version`, a esa (el
  número que muestra `historial`). Un «Guardar» del editor de eventos que cambia el lugar deja dos
  versiones seguidas (el texto y, enseguida, el lugar, con los mismos datos): cuentan como un solo
  guardado.
- **La vista previa** dice «Volver el evento «…» a la versión N (del …, de …):» y el antes y después
  de cada campo que cambia. Lo técnico que el guardado del panel escribe solo (la fecha de
  «Actualizado», `puerta: true`, que es lo mismo que no tenerla) vuelve igual, pero no se lista
  (`TECHNICAL` en `historial.js`; gorrite, 3/11). Si ya está así, no hay nada que deshacer. Una versión borrada no se
  restaura (borrar y recuperar, desde el panel); un objeto en su primera versión (un borrador recién
  creado, por ejemplo) tampoco: se borra desde el panel.
- **Imágenes** (`tipo: imagen`, solo en `historial` y `deshacer`; no se editan desde el conector):
  vuelven su nombre y su texto alternativo, por el mismo «Editar» de Contenido › Biblioteca (con su
  versión, el historial y Actividad). El archivo, sus copias y sus colores no cambian. Desde la
  decisión [0063](decisiones/0063-historial-en-todo-guardado.md) todo guardado deja su versión,
  así que el historial de una imagen arranca cuando se sube.
- **Las relaciones**: desde la migración `0073` cada versión guarda también sus relaciones
  (`object_revisions.edges`: etiquetas, personas con perfil, imagen, lugar…), y deshacer las
  devuelve. Una versión de antes no las tiene: deshacer devuelve los datos y deja las relaciones
  como están, y la vista previa lo avisa. La `0073` agrega la versión actual de cada evento,
  material, perfil y etiqueta con sus relaciones, así lo primero que se cambie después se puede
  deshacer.
- **Historial en todo guardado**: `saveObject()` deja la versión de todo guardado de todo objeto
  (decisión [0063](decisiones/0063-historial-en-todo-guardado.md)). Lo que pide el conector queda
  como «Claude, confirmado por …» también en la Kinkipedia, el lugar de un evento, los perfiles, las
  etiquetas y la biblioteca (`panelSource()` en `src/lib/server/contenido/author.js`). Lo guardado
  desde Mi rincón sale con origen «Mi rincón».
- **Lo mismo que una edición**: deshacer hasta un evento cancelado, o cambiar el cupo o el estado
  con gente en la lista de espera, tampoco se hace (ver abajo).

## Subir a la biblioteca

gorrite, 24/11: «que puedas subir imágenes y eso vos también». Con los mismos permisos que los
cambios (una llave para rutinas o una conexión con `edicion`, y los dos interruptores), Claude
pone imágenes, documentos y videos en la biblioteca ([imagenes.md](imagenes.md)) sin abrir el
panel, y después los usa con `editar_objeto`. Sin migración.

| Herramienta        | Qué recibe                                                                                                                         | Qué devuelve                                                                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subir_imagen`     | `contenido` (base64, hasta 1 MB), `nombre`; opcional `alt`, `copia_360` y `copia_720` (WEBP en base64), `confirmado_por`, `pedido` | `id`, `slug` (el SHA-256), `titulo`, `alt`, `url`, `miniatura`, `medidas`, `peso`, `copias_chicas`, `nuevo`, `avisos` y cómo usarla (`para_usar`)    |
| `subir_archivo`    | `contenido` (base64, hasta 1 MB), `nombre`; opcional `confirmado_por`, `pedido`                                                    | lo mismo (sin `alt` ni medidas), con `clase` («PDF», «Video MP4»…) y el enlace en markdown                                                           |
| `pedir_subida`     | `tipo` (`imagen` o `archivo`), `nombre`; opcional `alt`, `confirmado_por`, `pedido`                                                | `subida`, `url` (firmada, vale 15 minutos) para un `PUT` con los bytes, las de las copias chicas (`?parte=360`, `?parte=720`) y el `curl` de ejemplo |
| `confirmar_subida` | `subida`; opcional `pedido`                                                                                                        | lo mismo que `subir_imagen` o `subir_archivo`; confirmar otra vez devuelve lo mismo                                                                  |
| `buscar`           | `tipo: imagen` o `tipo: archivo` y `texto` (el nombre; vacío, lo más nuevo)                                                        | cada cosa con su `id`, `url`, `miniatura` (la copia de 360 px), peso y dónde se usa                                                                  |
| `leer`             | `tipo: imagen` o `tipo: archivo` y `nombre` (id, slug, dirección o nombre)                                                         | nombre, texto alternativo, peso, medidas, copias chicas, quién y cuándo la subió y dónde se usa                                                      |

- **El mismo camino que el panel** (`storeImage` y `storeFile`, `src/lib/server/media/library.js`):
  el tipo sale de los bytes (un `.png` que es HTML se rechaza), sin metadatos, clave por contenido
  (los mismos bytes dos veces son la misma imagen: reintentar es seguro y devuelve `nuevo: false`
  con el nombre de antes; si no tenía texto alternativo, toma el nuevo) y los mismos pesos máximos:
  imágenes **10 MB**, documentos y video **25 MB**. Una imagen, además, **hasta 2000 px de lado
  largo** (lo que hace el navegador del panel al subir): más grande se rechaza con «La imagen mide
  … px…» (el Worker no achica).
- **Las copias chicas** (360 y 720 px, para las tarjetas): el Worker no las hace (no tiene con qué
  sin el cupo de transformaciones de Cloudflare, que gorrite descartó para esto). Las manda quien
  sube (`copia_360`, `copia_720`, o el PUT con `?parte=`), WEBP calidad 80 con el lado más corto en
  360 y 720 px, y se validan como las del navegador (`validCopy`). Sin ellas, la respuesta lo avisa
  y las tarjetas usan la original (la dirección de la copia redirige) hasta la pasada de
  `scripts/copias-chicas.js`.
- **Tamaño de un mensaje**: `/mcp` aceptaba 64 KB por mensaje, poco para una imagen en base64 (una
  de 2000 px pesa 200–800 KB). Ahora acepta hasta **2 MB** (`MAX_MESSAGE_BYTES`), con
  `contenido` hasta **1 MB**. Lo más grande (y todo video) va en dos pasos: `pedir_subida`, el
  `PUT` a `/mcp/subida/<subida>` (`src/routes/mcp/subida/[token]/+server.js`, con
  `content-type: application/octet-stream`; mira la firma, el tipo y el peso antes de guardar nada)
  y `confirmar_subida`. Lo que llega por el PUT espera en R2 en `subidas/` (fuera de `img/` y
  `file/`: ni copia nocturna ni bloqueo) y se borra a la hora. La firma usa la clave
  `mcp_subidas_clave` de `ticket_settings`, que se crea sola.
- **Tope por día**: 30 subidas y 200 MB en 24 horas por llave (por admin, con una conexión de
  claude.ai), en `rate_limits` (el mismo tope que las cuentas del público,
  `src/lib/server/media/uploadCap.js`). Pasado eso: «Llegaste al tope de subidas del conector…».
- **Quién subió**: `created_by` de la imagen dice la rutina (o Claude), le admin y quién lo pidió:
  «rutina «Asistente» (@login) · pedido por Mel». En Actividad, `conector.subir_imagen` (o
  `subir_archivo`, `pedir_subida`, `confirmar_subida`) con «Claude, confirmado por Mel: subió la
  imagen «…» a la biblioteca», sin el texto del pedido.
- **Usarla** sigue siendo un cambio en dos pasos: `editar_objeto` con `cambios.imagen` = el `id`
  que dio la subida (también el slug, la dirección o el nombre; con el id no hay dos imágenes del
  mismo nombre que se confundan). **Borrar**, desde el panel (Contenido → Biblioteca).

Ejemplo (una rutina con su llave):

```text
subir_imagen { contenido: "iVBORw0KGgo…", nombre: "Flyer fiesta de diciembre",
               alt: "Flyer violeta con el nombre de la fiesta", confirmado_por: "Mel" }
  → { id: 812, url: "https://kinkyvibe.ar/media/img/3f…a1.webp", nuevo: true, … }
vista_previa { operacion: "editar_objeto", tipo: "evento", objeto: "fiesta-de-diciembre",
               cambios: { imagen: "812" } }
  → «imagen: sin imagen → Flyer fiesta de diciembre» (la persona dice que sí)
aplicar { …lo mismo, hash, version, confirmado_por: "Mel" }
```

Un video: `pedir_subida { tipo: "archivo", nombre: "Video del taller" }`, después
`curl -T video.mp4 -H "content-type: application/octet-stream" "<url>"` y
`confirmar_subida { subida }`.

## Borradores

`crear_borrador` crea uno sin publicar por el alta del panel; lo demás se completa después con
`editar_objeto`:

- **evento**: el «Borrador» de la Agenda: `cambios` con `titulo`, `inicio` y opcional `fin` (el
  mismo día) y `copia_de` (un evento para duplicar, como en la agenda: copia lo mismo que
  Duplicar, ver [formularios.md](formularios.md#duplicar-un-evento)), con `copiar` opcional (lo de
  «También copiar»: una lista con `preguntas`, `encuesta`, `formularios`, `mails`; sin ella,
  preguntas y encuesta, lo tildado de entrada). Queda no listado, con
  `status: anunciado` y la marca `borrador: true` («A confirmar»). La dirección la elige el panel
  al guardar y vuelve en `creado`.
- **material**: «Nuevo material»: `titulo` y lo que pide el formulario (al menos una etiqueta y une
  autore en `personas`, con rol `Autore`); opcional `slug`, `resumen`, `descripcion`, `link`,
  `texto_del_link`, `propiedades`. Queda no listado.
- **perfil** y **lugar**: «Nuevo perfil»: `titulo` y los campos de un perfil (sin imagen). Nace
  oculto (`quien_lo_ve: oculto`).
- **etiqueta** (gorrite, 3/11): una etiqueta nueva, por el «Guardar» de Etiquetas (un cambio
  `create`, con las reglas del editor: el nombre, que no exista otra ni un alias igual, la madre).
  `cambios`: `nombre` (el nombre exacto) y opcional `madre` (una etiqueta que ya existe),
  `nombre_visible`, `icono`, `descripcion`; el color y la imagen, después con `editar_objeto`. Las
  etiquetas no tienen borrador: queda publicada al toque. No se deshace desde acá (es su primera
  versión): se borra desde el panel, como renombrar, mover o fusionar.

## Formularios

Con los interruptores del conector (para cambiar, los de cambios y una conexión con `edicion`).
Los formularios ya no tienen interruptor propio (gorrite, Mesa 29/11): `formulario` está siempre en
el `tipo` de `buscar`, `leer`, `vista_previa` y `aplicar`, en sus descripciones y en las
instrucciones (`withForms` y `formsInstructions` en `src/lib/server/mcp/formularios.js`).
Docs del área: [formularios.md](formularios.md).

- **Leer**: `buscar` da tipo `formulario`, `clase` (formulario, encuesta o plantilla), slug, nombre,
  `abierto` y `cantidad_de_respuestas`. `leer` (`tipo: formulario`, por dirección o nombre) da
  además el texto de arriba, quién responde, el evento, la privacidad, quién ve las respuestas, las
  preguntas (con su `id`), `url_publica` y los enlaces, y cuántas respuestas hay.
- **Respuestas** (`respuestas`, por dirección o nombre; gorrite, 8/12: «el conector tiene que ver
  todo lo que ve el panel»): lo mismo que la página Respuestas del panel y su CSV, por la misma
  función (`responsesView`). El resumen por pregunta (promedio y cuántas con cada puntaje, cuántas
  veces se eligió cada opción, los textos) y cada respuesta con su día y lo respondido. Quién
  respondió (nombre, pronombres, mail) **solo si la privacidad de hoy lo deja ver**: `con_nombre`,
  o `que_elija` cuando la persona eligió con nombre; **nunca** en `anonimo`. **Solo el día, nunca
  la hora ni un número de orden**, como el panel: con alguna anónima van mezcladas dentro del día,
  así el orden no ayuda a adivinar quién mandó cuál. Para las nuevas, `desde` (y `hasta`) un día
  de Buenos Aires; con un rango, el resumen es del rango. `limite` hasta 500 (de los días más
  nuevos a los más viejos; `faltan` dice cuántas quedaron afuera). Una foto no viaja: va su
  dirección del panel (solo admins). Una plantilla no tiene respuestas. Mirarlas queda en Actividad
  (`conector.respuestas`, «Claude: miró las respuestas de…»), sin las respuestas.
- **Crear**: `crear_borrador` con `tipo: formulario`. Va por «Formulario nuevo» del panel y,
  enseguida, por el «Guardar» del editor con lo que se pidió. **Nace cerrado** (no recibe
  respuestas): `abierto: true` al crear se rechaza; abrirlo es una edición aparte. Lo que no se
  manda sale como en «Cómo salen por defecto» (quién responde y privacidad) y «Solo admins».
- **Editar**: `editar_objeto` con `tipo: formulario` y `objeto` (dirección o nombre). Por el
  «Guardar» del editor y, si cambia `abierto`, por «Recibe respuestas». Las encuestas de los eventos
  y las plantillas también, con las reglas del panel (una encuesta no cambia de dirección, de quién
  responde ni de evento; una plantilla no se abre). La **versión** es la fecha del último guardado
  del formulario.
- **Las reglas son las del panel**: `checkFormSave` (`src/lib/server/formularios/admin.js`, la
  usan el editor y el conector), que valida con `validateFormSettings` y `validateQuestions`
  (`src/lib/utils/formularios.js`; «Varias opciones»: de 2 a 40 opciones y ninguna con «|») y que
  el evento exista. Cada guardado queda en Actividad como en el panel (`form.create`, `form.save`,
  `form.open`, `form.close`, a nombre de le admin), además de `conector.aplicar`.
- **Los avisos**: si cambia la privacidad, el del editor (`privacyChangeWarning`); si cambian las
  preguntas de uno que ya tiene respuestas, que lo que llegó no cambia (cada respuesta guarda las
  preguntas como estaban; una pregunta sacada sigue en el resumen con lo que ya respondieron).
- **Las preguntas** van enteras y en orden. Una que viene sin `id` toma el de una de ahora con el
  mismo texto (así sigue siendo «la misma» en el resumen); si no, una nueva.
- **Sin historial ni deshacer**: los formularios viven en su tabla (`forms`), no en `objects`, y
  no guardan versiones. Cubrirlos pediría una migración (una tabla de versiones), así que
  `historial` no los muestra y `deshacer` con `tipo: formulario` dice que no se puede. Para volver
  atrás, otra edición.
- **Mandar el link** de uno «quienes tenían entrada» (ya o programado) y cancelar un envío
  programado: ver [Mandar un formulario](#mandar-un-formulario). Borrar y recuperar, el mail propio,
  «Mandar ahora» de una compra suelta y «Cómo salen por defecto», desde el panel.

`cambios` de un formulario:

| Campo            | Qué es                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nombre`         | el nombre (de 2 a 120 letras)                                                                                                                                                                                                                                                                                                                                                                           |
| `direccion`      | la dirección en `/formularios/…` (sin ella, sale del nombre)                                                                                                                                                                                                                                                                                                                                            |
| `texto`          | el texto de arriba                                                                                                                                                                                                                                                                                                                                                                                      |
| `quien_responde` | `link` (cualquiera con el link), `cuenta` (con cuenta) o `entrada` (quienes tenían entrada para `evento`)                                                                                                                                                                                                                                                                                               |
| `evento`         | slug o nombre del evento; vacío, sin evento                                                                                                                                                                                                                                                                                                                                                             |
| `privacidad`     | `con_nombre`, `anonimo` o `que_elija`                                                                                                                                                                                                                                                                                                                                                                   |
| `quien_ve`       | `organizadores` (admins y les organizadores del evento) o `admins`                                                                                                                                                                                                                                                                                                                                      |
| `abierto`        | `true` (recibe respuestas) o `false`; solo al editar                                                                                                                                                                                                                                                                                                                                                    |
| `preguntas`      | la lista entera, en orden: `[{ id?, pregunta, tipo, obligatoria?, opciones?, ayuda?, bajo?, alto?, minimo?, maximo? }]`; `tipo`: `texto`, `texto_corto`, `opciones`, `varias_opciones`, `lista` (desplegable), `casilla`, `puntaje` (`bajo` y `alto`, sus extremos), `numero` (`minimo` y `maximo`, opcionales), `fecha` o `foto` (la persona sube una imagen; `respuestas` da dónde verla en el panel) |

## Lo que todavía no lee

Nada: desde `conector-claude-leer-todo` (gorrite, 8/12: «el conector tiene que ver todo lo que ve
el panel») cada pantalla del panel tiene su herramienta de lectura (la tabla de arriba). Lo que a
propósito no muestra, igual que el panel: el número de DNI (en el panel sale solo con «Mostrar»,
que queda en Actividad), el detalle de cada entrada de Actividad, contraseñas, códigos de ingreso y
sesiones, los ids de Telegram y de los pagos, y las cuentas internas de errores y de los crons
(`error_counts`, `cron_heartbeats`), que solo van a los avisos de Telegram.

## Lo que no hace

Nada que mande mails ni mueva plata (gorrite, 3/11; desde el 18/12, «todo menos mover plata»,
decisión [0070](decisiones/0070-conector-todo-menos-mover-plata.md)): ni ventas, ni cobrar la
diferencia, ni reembolsos, ni donar al Fondo (lee las donadas en `ventas`, `persona` y `gastos`), ni envíos. Anotar Gastos y reparto sí. Las excepciones: confirmar que llegó una transferencia, sin pasar nunca un límite
(gorrite, 26/11; ver [Confirmar una transferencia](#confirmar-una-transferencia)), y mandar o
programar el link de un formulario «quienes tenían entrada» (Gancho Fácil con el sí de gorrite,
29/11; ver [Mandar un formulario](#mandar-un-formulario)). En los eventos:

- **Cancelar**: `estado: cancelado` (y `propiedades.status`, y deshacer hasta una versión cancelada)
  se rechaza con «Cancelar un evento no se hace desde el conector…». En el panel, cancelar cierra
  la lista de espera (el cron le manda un mail a cada persona anotada) y abre «Reembolsar todas»
  (decisión 0051). El conector no lo hace ni a medias.
- **Con gente en la lista de espera**, no cambia el estado ni la venta salvo los precios (el cupo,
  las tandas, un tipo nuevo, el cierre): un lugar que se libera le manda la oferta por mail a la
  próxima persona. Desde el panel.
- **Los precios, con el Fondo a la vista**: en un evento de Kinky Vibe, la vista previa de un cambio de
  precios avisa que son los completos y cómo quedan con el porcentaje del Fondo de este mes (28/11:
  unas preventas se armaron como «precio final después del Fondo», y el sitio lo iba a descontar
  otra vez).
- **La fecha sí**: cambiarla solo anota el cambio y la ficha ofrece «Avisar a les compradores»,
  que nunca sale solo (como en #607). La vista previa lo avisa si hay entradas vendidas.
- **La venta**: los medios de pago, la meta, la lista de espera, la puerta y prender o apagar la
  venta, desde el panel (`propiedades` no los acepta).

## Rutinas que corren solas

La conexión de claude.ai vence (si no se usa en 20 horas, o a los 30 días), y una rutina programada
no puede volver a tocar «Permitir». Para eso están las **llaves para rutinas**:

1. En el sitio: Ajustes → Admins → «Llaves para rutinas» → nombre (p. ej. «Rutinas de mi compu»)
   → «Crear llave». Se muestra **una sola vez**: copiala.
2. En la compu de la rutina (Claude Code):
   `claude mcp add --transport http kinkyvibe https://kinkyvibe.ar/mcp --header "Authorization: Bearer <llave>"`.
3. La rutina usa el conector como cualquier chat: `vista_previa`, y `aplicar` con `confirmado_por`
   (quién tocó ✅) y `pedido`.

La llave vale como su admin, con permiso de cambiar (como una conexión con `edicion`: la creaste
para eso) y los mismos controles en cada pedido (sigue en `ADMINS`, los interruptores), hasta que se revoque o pase un año. La tarjeta muestra cuándo se usó por última vez.
Hasta 5 vigentes por admin.

## Cómo funciona

```
claude.ai ──POST /mcp (sin token)──▶ 401 + WWW-Authenticate: resource_metadata=…/.well-known/oauth-protected-resource/mcp
          ──GET  /.well-known/oauth-protected-resource/mcp  ──▶ { resource: …/mcp, authorization_servers: [sitio] }
          ──GET  /.well-known/oauth-authorization-server    ──▶ endpoints, PKCE S256, cliente público
          ──POST /mcp/registro (redirect_uris de Claude)     ──▶ { client_id: "kinkyvibe-claude" }
navegador ──GET  /mcp/autorizar?…&code_challenge=…           ──▶ login de GitHub si hace falta → «¿Conectar Claude?»
          ──POST «Permitir»                                  ──▶ 303 a claude.ai/api/mcp/auth_callback?code=…&state=…&iss=…
claude.ai ──POST /mcp/token (code + code_verifier)           ──▶ token de acceso (1 h) + de renovación (20 h)
          ──POST /mcp (Authorization: Bearer …)              ──▶ initialize, tools/list, tools/call
```

- **Protocolo**: MCP sobre «Streamable HTTP» (versión `2025-11-25`; acepta también `2025-06-18` y
  `2025-03-26`), hecho a mano en `src/lib/server/mcp/rpc.js`: JSON-RPC, un mensaje por POST,
  respuesta en JSON, sin sesiones ni SSE (`GET /mcp` da 405, como permite la especificación). El SDK
  oficial de TypeScript está pensado para Node (Express y sus transportes); para cuatro
  herramientas de lectura no hacía falta sumar una dependencia.
- **Permisos** (gorrite, 3/11): dos scopes de OAuth, `lectura` y `edicion` (`SCOPES` en
  `oauth.js`). El `WWW-Authenticate` del 401 y los metadatos (`scopes_supported`) anuncian los dos
  (`scope="lectura edicion"`). Si Claude pide `edicion`, la pantalla «¿Conectar Claude?» dice que
  va a poder **leer y cambiar** (y, si los cambios están apagados en el sitio, que va a poder cuando
  se prendan); si pide solo `lectura` o no manda `scope`, que no puede cambiar nada. El permiso
  queda en el código y en los tokens, y se mantiene al renovar; un scope desconocido vuelve a
  Claude con `invalid_scope`. `vista_previa` y `aplicar` solo aparecen (y solo andan) con un
  token con `edicion` **y** los dos interruptores prendidos; con uno de solo `lectura`, Claude
  recibe «Esta conexión solo tiene permiso de lectura…». Las **llaves para rutinas** (`kvc1_…`)
  cuentan como con `edicion`: le admin las crea a propósito, para rutinas que cambian cosas. Las
  conexiones de antes de este cambio tienen solo `lectura`: para cambiar hay que volver a
  conectar el conector en Claude.
- **OAuth 2.1 sin guardar tokens** (`src/lib/server/mcp/oauth.js`): el código y los tokens son JSON
  firmados con HMAC-SHA256 con una clave al azar que se crea sola en `ticket_settings`
  (`mcp_oauth_clave`, como los links firmados). El código vale 60 s y un solo uso; cada token de
  renovación, un solo uso (se rota en cada renovación). El «un solo uso» se anota en `rate_limits`
  (tope 1 en una ventana de 24 h, por eso la renovación vence a las 20 h). Si un token de
  renovación se usa dos veces, se cierran todas las conexiones de ese admin. «Cerrar mis
  conexiones» guarda `mcp_desde:<id de GitHub>` en `ticket_settings`.
- **Clientes**: el registro dinámico (RFC 7591) no guarda nada: si las direcciones de vuelta son
  las de Claude (`https://claude.ai/api/mcp/auth_callback`, la de claude.com, o
  `http://localhost:<puerto>/callback` y `http://127.0.0.1:<puerto>/callback` para Claude Code),
  devuelve siempre `kinkyvibe-claude`. Cualquier otra vuelta se rechaza, también en
  `/mcp/autorizar`, que entonces muestra el error en el sitio y no vuelve a ningún lado. No se
  anuncian documentos de cliente (CIMD): habría que ir a buscar URLs de terceros.
- **El POST de tokens** llega de los servidores de Claude como formulario, sin `Origin`: el Worker
  le pone el del sitio para que el chequeo CSRF de SvelteKit no lo rechace
  (`src/lib/server/mcp/tokenPost.js`, como la baja en un clic). Esa ruta no mira cookies.
- **Límites**: hasta 2 MB por mensaje (ver «Subir a la biblioteca»); 60 pedidos por minuto por admin en `/mcp`; 60 por minuto por conexión en
  `/mcp/token` y 30 por hora en `/mcp/registro` (todo Claude sale de pocas IPs de Anthropic,
  `160.79.104.0/21`, así que son generosos).

## Dónde está el código

| Qué                                   | Dónde                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| OAuth (tokens, PKCE, vueltas, cortes) | `src/lib/server/mcp/oauth.js`                                                                                                                                                                    |
| Protocolo MCP (JSON-RPC)              | `src/lib/server/mcp/rpc.js`                                                                                                                                                                      |
| Herramientas de lectura               | `src/lib/server/mcp/tools.js`                                                                                                                                                                    |
| Cambios (vista previa y aplicar)      | `src/lib/server/mcp/edicion.js`, `cambios.js`, `objetos.js`, `editarPost.js`, `editarEvento.js`, `editarMaterial.js`, `editarPerfil.js`, `editarEtiqueta.js`, `borradores.js`, `crearCodigo.js`  |
| Confirmar una transferencia           | `src/lib/server/mcp/confirmarTransferencia.js`; la función compartida con el panel, `confirmTransferPayment` en `src/lib/server/admin/transfers.js`; pruebas en `confirmarTransferencia.test.js` |
| Preguntas de compra                   | `src/lib/server/mcp/preguntasCompra.js`; las acciones de `src/routes/(authed)/admin/eventos/[slug]/preguntas/+page.server.js`                                                                    |
| Preguntas generales                   | `src/lib/server/mcp/preguntasGenerales.js`; la acción de `src/routes/(authed)/admin/eventos/roles/+page.server.js`                                                                               |
| Gastos y reparto (cambiar)            | `src/lib/server/mcp/gastosEdicion.js`; la acción `guardar` de `src/routes/(authed)/admin/eventos/[slug]/gastos/+page.server.js`; pruebas en `edicion.test.js`                                    |
| Formularios                           | `src/lib/server/mcp/formularios.js`; la validación, `checkFormSave` en `src/lib/server/formularios/admin.js`                                                                                     |
| Mandar un formulario                  | `src/lib/server/mcp/mandarFormulario.js`; las acciones del panel en `src/routes/(authed)/admin/comunidad/formularios/[id]/+page.server.js`; pruebas en `mandarFormulario.test.js`                |
| Cuentas y actividad                   | `src/lib/server/mcp/cuentas.js`; pruebas en `cuentas.test.js`                                                                                                                                    |
| Mails de un evento                    | `src/lib/server/mcp/mails.js`; pruebas en `mails.test.js`                                                                                                                                        |
| Historial y deshacer                  | `src/lib/server/mcp/historial.js`; la versión con relaciones en `src/lib/server/contenido/revisions.js`                                                                                          |
| Llaves para rutinas                   | `src/lib/server/mcp/llaves.js`, Ajustes → Admins                                                                                                                                                 |
| Rutas                                 | `src/routes/mcp/` (`+server.js`, `token`, `registro`, `autorizar`) y `src/routes/.well-known/`                                                                                                   |
| Interruptor, límites, respuestas      | `src/lib/server/mcp/http.js`, `conector_claude` en `src/lib/server/flags.js`                                                                                                                     |
| Cortar conexiones                     | Ajustes → Admins (`src/routes/(authed)/admin/ajustes/admins/`)                                                                                                                                   |
| POST de tokens sin `Origin`           | `src/lib/server/mcp/tokenPost.js`, `worker/index.js`                                                                                                                                             |
| Subir a la biblioteca                 | `src/lib/server/mcp/biblioteca.js`, el PUT en `src/routes/mcp/subida/[token]/+server.js`; pruebas en `biblioteca.test.js`                                                                        |

## Cómo probar

```sh
CONECTOR_CLAUDE_ENABLED=1 npm run dev:tickets   # admin falso: la pantalla de permiso no pide login
```

Con un cliente de prueba (un script con `fetch`): `POST /mcp/registro` con
`redirect_uris: ["http://localhost:9999/callback"]`, abrir `/mcp/autorizar?…` con un
`code_challenge` S256, mandar el formulario «Permitir» (`POST /mcp/autorizar?/permitir` con
`accept: text/html`) y leer el `code` del `Location`, `POST /mcp/token`, y después `initialize`,
`tools/list` y `tools/call` contra `/mcp` con `Authorization: Bearer …`. Sin token, con uno
inventado o con el de renovación en lugar del de acceso: 401. Con
`ADMIN_DEV_MOCK_LOGIN=AlguienQueNoEsAdmin`: la pantalla de permiso da 403. Sin el interruptor:
todo 404. El chequeo CSRF de SvelteKit no corre en `vite dev`: el POST de tokens sin `Origin` se
prueba en un preview.

Los cambios: con `CONECTOR_CLAUDE_EDICION_ENABLED=1` también, `vista_previa` y `aplicar` sobre un
evento de la semilla; después, la pestaña Editar muestra «Claude, confirmado por …». Deshacer:
`historial` del mismo evento, `vista_previa` con `operacion: deshacer` y `aplicar`; el texto
vuelve a ser el de antes. Formularios: `crear_borrador` con
`tipo: formulario`, `leer` y `editar_objeto` con `abierto: true`. Las pruebas:
`src/lib/server/mcp/*.test.js` (`deshacer.test.js`: deshacer, cada tipo, los borradores y lo que no
se hace; `formularios.test.js`: los formularios; `mandarFormulario.test.js`: mandar, programar y
cancelar el link de un formulario) y `src/lib/server/db/migration0073.test.js`.

## Lo que viene

- Si hace falta ver y cortar cada conexión por separado (no solo «todas las mías»), una tabla de
  conexiones: migración aparte.
