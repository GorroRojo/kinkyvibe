# 0070. El conector de Claude hace todo menos mover plata

- Fecha: 2026-12-18
- Estado: Aceptada. Decidido por gorrite (18/12): «everything usable not just from the UI but with
  the MCP», y a la pregunta de si eso incluye lo que mueve plata: «Todo menos mover plata».
  Reemplaza la regla «nada de plata ni mails» del conector
  ([conector-claude.md](../conector-claude.md), gorrite, 3/11) en lo de la plata; lo de los mails
  sigue igual.

## Contexto

Desde noviembre el conector lee todo lo que ve el panel y cambia lo que edita el panel (eventos,
material, perfiles, etiquetas, formularios, preguntas de compra), con la regla «nada de plata ni
mails». Esa regla dejaba afuera también cosas que no mueven plata, como cargar la cuenta de Gastos y
reparto de un evento (contrataciones, gastos, otros ingresos), que solo se podía hacer en el panel.

## Decisión

- El conector **lee todo** y **edita todo lo que no mueve plata**, siempre en dos pasos
  (`vista_previa` y `aplicar` con la huella y la versión) y por el mismo código que el panel.
- **Anotar la cuenta de un evento no es mover plata**: Gastos y reparto se carga desde el conector
  (`editar_evento` con `cambios.gastos`, primero las contrataciones, los otros gastos y los otros
  ingresos; #873).
- **Mover plata no**: cobrar (ventas, cobrar la diferencia de un pase), reembolsar (entero o
  parcial), donar una entrada al Fondo, retiros. Eso sigue en el panel.
- **Mails, igual que antes**: el conector no manda mails, salvo la excepción que ya existía (el
  link de un formulario, decisión de gorrite del 29/11). Confirmar una transferencia (26/11) sigue
  como estaba.

## Descartado

- Dejar todo lo de plata afuera, también anotar la cuenta (la regla de antes): obligaba a ir al
  panel para algo que no mueve un peso.
- Sumar reembolsos, cobros o donaciones al conector: gorrite dijo que no.

## Cómo va

- #873: Gastos y reparto desde el conector (contrataciones con monto fijo o % de las ventas, otros
  gastos, otros ingresos). El lugar, el reparto y cerrar o reabrir la cuenta, todavía desde el panel.
