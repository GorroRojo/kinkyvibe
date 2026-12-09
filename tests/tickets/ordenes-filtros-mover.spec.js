/**
 * Ventas › Órdenes, «Compras»: el estado (con «ver en Todas» cuando no hay ninguna), «Filtros»
 * («Con nota»), «Ordenar» (queda en `?orden=`) y el buscador; y «Más › Pasar a otro evento…» de
 * una cortesía (sin plata: no hay nada para cobrar ni devolver), con «Deshacer» desde el
 * historial, que la vuelve al evento de antes. Y la pestaña Códigos del evento: crear, apagar
 * (la compra lo rechaza) y prender. Compras cargadas a mano, datos inventados.
 */
import { expect, test } from '@playwright/test';
import { ticketsE2EEvent, ticketsE2EGorraEvent } from './event.js';
import { AGE_OK } from './helpers.js';

const SLUG = ticketsE2EGorraEvent();
const OTHER = ticketsE2EEvent();
const ORIGIN = 'http://localhost:5371';
const HEADERS = { origin: ORIGIN, 'x-sveltekit-action': 'true' };

/**
 * Una compra cargada a mano en el evento «a la gorra» de prueba.
 * @param {import('@playwright/test').APIRequestContext} request
 * @param {string} name
 * @param {'efectivo' | 'cortesia' | 'transferencia'} method
 * @param {string} [note]
 */
async function load(request, name, method, note = '') {
	const email = `${name.toLowerCase().replaceAll(' ', '-')}@example.com`;
	const res = await request.post(`/admin/eventos/${SLUG}/ordenes/cargar`, {
		form: {
			type: 'fijo',
			quantity: '1',
			name,
			email,
			method,
			amount: '5000',
			holder_0: name,
			note
		},
		headers: HEADERS
	});
	expect(res.ok()).toBe(true);
}

/** @param {import('@playwright/test').Page} page */
async function dismissTip(page) {
	const tip = page.getByRole('button', { name: 'Entendido' });
	if (await tip.isVisible()) await tip.click();
}

test('Órdenes: estado, «Filtros», «Ordenar» y el buscador', async ({ page }) => {
	const id = Math.random().toString(36).slice(2, 8);
	// Seis compras: con más de 5 el evento deja de ser «chico» y muestra filtros y «Ordenar».
	await load(page.request, `Zeta ${id}`, 'efectivo', `Nota E2E ${id}`);
	await load(page.request, `Alfa ${id}`, 'cortesia');
	await load(page.request, `Beta ${id}`, 'transferencia');
	for (const n of ['Delta', 'Eco', 'Fox']) await load(page.request, `${n} ${id}`, 'efectivo');

	await page.goto(`/admin/eventos/${SLUG}/ordenes?estado=todas`, { waitUntil: 'networkidle' });
	await dismissTip(page);
	await page.getByPlaceholder('Nombre, email, DNI, KV-… o respuesta').fill(id);
	const orders = page.locator('.order');
	await expect(orders).toHaveCount(6);

	// Ordenar por nombre: Alfa primero, Zeta último; queda en la dirección.
	await page.getByLabel('Ordenar').selectOption({ label: 'Nombre (A → Z)' });
	await expect(page).toHaveURL(/[?&]orden=nombre/);
	await expect(orders.first()).toContainText(`Alfa ${id}`);
	await expect(orders.last()).toContainText(`Zeta ${id}`);

	// «Filtros › Con nota»: solo la que tiene nota; sacarlo las vuelve a mostrar.
	await page.locator('summary', { hasText: /^Filtros/ }).click();
	const toggles = page.getByRole('group', { name: 'Filtros (se suman al estado)' });
	await toggles.getByRole('button', { name: /^Con nota/ }).click();
	await expect(orders).toHaveCount(1);
	await expect(orders.first()).toContainText(`Zeta ${id}`);
	await toggles.getByRole('button', { name: /^Con nota/ }).click();
	await expect(orders).toHaveCount(6);

	// Un estado sin ninguna de estas: vacío, con el botón para verlas en «Todas».
	const statuses = page.getByRole('group', { name: /^Estado/ });
	await statuses.getByRole('button', { name: /^Aprobadas/ }).click();
	await expect(page).toHaveURL(/[?&]estado=aprobadas/);
	await expect(orders).toHaveCount(6);
	// Recargar con el estado y el orden en la dirección los conserva.
	await page.reload({ waitUntil: 'networkidle' });
	await expect(page.getByLabel('Ordenar')).toHaveValue('nombre');
	await page.getByPlaceholder('Nombre, email, DNI, KV-… o respuesta').fill(`Alfa ${id}`);
	await expect(orders).toHaveCount(1);
	// Un estado sin compras no tiene chip (salvo el elegido): se llega por la dirección.
	await page.goto(`/admin/eventos/${SLUG}/ordenes?estado=reembolsadas`, {
		waitUntil: 'networkidle'
	});
	await expect(statuses.getByRole('button', { name: /^Reembolsadas/ })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.getByPlaceholder('Nombre, email, DNI, KV-… o respuesta').fill(`Alfa ${id}`);
	await expect(page.getByText('No hay órdenes para mostrar')).toBeVisible();
	await page.getByRole('button', { name: 'Hay 1 en otro estado: ver en «Todas»' }).click();
	await expect(page).toHaveURL(/[?&]estado=todas/);
	await expect(orders).toHaveCount(1);
	await expect(orders.first()).toContainText(`Alfa ${id}`);
});

test('«Pasar a otro evento…» con una cortesía, y «Deshacer» la vuelve', async ({ page }) => {
	const id = Math.random().toString(36).slice(2, 8);
	const name = `Mover ${id}`;
	await load(page.request, name, 'cortesia');

	await page.goto(`/admin/eventos/${SLUG}/ordenes?estado=todas`, { waitUntil: 'networkidle' });
	await dismissTip(page);
	await page.getByPlaceholder('Nombre, email, DNI, KV-… o respuesta').fill(id);
	let order = page.locator('.order', { hasText: name });
	await expect(order).toHaveCount(1);

	await order.locator('summary', { hasText: /^Más$/ }).click();
	await order.locator('summary', { hasText: 'Pasar a otro evento…' }).click();
	const move = order.locator('details.move');
	await move.getByLabel('Evento').selectOption(OTHER);
	const type = move.getByLabel('Tipo de entrada');
	await expect(type).toBeVisible();
	// El primer tipo del evento de destino (el que haya; con precio, así que no se devuelve nada).
	const first = await type.locator('option:not([disabled])').first().getAttribute('value');
	await type.selectOption(String(first));
	await move.getByRole('button', { name: 'Revisar' }).click();
	const confirm = move.locator('.confirm-panel');
	await expect(confirm).toContainText('Se pagó $ 0');
	await expect(confirm).toContainText('Se pasa igual, sin cobrar la diferencia.');
	await expect(confirm.getByRole('button', { name: /^Devolver/ })).toHaveCount(0);
	await confirm.getByRole('button', { name: /^Pasar la compra a «/ }).click();

	// Va a Órdenes del otro evento, con el aviso y la compra.
	await expect(page).toHaveURL(new RegExp(`/admin/eventos/${OTHER}/ordenes`));
	await expect(page.locator('.kv-flash[role="status"]').first()).toBeVisible();
	order = page.locator('.order', { hasText: name });
	await expect(order).toHaveCount(1);
	const history = order.locator('details.history');
	await history.locator('summary').click();
	await expect(history.getByRole('button', { name: 'Deshacer' })).toHaveCount(1);

	// Deshacer: vuelve al evento de antes.
	await history.getByRole('button', { name: 'Deshacer' }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/eventos/${SLUG}/ordenes`));
	await page.getByPlaceholder('Nombre, email, DNI, KV-… o respuesta').fill(id);
	order = page.locator('.order', { hasText: name });
	await expect(order).toHaveCount(1);
	await order.locator('details.history summary').click();
	await expect(order.locator('details.history')).toContainText('deshecho');

	// En el otro evento ya no está.
	await page.goto(`/admin/eventos/${OTHER}/ordenes?estado=todas`, { waitUntil: 'networkidle' });
	await page.getByPlaceholder('Nombre, email, DNI, KV-… o respuesta').fill(id);
	await expect(page.locator('.order', { hasText: name })).toHaveCount(0);
});

test('pestaña Códigos del evento: crear uno, apagarlo (la compra lo rechaza) y prenderlo', async ({
	page
}) => {
	const code = `E2EOFF${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
	const buyUrl = `/calendario/${OTHER}/entradas`;
	/** Prueba el código en la página de compra; devuelve el bloque. */
	const tryCode = async () => {
		await page.addInitScript(AGE_OK);
		await page.goto(buyUrl, { waitUntil: 'networkidle' });
		const block = page.locator('#entradas');
		await block.getByLabel(/Código de descuento/).fill(code.toLowerCase());
		await block.getByRole('button', { name: 'Aplicar' }).click();
		return block;
	};

	await page.goto(`/admin/eventos/${OTHER}/codigos`, { waitUntil: 'networkidle' });
	const form = page.locator('form.new');
	// El tipo primero: cambiarlo borra lo ya escrito (lo arregla y lo prueba otro PR).
	await form.getByRole('radio', { name: /Monto fijo en pesos/ }).check();
	await form.getByRole('textbox', { name: /^Código/ }).fill(code);
	await form.getByRole('spinbutton', { name: /^Monto a descontar/ }).fill('500');
	await form.getByRole('button', { name: 'Crear código' }).click();
	await expect(page.getByRole('status')).toContainText(code);
	const row = page.locator('tr', { hasText: code });
	await expect(row).toContainText('Activo');
	await expect(row).toContainText('$ 500');

	let block = await tryCode();
	await expect(block.getByText(/✓ Código/)).toBeVisible();

	await page.goto(`/admin/eventos/${OTHER}/codigos`, { waitUntil: 'networkidle' });
	await row.getByRole('button', { name: 'Apagar' }).click();
	await expect(row).toContainText('Apagado');
	await expect(row.getByRole('button', { name: 'Prender' })).toBeVisible();

	block = await tryCode();
	await expect(block.getByText('Ese código ya no está activo.')).toBeVisible();
	await expect(block.getByText(/✓ Código/)).toHaveCount(0);

	await page.goto(`/admin/eventos/${OTHER}/codigos`, { waitUntil: 'networkidle' });
	await row.getByRole('button', { name: 'Prender' }).click();
	await expect(row).toContainText('Activo');
	block = await tryCode();
	await expect(block.getByText(/✓ Código/)).toBeVisible();
});
