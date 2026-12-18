-- Migration number: 0098 	 2026-12-18T00:00:00.000Z
-- «Donar al Fondo» (decisión 0070, docs/tickets.md «Donar una entrada al Fondo»): quien pagó una
-- entrada y no puede ir la dona al Fondo Kinky Vibe en vez de pedir la devolución.
--
-- La orden pasa a `refunded` (el estado final de siempre: las entradas quedan anuladas, el cupo se
-- libera y un aviso repetido de Mercado Pago no la vuelve a aprobar), sin devolver nada, con:
-- - `donated_at`: cuándo se donó (ms). Distingue una donada de una reembolsada.
-- - `donated_by`: le admin que la donó desde el panel; NULL si la donó quien compró.
-- - `donated_amount`: lo que va al Fondo, en pesos: lo pagado (entradas y extras, menos un
--   reembolso parcial, más una diferencia cobrada aparte) menos la comisión de Mercado Pago o
--   PayPal. Se guarda al donar y no cambia.
ALTER TABLE orders ADD COLUMN donated_at INTEGER;
ALTER TABLE orders ADD COLUMN donated_by TEXT;
ALTER TABLE orders ADD COLUMN donated_amount INTEGER;
