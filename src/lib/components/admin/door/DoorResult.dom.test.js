// @vitest-environment jsdom
/**
 * El resultado de la puerta se lee con el lector de pantalla cada vez que aparece, también si es
 * igual al anterior (auditoría de accesibilidad de diciembre, B3; WCAG 4.1.3). Antes la tarjeta
 * era una región viva que nacía con su texto, y eso no siempre se lee.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import DoorResult from './DoorResult.svelte';

const card = {
	ticketId: 't1',
	orderId: 'o1',
	orderRef: 'R1',
	holder: 'Persona Prueba',
	pronouns: 'elle',
	type: 'General',
	buyer: 'Otra Persona',
	email: 'prueba@example.com',
	dniTail: '456',
	code: 'ABC123',
	at: null,
	by: null,
	firstTime: null
};
const assertive = () => document.getElementById('kv-announcer-assertive');

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('DoorResult', () => {
	it('lee el resultado al aparecer, en la región fija (no en la tarjeta)', () => {
		const { container } = render(DoorResult, { props: { scan: { result: 'ok', card, stamp: 1 } } });
		vi.advanceTimersByTime(100);
		expect(assertive()?.textContent).toBe('Adelante. Persona Prueba (elle), General.');
		expect(container.querySelector('[aria-live], [role="status"], [role="alert"]')).toBeNull();
	});

	it('dos resultados iguales seguidos se leen los dos', () => {
		const scan = /** @type {const} */ ({ result: 'invalid', card: null, stamp: 2 });
		render(DoorResult, { props: { scan } });
		vi.advanceTimersByTime(100);
		expect(assertive()?.textContent).toBe('QR inválido. No existe ninguna entrada con ese código.');
		cleanup();
		render(DoorResult, { props: { scan: { ...scan, stamp: 3 } } });
		// la región se vacía y vuelve a escribirse: el lector lo toma como un aviso nuevo
		expect(assertive()?.textContent).toBe('');
		vi.advanceTimersByTime(100);
		expect(assertive()?.textContent).toBe('QR inválido. No existe ninguna entrada con ese código.');
	});
});
