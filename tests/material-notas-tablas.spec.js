// @ts-nocheck -- test code
// Una página de Material con notas al pie y otra con una tabla, de la semilla pública
// (src/lib/server/semilla/material.json). El HTML del cuerpo pasa por el sanitizador
// (src/lib/server/contenido/freeHtml.js): si se come los `id` o los `href="#…"`, las notas dejan
// de llevar a su texto; si se come la tabla, la guía de canes queda sin comparación.
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => {
		try {
			window.localStorage.setItem('mayorDeEdad', 'true');
		} catch {
			/* ignore */
		}
	});
});

test('nota al pie: la llamada lleva a la nota y la nota vuelve a la llamada', async ({ page }) => {
	await page.goto('/material/la-necesidad-del-exceso');
	const ref = page.locator('a[href="#crisco"]');
	await expect(ref).toHaveText('1');
	await expect(ref).toHaveAttribute('id', 'crisco-ref');
	const note = page.locator('[id="crisco"]');
	await expect(note).toContainText('Crisco es una marca');

	await ref.click();
	await expect(page).toHaveURL(/#crisco$/);
	await expect(note).toBeInViewport();

	await note.locator('a[href="#crisco-ref"]').click();
	await expect(page).toHaveURL(/#crisco-ref$/);
	await expect(ref).toBeInViewport();
});

test('tabla: la guía de canes muestra encabezados y celdas', async ({ page }) => {
	await page.goto('/material/canes-guia-mega-basica');
	const table = page.locator('table').first();
	await expect(table.getByRole('columnheader', { name: 'Madera' })).toBeVisible();
	await expect(table.getByRole('columnheader', { name: 'Plástico' })).toBeVisible();
	await expect(table.getByRole('cell', { name: 'Rattan, Forsythia' })).toBeVisible();
});
