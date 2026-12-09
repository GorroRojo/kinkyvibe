# 0063. Historial en todo guardado; se borra con el perfil de una cuenta borrada

- Fecha: 2026-12-09
- Estado: Aceptada. Decidido por gorrite en la Mesa (9/12): «quiero que se pueda deshacer». Cambia
  en parte [0004](0004-modelo-de-contenido.md): su «Historial: todo, para siempre» sigue
  valiendo, con una excepción de privacidad.

## Contexto

El historial (`object_revisions`) lo escribía cada quien llamaba a `saveObject()`. Lo tenían los
eventos, el material, los editores de perfiles y etiquetas del panel y Mi rincón, pero no las
imágenes y archivos de la biblioteca, las importaciones de perfiles y etiquetas, el borrado de un
perfil desde Cuentas, ni varias acciones más: esos cambios no se podían deshacer. Faltaba decidir
qué pasa con las versiones viejas de un perfil de persona cuando se borra la cuenta (con
presentación, links e imagen), porque el historial «nunca se borra».

## Decisión

- **Todo guardado de todo objeto deja su versión**, de cualquier tipo (también perfiles, imágenes,
  archivos y etiquetas) y quien sea que llame: la escribe `saveObject()` en la misma tanda. Quien
  llama solo dice de dónde viene (`source`, por defecto `panel`). Así «Deshacer» y `historial` /
  `deshacer` del conector sirven para todo.
- **Privacidad**: al borrar una cuenta, sus perfiles de persona se vacían y se borran **todas** sus
  versiones viejas (de Mi rincón, del panel, de una importación…). Queda solo la versión vacía de
  ese momento («Perfil borrado», sin datos ni imagen, autoría `cuenta:borrada`). Los proyectos y
  los lugares quedan con su historial (sus datos no son de la persona).
- **Sin inundar la tabla**: un guardado deja exactamente una fila, nunca más. Los importadores ya
  guardan solo lo que cambió. El de etiquetas crea cada una con su nombre y en el mismo proceso le
  carga los datos: ese primer paso va sin versión (`revision: false`, la única excepción) y queda
  una fila por etiqueta.

## Descartado

- Que los perfiles no lleven historial: no se podrían deshacer.
- Vaciar las versiones viejas en lugar de borrarlas: dejaría filas sin sentido y obligaría a
  revisar qué columna puede guardar datos personales.

## Consecuencias

- `saveObject()` agrega la versión al final de su tanda (`src/lib/server/objects/revisions.js`);
  nadie más escribe en `object_revisions` (lo controla `writePath.test.js`).
- `releaseAccountProfiles()` borra el historial de cada perfil de persona que vacía y le saca la
  imagen (`docs/cuentas.md`).
- Sin migración: la tabla ya existía.
