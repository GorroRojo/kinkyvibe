// @ts-nocheck -- test code
// En el celu, una tabla de un texto viejo más ancha que la pantalla se desplaza de costado
// adentro de su caja (style.scss, `.content table`). Antes se salía de la página y, como `html`
// tiene `overflow-x: hidden`, la última columna quedaba cortada sin forma de verla.
import { expect, test } from '@playwright/test';

test('a 360 px la tabla de la guía de canes entra en la pantalla y se desplaza adentro', async ({
	page
}) => {
	await page.addInitScript(() => {
		try {
			window.localStorage.setItem('mayorDeEdad', 'true');
		} catch {
			/* ignore */
		}
	});
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/material/canes-guia-mega-basica');
	const tables = page.locator('.kv-texto-libre table');
	await expect(tables).toHaveCount(2);
	for (const table of await tables.all()) {
		const box = await table.boundingBox();
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(360);
		// Lo que no entra se alcanza desplazando la tabla, no la página.
		const scrolls = await table.evaluate(
			(el) => el.scrollWidth <= el.clientWidth || getComputedStyle(el).overflowX === 'auto'
		);
		expect(scrolls).toBe(true);
	}
	// La última columna se puede ver: desplazando la tabla, «Plástico» queda en pantalla.
	const header = tables.first().getByRole('columnheader', { name: 'Plástico' });
	await header.scrollIntoViewIfNeeded();
	await expect(header).toBeInViewport({ ratio: 0.95 });
});
