-- Migration number: 0092 	 2026-12-16T00:00:00.000Z
-- Espejo de los productos de la tienda (Tiendanube; docs/tienda.md, decisión 0066).
--
-- Una fila por producto, con lo justo para el informe de Ventas › Tienda: nada de pedidos, nada de
-- clientes, nada personal. Lo escribe solo src/lib/server/tienda/sync.js (la sincronización
-- completa del cron de las 06:00 UTC, «Sincronizar ahora» y los avisos de la tienda). Se puede
-- borrar entera: la próxima sincronización la vuelve a llenar.
--
-- - `id`: el id del producto en Tiendanube.
-- - `handle` y `url`: la dirección del producto en la tienda (`/productos/<handle>/`).
-- - `brand` como está cargada; `brand_key`, normalizada (minúsculas, sin tildes, sin espacios ni
--   signos; src/lib/server/tienda/marcas.js), para agrupar las escrituras de la misma marca.
-- - `categories`: JSON `[{ id, name }]`.
-- - `price`: el precio más bajo de sus variantes, en pesos (el promocional si tiene).
-- - `stock`: la suma de sus variantes; NULL = sin límite (alguna variante no lleva stock).
-- - `updated_at`: cuándo cambió en Tiendanube (ms); `synced_at`: cuándo lo trajimos (ms).
CREATE TABLE IF NOT EXISTS tienda_productos (
	id INTEGER PRIMARY KEY,
	handle TEXT NOT NULL DEFAULT '',
	url TEXT NOT NULL DEFAULT '',
	name TEXT NOT NULL DEFAULT '',
	brand TEXT,
	brand_key TEXT NOT NULL DEFAULT '',
	categories TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(categories)),
	price REAL,
	stock INTEGER,
	published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
	image_url TEXT,
	updated_at INTEGER,
	synced_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tienda_productos_handle ON tienda_productos (handle);
CREATE INDEX IF NOT EXISTS tienda_productos_synced ON tienda_productos (synced_at);
