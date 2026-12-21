# Documentación de kinkyvibe

Guías cortas, una por parte del sitio. Cada una arranca con qué hace (para cualquiera), sigue con
lo que nunca se tiene que romper, dónde está el código, cómo probarlo y las tareas comunes.

Si recién llegás, empezá por [incorporacion.md](incorporacion.md).

| Guía                                                       | De qué trata                                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| [incorporacion.md](incorporacion.md)                       | Para une desarrolladore nueve: cómo armar el entorno, la arquitectura en una página y cómo se trabaja               |
| [plan.md](plan.md)                                         | El plan único: cada ítem con su fase y su estado, y lo descartado. Cada PR dice qué ítem toca (`Plan:`)             |
| [pruebas-y-ci.md](pruebas-y-ci.md)                         | Los jobs de la CI (`unit`, `e2e`, `plan`, `ci-ok`…), cómo correr cada prueba y qué hacer si da rojo                 |
| [interruptores.md](interruptores.md)                       | Cada interruptor de funciones nuevas: qué prende, de qué depende y cómo prender los que pasan datos a la base       |
| [panel.md](panel.md)                                       | El panel de admin (`/admin`): áreas y URLs, Agenda, permisos, registro de actividad                                 |
| [conector-claude.md](conector-claude.md)                   | El conector de Claude (MCP) para admins: cómo sumarlo, qué lee, qué cambia (con vista previa) y cómo se corta       |
| [buscar.md](buscar.md)                                     | Cómo se escribe una búsqueda en el sitio, el bot y el panel: sintaxis, cómo se lee, qué código lo hace              |
| [enlaces.md](enlaces.md)                                   | Cómo se escribe el cuerpo de un objeto: enlaces, incrustados, etiquetas, componentes y lo que enlaza acá            |
| [entradas.md](entradas.md)                                 | Venta de entradas: guía corta con las reglas que no se pueden romper                                                |
| [tickets.md](tickets.md)                                   | Venta de entradas: referencia completa (precios, Fondo, Mercado Pago, variables, pendientes)                        |
| [auditorias/plata-2026-12.md](auditorias/plata-2026-12.md) | Auditoría de la plata (diciembre 2026): cada flujo × cada lector, hallazgos y qué quedó pendiente                   |
| [propinas.md](propinas.md)                                 | Propinas con Mercado Pago al pie de las publicaciones de KinkyVibe (en lugar del cafecito)                          |
| [paypal.md](paypal.md)                                     | Pagar con PayPal (propinas y entradas): cómo funciona y la lista para prenderlo                                     |
| [tienda.md](tienda.md)                                     | Espejo de los productos de la tienda (Tiendanube) e informe de Ventas › Tienda: variables, avisos y la API          |
| [contenido.md](contenido.md)                               | Eventos, material, amigues y wiki: todo en la base (D1), cómo se editan, la semilla local y «Descargar todo»        |
| [imagenes.md](imagenes.md)                                 | La biblioteca en R2: imágenes, documentos y video, cómo se suben y cómo se sirven                                   |
| [publicar-contenido.md](publicar-contenido.md)             | Cómo se publica lo que se guarda en el panel: en la base, al momento (antes, un PR por cambio)                      |
| [mails.md](mails.md)                                       | Qué mails manda el sitio, con Resend, plantillas editables, recordatorios y el filtro de los previews               |
| [datos.md](datos.md)                                       | La base D1: tablas, migraciones, cómo agregar una, base de preview y base de producción                             |
| [objetos.md](objetos.md)                                   | "Todo es un objeto": objetos y relaciones en D1, las reglas que no se rompen y cómo agregar un tipo núcleo          |
| [etiquetas.md](etiquetas.md)                               | Etiquetas como objetos en D1 (tipo `etiqueta`, wiki, series): el modelo y cómo va el paso a la base                 |
| [cuentas.md](cuentas.md)                                   | Cuentas del público ("Entrar" / "Mi rincón"): código por mail, contraseña, sesiones                                 |
| [lo-que-sigo.md](lo-que-sigo.md)                           | «Lo que sigo»: seguir etiquetas, series, perfiles y lugares (calendario y mails), interruptor `lo_que_sigo`         |
| [amigues.md](amigues.md)                                   | Amigues como perfiles (persona, proyecto, lugar), "Es mi perfil", lugares y la privacidad de sus direcciones        |
| [moderacion.md](moderacion.md)                             | Moderación: qué hacer cuando alguien pide desaparecer del sitio (perfil, foto, nombre, buscadores)                  |
| [talleres-partes.md](talleres-partes.md)                   | Talleres en varias partes: partes como edges, una entrada para todas, ingreso y avisos por parte                    |
| [personas-eventos.md](personas-eventos.md)                 | Personas con rol en eventos y material, y preguntas de inscripción                                                  |
| [formularios.md](formularios.md)                           | Formularios, la encuesta después de cada evento y el editor de preguntas compartido                                 |
| [gancho-api.md](gancho-api.md)                             | La API con secreto para gancho.kinkyvibe.ar: respuestas y fotos de los formularios con «Foto»                       |
| [analiticas.md](analiticas.md)                             | Visitas anónimas y embudo de compra con Workers Analytics Engine: qué se guarda, puesta en marcha y cómo apagarlo   |
| [telegram.md](telegram.md)                                 | Bot de Telegram: otra vista del sitio, solo lectura al principio, interruptor                                       |
| [compartir.md](compartir.md)                               | La vista previa de un link al compartirlo (WhatsApp, Telegram…): etiquetas Open Graph de cada página e imágenes     |
| [seo.md](seo.md)                                           | Datos estructurados, microformats, `rel="me"`, `security.txt`, vCard, robots, sitemap y el peso de las páginas      |
| [estilo.md](estilo.md)                                     | Estilo visual: tokens de texto, espacio, radios, sombras, colores y foco, y cuándo usar cada uno                    |
| [ui-impacto.md](ui-impacto.md)                             | Informe de impacto visual: capturas de las páginas principales antes y después de un cambio, comparadas             |
| [demo.md](demo.md)                                         | Modo demo de los deploys de preview: entrar como admin de prueba sin tocar el repo ni producción                    |
| [release-1.md](release-1.md)                               | Release 1: qué prender, importar y verificar antes de la revisión grande, y rendimiento de los endpoints            |
| [operacion.md](operacion.md)                               | Manual de operación: qué corre dónde, accesos, avisos, qué hacer si algo se rompe y antes de una venta grande       |
| [workers-migracion.md](workers-migracion.md)               | Paso de Cloudflare Pages a Workers (ya hecho), backups nocturnos y cómo restaurar                                   |
| [decisiones/](decisiones/README.md)                        | Registro de decisiones de gorrite (0001 a 0051, cada una con su línea en su índice): leelo antes de cambiar un área |

Otras guías sueltas:

- [`README.md`](../README.md) de la raíz: qué es el sitio y cómo arrancar.
- [`CLAUDE.md`](../CLAUDE.md): reglas para los agentes (también valen para humanes).
- [`auditorias/`](auditorias/rendimiento-2026-12.md): auditorías con sus mediciones (rendimiento,
  diciembre de 2026).
- [auditorias/a11y-2026-12.md](auditorias/a11y-2026-12.md): auditoría de accesibilidad (WCAG 2.1 AA)
  de diciembre de 2026: método, hallazgos y qué sigue abierto.
- [auditorias/dependencias-2026-12.md](auditorias/dependencias-2026-12.md): auditorías puntuales (dependencias, diciembre 2026).
- [auditorias/errores-2026-12.md](auditorias/errores-2026-12.md): auditoría del manejo de errores
  y los registros del servidor (diciembre 2026), con lo pendiente.

## Cómo mantener esto

- Si tu PR cambia cómo funciona un área, actualizá su guía **en el mismo PR** (decisión 0009).
- Guías cortas: lo que ya está en un comentario del código no se repite, se enlaza.
- Nada privado: el repo es público (sin datos de personas, secretos ni detalles de
  vulnerabilidades sin arreglar).
