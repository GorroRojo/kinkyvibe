/**
 * `updated_at` es el momento de la venta para el panel y el bot («Desde tu última visita», el
 * resumen del día, el aviso de mails sin mandar). Marcar una orden ya aprobada para revisar (un
 * segundo pago de MP que llega días después) o sacarle la marca no es una venta nueva: no lo toca
 * (auditoría de plata 2026-12, R3). D1 de miniflare; órdenes inventadas.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDB, resetDB } from '../db/testing.js';
import { insertOrder } from '../admin/testRows.js';
import { clearReview, flagOrder, getOrder } from './orders.js';

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});
beforeEach(async () => {
	await resetDB(t.db);
});

const SOLD = Date.parse('2026-12-01T20:00:00-03:00');
const LATER = Date.parse('2026-12-04T12:00:00-03:00');

describe('marcar y desmarcar para revisar no cambian el momento de la venta', () => {
	it('un cobro doble que llega días después queda marcado, con la venta en su día', async () => {
		const id = await insertOrder(t.db, { created: SOLD, updated: SOLD });
		expect(await flagOrder(t.db, id, 'duplicate_payment', '999', LATER)).toBe(true);
		const flagged = await getOrder(t.db, id);
		expect(flagged).toMatchObject({ needs_review: 'duplicate_payment', updated_at: SOLD });

		expect(await clearReview(t.db, id, LATER + 1000)).toBe(true);
		const cleared = await getOrder(t.db, id);
		expect(cleared).toMatchObject({ needs_review: null, updated_at: SOLD });
	});
});
