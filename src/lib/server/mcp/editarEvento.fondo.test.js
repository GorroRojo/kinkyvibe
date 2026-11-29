/**
 * El aviso del Fondo al cambiar precios por el conector: en un evento de Kinky Vibe los precios son
 * los completos (el Fondo descuenta solo su porcentaje), así que la vista previa dice cómo quedan
 * con el Fondo. 28/11: unas preventas se armaron como «precio final después del Fondo».
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/tickets/fondo.js', () => ({
	resolveFondoPercent: async () => ({ percent: 20, source: 'admin', updatedAt: null })
}));

const { fondoWarning } = await import('./editarEvento.js');

const ctx = /** @type {any} */ ({ db: null, fetch: async () => new Response('{}') });
const norm = (/** @type {string | null} */ s) => (s ?? '').replace(/\s+/g, ' ');

describe('fondoWarning', () => {
	const types = [
		{ name: 'General', mode: 'price', price: '10000', tiers: [] },
		{
			name: 'Preventa',
			mode: 'tiers',
			price: '',
			tiers: [
				{ name: 'Tanda 1', price: '8000' },
				{ name: 'Tanda 2', price: '' }
			]
		}
	];

	it('en un evento de Kinky Vibe dice cómo queda cada precio con el Fondo', async () => {
		const w = norm(await fondoWarning(ctx, { tags: ['KinkyVibe'] }, types));
		expect(w).toMatch(/^Son los precios completos: .* el 20 % de este mes/);
		expect(w).toContain('«General»: $ 10.000 → $ 8.000');
		expect(w).toContain('«Preventa» Tanda 1: $ 8.000 → $ 6.400');
		expect(w).not.toContain('Tanda 2');
	});

	it('sin la etiqueta KinkyVibe, nada', async () => {
		expect(await fondoWarning(ctx, { tags: ['fiesta'] }, types)).toBeNull();
	});
});
