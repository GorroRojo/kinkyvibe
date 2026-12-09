# 0061. El bot manda la tarjeta compacta, no el texto de la página

- Fecha: 2026-12-08
- Estado: Aceptada. Pedido de gorrite en la Mesa (8/12). Cambia en parte el «Cómo va (12/10)» de
  [0029](0029-bot-de-telegram.md): lo que el bot manda del sitio ya no «se lee adentro del chat».

## Contexto

Con `telegram_enriquecido` prendido, elegir un resultado del modo inline (`@bot <búsqueda>` en
cualquier chat) mandaba un mensaje enriquecido con el título, el resumen y **el texto entero** de
la página (hasta 2500 caracteres). gorrite: «de repente te manda el post entero y no hace falta,
solo quiero la info como si fuera un PostListItem». La tarjeta de Buscar en el chat privado hacía
lo mismo.

## Decisión

- **Lo que se manda es una tarjeta compacta**, con lo mismo que un ítem de las listas del sitio
  (`PostListItem`): el título, qué es (con la fecha y el lugar de un evento, o les autores y la
  fecha de un material), el resumen, hasta 5 etiquetas y «+N», y «Ver en el sitio». Nunca el texto
  de la página. Una sola fuente: `compact.js` en el bot.
- **Para todos los tipos y en todos lados**: el modo inline, «📤 Mandar a un chat» de la Mini App y
  la tarjeta de Buscar y las secciones en el chat privado.
- **El modo inline y la Mini App mandan siempre texto** (no enriquecido), con la vista previa del
  link chica y al costado (gorrite, 12/10): así lleva la imagen de la página, que un mensaje
  enriquecido mandado por el modo inline no puede llevar.
- **En el chat privado**, con `telegram_enriquecido`, la tarjeta sigue yendo enriquecida (la foto
  arriba y el pie), pero con lo mismo que la de texto.

## Consecuencias

- El texto «Mensaje enriquecido: abajo del texto, cuando es largo y se cortó» (`compartir.sigue`)
  deja de existir en Textos del bot.
- Para leer el texto entero, «Ver en el sitio».
