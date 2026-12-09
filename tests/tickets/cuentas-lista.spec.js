/**
 * Comunidad › Cuentas: la lista ordenada por el servidor (tocar un encabezado va a `?orden=`, y
 * otra vez da vuelta el orden), la búsqueda por parte del mail (`?q=`, que conserva el orden) con
 * «Ver todas», y la fila que lleva a la ficha. Las cuentas son filas inventadas que la prueba
 * agrega a la base local (como si hubieran entrado con el código del mail).
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

/**
 * Agrega cuentas a la base local que usa `npm run dev:tickets` (mismo `--local` de wrangler).
 * @param {{ email: string, createdAt: number, profiles?: boolean }[]} rows
 */
function addAccounts(rows) {
	const values = rows
		.map(
			(r) =>
				`('${randomUUID()}', '${r.email}', ${r.createdAt}, ${r.createdAt}, ${r.createdAt}, ${r.profiles ? 1 : 0})`
		)
		.join(', ');
	execFileSync(
		'npx',
		[
			'wrangler',
			'd1',
			'execute',
			'kinkyvibe',
			'--local',
			'--command',
			`INSERT INTO accounts (id, email, email_verified_at, created_at, updated_at, can_have_profiles) VALUES ${values}`
		],
		{ stdio: 'pipe' }
	);
}

test('Cuentas: ordenar por mail y por fecha, buscar y abrir la ficha', async ({ page }) => {
	const id = Math.random().toString(36).slice(2, 8);
	const day = 24 * 60 * 60 * 1000;
	const now = Date.now();
	// La más nueva es «b», la más vieja «c»: el orden por fecha no es el alfabético.
	const mails = {
		a: `e2e-cuentas-${id}-a@example.com`,
		b: `e2e-cuentas-${id}-b@example.com`,
		c: `e2e-cuentas-${id}-c@example.com`
	};
	addAccounts([
		{ email: mails.a, createdAt: now - 2 * day, profiles: true },
		{ email: mails.b, createdAt: now - day },
		{ email: mails.c, createdAt: now - 3 * day }
	]);

	await page.goto(`/admin/comunidad/cuentas?q=${id}`, { waitUntil: 'networkidle' });
	const rows = page.locator('tbody tr');
	const order = () => rows.locator('a.name').allInnerTexts();
	await expect(page.getByText(`3 cuentas con «${id}»`)).toBeVisible();
	// De siempre: las más nuevas primero (y la URL sin `orden`).
	expect(await order()).toEqual([mails.b, mails.a, mails.c]);

	// «Cuenta»: por mail, A → Z; otra vez, Z → A. La búsqueda sigue.
	const byMail = page.getByRole('columnheader', { name: /^Cuenta/ }).getByRole('button');
	await byMail.click();
	await expect(page).toHaveURL(/[?&]orden=mail-asc/);
	await expect(page).toHaveURL(new RegExp(`[?&]q=${id}`));
	await expect.poll(order).toEqual([mails.a, mails.b, mails.c]);
	await byMail.click();
	await expect(page).toHaveURL(/[?&]orden=mail-desc/);
	await expect.poll(order).toEqual([mails.c, mails.b, mails.a]);
	await expect(page.getByRole('columnheader', { name: /^Cuenta/ })).toHaveAttribute(
		'aria-sort',
		'descending'
	);

	// «Creada»: primero las más viejas; otra vez, el orden de siempre (la URL queda sin `orden`).
	const byDate = page.getByRole('columnheader', { name: /^Creada/ }).getByRole('button');
	await byDate.click();
	await expect(page).toHaveURL(/[?&]orden=creada-asc/);
	await expect.poll(order).toEqual([mails.c, mails.a, mails.b]);
	await byDate.click();
	await expect(page).not.toHaveURL(/orden=/);
	await expect.poll(order).toEqual([mails.b, mails.a, mails.c]);
	await byMail.click();
	await byMail.click();
	await expect(page).toHaveURL(/[?&]orden=mail-desc/);

	// Buscar conserva el orden; «Ver todas» saca la búsqueda y deja el orden.
	const search = page.getByRole('searchbox', { name: 'Buscar por mail' });
	await search.fill(`${id}-b@`);
	await page.getByRole('button', { name: 'Buscar', exact: true }).click();
	await expect(page).toHaveURL(/[?&]orden=mail-desc/);
	await expect(page.getByText(`1 cuenta con «${id}-b@»`)).toBeVisible();
	expect(await order()).toEqual([mails.b]);
	await page.getByRole('link', { name: 'Ver todas' }).click();
	await expect(page).toHaveURL(/\/admin\/comunidad\/cuentas\?orden=mail-desc$/);
	await expect(search).toHaveValue('');

	// Sin resultados.
	await search.fill(`nadie-${id}`);
	await page.getByRole('button', { name: 'Buscar', exact: true }).click();
	await expect(page.getByText('No hay cuentas con ese mail')).toBeVisible();

	// La fila lleva a la ficha («a» puede tener perfiles).
	await page.goto(`/admin/comunidad/cuentas?q=${id}-a@`, { waitUntil: 'networkidle' });
	await expect(rows.first()).toContainText('sí');
	await rows.first().getByRole('link', { name: mails.a }).click();
	await expect(page).toHaveURL(/\/admin\/comunidad\/cuentas\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('main')).toContainText(mails.a);
});
