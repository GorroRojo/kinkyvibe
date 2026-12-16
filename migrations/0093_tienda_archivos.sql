-- Migration number: 0093 	 2026-12-16T15:39:13.269Z
-- Archivos digitales de la tienda (Tiendanube; docs/tienda.md «Archivos digitales», decisión 0068).
--
-- Los archivos siguen en Google Drive: acá van solo los links, por producto (o por variante), y lo
-- que ya se mandó. Lo escribe src/lib/server/tienda/archivos.js (y el panel, Ventas › Tienda ›
-- Archivos y Envíos digitales).

-- El espejo guarda si el producto es físico (`requires_shipping` de la API): 1 físico, 0 digital,
-- NULL todavía no se sabe (hasta la próxima sincronización).
ALTER TABLE tienda_productos ADD COLUMN requires_shipping INTEGER CHECK (requires_shipping IN (0, 1));

-- Los links de cada producto. `variant_id` NULL = para todas sus variantes. `position` ordena los
-- links en el mail. `label`: el nombre que ve quien compró («Fanzine en PDF»); vacío = «Descargar».
CREATE TABLE IF NOT EXISTS tienda_archivos (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	product_id INTEGER NOT NULL,
	variant_id INTEGER,
	label TEXT NOT NULL DEFAULT '',
	url TEXT NOT NULL,
	position INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tienda_archivos_producto ON tienda_archivos (product_id, position);

-- Lo de cada producto con archivos: una nota para el mail («El fanzine impreso sale a fines de
-- enero») y `physical` = además tiene una parte física (una preventa con el impreso): esa orden
-- nunca se marca entregada en la tienda.
CREATE TABLE IF NOT EXISTS tienda_archivos_productos (
	product_id INTEGER PRIMARY KEY,
	note TEXT NOT NULL DEFAULT '',
	physical INTEGER NOT NULL DEFAULT 0 CHECK (physical IN (0, 1)),
	updated_at INTEGER NOT NULL
);

-- Un envío por orden (nunca dos: `order_id` es la clave). Lo personal es solo el mail y el nombre
-- de quien compró (decisión 0068): nada de teléfono, documento, dirección ni datos del pago.
-- - `status`: pending (por salir), sent, failed (Resend no lo aceptó; el panel lo reenvía) o
--   cancelled (la orden se canceló o se reembolsó: no sale más; los links de Drive no se pueden
--   revocar, solo queda anotado).
-- - `items`: JSON con lo que lleva el mail: [{ product_id, variant_id, name, quantity, physical,
--   note, files: [{ label, url }] }] (los links, los del último envío).
-- - `attempts`: cuántas veces se intentó; `last_error`: el último error (para el panel).
-- - `claimed_at`: mientras se está mandando (dos avisos de la tienda juntos no mandan dos mails).
-- - `delivered_marked_at`: cuándo se marcó entregada en la tienda (solo si todo es digital).
CREATE TABLE IF NOT EXISTS tienda_entregas (
	order_id INTEGER PRIMARY KEY,
	order_number TEXT NOT NULL DEFAULT '',
	email TEXT NOT NULL DEFAULT '',
	name TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'pending'
		CHECK (status IN ('pending', 'sent', 'failed', 'cancelled')),
	items TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(items)),
	attempts INTEGER NOT NULL DEFAULT 0,
	last_error TEXT,
	claimed_at INTEGER,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	sent_at INTEGER,
	delivered_marked_at INTEGER
);
CREATE INDEX IF NOT EXISTS tienda_entregas_creada ON tienda_entregas (created_at);
