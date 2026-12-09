/**
 * Pestaña Preguntas de un evento: agregar dos preguntas propias (una de opciones y una de texto),
 * con la vista previa y «Hay cambios sin guardar», guardarlas, cambiarles el orden («Bajar»),
 * que Órdenes muestre la vista «Respuestas», y sacar una (pide confirmar). En el evento «a la
 * gorra» de prueba, con preguntas opcionales que se sacan al terminar (las demás pruebas de ese
 * evento no las esperan). Datos inventados.
 */
import { expect, test } from '@playwright/test';
import { ticketsE2EGorraEvent } from './event.js';

const SLUG = ticketsE2EGorraEvent();
const URL = `/admin/eventos/${SLUG}/preguntas`;
const ORIGIN = 'http://localhost:5371';

test('Preguntas: agregar, guardar, reordenar y sacar', async ({ page }) => {
	const id = Math.random().toString(36).slice(2, 6);
	const first = `¿Qué color te gusta? ${id}`;
	const second = `¿Algo que tengamos que saber? ${id}`;
	const labels = () => page.getByRole('textbox', { name: 'Pregunta', exact: true });
	try {
		await page.goto(URL, { waitUntil: 'networkidle' });
		const own = page.locator('.card').filter({ hasText: 'Preguntas de este evento' });
		await own.getByRole('button', { name: 'Agregar una pregunta' }).click();
		await labels().last().fill(first);
		await own.getByRole('combobox', { name: /^Tipo/ }).last().selectOption('choice');
		await own
			.getByLabel(/^Opciones \(una por renglón/)
			.last()
			.fill('Rojo\nVerde\nAzul');
		await own.getByRole('button', { name: 'Agregar una pregunta' }).click();
		await labels().last().fill(second);
		await expect(own.getByText('Hay cambios sin guardar.')).toBeVisible();
		// La vista previa, como la ve quien responde.
		const preview = own.getByRole('complementary', { name: 'Vista previa' });
		await expect(preview).toContainText(first);
		await expect(preview.getByRole('radio', { name: 'Verde' })).toBeVisible();

		await own.getByRole('button', { name: 'Guardar preguntas' }).click();
		await expect(own.getByText('Preguntas guardadas.', { exact: true })).toBeVisible();
		await page.reload({ waitUntil: 'networkidle' });
		await expect(labels()).toHaveCount(2);
		await expect(labels().nth(0)).toHaveValue(first);
		await expect(labels().nth(1)).toHaveValue(second);

		// «Bajar» la primera: queda segunda al guardar.
		await own.getByRole('button', { name: 'Bajar la pregunta 1' }).click();
		await expect(labels().nth(0)).toHaveValue(second);
		await own.getByRole('button', { name: 'Guardar preguntas' }).click();
		await expect(own.getByText('Preguntas guardadas.', { exact: true })).toBeVisible();
		await page.reload({ waitUntil: 'networkidle' });
		await expect(labels().nth(0)).toHaveValue(second);
		await expect(labels().nth(1)).toHaveValue(first);

		// Con preguntas, Órdenes tiene la vista «Respuestas», con una tarjeta por pregunta.
		await page.goto(`/admin/eventos/${SLUG}/ordenes?vista=respuestas`, {
			waitUntil: 'networkidle'
		});
		await expect(page.getByText(first).first()).toBeVisible();

		// Sacar una guardada pide confirmar; queda la otra.
		await page.goto(URL, { waitUntil: 'networkidle' });
		await own.getByRole('button', { name: 'Sacar la pregunta 1' }).click();
		await own.getByRole('button', { name: 'Guardar preguntas' }).click();
		const dialog = page.getByRole('dialog', { name: '¿Borrar 1 pregunta guardada?' });
		await dialog.getByRole('button', { name: 'Guardar y borrar' }).click();
		await expect(own.getByText(/^Preguntas guardadas\. Las que sacaste/)).toBeVisible();
		await page.reload({ waitUntil: 'networkidle' });
		await expect(labels()).toHaveCount(1);
		await expect(labels().first()).toHaveValue(first);
	} finally {
		// Sin preguntas propias, como lo esperan las demás pruebas de este evento.
		const res = await page.request.post(`${URL}?/saveFields`, {
			form: { questions: '[]' },
			headers: { origin: ORIGIN, 'x-sveltekit-action': 'true' }
		});
		expect(res.ok()).toBe(true);
	}
});
