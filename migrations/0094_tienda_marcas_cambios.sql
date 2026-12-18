-- Migration number: 0094 	 2026-12-16T00:00:00.000Z
-- Los cambios de marca hechos desde Ventas › Tienda («Unificar» y «Renombrar»; docs/tienda.md,
-- ítem `tienda-marcas` del plan), para poder deshacerlos.
--
-- Una fila por producto cambiado (solo los que la tienda aceptó). Se agrega, nunca se edita:
-- «Deshacer» es otra tanda con `undo_of` = la tanda que deshace (y también se puede deshacer).
-- Además, cada tanda queda en el registro de actividad (`admin_audit`, acción `tienda.marcas`).
--
-- - `batch_id`: la tanda (un UUID que arma el servidor al aplicar).
-- - `product_id`: el id del producto en Tiendanube; `product_name`, su nombre en ese momento.
-- - `old_brand` → `new_brand`: la marca antes y después.
-- - `undo_of`: si la tanda deshace otra, el `batch_id` de esa.
-- - `actor_id` y `actor_login`: le admin que lo hizo; `at`: cuándo (ms).
CREATE TABLE IF NOT EXISTS tienda_marcas_cambios (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	batch_id TEXT NOT NULL,
	product_id INTEGER NOT NULL,
	product_name TEXT NOT NULL DEFAULT '',
	old_brand TEXT,
	new_brand TEXT,
	undo_of TEXT,
	actor_id INTEGER,
	actor_login TEXT NOT NULL DEFAULT '',
	at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tienda_marcas_cambios_batch ON tienda_marcas_cambios (batch_id);
CREATE INDEX IF NOT EXISTS tienda_marcas_cambios_undo ON tienda_marcas_cambios (undo_of);
CREATE INDEX IF NOT EXISTS tienda_marcas_cambios_at ON tienda_marcas_cambios (at);
