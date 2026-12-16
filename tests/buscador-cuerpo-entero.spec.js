// @ts-nocheck -- test code: loose fixtures, no need for strict JSDoc types
// El buscador del sitio (Ctrl+K) con el índice en dos partes (docs/buscar.md, «Cuerpo entero»): la
// segunda parte baja recién después de la primera búsqueda, y con ella aparece, en la misma lista,
// algo que solo dice esa palabra al final de un cuerpo largo. Con la semilla pública.
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => {
		try {
			window.localStorage.setItem('mayorDeEdad', 'true');
		} catch (e) {
			/* ignore */
		}
	});
});

/** Una palabra que está en el resto de un cuerpo y en ningún lado del índice, con su doc. */
async function tailOnlyWord(request) {
	const index = (await (await request.get('/api/search-index.json')).text()).toLowerCase();
	const rest = await (await request.get('/api/search-index-rest.json')).json();
	for (const [href, [, tail]] of Object.entries(rest.b)) {
		const word = tail
			.toLowerCase()
			.split(/[^a-z]+/)
			.find((w) => w.length >= 8 && !index.includes(w.slice(0, 6)));
		if (word) return { href, word };
	}
	throw new Error('La semilla no tiene una palabra solo al final de un cuerpo');
}

test('la segunda parte baja después de la primera búsqueda y suma lo del final de los cuerpos', async ({
	page
}) => {
	const errors = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	const { href, word } = await tailOnlyWord(page.request);
	/** @type {string[]} */
	const asked = [];
	page.on('request', (r) => {
		const path = new URL(r.url()).pathname;
		if (path.startsWith('/api/search-index')) asked.push(path);
	});

	await page.goto('/');
	const input = page.getByRole('combobox', { name: 'Buscar', exact: true });
	// Hasta que la página esté hidratada, Ctrl+K no hace nada.
	await expect(async () => {
		if (!(await input.isVisible())) await page.keyboard.press('ControlOrMeta+k');
		await expect(input).toBeFocused({ timeout: 1000 });
	}).toPass();
	await expect(page.locator('[data-ready]')).toHaveCount(1);
	// Abrir el buscador baja solo la primera parte.
	expect(asked).toEqual(['/api/search-index.json']);

	await input.fill(word);
	const hit = page.locator(`#search-results a[role=option][href="${href}"]`);
	await expect(hit).toBeVisible();
	expect(asked).toEqual(['/api/search-index.json', '/api/search-index-rest.json']);
	// Una sola vez: otra búsqueda no la vuelve a pedir.
	await input.fill(word.slice(0, -1));
	await input.fill(word);
	await expect(hit).toBeVisible();
	expect(asked).toHaveLength(2);
	expect(errors).toEqual([]);
});
