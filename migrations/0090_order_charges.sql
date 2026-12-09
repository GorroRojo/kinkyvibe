-- Migration number: 0090 	 2026-12-08T23:55:00.000Z
-- «Cobrar la diferencia» al pasar una compra a un evento más caro (decisión 0062; plan
-- `mover-compra-diferencia`). Número 0090: #710 usa la 0088 y #750 la 0089 (sin mergear).
--
-- Una fila por cobro de una diferencia: un link de pago de Mercado Pago (Checkout Pro) por
-- exactamente ese monto, atado a la orden. El `external_reference` de la preferencia es
-- `diferencia:<id>` y el webhook lo aplica acá (como las propinas), nunca a la orden: la compra ya
-- está aprobada y no cambia si no se paga.
--
-- Solo agrega una tabla nueva y dos columnas nuevas a `orders` (con 0 por defecto): el código de
-- `main` no las nombra, así que se puede aplicar antes del merge (decisión 0028), y el código nuevo
-- la necesita aplicada.
CREATE TABLE IF NOT EXISTS order_charges (
	id TEXT PRIMARY KEY,
	order_id TEXT NOT NULL REFERENCES orders (id),
	amount INTEGER NOT NULL CHECK (amount > 0),
	status TEXT NOT NULL DEFAULT 'pending'
		CHECK (status IN ('pending', 'approved', 'rejected', 'refunded', 'cancelled')),
	-- La fila del historial (`order_edits`) del pase que la pidió.
	edit_id INTEGER,
	mp_preference_id TEXT,
	-- El link de pago (`init_point`), para copiarlo o reenviarlo desde el panel.
	pay_url TEXT,
	mp_payment_id TEXT,
	created_by TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	-- Hasta cuándo vale el link (la preferencia de MP vence entonces).
	expires_at INTEGER NOT NULL,
	approved_at INTEGER,
	-- La comisión que cobró MP por este pago (`fee_details`; NULL si no la informó).
	mp_fee_amount INTEGER,
	-- Lo devuelto de este pago mientras sigue aprobado (reembolso parcial hecho en MP).
	refunded_amount INTEGER,
	-- «Facturada» (Compras para facturar): es un pago aparte, con su propia factura.
	invoiced_at INTEGER,
	invoiced_by TEXT
);
CREATE INDEX IF NOT EXISTS order_charges_order ON order_charges (order_id);

-- Lo cobrado con las diferencias de una orden, ya sumado (lo mantiene charges.js en la misma tanda
-- que cambia un cobro): así «Recaudado» (`REVENUE_SQL`), la comisión (`MP_FEE_SQL`), Gastos y
-- reparto y la ganancia lo cuentan sin otra consulta. `charged_amount`: lo cobrado de los cobros
-- aprobados menos lo devuelto de ellos; `charged_fee_amount`: la comisión de MP de esos pagos.
ALTER TABLE orders ADD COLUMN charged_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN charged_fee_amount INTEGER NOT NULL DEFAULT 0;
