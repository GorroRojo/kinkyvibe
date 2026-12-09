-- Migration number: 0088 	 2026-11-29T14:31:05.205Z
-- «Pasar la entrada» a otra persona desde Ventas › Órdenes (docs/tickets.md, «Pasar una
-- entrada»; plan `pasar-entrada`, gorrite 29/11).
--
-- - `holder_email`: el mail de quien tiene la entrada cuando no es quien compró (se pone al
--   pasarla; NULL = la de siempre, de quien compró). Ahí le llega su entrada.
-- - `link_version`: cuántas veces se pasó. Cada vez la entrada sale con token (QR) y código nuevos,
--   y el link personal de los formularios de esa entrada lleva este número en la firma: el de antes
--   deja de andar (src/lib/server/formularios/invite.js). 0 = nunca se pasó (los links de siempre).
--
-- Solo agrega dos columnas con valor por defecto, así que anda con el código de `main`
-- (decisión 0028): lo que inserta entradas sin nombrarlas deja NULL y 0.

ALTER TABLE tickets ADD COLUMN holder_email TEXT;
ALTER TABLE tickets ADD COLUMN link_version INTEGER NOT NULL DEFAULT 0 CHECK (link_version >= 0);
