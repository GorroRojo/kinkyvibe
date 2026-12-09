/**
 * «¿Es esta persona?» en «Vender en puerta» (docs/tickets.md): una venta con mail deja a alguien
 * que «ya compró»; en la venta siguiente, al escribir su nombre aparece la sugerencia (sin el
 * mail), se elige con flechas + Enter, completa los pronombres, avisa del DNI que ya tenemos (solo
 * los últimos 3) y la venta sale con su mail. Esc cierra la lista sin cerrar la hoja. Datos inventados (@example.com). Con TICKETS_SHOTS_DIR guarda capturas (compu y celu).
 */
import { expect, test } from '@playwright/test';
import { ticketsE2EEvent } from './event.js';
import path from 'node:path';
import { SHOTS } from './helpers.js';

const EVENT = ticketsE2EEvent();

/**
 * Capturas de la pantalla con la hoja abierta, en la compu y en el celu (con TICKETS_SHOTS_DIR).
 * No usa `shots` de helpers.js: esconde lo fijo abajo, y en el celu la hoja es eso.
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
async function snap(page, name) {
	if (!SHOTS) return;
	for (const [width, height, suffix] of /** @type {const} */ ([
		[1280, 900, 'compu'],
		[390, 844, 'celu']
	])) {
		await page.setViewportSize({ width, height });
		await page.waitForTimeout(300);
		await page.screenshot({ path: path.join(SHOTS, `${name}-${suffix}.png`) });
	}
	await page.setViewportSize({ width: 1280, height: 900 });
}

test('sugiere a quien ya compró, se elige con el teclado y no muestra el mail', async ({
	page
}) => {
	const stamp = Date.now().toString(36);
	const name = `Zulema Inventada ${stamp}`;
	const email = `e2e-persona-${stamp}@example.com`;
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto(`/admin/eventos/${EVENT}/ingreso`, { waitUntil: 'networkidle' });
	const sheet = page.getByRole('dialog', { name: 'Vender en puerta' });
	const sellButton = sheet.getByRole('button', { name: /marcar adentro/ });
	const nameInput = sheet.getByRole('combobox', { name: 'Nombre de quien compra' });

	// 1) Una venta con mail: así «ya compró».
	await page.getByRole('button', { name: 'Vender en puerta' }).first().click();
	await nameInput.fill(name);
	await sheet.getByLabel('Pronombres (opcional)').fill('elle');
	await sheet.getByLabel('DNI (opcional)').fill('30111123');
	await sheet.getByLabel('Email (opcional)').fill(email);
	await sellButton.click();
	await expect(page.getByText(/ya adentro/).first()).toBeVisible();

	// 2) Otra venta: al escribir el nombre aparece la sugerencia, sin el mail.
	await page.getByRole('button', { name: 'Vender en puerta' }).first().click();
	await nameInput.pressSequentially(`zulema inventada ${stamp}`.slice(0, 20), { delay: 20 });
	const list = sheet.getByRole('listbox', { name: '¿Es esta persona?' });
	const option = list.getByRole('option').filter({ hasText: name });
	await expect(option).toBeVisible();
	await expect(option).toContainText('(elle)');
	await expect(list).not.toContainText('@');
	await expect(list).not.toContainText('30111');
	await snap(page, 'puerta-persona-sugerencias');

	// Esc cierra la lista y la hoja sigue abierta.
	await nameInput.press('Escape');
	await expect(list).toBeHidden();
	await expect(sheet).toBeVisible();

	// Flechas + Enter: la elige (no vende), completa el nombre y esconde el mail.
	await nameInput.press('Space');
	await nameInput.press('Backspace');
	await expect(option).toBeVisible();
	await nameInput.press('ArrowDown');
	await expect(option).toHaveAttribute('aria-selected', 'true');
	await nameInput.press('Enter');
	await expect(
		sheet.getByRole('status').filter({ hasText: 'le llegan las entradas' })
	).toContainText(name);
	await expect(nameInput).toHaveValue(name);
	await expect(sheet.getByLabel('Pronombres (opcional)')).toHaveValue('elle');
	const dniInput = sheet.getByLabel('DNI (opcional)');
	await expect(dniInput).toHaveValue('');
	await expect(dniInput).toHaveAccessibleDescription('DNI: el que ya tenemos (termina en 123)');
	await expect(sheet.getByLabel('Email (opcional)')).toHaveCount(0);
	await expect(sheet.getByLabel('Mandarle las entradas por mail')).toBeChecked();
	await snap(page, 'puerta-persona-elegida');

	// Vende con la persona elegida.
	await sellButton.click();
	await expect(page.getByText(/ya adentro/).first()).toBeVisible();

	// «No es esta persona» vuelve a la venta de siempre (con el campo del mail).
	await page.getByRole('button', { name: 'Vender en puerta' }).first().click();
	await nameInput.pressSequentially(name.slice(0, 8), { delay: 20 });
	await option.first().click();
	await expect(sheet.getByText('DNI: el que ya tenemos (termina en 123)')).toBeVisible();
	// Un DNI escrito manda: el aviso se va.
	await dniInput.fill('40111222');
	await expect(sheet.getByText('DNI: el que ya tenemos')).toHaveCount(0);
	await dniInput.fill('');
	await sheet.getByRole('button', { name: 'No es esta persona' }).click();
	await expect(sheet.getByLabel('Email (opcional)')).toBeVisible();
	await expect(sheet.getByText('DNI: el que ya tenemos')).toHaveCount(0);
	await expect(sheet.getByLabel('Pronombres (opcional)')).toHaveValue('');
});
