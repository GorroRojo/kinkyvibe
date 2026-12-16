/**
 * Contenido › Biblioteca: subir una imagen con su texto alternativo, encontrarla con el buscador,
 * «Editar» el nombre y el texto alternativo y guardar (queda al recargar), y «Sacar» con la
 * confirmación y «Deshacer» (vuelve, también al recargar). Una imagen inventada de 8 × 8 px.
 */
import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';

/**
 * PNG de 8 × 8 px de un solo color al azar, armado acá (sin archivos de prueba). Distinto en cada
 * corrida: la biblioteca reconoce un archivo que ya tiene («ya estaba en la biblioteca»).
 */
function tinyPng() {
	const color = Array.from(randomBytes(3));
	/** @param {string} type @param {Buffer} data */
	const chunk = (type, data) => {
		const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(body));
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		return Buffer.concat([len, body, crc]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(8, 0);
	header.writeUInt32BE(8, 4);
	header.set([8, 2, 0, 0, 0], 8);
	const row = Buffer.from([0, ...Array.from({ length: 8 }, () => color).flat()]);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 8 }, () => row)))),
		chunk('IEND', Buffer.alloc(0))
	]);
}

test('Biblioteca: subir, editar y guardar, sacar y deshacer', async ({ page }) => {
	const id = Math.random().toString(36).slice(2, 8);
	const name = `Imagen E2E ${id}`;
	const renamed = `Imagen E2E ${id} renombrada`;

	await page.goto('/admin/contenido/biblioteca', { waitUntil: 'networkidle' });
	await page
		.locator('input[type="file"]')
		.setInputFiles({ name: `e2e-${id}.png`, mimeType: 'image/png', buffer: tinyPng() });
	await page.getByLabel('Texto alternativo (qué se ve)').fill('Un cuadrado de prueba');
	await page.getByLabel('Nombre (para buscarla)').fill(name);
	await page.getByRole('button', { name: 'Subir', exact: true }).click();
	await expect(page.getByText(`Listo: «${name}» quedó en la biblioteca.`)).toBeVisible();

	/** La tarjeta de la imagen, buscándola por su nombre. @param {string} q */
	const find = async (q) => {
		const search = page.getByRole('searchbox', { name: 'Buscar' });
		await search.fill(q);
		await search.press('Enter');
		return page.getByRole('list', { name: 'Lo que hay en la biblioteca' }).getByRole('listitem');
	};
	let items = await find(id);
	await expect(items).toHaveCount(1);
	await expect(items.first()).toContainText(name);
	await expect(items.first()).toContainText('Un cuadrado de prueba');
	await expect(items.first()).toContainText('No se usa en ningún lado.');

	// Editar y guardar: se ve enseguida y queda al recargar.
	await items
		.first()
		.getByRole('button', { name: `Editar «${name}»` })
		.click();
	const edit = items.first().locator('form.edit');
	await edit.getByLabel('Nombre (para buscarla)').fill(renamed);
	await edit.getByLabel('Texto alternativo (qué se ve)').fill('Un cuadrado de prueba, editado');
	await edit.getByRole('button', { name: 'Guardar' }).click();
	await expect(edit).toBeHidden();
	await expect(items.first()).toContainText(renamed);
	await page.reload({ waitUntil: 'networkidle' });
	items = await find(id);
	await expect(items).toHaveCount(1);
	await expect(items.first()).toContainText(renamed);
	await expect(items.first()).toContainText('Un cuadrado de prueba, editado');

	// Sacar (con confirmación) y deshacer.
	await items
		.first()
		.getByRole('button', { name: `Sacar «${renamed}» de la biblioteca` })
		.click();
	const dialog = page.getByRole('dialog', { name: `¿Sacar «${renamed}» de la biblioteca?` });
	await dialog.getByRole('button', { name: 'Sacar', exact: true }).click();
	await expect(items).toHaveCount(0);
	const toast = page.getByText(`Sacaste «${renamed}» de la biblioteca.`);
	await expect(toast).toBeVisible();
	await page.getByRole('button', { name: 'Deshacer' }).click();
	await expect(items).toHaveCount(1);
	await expect(toast).toBeHidden();
	await page.reload({ waitUntil: 'networkidle' });
	items = await find(id);
	await expect(items).toHaveCount(1);
	await expect(items.first()).toContainText(renamed);

	// Sacarla de nuevo, sin deshacer: ya no aparece (y no queda en la base de la prueba).
	await items
		.first()
		.getByRole('button', { name: `Sacar «${renamed}» de la biblioteca` })
		.click();
	await dialog.getByRole('button', { name: 'Sacar', exact: true }).click();
	await expect(items).toHaveCount(0);
	await page.reload({ waitUntil: 'networkidle' });
	items = await find(id);
	await expect(items).toHaveCount(0);
});
