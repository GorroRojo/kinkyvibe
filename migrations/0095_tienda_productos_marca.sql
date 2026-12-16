-- Migration number: 0095 	 2026-12-16T00:00:00.000Z
-- 0093 y 0094 son de otros PRs de la tienda (tienda-archivos, tienda-marcas), sin mergear todavía.
--
-- «En la tienda» en la página de un perfil (ítem `tienda-perfiles`, docs/tienda.md): los productos
-- se buscan por la marca normalizada (`brand_key`). Solo un índice: sin aplicarlo, la consulta
-- anda igual (recorre la tabla, ~1.200 filas).
CREATE INDEX IF NOT EXISTS tienda_productos_marca ON tienda_productos (brand_key);
