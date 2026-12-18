-- Migration number: 0095 	 2026-12-16T00:00:00.000Z
-- Espejo de las órdenes de la tienda (Tiendanube; docs/tienda.md «Pedidos», decisión 0069).
--
-- Una fila por orden y una por producto de la orden, con lo justo para Ventas › Tienda › Ventas y
-- para «Compras en la tienda» de la ficha de una persona (solo admins, interruptor
-- `tienda_compradores`). De quien compró, SOLO el nombre y el mail (en minúsculas): nada de
-- teléfono, documento, dirección ni datos del pago. Lo escribe solo src/lib/server/tienda/pedidos.js
-- (`orderToRow` copia los campos permitidos, nada más): los avisos de órdenes, «Traer pedidos» y
-- la sincronización de la noche (las órdenes que cambiaron en los últimos 30 días). Se puede
-- borrar entera: «Traer pedidos» la vuelve a llenar.
--
-- - `id`: el id de la orden en Tiendanube; `number`: el número que ve quien compra.
-- - Fechas en ms (`created_at`, `paid_at`, `cancelled_at`, `synced_at`: cuándo la trajimos).
-- - `status` (`open`/`closed`/`cancelled`), `payment_status` (`paid`, `refunded`…) y
--   `shipping_status`, como los da la API.
-- - `total` en la moneda de la orden (`currency`, casi siempre ARS).
-- - `buyer_email`: en minúsculas y sin espacios (para encontrar la cuenta por el mail).
CREATE TABLE IF NOT EXISTS tienda_pedidos (
	id INTEGER PRIMARY KEY,
	number TEXT NOT NULL DEFAULT '',
	created_at INTEGER,
	paid_at INTEGER,
	cancelled_at INTEGER,
	status TEXT NOT NULL DEFAULT '',
	payment_status TEXT NOT NULL DEFAULT '',
	shipping_status TEXT NOT NULL DEFAULT '',
	total REAL,
	currency TEXT NOT NULL DEFAULT 'ARS',
	buyer_name TEXT NOT NULL DEFAULT '',
	buyer_email TEXT NOT NULL DEFAULT '',
	synced_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tienda_pedidos_email ON tienda_pedidos (buyer_email);
CREATE INDEX IF NOT EXISTS tienda_pedidos_paid ON tienda_pedidos (paid_at);

-- Los productos de cada orden (`position`: el orden en la orden). `product_id` y `variant_id`, los
-- de Tiendanube (el producto puede ya no estar en `tienda_productos`); `name`, como quedó en la
-- orden; `price`, el unitario.
CREATE TABLE IF NOT EXISTS tienda_pedidos_items (
	order_id INTEGER NOT NULL,
	position INTEGER NOT NULL,
	product_id INTEGER,
	variant_id INTEGER,
	name TEXT NOT NULL DEFAULT '',
	quantity INTEGER NOT NULL DEFAULT 1,
	price REAL,
	PRIMARY KEY (order_id, position)
);
CREATE INDEX IF NOT EXISTS tienda_pedidos_items_product ON tienda_pedidos_items (product_id);
