# Auditoría de usabilidad y coherencia del panel (2026-12)

Revisión del panel de admin como lo usan les organizadores: Inicio, Eventos (lista y pestañas de
la ficha), Ventas › Órdenes y «Ver compra» de la Puerta, Comunidad, editores de Contenido y
Ajustes. Busca patrones distintos entre pantallas parecidas, callejones sin salida, textos poco
claros, clics de más, roturas en el celu o en una compu de pantalla ancha y formularios que
pierden lo escrito. **No cubre accesibilidad** (va en otra sesión, ramas `claude/a11y-*`).

Plan: `auditoria-panel-2026-12` en [plan.md](../plan.md).

## Cómo se hizo

- `npm run dev:admin` con la semilla pública y los datos de prueba locales (`npm run demo:local --
--sin-red`: eventos, órdenes y entradas inventadas, solo en la base local).
- Un recorrido con Playwright por ~40 páginas del panel en compu (1440 px) y celu (390 px), y la
  Puerta también a 1280 y 1920 px. En cada página: el código de respuesta, los errores de la
  consola y si la página se desliza de costado (`scrollWidth > clientWidth`).
- Lectura del código de los patrones repetidos: confirmaciones (`askConfirm` contra
  `window.confirm`), formularios sin `use:enhance` y estilos de campos.
- Prueba de error en un formulario (código de descuento inválido): lo escrito se conserva.

Las capturas quedan fuera del repo (es público y no lleva imágenes en `docs/`); las rutas están en
la descripción de cada PR.

## Lo que anda bien

- Ninguna de las ~40 páginas da error ni deja errores en la consola (fuera del script de
  analíticas de Cloudflare, que en local no carga).
- Los formularios con error conservan lo escrito (probado en Ventas › Códigos) y casi todos usan
  `use:enhance`; los dos que no (la confirmación de una transferencia y el código de la Puerta) lo
  manejan a mano a propósito.
- Las confirmaciones usan casi todas `askConfirm` (el diálogo del panel), como pide
  [estilo.md](../estilo.md).

## Hallazgos

Cada uno con su estado: **arreglado** (PR chico, linkeado), **propuesta** (necesita a gorrite:
diseño, textos o algo más grande) o **a mirar**.

### H1. Una tabla con una columna sin título visible estira la página en el celu — arreglado

En Ventas › Códigos, a 390 px, la página entera se podía arrastrar 161 px de costado (y la barra
de arriba se corría). La causa: el título oculto de la columna de acciones (`.sr-only`, con
`position: absolute`) se medía desde afuera de la caja que desliza la tabla, así que escapaba de
ella. Le pasa a cualquier `Table` con `hideLabel` cuando no entra en el ancho. Arreglo: `position:
relative` en `.kv-table-wrap` (`panel.scss`), #820.

### H2. «Marcar a las N que faltan» en «Ver compra» parece apagado — arreglado

En la hoja «Ver compra» de la Puerta, el botón para marcar todas las entradas que faltan de una
compra salía gris, con la letra del navegador: parecía deshabilitado, al lado de los «Marcar
ingreso» rosas. Era un `<button>` con la clase `.link-btn`, pensada para el link «Ver la orden en
la ficha del evento», sin el fondo ni la letra de un botón reseteados. Arreglo: el mismo aspecto
que el link de abajo, #822.

### H3. Dos confirmaciones con `window.confirm` — arreglado una, propuesta la otra

El panel confirma con `askConfirm` (diálogo en la página, foco en «Cancelar», Escape cancela).
Quedaban dos con el cuadro del navegador:

- **Comunidad › Avisos de puerta, «Quitar»**: pasa a `askConfirm` (arreglado, #825).
- **Ajustes › PayPal, «Borrar» un retiro**: es de plata, así que no se toca en esta auditoría.
  Propuesta: el mismo cambio, en un PR propio.

(El aviso de cambios sin guardar de Instagram usa `confirm` a propósito: corre al salir de la
página, donde no se puede esperar un diálogo).

### H4. Las dos pantallas de códigos de descuento son distintas — propuesta

El mismo trabajo (crear y apagar códigos) tiene dos pantallas que no se parecen:

- **Ventas › Códigos**: el formulario «Nuevo código» arriba, siempre abierto, y la lista abajo
  (en la compu, la lista queda fuera de la pantalla). El botón «+ Nuevo código» del encabezado
  lleva a `#nuevo`, que ya está a la vista: no hace nada visible.
- **Ficha del evento › Códigos**: la lista a la izquierda y el formulario a la derecha, con los
  campos en otro orden (fechas antes que usos) y otro estilo (campos redondos propios; la página
  está en la lista de `formControls.test.js` con 6 campos sueltos).

Propuesta: una sola forma, la de la ficha (lista primero, formulario al lado o abajo), con los
campos de las piezas del panel (`.kv-field`) en las dos, y el botón «+ Nuevo código» que abra o
lleve al formulario de verdad. Es un cambio de diseño: lo decide gorrite.

### H5. Tres estilos de campos de formulario — propuesta

Hay tres aspectos de campo a la vista según la pantalla: los `.kv-field` (Ventas › Códigos,
Ajustes › Cobros), los campos redondos propios de la ficha del evento › Códigos y los de los editores de
contenido (etiquetas rosas y borde rosa, letra más grande). Ya hay una prueba que impide sumar
campos sueltos (`formControls.test.js`); la propuesta es seguir bajando esa lista de a una página
y que gorrite elija si los editores de contenido se quedan con su estilo propio.

### H6. En la ficha del evento en el celu, «Editar» y «Acciones» quedan entre las pestañas y el contenido — propuesta

En la compu, los botones de la ficha (Editar, Ver página, Duplicar, Imagen para compartir) van
arriba, en el encabezado. En el celu bajan a una fila «Editar · Acciones» que queda debajo del
selector de pestaña (y en Ventas, debajo también de «Totales · Órdenes · Gastos y reparto»), así
que separa la navegación de lo que se está viendo. Propuesta: subirla al encabezado, al lado del
título, como en la compu.

### H7. La Puerta en la compu dice «celu» — propuesta (textos)

La Puerta ahora se usa sobre todo en una compu, pero dice «La lista quedó guardada en este celu»,
«Todavía no escaneaste nada en este celu» y «la venta queda en este celu». Propuesta (texto de
gorrite): «en este dispositivo» o «acá», o decir «celu» solo cuando la pantalla es chica.

### H8. La Puerta en una pantalla ancha deja la mitad vacía — propuesta

A 1920 px la Puerta usa ~1100 px centrados: la columna de la izquierda (contador, «Escribir
código», «Buscar persona») tiene mucho aire y la lista de la derecha, que es lo que más se mira en
una compu, queda angosta (~450 px) y corta los nombres largos. Propuesta: en pantallas anchas,
darle a la lista el ancho que sobra (o una tercera columna con «Ver compra» fija en vez de la
hoja encima de la lista).

### H9. Los links «volver» no son iguales — propuesta menor

La ficha del evento usa «← Eventos» chiquito y subrayado; los editores de contenido, «Material»
con una flecha de ícono y otro tamaño. Propuesta: un solo estilo (el de los editores, que se lee
mejor), dentro de `PageHeader`.

## Lo que no se tocó

- Nada de plata, mails ni seguridad (H3 de PayPal queda como propuesta).
- Ningún texto nuevo salvo el que pide el arreglo de H3 (está en «Textos nuevos» de su PR).
- Accesibilidad: va en las ramas `claude/a11y-*`.
