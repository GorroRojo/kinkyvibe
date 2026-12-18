/**
 * Los avisos de la tienda (./webhook.js): el cuerpo solo dice qué producto mirar.
 */
import { describe, expect, it } from 'vitest';
import { handleTiendaWebhook } from './webhook.js';

describe('handleTiendaWebhook', () => {
	it('ignora otra tienda; con la nuestra vuelve a pedir el producto (nunca usa el cuerpo)', async () => {
		/** @type {number[]} */
		const fetched = [];
		/** @type {number | null} */
		let synced = null;
		/** @param {Record<string, unknown>} body @param {string | null} [appSecret] */
		const send = (body, appSecret = null) =>
			handleTiendaWebhook({
				rawBody: JSON.stringify(body),
				signature: null,
				config: { storeId: '111', appSecret },
				lastSyncedAt: async () => synced,
				syncOne: async (id) => {
					fetched.push(id);
					return 'guardado';
				},
				now: 10_000
			});

		expect(await send({ store_id: 999, event: 'product/updated', id: 42 })).toEqual({
			status: 200,
			outcome: 'otra-tienda'
		});
		expect(fetched).toEqual([]);

		const ours = { store_id: 111, event: 'product/updated', id: 42, name: 'falso' };
		expect(await send(ours)).toEqual({ status: 200, outcome: 'guardado' });
		expect(fetched).toEqual([42]);

		// Recién sincronizado: no se vuelve a pedir. Con secreto y sin firma: 401.
		synced = 9_000;
		expect((await send(ours)).outcome).toBe('reciente');
		synced = null;
		expect((await send(ours, 'secreto-de-prueba')).status).toBe(401);
		expect(fetched).toEqual([42]);
	});
});
