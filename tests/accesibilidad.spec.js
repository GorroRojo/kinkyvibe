// @ts-nocheck -- test code: loose fixtures, no need for strict JSDoc types
// Accesibilidad con teclado en el build de producción (auditoría de diciembre,
// docs/auditorias/a11y-2026-12.md).
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
	// Sin el cartel de edad encima.
	await page.addInitScript(() => {
		try {
			window.localStorage.setItem('mayorDeEdad', 'true');
		} catch (e) {
			/* ignore */
		}
	});
});

// B2, WCAG 2.4.1: el primer Tab es «Saltar al contenido» y lleva el foco al <main>, así el
// siguiente Tab ya está en el contenido (antes había que pasar por el buscador, la cuenta y el
// menú en cada página).
for (const path of ['/', '/calendario', '/material']) {
	test(`«Saltar al contenido» en ${path}`, async ({ page }) => {
		await page.goto(path, { waitUntil: 'networkidle' });
		await page.keyboard.press('Tab');
		const skip = page.getByRole('link', { name: 'Saltar al contenido' });
		await expect(skip).toBeFocused();
		await expect(skip).toBeInViewport();
		await page.keyboard.press('Enter');
		await expect(page.locator('main#contenido')).toBeFocused();
		await page.keyboard.press('Tab');
		expect(await page.evaluate(() => Boolean(document.activeElement?.closest('main')))).toBe(true);
	});
}

test('«Saltar al contenido» no se ve hasta que tiene el foco', async ({ page }) => {
	await page.goto('/', { waitUntil: 'networkidle' });
	await expect(page.getByRole('link', { name: 'Saltar al contenido' })).not.toBeInViewport();
});
