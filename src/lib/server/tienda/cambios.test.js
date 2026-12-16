import { describe, expect, it } from 'vitest';
import { changeRecords, undoChanges } from './cambios.js';

describe('deshacer un cambio de marca', () => {
	const who = { batch: 'tanda-1', actorId: 7, actorLogin: 'admin-de-prueba', at: 1000 };
	const done = [
		{ id: 1, name: 'Arnés', from: 'marca falsa', to: 'Marca Falsa' },
		{ id: 2, name: 'Collar', from: 'MarcaFalsa', to: 'Marca Falsa' },
		{ id: 3, name: 'Látigo', from: 'marca falsa', to: 'Marca Falsa' }
	];

	it('anota la marca de antes y la nueva de cada producto', () => {
		expect(changeRecords(who, done.slice(0, 1))).toEqual([
			{
				batch_id: 'tanda-1',
				product_id: 1,
				product_name: 'Arnés',
				old_brand: 'marca falsa',
				new_brand: 'Marca Falsa',
				undo_of: null,
				actor_id: 7,
				actor_login: 'admin-de-prueba',
				at: 1000
			}
		]);
	});

	it('vuelve cada producto a su marca de antes, sin pisar lo que cambió después', () => {
		const rows = changeRecords(who, done);
		const current = new Map([
			[1, 'Marca Falsa'],
			[2, 'Cambiada a mano']
			// el 3 ya no está en la tienda
		]);
		expect(undoChanges(rows, new Set(), current)).toEqual({
			changes: [{ id: 1, name: 'Arnés', from: 'Marca Falsa', to: 'marca falsa' }],
			skipped: [
				{ id: 2, name: 'Collar', reason: 'su marca cambió después' },
				{ id: 3, name: 'Látigo', reason: 'ya no está en la tienda' }
			]
		});
		// Lo ya deshecho no se vuelve a deshacer.
		expect(undoChanges(rows, new Set([1, 2, 3]), current)).toEqual({ changes: [], skipped: [] });
	});
});
