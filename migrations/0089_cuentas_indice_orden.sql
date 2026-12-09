-- Migration number: 0089 	 2026-12-08T20:52:14.183Z
-- Cuentas: índice para el orden de la lista de Comunidad › Cuentas (plan `cuentas-indice-orden`).
-- Creada con `npm run db:migrations:new` y renumerada a mano (0088 está reservada para el PR de
-- `pasar-entrada`). Solo agrega un índice, así que anda con el código de antes (decisión 0028).
--
-- Sin él, cada orden de la lista (también el de siempre, la más nueva primero) recorre todas las
-- cuentas y las ordena aparte (`SCAN a` + `USE TEMP B-TREE FOR ORDER BY`). Con él, la lista lee
-- las cuentas ya en orden y corta en el `LIMIT`. El `id` desempata en la misma dirección que la
-- fecha (`accountOrderBy` en `src/lib/server/admin/cuentas.js`), así el índice sirve en los dos
-- sentidos. Ordenar por perfiles no tiene índice posible (es una cuenta).

CREATE INDEX IF NOT EXISTS accounts_created_at_id ON accounts (created_at, id);
