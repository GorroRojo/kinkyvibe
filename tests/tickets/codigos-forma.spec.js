/**
 * Ventas › Códigos y la pestaña Códigos del evento se arman igual (auditoría del panel 2026-12,
 * H4): la lista primero y «Nuevo código» al costado en la compu (Ventas, en una pantalla ancha),
 * abajo en el celu, con el mismo
 * formulario (los campos en el mismo orden). En Ventas, «+ Nuevo código» deja el cursor en
 * «Código».
 */
import { expect, test } from '@playwright/test';
import { ticketsE2EEvent } from './event.js';

const PAGES = [
	// Ventas tiene una tabla más ancha: el formulario va al costado desde 1500 px.
	{ name: 'Ventas › Códigos', url: '/admin/ventas/codigos', list: 'Códigos', wide: 1600 },
	{
		name: 'pestaña Códigos del evento',
		url: `/admin/eventos/${ticketsE2EEvent()}/codigos`,
		list: 'Códigos de este evento',
		wide: 1280
	}
];
const FIELDS = [
	/^Código/,
	/^Porcentaje \(1 a 100\)/,
	/^Usos máximos/,
	/^Entradas por compra/,
	/^Válido desde/,
	/^Válido hasta/
];

for (const { name, url, list, wide } of PAGES) {
	test(`${name}: la lista primero y el formulario al costado (compu) o abajo (celu)`, async ({
		page
	}) => {
		await page.setViewportSize({ width: wide, height: 900 });
		await page.goto(url, { waitUntil: 'networkidle' });
		const listCard = page.getByRole('heading', { name: list, exact: true });
		const form = page.locator('form', { has: page.getByRole('button', { name: 'Crear código' }) });
		const listBox = await listCard.boundingBox();
		let formBox = await form.boundingBox();
		expect(formBox?.x ?? 0).toBeGreaterThan(listBox?.x ?? 0);

		// Los campos, en el mismo orden en las dos páginas.
		const ys = [];
		for (const label of FIELDS) {
			const box = await form.getByLabel(label).boundingBox();
			ys.push(box?.y ?? 0);
		}
		expect(ys).toEqual([...ys].sort((a, b) => a - b));

		await page.setViewportSize({ width: 390, height: 844 });
		formBox = await form.boundingBox();
		const listBox2 = await listCard.boundingBox();
		expect(formBox?.y ?? 0).toBeGreaterThan(listBox2?.y ?? 0);
	});
}

test('Ventas › Códigos: «+ Nuevo código» deja el cursor en «Código»', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/admin/ventas/codigos', { waitUntil: 'networkidle' });
	await page.getByRole('link', { name: 'Nuevo código' }).click();
	const code = page.getByRole('textbox', { name: /^Código/ });
	await expect(code).toBeFocused();
	await expect(code).toBeInViewport();
	await expect(page).toHaveURL(/#nuevo$/);
});
