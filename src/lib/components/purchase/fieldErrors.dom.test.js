// @vitest-environment jsdom
/**
 * Errores de la compra que se leen con su campo (auditoría de accesibilidad de diciembre, B4;
 * WCAG 1.3.1 y 3.3.1): «Tu nombre» se llama solo «Tu nombre» y su error y su ayuda van como
 * descripción; la casilla de los 18 años nombra su error. Antes el error del nombre quedaba
 * dentro del nombre del campo (el label lo envuelve) y el de la casilla no estaba unido a nada.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import BuyerStep from './BuyerStep.svelte';
import PayStep from './PayStep.svelte';

afterEach(cleanup);

/** El texto de los elementos que nombra `aria-describedby`, en orden. */
const description = (/** @type {Element} */ el) =>
	(el.getAttribute('aria-describedby') ?? '')
		.split(/\s+/)
		.filter(Boolean)
		.map((id) => document.getElementById(id)?.textContent?.trim() ?? `(falta #${id})`)
		.join(' ');

const holders = [{ name: '', pronouns: '' }];
/** Lo mínimo para dibujar el paso «Pagar» (la casilla no depende de las entradas). */
const tickets = /** @type {any} */ ({ types: [], methods: ['mercadopago'], fondo: null });

describe('BuyerStep: «Tu nombre»', () => {
	it('sin error: el nombre es «Tu nombre» y la ayuda es la descripción', () => {
		const { getByRole } = render(BuyerStep, { props: { holders } });
		const input = getByRole('textbox', { name: 'Tu nombre' });
		expect(input.getAttribute('aria-invalid')).toBeNull();
		expect(description(input)).toBe(
			'Como querés que te nombremos. No tiene que ser el del documento.'
		);
	});

	it('con error: el nombre no cambia y el error se lee antes que la ayuda', () => {
		const { getByRole } = render(BuyerStep, {
			props: { holders, errors: { name: 'Poné tu nombre (entre 2 y 80 letras).' } }
		});
		const input = getByRole('textbox', { name: 'Tu nombre' });
		expect(input.getAttribute('aria-invalid')).toBe('true');
		expect(description(input)).toBe(
			'Poné tu nombre (entre 2 y 80 letras). Como querés que te nombremos. No tiene que ser el del documento.'
		);
	});
});

describe('PayStep: la casilla de los 18 años', () => {
	it('con error, la casilla lo nombra', () => {
		const { getByRole } = render(PayStep, {
			props: { tickets, errors: { accept: 'Para seguir, confirmá que tenés 18 años o más.' } }
		});
		const box = getByRole('checkbox', { name: /18 años/ });
		expect(box.getAttribute('aria-invalid')).toBe('true');
		expect(description(box)).toBe('Para seguir, confirmá que tenés 18 años o más.');
	});

	it('sin error, sin descripción', () => {
		const { getByRole } = render(PayStep, { props: { tickets } });
		expect(getByRole('checkbox', { name: /18 años/ }).getAttribute('aria-describedby')).toBeNull();
	});
});
