/**
 * Ventas › Tienda › Archivos: los links de Drive de cada producto digital de la tienda, que salen
 * por mail cuando se paga una orden (docs/tienda.md «Archivos digitales», decisión 0068). Solo
 * admins (el `load` y cada action llaman a `requireAdmin`). Busca en el espejo; no cambia nada en
 * la tienda.
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { getDB, isMissingTableError, logDBError } from '$lib/server/db';
import { isFlagOn } from '$lib/server/flags.js';
import { tiendaApi, tiendaConfig } from '$lib/server/tienda/config.js';
import { LIMITS, driveUrl } from '$lib/server/tienda/archivos.js';

const MISSING = 'Falta aplicar la migración 0093 (archivos de la tienda).';

/** @param {unknown} v */
function intId(v) {
	const n = Number(v);
	return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** @param {unknown} v */
function localized(v) {
	if (typeof v === 'string') return v;
	if (v && typeof v === 'object') {
		const first = Object.values(v).find((x) => typeof x === 'string' && x);
		return typeof first === 'string' ? first : '';
	}
	return '';
}

/**
 * Las variantes de un producto, para elegir a cuál va un link (un pedido a la API; si falla, solo
 * «todas»).
 *
 * @param {number} id
 * @param {typeof fetch} fetchFn
 * @returns {Promise<{ id: number, name: string }[]>}
 */
async function variantsOf(id, fetchFn) {
	const config = tiendaConfig();
	if (!config) return [];
	try {
		const product = await tiendaApi(config, fetchFn).getProduct(id);
		const variants = Array.isArray(product?.variants) ? product.variants : [];
		if (variants.length < 2) return [];
		return variants
			.filter((v) => intId(v.id))
			.map((v, i) => ({
				id: Number(v.id),
				name:
					(Array.isArray(v.values) ? v.values.map(localized).filter(Boolean).join(' · ') : '') ||
					`Variante ${i + 1}`
			}));
	} catch (error) {
		console.error(
			'[tienda] archivos: no se pudieron leer las variantes',
			/** @type {Error} */ (error)?.name
		);
		return [];
	}
}

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, url, platform, fetch, setHeaders }) {
	requireAdmin(locals, url);
	setHeaders({ 'cache-control': 'private, no-store' });
	const db = getDB(platform);
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const selectedId = intId(url.searchParams.get('producto'));
	const base = {
		enabled: await isFlagOn(db, 'tienda_archivos'),
		dbAvailable: Boolean(db),
		missingTable: false,
		q,
		products: /** @type {{ id: number, name: string, url: string, published: number,
			requires_shipping: number | null, files: number }[]} */ ([]),
		selected: /** @type {null | { id: number, name: string, url: string,
			requires_shipping: number | null, note: string, physical: boolean,
			files: { id: number, variant_id: number | null, label: string, url: string }[],
			variants: { id: number, name: string }[] }} */ (null),
		limits: LIMITS
	};
	if (!db) return base;
	try {
		const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const { results } = await db
			.prepare(
				`SELECT p.id, p.name, p.url, p.published, p.requires_shipping,
					(SELECT COUNT(*) FROM tienda_archivos a WHERE a.product_id = p.id) AS files
				FROM tienda_productos p
				WHERE ${q ? "p.name LIKE ?1 ESCAPE '\\'" : 'p.requires_shipping = 0 OR EXISTS (SELECT 1 FROM tienda_archivos a WHERE a.product_id = p.id)'}
				ORDER BY files > 0 DESC, p.requires_shipping = 0 DESC, p.name COLLATE NOCASE
				LIMIT 100`
			)
			.bind(...(q ? [like] : []))
			.all();
		base.products = /** @type {any} */ (results);
		if (selectedId) {
			const [product, files, settings] = await db.batch([
				db
					.prepare('SELECT id, name, url, requires_shipping FROM tienda_productos WHERE id = ?1')
					.bind(selectedId),
				db
					.prepare(
						'SELECT id, variant_id, label, url FROM tienda_archivos WHERE product_id = ?1 ORDER BY position, id'
					)
					.bind(selectedId),
				db
					.prepare('SELECT note, physical FROM tienda_archivos_productos WHERE product_id = ?1')
					.bind(selectedId)
			]);
			const p = /** @type {any} */ (product.results[0]);
			const s = /** @type {any} */ (settings.results[0]);
			if (p) {
				base.selected = {
					id: Number(p.id),
					name: String(p.name),
					url: String(p.url),
					requires_shipping: p.requires_shipping === null ? null : Number(p.requires_shipping),
					note: String(s?.note ?? ''),
					physical: Number(s?.physical) === 1,
					files: /** @type {any} */ (files.results),
					variants: await variantsOf(selectedId, fetch)
				};
			}
		}
		return base;
	} catch (error) {
		if (isMissingTableError(error) || /no such column/i.test(String(error))) {
			return { ...base, missingTable: true };
		}
		logDBError('tienda: archivos', error);
		return base;
	}
}

/**
 * Corre un cambio y traduce la tabla faltante.
 * @param {() => Promise<{ message: string } | import('@sveltejs/kit').ActionFailure<any>>} run
 */
async function guarded(run) {
	try {
		return await run();
	} catch (error) {
		if (isMissingTableError(error)) return fail(503, { ok: false, message: MISSING });
		logDBError('tienda: archivos (cambio)', error);
		return fail(500, { ok: false, message: 'No se pudo guardar. Probá de nuevo.' });
	}
}

/** @type {import('./$types').Actions} */
export const actions = {
	agregar: async ({ locals, url, platform, request }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { ok: false, message: 'No hay base de datos disponible.' });
		const form = await request.formData();
		const productId = intId(form.get('product_id'));
		const variantRaw = String(form.get('variant_id') ?? '');
		const variantId = variantRaw ? intId(variantRaw) : null;
		const label = String(form.get('label') ?? '')
			.trim()
			.slice(0, LIMITS.label);
		const link = driveUrl(form.get('url'));
		if (!productId || (variantRaw && !variantId)) {
			return fail(400, { ok: false, message: 'Elegí un producto.' });
		}
		if (!link) {
			return fail(400, {
				ok: false,
				message:
					'El link tiene que ser de Google Drive (https://drive.google.com/… o docs.google.com).'
			});
		}
		return guarded(async () => {
			const now = Date.now();
			const count = await db
				.prepare(
					'SELECT COUNT(*) AS n, COALESCE(MAX(position), 0) AS last FROM tienda_archivos WHERE product_id = ?1'
				)
				.bind(productId)
				.first();
			if (Number(count?.n) >= LIMITS.perProduct) {
				return fail(400, {
					ok: false,
					message: `Cada producto puede tener hasta ${LIMITS.perProduct} links.`
				});
			}
			await db
				.prepare(
					`INSERT INTO tienda_archivos (product_id, variant_id, label, url, position, created_at, updated_at)
					VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)`
				)
				.bind(productId, variantId, label, link, Number(count?.last) + 1, now)
				.run();
			await logAdminAction(db, locals, {
				action: 'tienda.archivo.agregar',
				targetType: 'tienda',
				targetId: String(productId),
				summary: `Sumó un link de Drive al producto ${productId} de la tienda`
			});
			return { ok: true, message: 'Listo: se sumó el link.' };
		});
	},

	borrar: async ({ locals, url, platform, request }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { ok: false, message: 'No hay base de datos disponible.' });
		const id = intId((await request.formData()).get('id'));
		if (!id) return fail(400, { ok: false, message: 'Falta el link.' });
		return guarded(async () => {
			const row = await db
				.prepare('DELETE FROM tienda_archivos WHERE id = ?1 RETURNING product_id')
				.bind(id)
				.first();
			if (row) {
				await logAdminAction(db, locals, {
					action: 'tienda.archivo.borrar',
					targetType: 'tienda',
					targetId: String(row.product_id),
					summary: `Sacó un link de Drive del producto ${row.product_id} de la tienda`
				});
			}
			return { ok: true, message: 'Listo: se sacó el link.' };
		});
	},

	mover: async ({ locals, url, platform, request }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { ok: false, message: 'No hay base de datos disponible.' });
		const form = await request.formData();
		const id = intId(form.get('id'));
		const up = form.get('dir') === 'up';
		if (!id) return fail(400, { ok: false, message: 'Falta el link.' });
		return guarded(async () => {
			const row = await db
				.prepare('SELECT product_id FROM tienda_archivos WHERE id = ?1')
				.bind(id)
				.first();
			if (!row) return { ok: true, message: 'Ese link ya no está.' };
			const { results } = await db
				.prepare('SELECT id FROM tienda_archivos WHERE product_id = ?1 ORDER BY position, id')
				.bind(row.product_id)
				.all();
			const ids = results.map((r) => Number(r.id));
			const at = ids.indexOf(id);
			const to = up ? at - 1 : at + 1;
			if (at < 0 || to < 0 || to >= ids.length) return { ok: true, message: 'Listo.' };
			[ids[at], ids[to]] = [ids[to], ids[at]];
			const now = Date.now();
			await db.batch(
				ids.map((fileId, i) =>
					db
						.prepare('UPDATE tienda_archivos SET position = ?2, updated_at = ?3 WHERE id = ?1')
						.bind(fileId, i + 1, now)
				)
			);
			return { ok: true, message: 'Listo: se cambió el orden.' };
		});
	},

	nota: async ({ locals, url, platform, request }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { ok: false, message: 'No hay base de datos disponible.' });
		const form = await request.formData();
		const productId = intId(form.get('product_id'));
		if (!productId) return fail(400, { ok: false, message: 'Elegí un producto.' });
		const note = String(form.get('note') ?? '')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, LIMITS.note);
		const physical = form.get('physical') === 'on' ? 1 : 0;
		return guarded(async () => {
			await db
				.prepare(
					`INSERT INTO tienda_archivos_productos (product_id, note, physical, updated_at)
					VALUES (?1, ?2, ?3, ?4)
					ON CONFLICT (product_id) DO UPDATE SET note = excluded.note,
						physical = excluded.physical, updated_at = excluded.updated_at`
				)
				.bind(productId, note, physical, Date.now())
				.run();
			await logAdminAction(db, locals, {
				action: 'tienda.archivo.nota',
				targetType: 'tienda',
				targetId: String(productId),
				summary: `Cambió la nota del mail del producto ${productId} de la tienda`
			});
			return { ok: true, message: 'Listo: se guardó.' };
		});
	}
};
