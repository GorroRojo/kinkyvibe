// Cuentas del público de punta a punta (docs/cuentas.md, docs/lo-que-sigo.md): desde una etiqueta
// de la Kinkipedia, «Seguir» sin cuenta lleva a /ingresar; se pide el código por mail (en dev sale
// en la consola: tests/tickets/devLog.js), un código equivocado no entra y el bueno vuelve a la
// etiqueta con la sesión abierta; ahí «Seguir» la guarda y Mi rincón → Lo que sigo la muestra.
// Mail inventado de @example.com, distinto en cada corrida (cada vez es una cuenta nueva).
// Lo que se ve sin sesión (/ingresar, el encabezado) lo cubre tests/cuentas.spec.js (humo).
import { expect, test } from '@playwright/test';
import { AGE_OK } from './helpers.js';
import { readDevLog, waitForLoginCode } from './devLog.js';

test.beforeEach(async ({ page }) => {
	await page.addInitScript(AGE_OK);
});

test('entrar con el código desde «Seguir» de una etiqueta, seguirla y verla en Mi rincón', async ({
	page
}) => {
	const email = `e2e-cuenta-${Math.random().toString(36).slice(2, 8)}@example.com`;

	await page.goto('/wiki/BDSM', { waitUntil: 'networkidle' });
	await expect(page.getByText('Entrá con tu cuenta para seguir')).toBeVisible();
	await page.getByRole('link', { name: 'Seguir' }).click();
	await expect(page).toHaveURL(/\/ingresar\?next=%2Fwiki%2FBDSM$/);

	const from = readDevLog().length;
	await page.getByRole('textbox', { name: 'Tu mail' }).fill(email);
	await page.getByRole('button', { name: 'Mandame un código' }).click();
	await expect(page.getByText(/te llega un código a/)).toContainText(email);
	const code = await waitForLoginCode(from);

	// Un código que no es (distinto del bueno): no entra y lo dice.
	const codeInput = page.getByLabel('Código');
	await codeInput.fill(code === '000000' ? '111111' : '000000');
	await page.getByRole('button', { name: 'Entrar', exact: true }).click();
	await expect(page.getByRole('alert')).toHaveText('Ese código no es. Revisalo y probá de nuevo.');

	await codeInput.fill(code);
	await page.getByRole('button', { name: 'Entrar', exact: true }).click();
	await expect(page).toHaveURL(/\/wiki\/BDSM$/);

	await page.getByRole('button', { name: 'Seguir' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Listo.' })).toContainText(
		'Listo. Elegí qué querés recibir'
	);
	await expect(page.getByRole('button', { name: 'Dejar de seguir' })).toBeVisible();

	await page.goto('/mi-rincon');
	await expect(page.getByRole('heading', { level: 1, name: 'Mi rincón' })).toBeVisible();
	await page.goto('/mi-rincon/sigo');
	await expect(page.getByRole('heading', { level: 2, name: 'Lo que seguís' })).toBeVisible();
	await expect(page.getByRole('main').getByRole('link', { name: /BDSM/ }).first()).toBeVisible();
});
