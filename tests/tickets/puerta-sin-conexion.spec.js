// La puerta sin conexión (docs/tickets.md, `$lib/admin/doorOffline.js`): con la lista guardada,
// se corta internet → el aviso «Sin conexión.», validar por código sigue andando contra la lista
// del celu (y un código que no está da «Código no encontrado»), el ingreso queda «por
// sincronizar» y, al volver la conexión, se manda solo y la entrada figura como usada.
// La compra con su QR y la puerta con conexión los cubre tickets.spec.js. Datos inventados.
import { expect, test } from '@playwright/test';
import { ticketsE2EEvent } from './event.js';
import { AGE_OK, dotted, fakeDni, nextStep } from './helpers.js';

const EVENT = ticketsE2EEvent();

test.beforeEach(async ({ page }) => {
	await page.addInitScript(AGE_OK);
});

/**
 * Una entrada General pagada con Mercado Pago simulado. Devuelve la URL de la entrada y su código.
 * @param {import('@playwright/test').Page} page
 */
async function buyOne(page) {
	const id = Math.random().toString(36).slice(2, 8);
	await page.goto(`/calendario/${EVENT}/entradas`, { waitUntil: 'networkidle' });
	const block = page.locator('#entradas');
	await block.getByLabel(/General/).check();
	await nextStep(block, 'Tus datos');
	await block.getByLabel('Tu nombre').fill(`Persona Puerta ${id}`);
	await block.getByLabel('Tus pronombres').fill('elle');
	await block.getByLabel(/^Email/).fill(`e2e-puerta-${id}@example.com`);
	await block.getByLabel(/^DNI/).fill(dotted(fakeDni()));
	await nextStep(block, 'Pagar');
	await block.getByLabel(/Mercado Pago/).check();
	await block.getByLabel(/18 años/).check();
	await block.locator('.pay button[type="submit"]').click();
	await expect(page).toHaveURL(/\/entradas\/simular-pago\/[0-9a-f-]{36}$/);
	await page.getByRole('button', { name: 'Aprobar pago', exact: true }).click();
	await page
		.getByRole('link', { name: /Ver entrada/ })
		.first()
		.click();
	await expect(page).toHaveURL(/\/entradas\/t\/[A-Za-z0-9_-]{43}$/);
	const code = (await page.locator('.code-value').innerText()).replace(/\s/g, '');
	return { name: `Persona Puerta ${id}`, ticketUrl: page.url(), code };
}

test('sin conexión: valida por código con la lista guardada y sincroniza al volver', async ({
	page,
	context
}) => {
	const { name, ticketUrl, code } = await buyOne(page);

	await page.goto(`/admin/eventos/${EVENT}/ingreso`, { waitUntil: 'networkidle' });
	// La lista se baja sola al abrir: recién ahí se puede seguir sin conexión.
	await expect(page.getByText('Listo para sin conexión.')).toBeVisible();

	await context.setOffline(true);
	const banner = page.locator('.banner.offline');
	await expect(banner).toContainText('Sin conexión.');
	await expect(banner).toContainText('No cierres ni recargues esta pestaña');

	/** @param {string} value */
	const validate = async (value) => {
		await page.getByRole('button', { name: 'Escribir código' }).click();
		await page.getByLabel(/Código de la entrada/).fill(value);
		await page.getByRole('button', { name: 'Validar' }).click();
	};
	const result = page.locator('.result');

	// Un código que no está en la lista guardada.
	await validate('ZZZZZZ');
	await expect(result).toContainText('Código no encontrado');

	await validate(code);
	await expect(result).toContainText('Adelante');
	await expect(result).toContainText(name);
	await expect(banner).toContainText('1 ingreso por sincronizar');

	// Otra vez el mismo código, todavía sin conexión: la lista del celu ya lo sabe.
	await validate(code);
	await expect(result).toContainText('Ya ingresó');

	await context.setOffline(false);
	await expect(page.getByText(/Se sincronizó 1 ingreso marcado sin conexión/)).toBeVisible();
	await expect(page.locator('.banner.offline')).toHaveCount(0);

	await page.goto(ticketUrl);
	await expect(page.getByText('Ya se usó para ingresar')).toBeVisible();
});
