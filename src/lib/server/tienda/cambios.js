/**
 * Cambiar marcas en la tienda desde Ventas › Tienda («Unificar», «Renombrar» y «Deshacer»;
 * docs/tienda.md). Es lo único del sitio que escribe en la tienda, y solo la marca.
 *
 * - Cada producto: `PUT /products/{id}` con `{ brand }` (`updateProductBrand`, ./api.js), uno
 *   detrás del otro (el cliente espera y reintenta los 429), y después la marca nueva en el espejo
 *   (`setMirrorBrand`, ./sync.js).
 * - Cada cambio que la tienda aceptó queda en `tienda_marcas_cambios` (migración 0094), con la
 *   marca de antes, para poder deshacerlo. Los que fallan no se anotan: vuelven al panel con el
 *   motivo, para reintentarlos.
 * - «Deshacer» es otra tanda con `undo_of`: vuelve cada producto a la marca de antes, solo si
 *   todavía tiene la que le pusimos (si alguien la cambió después, no la pisa).
 *
 * Quién puede y desde dónde (solo admins, solo producción) lo controla la página.
 */
import { setMirrorBrand } from './sync.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./api.js').TiendaApi} TiendaApi */
/** @typedef {import('./marcas.js').BrandChange} BrandChange */

/** Cuántos productos cambia cada pedido del panel (el panel pide de a tandas y muestra el avance). */
export const CHUNK = 20;

/**
 * @typedef {{
 *   product_id: number,
 *   product_name: string,
 *   old_brand: string | null,
 *   new_brand: string | null
 * }} ChangeRow
 * @typedef {{ id: number, name: string, reason: string }} Failure
 */

/**
 * Lo que hay que hacer para deshacer una tanda: cada producto de `rows` que todavía no se
 * deshizo vuelve a su marca de antes, si en el espejo sigue con la que le pusimos. Los que
 * cambiaron después (o ya no están) van en `skipped`. Pura.
 *
 * @param {readonly ChangeRow[]} rows los cambios de la tanda
 * @param {ReadonlySet<number>} undone los productos de esa tanda que ya se deshicieron
 * @param {ReadonlyMap<number, string | null>} current la marca de cada producto en el espejo
 * @returns {{ changes: BrandChange[], skipped: Failure[] }}
 */
export function undoChanges(rows, undone, current) {
	/** @type {BrandChange[]} */
	const changes = [];
	/** @type {Failure[]} */
	const skipped = [];
	for (const r of rows) {
		if (undone.has(r.product_id) || !r.old_brand || !r.new_brand) continue;
		const name = r.product_name;
		if (!current.has(r.product_id)) {
			skipped.push({ id: r.product_id, name, reason: 'ya no está en la tienda' });
		} else if ((current.get(r.product_id) ?? '') !== r.new_brand) {
			skipped.push({ id: r.product_id, name, reason: 'su marca cambió después' });
		} else {
			changes.push({ id: r.product_id, name, from: r.new_brand, to: r.old_brand });
		}
	}
	return { changes, skipped };
}

/**
 * Las filas que se anotan por los cambios que salieron bien. Pura.
 *
 * @param {{ batch: string, undoOf?: string | null, actorId: number | null, actorLogin: string, at: number }} who
 * @param {readonly BrandChange[]} done
 */
export function changeRecords(who, done) {
	return done.map((c) => ({
		batch_id: who.batch,
		product_id: c.id,
		product_name: c.name.slice(0, 500),
		old_brand: c.from || null,
		new_brand: c.to || null,
		undo_of: who.undoOf ?? null,
		actor_id: who.actorId,
		actor_login: who.actorLogin.slice(0, 100),
		at: who.at
	}));
}

/** @param {unknown} error */
function reasonOf(error) {
	const status = /** @type {{ status?: unknown }} */ (error)?.status;
	if (status === 404) return 'ya no está en la tienda';
	if (status === 429) return 'la tienda pidió esperar (demasiados pedidos)';
	if (typeof status === 'number') {
		// El mensaje de TiendaApiError: «Tiendanube: <qué> dio <status> <cuerpo>»; queda el cuerpo.
		const msg = error instanceof Error ? error.message.replace(/^.*? dio \d+ ?/, '').trim() : '';
		return `la tienda contestó ${status}${msg ? `: ${msg.slice(0, 160)}` : ''}`;
	}
	return 'no se pudo hablar con la tienda';
}

/**
 * Aplica cambios en la tienda, uno por uno, y anota los que salieron bien.
 *
 * @param {D1Database} db
 * @param {TiendaApi} api
 * @param {readonly BrandChange[]} changes
 * @param {{ batch: string, undoOf?: string | null, actorId: number | null, actorLogin: string, now?: () => number }} who
 * @returns {Promise<{ done: BrandChange[], failed: Failure[] }>}
 */
export async function applyBrandChanges(db, api, changes, { now = Date.now, ...who }) {
	/** @type {BrandChange[]} */
	const done = [];
	/** @type {Failure[]} */
	const failed = [];
	for (const c of changes) {
		try {
			const product = await api.updateProductBrand(c.id, c.to);
			const brand = typeof product?.brand === 'string' && product.brand ? product.brand : c.to;
			const at = now();
			const [record] = changeRecords({ ...who, at }, [c]);
			// La anotación primero: si el espejo falla, el cambio igual se puede deshacer.
			await db
				.prepare(
					`INSERT INTO tienda_marcas_cambios
						(batch_id, product_id, product_name, old_brand, new_brand, undo_of, actor_id, actor_login, at)
					 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
				)
				.bind(
					record.batch_id,
					record.product_id,
					record.product_name,
					record.old_brand,
					record.new_brand,
					record.undo_of,
					record.actor_id,
					record.actor_login,
					record.at
				)
				.run();
			await setMirrorBrand(db, c.id, brand, at).catch((error) => {
				console.error('[tienda] marca en el espejo', c.id, error);
			});
			done.push(c);
		} catch (error) {
			console.error('[tienda] cambiar la marca', c.id, error);
			failed.push({ id: c.id, name: c.name, reason: reasonOf(error) });
		}
	}
	return { done, failed };
}

/**
 * La marca de cada producto en el espejo (los que no están, no aparecen).
 *
 * @param {D1Database} db
 * @param {readonly number[]} ids
 * @returns {Promise<Map<number, { name: string, brand: string | null }>>}
 */
export async function mirrorBrands(db, ids) {
	if (!ids.length) return new Map();
	const { results } = await db
		.prepare(
			'SELECT id, name, brand FROM tienda_productos WHERE id IN (SELECT value FROM json_each(?1))'
		)
		.bind(JSON.stringify(ids))
		.all();
	return new Map(
		results.map((r) => [
			Number(r.id),
			{ name: String(r.name ?? ''), brand: r.brand === null ? null : String(r.brand) }
		])
	);
}

/**
 * Lo que falta deshacer de una tanda, con la marca actual del espejo.
 *
 * @param {D1Database} db
 * @param {string} batch
 */
export async function loadUndo(db, batch) {
	const [rows, undone] = await Promise.all([
		db
			.prepare(
				`SELECT product_id, product_name, old_brand, new_brand
				 FROM tienda_marcas_cambios WHERE batch_id = ?1 ORDER BY id`
			)
			.bind(batch)
			.all(),
		db
			.prepare('SELECT DISTINCT product_id FROM tienda_marcas_cambios WHERE undo_of = ?1')
			.bind(batch)
			.all()
	]);
	const list = /** @type {ChangeRow[]} */ (
		rows.results.map((r) => ({
			product_id: Number(r.product_id),
			product_name: String(r.product_name ?? ''),
			old_brand: r.old_brand === null ? null : String(r.old_brand),
			new_brand: r.new_brand === null ? null : String(r.new_brand)
		}))
	);
	const mirror = await mirrorBrands(
		db,
		list.map((r) => r.product_id)
	);
	const current = new Map([...mirror].map(([id, p]) => [id, p.brand]));
	return {
		exists: list.length > 0,
		...undoChanges(list, new Set(undone.results.map((r) => Number(r.product_id))), current)
	};
}

/**
 * @typedef {{
 *   batch: string,
 *   at: number,
 *   actor: string,
 *   count: number,
 *   from: string[],
 *   to: string[],
 *   undoOf: string | null,
 *   undone: number
 * }} BatchSummary
 */

/**
 * Las últimas tandas, de la más nueva a la más vieja, con cuántos productos ya se deshicieron.
 *
 * @param {D1Database} db
 * @param {number} [limit]
 * @returns {Promise<BatchSummary[]>}
 */
export async function listBatches(db, limit = 20) {
	const { results } = await db
		.prepare(
			`SELECT c.batch_id, MIN(c.at) AS at, MIN(c.actor_login) AS actor, COUNT(*) AS n,
				json_group_array(DISTINCT c.old_brand) AS old_brands,
				json_group_array(DISTINCT c.new_brand) AS new_brands,
				MIN(c.undo_of) AS undo_of,
				(SELECT COUNT(DISTINCT u.product_id) FROM tienda_marcas_cambios u
				 WHERE u.undo_of = c.batch_id) AS undone
			 FROM tienda_marcas_cambios c
			 GROUP BY c.batch_id ORDER BY MAX(c.id) DESC LIMIT ?1`
		)
		.bind(limit)
		.all();
	/** @param {unknown} v @returns {string[]} */
	const list = (v) => {
		try {
			const parsed = JSON.parse(String(v));
			return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').sort() : [];
		} catch {
			return [];
		}
	};
	return results.map((r) => ({
		batch: String(r.batch_id),
		at: Number(r.at),
		actor: String(r.actor ?? ''),
		count: Number(r.n),
		from: list(r.old_brands),
		to: list(r.new_brands),
		undoOf: r.undo_of === null ? null : String(r.undo_of),
		undone: Number(r.undone ?? 0)
	}));
}
