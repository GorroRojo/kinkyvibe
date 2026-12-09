/**
 * Ajustes › Interruptores: prender y apagar uno se guarda al tocarlo («Guardando…» → «Guardado ✓»),
 * queda al recargar con «Último cambio», y queda en Ajustes › Actividad; uno fijado por una
 * variable de entorno lo dice; y las pausas de emergencia se ven «andando». Usa «Lo que enlaza
 * acá» (ninguna otra prueba depende de él) y lo deja como estaba.
 */
import { expect, test } from '@playwright/test';

const URL = '/admin/ajustes/interruptores';
const ORIGIN = 'http://localhost:5371';
const LABEL = 'Lo que enlaza acá';

test('Interruptores: prender, apagar, «fijo» y las pausas', async ({ page }) => {
	await page.goto(URL, { waitUntil: 'networkidle' });
	const toggle = page.getByRole('switch', { name: LABEL });
	const initial = await toggle.isChecked();
	try {
		const card = page.locator('.card').filter({ has: toggle }).last();
		for (const on of [!initial, initial]) {
			await toggle.click();
			await expect(card.getByText('Guardado ✓')).toBeVisible();
			await expect(
				page.getByRole('status').filter({ hasText: on ? 'Prendido.' : 'Apagado.' })
			).toBeVisible();
			await expect(card).toContainText(on ? 'Prendido' : 'Apagado');
			await page.reload({ waitUntil: 'networkidle' });
			if (on) await expect(toggle).toBeChecked();
			else await expect(toggle).not.toBeChecked();
			await expect(card).toContainText(/Último cambio: .+ \(\S+\)/);
		}

		// Queda en el registro de actividad.
		await page.goto('/admin/ajustes/actividad', { waitUntil: 'networkidle' });
		await expect(page.getByText(`el interruptor «${LABEL}»`).first()).toBeVisible();
	} finally {
		// Si algo falló a mitad de camino, lo deja como estaba.
		await page.request.post(`${URL}?/toggle`, {
			form: { key: 'lo_que_enlaza', ...(initial ? { enabled: '1' } : {}) },
			headers: { origin: ORIGIN, 'x-sveltekit-action': 'true' }
		});
	}

	// La lista de espera la prende la variable de entorno de las pruebas: «fijo: prendido».
	await page.goto(URL, { waitUntil: 'networkidle' });
	const waitlist = page.getByRole('switch', { name: 'Lista de espera' });
	await expect(waitlist).toBeVisible();
	await expect(page.locator('.card').filter({ has: waitlist }).last()).toContainText(
		'fijo: prendido'
	);

	// Pausas de emergencia: solo se ven (sin interruptor), y sin las variables, «andando».
	const pauses = page.getByRole('region', { name: 'Pausas de emergencia' });
	await expect(pauses.getByText('andando')).toHaveCount(2);
	await expect(pauses.getByRole('switch')).toHaveCount(0);
});
