/**
 * Crear un código de descuento (Ventas › Códigos y la pestaña Códigos del evento): cambiar
 * «Tipo de descuento» después de escribir no borra lo escrito. Antes, con la página hidratada,
 * elegir «Monto fijo en pesos» vaciaba «Código» (y los demás campos), y el navegador frenaba el
 * envío por el campo obligatorio vacío. Y, después de crear uno, no quedaba ningún tipo marcado: el
 * siguiente daba «Elegí porcentaje o monto fijo.». Datos inventados.
 */
import { expect, test } from '@playwright/test';
import { ticketsE2EEvent } from './event.js';

const PAGES = [
	{ name: 'Ventas › Códigos', url: '/admin/ventas/codigos' },
	{ name: 'pestaña Códigos del evento', url: `/admin/eventos/${ticketsE2EEvent()}/codigos` }
];

for (const { name, url } of PAGES) {
	test(`${name}: cambiar el tipo de descuento no borra lo escrito`, async ({ page }) => {
		const code = `E2ETIPO${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
		await page.goto(url, { waitUntil: 'networkidle' });
		const form = page.locator('form', { has: page.getByRole('button', { name: 'Crear código' }) });
		if (url === '/admin/ventas/codigos') {
			await form.getByLabel('Evento').selectOption(ticketsE2EEvent());
		}
		await form.getByRole('textbox', { name: /^Código/ }).fill(code);
		await form.getByRole('spinbutton', { name: /^Usos máximos/ }).fill('3');

		await form.getByRole('radio', { name: /Monto fijo en pesos/ }).check();
		await expect(form.getByRole('textbox', { name: /^Código/ })).toHaveValue(code);
		await expect(form.getByRole('spinbutton', { name: /^Usos máximos/ })).toHaveValue('3');
		if (url === '/admin/ventas/codigos') {
			await expect(form.getByLabel('Evento')).toHaveValue(ticketsE2EEvent());
		}

		await form.getByRole('spinbutton', { name: /^Monto a descontar/ }).fill('300');
		await form.getByRole('button', { name: 'Crear código' }).click();
		await expect(page.getByText(`Código ${code} creado.`)).toBeVisible();
		// Creado: el formulario queda vacío, con «Porcentaje del total» marcado (antes no quedaba
		// ningún tipo marcado y el código siguiente daba «Elegí porcentaje o monto fijo.»).
		await expect(form.getByRole('textbox', { name: /^Código/ })).toHaveValue('');
		await expect(form.getByRole('radio', { name: 'Porcentaje del total' })).toBeChecked();
		const next = `${code}B`;
		await form.getByRole('textbox', { name: /^Código/ }).fill(next);
		await form.getByRole('spinbutton', { name: /^Porcentaje/ }).fill('5');
		await form.getByRole('button', { name: 'Crear código' }).click();
		await expect(page.getByText(`Código ${next} creado.`)).toBeVisible();
		await form.getByRole('radio', { name: /Monto fijo en pesos/ }).check();

		// Con un error (el mismo código otra vez), vuelve lo que se mandó.
		await form.getByRole('textbox', { name: /^Código/ }).fill(code);
		await form.getByRole('spinbutton', { name: /^Monto a descontar/ }).fill('300');
		await form.getByRole('button', { name: 'Crear código' }).click();
		await expect(page.getByText(`Ya existe un código ${code}.`)).toBeVisible();
		await expect(form.getByRole('textbox', { name: /^Código/ })).toHaveValue(code);
		await expect(form.getByRole('spinbutton', { name: /^Monto a descontar/ })).toHaveValue('300');
	});
}
