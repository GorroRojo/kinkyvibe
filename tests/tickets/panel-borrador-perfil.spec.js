// El panel, con el admin simulado (ADMIN_DEV_MOCK): (1) un evento nuevo sin título no se puede
// revisar; guardado como borrador («Crear como no listado») no está en el calendario y, al
// destildar «No listado» en Editar, aparece;
// (2) editar la presentación de un perfil de la semilla y verla en su página pública.
// El editor de eventos con entradas lo cubre editor.spec.js; acá solo el camino borrador → publicado.
// Datos inventados; el perfil vuelve a su texto original al final.
import { expect, test } from '@playwright/test';
import { AGE_OK } from './helpers.js';

test.beforeEach(async ({ page }) => {
	await page.addInitScript(AGE_OK);
});

/**
 * Fecha (AAAA-MM-DD, hora de Argentina) dentro de `days` días.
 * @param {number} days
 */
function inDays(days) {
	return new Date(Date.now() + days * 86_400_000 - 3 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * ¿El calendario del mes de `date` lista el evento?
 * @param {import('@playwright/test').Page} page
 * @param {string} date
 * @param {string} slug
 */
async function listed(page, date, slug) {
	await page.goto(`/calendario?viewdate=${date.slice(0, 7)}`);
	return page.locator(`main a[href$="/calendario/${slug}"]`).count();
}

test('evento: falta el título → borrador no listado → publicarlo desde Editar', async ({
	page
}) => {
	const id = Math.random().toString(36).slice(2, 7);
	const title = `Borrador e2e ${id}`;
	const date = inDays(20);
	await page.goto('/admin/eventos/nuevo', { waitUntil: 'networkidle' });
	await page.locator('#ev-start-date').fill(date);
	await page.locator('#ev-start-time').fill('21:00');
	await page.getByRole('radio', { name: /AMBA/ }).check({ force: true });

	// Sin título no se puede revisar: lo dice y no guarda nada.
	await page.locator('#to-preview').click();
	await expect(page.locator('.problems')).toContainText('Falta el título.');
	await expect(page.locator('#save-draft')).toBeHidden();

	await page.locator('#ev-title').fill(title);
	await page.locator('#to-preview').click();
	const slug = await page.locator('input[name="slug"]').inputValue();
	await page.locator('#save-draft').click();
	await expect(page.getByRole('heading', { name: '¡Listo! 🎉' })).toBeVisible();

	expect(await listed(page, date, slug)).toBe(0);

	// La ficha lo dice en «Checklist»; publicarlo es destildar «No listado» en Editar.
	await page.goto(`/admin/eventos/${slug}`, { waitUntil: 'networkidle' });
	await expect(page.getByText('No listado: no aparece en el calendario')).toBeVisible();
	await page.goto(`/admin/eventos/${slug}/editar`, { waitUntil: 'networkidle' });
	const unlisted = page.getByRole('checkbox', { name: /^No listado/ });
	await expect(unlisted).toBeChecked();
	await unlisted.uncheck({ force: true });
	await page.locator('#save').click();
	await expect(page.locator('#save-result[role="status"]')).toContainText('Guardado');
	await page.goto(`/admin/eventos/${slug}`, { waitUntil: 'networkidle' });
	await expect(page.getByText('Aparece en el calendario.')).toBeVisible();

	expect(await listed(page, date, slug)).toBeGreaterThan(0);
	await page.goto(`/calendario/${slug}`);
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
});

test('perfil: sin nombre no se guarda; editar la presentación se ve en Amigues', async ({
	page
}) => {
	const bio = `Presentación de prueba e2e ${Math.random().toString(36).slice(2, 8)}`;
	await page.goto('/admin/comunidad/perfiles/AUCH', { waitUntil: 'networkidle' });
	const name = page.getByLabel('Nombre', { exact: true });
	const bioField = page.getByLabel('Presentación (resumen)');
	const original = await bioField.inputValue();
	const save = page.getByRole('button', { name: 'Guardar y publicar' });

	// El nombre es obligatorio: el navegador no deja mandar el formulario.
	const oldName = await name.inputValue();
	await name.fill('');
	await save.click();
	expect(
		await name.evaluate((el) => /** @type {HTMLInputElement} */ (el).validity.valueMissing)
	).toBe(true);
	await expect(page.locator('.kv-flash')).toHaveCount(0);
	await name.fill(oldName);

	try {
		await bioField.fill(bio);
		await save.click();
		await expect(page.locator('.kv-flash')).not.toHaveClass(/bad/);
		await expect(page.locator('.kv-flash')).toBeVisible();
		await page.goto('/amigues/AUCH');
		await expect(page.getByText(bio)).toBeVisible();
	} finally {
		await page.goto('/admin/comunidad/perfiles/AUCH', { waitUntil: 'networkidle' });
		await page.getByLabel('Presentación (resumen)').fill(original);
		await page.getByRole('button', { name: 'Guardar y publicar' }).click();
		await expect(page.locator('.kv-flash')).toBeVisible();
	}
});
