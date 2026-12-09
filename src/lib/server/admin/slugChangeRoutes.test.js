// @vitest-environment node
/**
 * «Dirección de la página» del panel (url-cambiar): el formulario se muestra o avisa por qué no, y
 * la acción `?/direccion` vuelve a mirar el aviso antes de guardar. D1 de miniflare; datos
 * inventados.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({ env: {} }));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { ADMINS } from '$lib/server/auth.js';
import { saveObject } from '$lib/server/objects/save.js';
import { BLOCKED_EVENT } from '$lib/server/objects/slugChange.js';
import { slugChangeAction, slugChangeState } from './slugChangeRoutes.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});
beforeEach(async () => {
	await resetDB(t.db);
});

const admin = { user: { id: ADMINS[0].id, login: ADMINS[0].login }, user_token: 'prueba' };
const platform = () => /** @type {any} */ ({ env: { DB: t.db } });
const action = slugChangeAction('evento', (slug) => `/admin/eventos/${slug}/editar`);

/**
 * @param {string} slug la dirección de la página del panel
 * @param {string} newSlug
 * @param {any} [locals]
 */
async function post(slug, newSlug, locals = admin) {
	const body = new FormData();
	body.set('slug', newSlug);
	const url = new URL(`http://localhost/admin/eventos/${slug}/editar?/direccion`);
	try {
		return await action(
			/** @type {any} */ ({
				locals,
				url,
				platform: platform(),
				params: { slug },
				request: new Request(url, { method: 'POST', body })
			})
		);
	} catch (e) {
		return /** @type {any} */ (e);
	}
}

/** @param {string} slug */
const newEvent = (slug) =>
	saveObject(
		t.db,
		{ type: 'evento', title: 'Fiesta inventada', slug, data: { start: '2027-01-02T20:00-03:00' } },
		{ actor: 'admin-inventade' }
	);

describe('url-cambiar en el panel', () => {
	it('cambia, deja la línea en la actividad y vuelve al editor en la dirección nueva', async () => {
		await newEvent('fiesta-vieja');
		expect(await slugChangeState(platform(), 'evento', 'fiesta-vieja')).toEqual({
			slug: 'fiesta-vieja',
			base: '/calendario/',
			blocked: null
		});
		const r = await post('fiesta-vieja', 'fiesta-nueva');
		expect(r).toMatchObject({
			status: 303,
			location: '/admin/eventos/fiesta-nueva/editar?direccion=cambiada'
		});
		const log = await t.db
			.prepare("SELECT summary FROM admin_audit WHERE action = 'object.slug_change'")
			.all();
		expect(log.results).toEqual([
			{ summary: 'Cambió la dirección de /calendario/fiesta-vieja a /calendario/fiesta-nueva' }
		]);
	});

	it('con entradas configuradas muestra el aviso, y la acción tampoco cambia nada', async () => {
		await newEvent('fiesta-con-entradas');
		await t.db
			.prepare('INSERT INTO event_ticket_settings (event_slug) VALUES (?1)')
			.bind('fiesta-con-entradas')
			.run();
		const state = await slugChangeState(platform(), 'evento', 'fiesta-con-entradas');
		expect(state?.blocked).toBe(BLOCKED_EVENT);
		const r = await post('fiesta-con-entradas', 'otra-fiesta');
		expect(r).toMatchObject({ status: 409, data: { direccion: { message: BLOCKED_EVENT } } });
		const row = await t.db
			.prepare("SELECT count(*) AS n FROM objects WHERE slug = 'fiesta-con-entradas'")
			.first();
		expect(row).toEqual({ n: 1 });
	});

	it('la misma dirección avisa; una inválida da el error del campo; sin admin, 403', async () => {
		await newEvent('fiesta');
		expect(await post('fiesta', 'fiesta')).toEqual({
			direccion: { message: 'Es la misma dirección.' }
		});
		expect(await post('fiesta', 'Con Tilde')).toMatchObject({
			status: 400,
			data: {
				direccion: {
					message:
						'La dirección solo puede tener letras minúsculas sin tildes, números y guiones (máximo 100).',
					value: 'Con Tilde'
				}
			}
		});
		const notAdmin = { user: { id: 1, login: 'persona-de-prueba' }, user_token: 'prueba' };
		expect(await post('fiesta', 'otra', notAdmin)).toMatchObject({ status: 403 });
		expect(await post('no-existe', 'otra')).toMatchObject({ status: 404 });
	});
});
