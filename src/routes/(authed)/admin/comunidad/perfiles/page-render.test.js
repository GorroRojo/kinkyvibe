/**
 * Comunidad › Perfiles (/admin/comunidad/perfiles). El link a "Clasificar" (la revisión de los
 * perfiles que vinieron de las fichas; antes "Importar y clasificar", decisión 0032) tiene que
 * estar con base y sin base, igual que "Nuevo perfil". El interruptor «perfiles_publicos» quedó
 * prendido para siempre: los casos «apagado» (la pista «antes de prender» con base y la pestaña
 * «Fichas .md») se fueron con él.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import Page from './+page.svelte';

const IMPORT_LINK = /<a[^>]*href="\/admin\/comunidad\/perfiles\/importar"[^>]*>Clasificar<\/a>/;
const FICHAS_TAB =
	/<a[^>]*href="\/admin\/comunidad\/perfiles\?vista=fichas"[^>]*>(?:<!--[^>]*-->)*Fichas \.md/;
const HINT = /prender «perfiles_publicos»/;

/** Lo que devuelve el load con la base. */
const dbData = () => ({
	editor: 'db',
	dbAvailable: true,
	filters: { q: '', kind: '', origin: '', state: '', view: '' },
	profiles: [],
	counts: { total: 0, toReview: 0, toApprove: 0, hidden: 0, deleted: 0 },
	claims: []
});

describe('/admin/comunidad/perfiles (Perfiles)', () => {
	// «Solo base»: sin base ya no está la lista de las fichas .md; la página avisa que no hay base.
	it('sin base: el aviso y el link para clasificar', () => {
		const { body } = render(Page, {
			props: { data: { ...dbData(), dbAvailable: false }, form: null }
		});
		expect(body).toContain('No hay base de datos disponible.');
		expect(body).toMatch(IMPORT_LINK);
		expect(body).not.toMatch(HINT);
		expect(body).not.toMatch(FICHAS_TAB);
		expect(body).toContain('href="/admin/comunidad/perfiles/nuevo"');
		expect(body).toContain('Perfiles');
	});

	it('con base: la lista de la base, el link para clasificar, sin «Fichas .md» ni la pista', () => {
		const { body } = render(Page, { props: { data: dbData(), form: null } });
		expect(body).toMatch(/<h1[^>]*>\s*Perfiles\s*<\/h1>/);
		expect(body).toMatch(IMPORT_LINK);
		expect(body).toContain('href="/admin/comunidad/perfiles/nuevo"');
		expect(body).not.toMatch(HINT);
		expect(body).not.toMatch(FICHAS_TAB);
		expect(body).toContain('href="/admin/comunidad/perfiles?estado=para-aprobar"');
		expect(body).toContain('href="/admin/comunidad/perfiles?vista=pedidos"');
		expect(body).toContain('name="origen"');
		expect(body).toContain('name="estado"');
		expect(body).toContain('name="tipo"');
		expect(body).toContain('href="/admin/comunidad/perfiles/invitar"');
	});

	it('«Invitar a manejarlo»: con el mail del perfil ya puesto y la pendiente a la vista; no en una persona que ya tiene cuenta', () => {
		/** @param {number} id @param {string} title @param {object} [more] */
		const row = (id, title, more = {}) => ({
			id,
			title,
			slug: `perfil-${id}`,
			kind: 'persona',
			visibility: 'public',
			createdAt: 1,
			deletedAt: null,
			managers: [],
			email: '',
			...more
		});
		const data = {
			...dbData(),
			profiles: [
				row(1, 'Con Mail Inventado', { email: 'con-mail@example.com' }),
				row(2, 'Con Dueñe Inventade', {
					managers: [{ accountId: 'a', email: 'x@example.com', role: 'owner', deleted: false }]
				})
			],
			invitesUntil: { 1: Date.parse('2026-12-29T15:00:00Z') }
		};
		const { body } = render(Page, {
			props: { data, form: { invite: { ok: true, message: 'Listo: mandada.' } } }
		});
		expect(body.match(/Invitar a manejarlo<\/summary>/g)).toHaveLength(1);
		expect(body).toContain('value="con-mail@example.com"');
		expect(body).toContain('action="?/invitar"');
		expect(body).toMatch(/Invitación a manejarlo pendiente: vence el/);
		expect(body).toContain('Listo: mandada.');
	});
});

describe('/admin/comunidad/perfiles/invitar (Invitar en tanda)', () => {
	it('cada perfil con su mail, marcado salvo el de mail no válido, y «Mandar» con la cuenta', async () => {
		const { default: Batch } = await import('./invitar/+page.svelte');
		const candidates = [
			{ id: 1, title: 'A Inventade', kind: 'persona', email: 'a@example.com', valid: true },
			{ id: 2, title: 'B Inventade', kind: 'proyecto', email: 'roto', valid: false }
		];
		const { body } = render(Batch, { props: { data: { candidates }, form: null } });
		expect(body).toContain('a@example.com');
		expect(body).toContain('mail no válido');
		expect(body).toMatch(/<input[^>]*value="1"[^>]*checked/);
		expect(body).toMatch(/<input[^>]*value="2"[^>]*disabled/);
		expect(body).toMatch(/Mandar \(1\)/);
		const empty = render(Batch, { props: { data: { candidates: [] }, form: null } }).body;
		expect(empty).toContain('No hay perfiles para invitar');
	});
});
