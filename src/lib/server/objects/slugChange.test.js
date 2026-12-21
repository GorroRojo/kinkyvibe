// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '../db/testing.js';
import { saveObject } from './save.js';
import {
	BLOCKED_EVENT,
	BLOCKED_LEGACY,
	BLOCKED_TIPS,
	EVENT_SLUG_TABLES,
	changeObjectSlug,
	redirectPath,
	slugChangeBlock
} from './slugChange.js';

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

const ctx = { actor: 'admin-inventade', now: Date.parse('2026-12-01T12:00:00Z') };
const HASH = 'a'.repeat(64);

/** @param {string} slug */
const newMaterial = (slug) =>
	saveObject(t.db, { type: 'material', title: 'Guía inventada', slug }, ctx);
/** Aprueba un perfil (así se muestra). @param {number} id */
const approve = (id) =>
	t.db
		.prepare(
			'INSERT INTO profile_approvals (profile_id, approved_at, approved_by) VALUES (?1, 1, ?2)'
		)
		.bind(id, 'admin-inventade')
		.run();

/** @param {string} slug */
const newEvent = (slug) =>
	saveObject(
		t.db,
		{ type: 'evento', title: 'Fiesta inventada', slug, data: { start: '2027-01-02T20:00-03:00' } },
		ctx
	);

/**
 * @param {() => Promise<unknown>} fn
 * @returns {Promise<any>}
 */
async function caught(fn) {
	try {
		await fn();
	} catch (error) {
		return error;
	}
	throw new Error('se esperaba un error');
}

describe('changeObjectSlug', () => {
	it('cambia la dirección y la vieja lleva a la nueva (301 en la página pública)', async () => {
		const m = await newMaterial('guia-vieja');
		const r = await changeObjectSlug(t.db, {
			type: 'material',
			id: m.id,
			newSlug: 'guia-nueva',
			actor: 'admin-inventade'
		});
		expect(r).toEqual({ slug: 'guia-nueva', path: '/material/guia-nueva', changed: true });
		const row = await t.db
			.prepare('SELECT slug, version FROM objects WHERE id = ?1')
			.bind(m.id)
			.first();
		expect(row).toEqual({ slug: 'guia-nueva', version: 2 });
		expect(await redirectPath(t.db, 'material', 'guia-vieja')).toBe('/material/guia-nueva');
		// Otro tipo, o una dirección que nunca existió: nada.
		expect(await redirectPath(t.db, 'evento', 'guia-vieja')).toBeNull();
		expect(await redirectPath(t.db, 'material', 'otra')).toBeNull();
		// Queda en el historial.
		const rev = await t.db
			.prepare('SELECT slug FROM object_revisions WHERE object_id = ?1 AND version = 2')
			.bind(m.id)
			.first();
		expect(rev).toEqual({ slug: 'guia-nueva' });
	});

	it('la dirección vieja de algo oculto (o de un perfil sin aprobar) no dice la nueva', async () => {
		const p = await saveObject(
			t.db,
			{ type: 'perfil', title: 'Uno', slug: 'nombre-viejo', data: { kind: 'persona' } },
			ctx
		);
		await changeObjectSlug(t.db, {
			type: 'perfil',
			id: p.id,
			actor: 'admin-inventade',
			newSlug: 'alias'
		});
		const from = (/** @type {any} */ viewer) =>
			redirectPath(t.db, 'perfil', 'nombre-viejo', viewer);
		expect(await from(undefined)).toBeNull();
		await approve(p.id);
		expect(await from(undefined)).toBe('/amigues/alias');
		const see = (/** @type {string} */ v) =>
			t.db
				.prepare('UPDATE objects SET visibility = ?2, version = version + 1 WHERE id = ?1')
				.bind(p.id, v)
				.run();
		await see('members');
		expect(await from(undefined)).toBeNull();
		expect(await from({ role: 'member', id: 'cuenta-1' })).toBe('/amigues/alias');
		await see('hidden');
		expect(await from({ role: 'member', id: 'cuenta-1' })).toBeNull();
	});

	it('dos cambios seguidos: las dos viejas llevan a la de hoy, y volver a una vieja la libera', async () => {
		const m = await newMaterial('uno');
		const base = { type: 'material', id: m.id, actor: 'admin-inventade' };
		await changeObjectSlug(t.db, { ...base, newSlug: 'dos' });
		await changeObjectSlug(t.db, { ...base, newSlug: 'tres' });
		expect(await redirectPath(t.db, 'material', 'uno')).toBe('/material/tres');
		expect(await redirectPath(t.db, 'material', 'dos')).toBe('/material/tres');
		await changeObjectSlug(t.db, { ...base, newSlug: 'uno' });
		const olds = await t.db.prepare('SELECT old_slug FROM slug_redirects ORDER BY old_slug').all();
		expect(olds.results.map((r) => r.old_slug)).toEqual(['dos', 'tres']);
		expect(await redirectPath(t.db, 'material', 'tres')).toBe('/material/uno');
	});

	it('la misma dirección no cambia nada; una inválida o usada da error', async () => {
		const m = await newMaterial('una');
		await newMaterial('otra');
		const base = { type: 'material', id: m.id, actor: 'admin-inventade' };
		expect((await changeObjectSlug(t.db, { ...base, newSlug: 'una' })).changed).toBe(false);
		expect(
			(await caught(() => changeObjectSlug(t.db, { ...base, newSlug: 'Con Tilde' }))).code
		).toBe('invalid');
		expect((await caught(() => changeObjectSlug(t.db, { ...base, newSlug: 'otra' }))).code).toBe(
			'slug_taken'
		);
		const n = await t.db.prepare('SELECT count(*) AS n FROM slug_redirects').first();
		expect(n).toEqual({ n: 0 });
	});

	it('no usa la dirección vieja de algo importado de un .md (la taparía)', async () => {
		const imported = await newMaterial('importado');
		await t.db
			.prepare("INSERT INTO content_sources VALUES (?1, 'material', 'nombre-del-md', ?2, 1, 0, 0)")
			.bind(imported.id, HASH)
			.run();
		const m = await newMaterial('nuevo');
		const e = await caught(() =>
			changeObjectSlug(t.db, {
				type: 'material',
				id: m.id,
				newSlug: 'nombre-del-md',
				actor: 'admin-inventade'
			})
		);
		expect(e.code).toBe('slug_taken');
	});
});

describe('slugChangeBlock', () => {
	it('lo importado de un .md no se cambia todavía', async () => {
		const m = await newMaterial('del-md');
		await t.db
			.prepare("INSERT INTO content_sources VALUES (?1, 'material', 'del-md', ?2, 1, 0, 0)")
			.bind(m.id, HASH)
			.run();
		expect(await slugChangeBlock(t.db, { ...m, type: 'material' })).toBe(BLOCKED_LEGACY);
		const e = await caught(() =>
			changeObjectSlug(t.db, { type: 'material', id: m.id, newSlug: 'otra', actor: 'x' })
		);
		expect(e.code).toBe('slug_locked');
		expect(e.message).toBe(BLOCKED_LEGACY);
	});

	it('un evento sin nada de entradas se cambia; con configuración de entradas, no', async () => {
		const ev = await newEvent('fiesta-inventada');
		expect(await slugChangeBlock(t.db, ev)).toBeNull();
		await t.db
			.prepare('INSERT INTO event_ticket_settings (event_slug) VALUES (?1)')
			.bind('fiesta-inventada')
			.run();
		expect(await slugChangeBlock(t.db, ev)).toBe(BLOCKED_EVENT);
		const e = await caught(() =>
			changeObjectSlug(t.db, { type: 'evento', id: ev.id, newSlug: 'otra-fiesta', actor: 'x' })
		);
		expect(e.code).toBe('slug_locked');
		const row = await t.db.prepare('SELECT slug FROM objects WHERE id = ?1').bind(ev.id).first();
		expect(row).toEqual({ slug: 'fiesta-inventada' });
	});

	it('un evento que es parte de un taller no se cambia', async () => {
		const taller = await newEvent('taller-inventado');
		const parte = await newEvent('taller-inventado-parte-2');
		await t.db
			.prepare(
				"INSERT INTO edges (from_id, kind, to_id, position, created_at, created_by) VALUES (?1, 'parte', ?2, 0, 0, 'x')"
			)
			.bind(taller.id, parte.id)
			.run();
		expect(await slugChangeBlock(t.db, parte)).toBe(BLOCKED_EVENT);
		expect(await slugChangeBlock(t.db, taller)).toBe(BLOCKED_EVENT);
	});

	it('cada tabla de la lista existe y tiene esa columna', async () => {
		for (const [table, column] of EVENT_SLUG_TABLES) {
			await t.db.prepare(`SELECT ${column} FROM ${table} LIMIT 0`).all();
		}
	});

	it('ninguna tabla nombra un evento por su dirección sin estar en la lista', async () => {
		const tables = await t.db
			.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL")
			.all();
		const listed = new Set(EVENT_SLUG_TABLES.map(([table, column]) => `${table}.${column}`));
		// Las que guardan direcciones pero no son de un evento con entradas (o son el historial).
		const known = new Set([
			'objects.slug',
			'object_revisions.slug',
			'panel_deletions.slug',
			'content_sources.legacy_slug',
			'profile_sources.legacy_slug',
			'forms.slug',
			'tips.post_slug',
			'slug_redirects.old_slug'
		]);
		const missing = [];
		for (const { name, sql } of /** @type {{ name: string, sql: string }[]} */ (tables.results)) {
			for (const [, column] of String(sql).matchAll(/[\s(,]["`]?(\w*slug\w*)["`]?\s+TEXT/gi)) {
				const key = `${name}.${column}`;
				if (!listed.has(key) && !known.has(key)) missing.push(key);
			}
		}
		expect(missing).toEqual([]);
	});
});

describe('url-cambiar: más casos del aviso y de la redirección', () => {
	it('un evento con una venta no se cambia', async () => {
		const ev = await newEvent('fiesta-con-venta');
		await t.db
			.prepare(
				`INSERT INTO orders (id, event_slug, ticket_type, quantity, unit_price, subtotal, total,
					buyer_name, buyer_email, status, created_at, updated_at, expires_at)
				VALUES ('00000000-0000-4000-9000-000000000001', ?1, 'general', 1, 10000, 10000, 10000,
					'Persona Inventada', 'persona@example.com', 'approved', 0, 0, 0)`
			)
			.bind('fiesta-con-venta')
			.run();
		expect(await slugChangeBlock(t.db, ev)).toBe(BLOCKED_EVENT);
		const e = await caught(() =>
			changeObjectSlug(t.db, { type: 'evento', id: ev.id, newSlug: 'otra-fiesta', actor: 'x' })
		);
		expect(e.code).toBe('slug_locked');
		expect(e.status).toBe(409);
		expect(await redirectPath(t.db, 'evento', 'fiesta-con-venta')).toBeNull();
	});

	it('un material o un evento con propinas no se cambia', async () => {
		const m = await newMaterial('guia-con-propinas');
		const ev = await newEvent('fiesta-con-propinas');
		/** @param {string} category @param {string} slug */
		const tip = (category, slug) =>
			t.db
				.prepare(
					`INSERT INTO tips (id, amount, status, post_category, post_slug, created_at, updated_at,
						destination, source, provider)
					VALUES (?1, 1000, 'approved', ?2, ?3, 0, 0, 'fondo', 'post', 'mp')`
				)
				.bind(crypto.randomUUID(), category, slug)
				.run();
		// Una propina desde otra página con la misma dirección no cuenta.
		await tip('calendario', 'guia-con-propinas');
		expect(await slugChangeBlock(t.db, m)).toBeNull();
		await tip('material', 'guia-con-propinas');
		await tip('calendario', 'fiesta-con-propinas');
		expect(await slugChangeBlock(t.db, m)).toBe(BLOCKED_TIPS);
		expect(await slugChangeBlock(t.db, ev)).toBe(BLOCKED_TIPS);
	});

	it('un evento y un perfil: la vieja lleva a la nueva; borrado, ya no', async () => {
		const ev = await newEvent('fiesta-vieja');
		await changeObjectSlug(t.db, {
			type: 'evento',
			id: ev.id,
			newSlug: 'fiesta-nueva',
			actor: 'x'
		});
		expect(await redirectPath(t.db, 'evento', 'fiesta-vieja')).toBe('/calendario/fiesta-nueva');

		const p = await saveObject(
			t.db,
			{ type: 'perfil', title: 'Café Inventado', slug: 'cafe-viejo', data: { kind: 'lugar' } },
			ctx
		);
		await changeObjectSlug(t.db, { type: 'perfil', id: p.id, newSlug: 'cafe-nuevo', actor: 'x' });
		await approve(p.id);
		expect(await redirectPath(t.db, 'perfil', 'cafe-viejo')).toBe('/amigues/cafe-nuevo');

		await t.db
			.prepare('UPDATE objects SET deleted_at = 1, version = version + 1 WHERE id = ?1')
			.bind(p.id)
			.run();
		expect(await redirectPath(t.db, 'perfil', 'cafe-viejo')).toBeNull();
	});

	it('sin la tabla (migración sin aplicar) la página sigue con su 404', async () => {
		const broken = /** @type {any} */ ({
			prepare: () => {
				throw new Error('no such table: slug_redirects');
			}
		});
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(await redirectPath(broken, 'material', 'algo')).toBeNull();
		spy.mockRestore();
	});
});
