/**
 * Ventas › Tienda: el informe del espejo de la tienda (docs/tienda.md). Solo admins (el `load` y
 * cada action llaman a `requireAdmin`: las actions no pasan por el layout). «Sincronizar ahora»
 * trae los productos y «Conectar avisos de la tienda» registra los avisos de productos y de
 * órdenes (solo desde producción). Lo único que cambia productos en la tienda son las marcas
 * («Unificar», «Renombrar» y «Deshacer»): la vista previa se ve en cualquier lado, pero aplicar
 * solo desde producción (`canWriteStore`).
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { getDB, isMissingTableError, logDBError } from '$lib/server/db';
import { tiendaEnabled } from '$lib/server/flags.js';
import {
	canWriteStore,
	missingTiendaVars,
	productionWebhookUrl,
	tiendaApi,
	tiendaConfig
} from '$lib/server/tienda/config.js';
import { stockOutNotifier } from '$lib/server/tienda/avisos.js';
import {
	CHUNK,
	applyBrandChanges,
	listBatches,
	loadUndo,
	mirrorBrands
} from '$lib/server/tienda/cambios.js';
import { brandChanges, cleanBrand } from '$lib/server/tienda/marcas.js';
import { buildReport, loadReportInput } from '$lib/server/tienda/reporte.js';
import { fullSync, registerWebhooks } from '$lib/server/tienda/sync.js';
import { plural } from '$lib/utils/plural.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, url, platform, setHeaders }) {
	requireAdmin(locals, url);
	setHeaders({ 'cache-control': 'private, no-store' });
	const config = tiendaConfig();
	const db = getDB(platform);
	const base = {
		enabled: await tiendaEnabled(platform),
		configured: Boolean(config),
		missingVars: missingTiendaVars(),
		signed: Boolean(config?.appSecret),
		canConnect: productionWebhookUrl(url.origin) !== null,
		canWrite: canWriteStore(url.origin),
		dbAvailable: Boolean(db),
		missingTable: false,
		missingChangesTable: false,
		lastSync: /** @type {number | null} */ (null),
		report: /** @type {ReturnType<typeof buildReport> | null} */ (null),
		batches: /** @type {import('$lib/server/tienda/cambios.js').BatchSummary[]} */ ([])
	};
	if (!db) return base;
	try {
		const input = await loadReportInput(db);
		let batches = base.batches;
		let missingChangesTable = false;
		try {
			batches = await listBatches(db);
		} catch (error) {
			if (isMissingTableError(error)) missingChangesTable = true;
			else logDBError('tienda: cambios de marca', error);
		}
		return {
			...base,
			lastSync: input.lastSync,
			report: buildReport(input),
			batches,
			missingChangesTable
		};
	} catch (error) {
		if (isMissingTableError(error)) return { ...base, missingTable: true };
		logDBError('tienda: informe', error);
		return base;
	}
}

/**
 * Lo que tiene que estar para tocar la tienda, o el error para el formulario.
 *
 * @param {App.Platform | undefined} platform
 */
async function ready(platform) {
	const db = getDB(platform);
	if (!db) return { error: 'No hay base de datos disponible.' };
	if (!(await tiendaEnabled(platform))) {
		return { error: 'El interruptor «Tienda: espejo de productos» está apagado.' };
	}
	const config = tiendaConfig();
	if (!config) {
		return { error: 'Faltan TIENDANUBE_TOKEN o TIENDANUBE_STORE_ID en las variables del Worker.' };
	}
	return { db, config };
}

/** Un id de tanda: un UUID como los de `crypto.randomUUID()`. */
const BATCH_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** @param {FormData} form @param {string} name */
const texts = (form, name) =>
	form
		.getAll(name)
		.map((v) => String(v).trim())
		.filter(Boolean)
		.slice(0, 50);

/** @param {FormData} form */
const productIds = (form) =>
	[...new Set(form.getAll('id').map((v) => Number(v)))].filter(
		(n) => Number.isSafeInteger(n) && n > 0
	);

/** @type {import('./$types').Actions} */
export const actions = {
	sincronizar: async ({ locals, url, platform, fetch }) => {
		requireAdmin(locals, url);
		const r = await ready(platform);
		if (!r.db || !r.config) return fail(400, { sync: { ok: false, message: r.error } });
		try {
			const result = await fullSync(r.db, tiendaApi(r.config, fetch), {
				onStockOut: stockOutNotifier(platform, r.db, url.origin)
			});
			await logAdminAction(r.db, locals, {
				action: 'tienda.sync',
				targetType: 'tienda',
				summary: `Sincronizó la tienda: ${plural(result.count, 'producto', 'productos')}`,
				detail: result
			});
			const removed = result.removed
				? ` y se sacaron ${plural(result.removed, 'producto que ya no está', 'productos que ya no están')}`
				: '';
			return {
				sync: {
					ok: true,
					message: `Listo: se copiaron ${plural(result.count, 'producto', 'productos')}${removed}.`
				}
			};
		} catch (error) {
			if (isMissingTableError(error)) {
				return fail(503, {
					sync: { ok: false, message: 'Falta aplicar la migración 0092 (tienda_productos).' }
				});
			}
			console.error('[tienda] «Sincronizar ahora» falló', error);
			return fail(502, {
				sync: { ok: false, message: 'No se pudo leer la tienda. Probá de nuevo en un rato.' }
			});
		}
	},
	conectar: async ({ locals, url, platform, fetch }) => {
		requireAdmin(locals, url);
		const target = productionWebhookUrl(url.origin);
		if (!target) {
			return fail(400, {
				connect: {
					ok: false,
					message:
						'Los avisos se conectan solo desde kinkyvibe.ar, no desde un preview ni en local.'
				}
			});
		}
		const r = await ready(platform);
		if (!r.db || !r.config) return fail(400, { connect: { ok: false, message: r.error } });
		try {
			const result = await registerWebhooks(tiendaApi(r.config, fetch), target);
			await logAdminAction(r.db, locals, {
				action: 'tienda.webhooks',
				targetType: 'tienda',
				summary: `Conectó los avisos de la tienda (${result.created.length} nuevos)`,
				detail: result
			});
			return {
				connect: {
					ok: true,
					message: result.created.length
						? `Listo: la tienda avisa cuando se crea, cambia o borra un producto y cuando se paga, cambia o cancela una orden (${plural(result.created.length, 'aviso nuevo', 'avisos nuevos')}).`
						: 'Ya estaban conectados: no hizo falta cambiar nada.'
				}
			};
		} catch (error) {
			console.error('[tienda] «Conectar avisos de la tienda» falló', error);
			return fail(502, {
				connect: {
					ok: false,
					message: 'La tienda no aceptó los avisos. Probá de nuevo en un rato.'
				}
			});
		}
	},

	/** La vista previa de «Unificar» o «Renombrar»: no cambia nada. */
	vistaPrevia: async ({ locals, url, platform, request }) => {
		requireAdmin(locals, url);
		const form = await request.formData();
		const from = texts(form, 'from');
		const to = cleanBrand(form.get('to'));
		if (!from.length) {
			return fail(400, { preview: { ok: false, message: 'Elegí qué marcas cambiar.' } });
		}
		if (!to) {
			return fail(400, {
				preview: { ok: false, message: 'Escribí la marca que queda (hasta 200 letras).' }
			});
		}
		const db = getDB(platform);
		if (!db)
			return fail(503, { preview: { ok: false, message: 'No hay base de datos disponible.' } });
		const { results } = await db
			.prepare(
				`SELECT id, name, brand FROM tienda_productos
				 WHERE TRIM(brand) IN (SELECT value FROM json_each(?1))`
			)
			.bind(JSON.stringify(from))
			.all();
		const products = results.map((r) => ({
			id: Number(r.id),
			name: String(r.name ?? ''),
			brand: r.brand === null ? null : String(r.brand)
		}));
		return { preview: { ok: true, from, to, changes: brandChanges(products, from, to) } };
	},

	/** Lo que falta deshacer de una tanda: no cambia nada. */
	vistaDeshacer: async ({ locals, url, platform, request }) => {
		requireAdmin(locals, url);
		const batch = String((await request.formData()).get('batch') ?? '');
		const db = getDB(platform);
		if (!db || !BATCH_RE.test(batch)) {
			return fail(400, { undoPreview: { ok: false, message: 'No se encontró ese cambio.' } });
		}
		const plan = await loadUndo(db, batch);
		if (!plan.exists) {
			return fail(404, { undoPreview: { ok: false, message: 'No se encontró ese cambio.' } });
		}
		return { undoPreview: { ok: true, batch, changes: plan.changes, skipped: plan.skipped } };
	},

	/**
	 * Aplica una parte (hasta {@link CHUNK} productos) de un cambio de marcas, o de «Deshacer» si
	 * viene `undo` (la tanda que se deshace). El panel la llama de a partes con la misma `batch`
	 * (la primera vez vacía: la arma el servidor) y muestra el avance. Cada producto se vuelve a
	 * mirar en el espejo: lo que cambió desde la vista previa no se toca.
	 */
	aplicar: async ({ locals, url, platform, request, fetch }) => {
		const user = requireAdmin(locals, url);
		if (!canWriteStore(url.origin)) {
			return fail(400, {
				apply: {
					ok: false,
					message: 'Las marcas se cambian solo desde kinkyvibe.ar, no desde un preview ni en local.'
				}
			});
		}
		const r = await ready(platform);
		if (!r.db || !r.config) return fail(400, { apply: { ok: false, message: r.error } });
		const form = await request.formData();
		const ids = productIds(form);
		const givenBatch = String(form.get('batch') ?? '');
		const undo = String(form.get('undo') ?? '');
		if (!ids.length || ids.length > CHUNK || (givenBatch && !BATCH_RE.test(givenBatch))) {
			return fail(400, { apply: { ok: false, message: 'Pedido inválido.' } });
		}
		if (undo && !BATCH_RE.test(undo)) {
			return fail(400, { apply: { ok: false, message: 'No se encontró ese cambio.' } });
		}
		const batch = givenBatch || crypto.randomUUID();

		/** @type {import('$lib/server/tienda/marcas.js').BrandChange[]} */
		let changes;
		/** @type {import('$lib/server/tienda/cambios.js').Failure[]} */
		let skipped;
		try {
			if (undo) {
				const plan = await loadUndo(r.db, undo);
				const wanted = new Set(ids);
				changes = plan.changes.filter((c) => wanted.has(c.id));
				skipped = plan.skipped.filter((c) => wanted.has(c.id));
				const known = new Set([...changes, ...skipped].map((c) => c.id));
				for (const id of ids) {
					if (!known.has(id)) skipped.push({ id, name: '', reason: 'ya se había deshecho' });
				}
			} else {
				const from = new Set(texts(form, 'from'));
				const to = cleanBrand(form.get('to'));
				if (!from.size || !to) {
					return fail(400, { apply: { ok: false, message: 'Pedido inválido.' } });
				}
				const mirror = await mirrorBrands(r.db, ids);
				changes = [];
				skipped = [];
				for (const id of ids) {
					const p = mirror.get(id);
					const brand = (p?.brand ?? '').trim();
					if (!p) skipped.push({ id, name: '', reason: 'ya no está en la tienda' });
					else if (brand === to) skipped.push({ id, name: p.name, reason: 'ya tenía esa marca' });
					else if (!from.has(brand)) {
						skipped.push({ id, name: p.name, reason: 'su marca cambió desde la vista previa' });
					} else changes.push({ id, name: p.name, from: brand, to });
				}
			}
		} catch (error) {
			if (isMissingTableError(error)) {
				return fail(503, {
					apply: { ok: false, message: 'Falta aplicar la migración 0094 (tienda_marcas_cambios).' }
				});
			}
			logDBError('tienda: cambiar marcas', error);
			return fail(500, {
				apply: { ok: false, message: 'No se pudo leer la base. Probá de nuevo.' }
			});
		}

		const result = await applyBrandChanges(r.db, tiendaApi(r.config, fetch), changes, {
			batch,
			undoOf: undo || null,
			actorId: typeof user.id === 'number' ? user.id : null,
			actorLogin: String(user.login ?? '')
		});
		if (result.done.length) {
			const targets = [...new Set(result.done.map((c) => c.to))];
			await logAdminAction(r.db, locals, {
				action: 'tienda.marcas',
				targetType: 'tienda',
				targetId: batch,
				summary: undo
					? `Deshizo un cambio de marca en ${plural(result.done.length, 'producto', 'productos')} de la tienda`
					: `Cambió la marca de ${plural(result.done.length, 'producto', 'productos')} de la tienda a «${targets.join('», «')}»`,
				detail: {
					batch,
					undoOf: undo || null,
					done: result.done.map((c) => ({ id: c.id, from: c.from, to: c.to })),
					failed: result.failed.length,
					skipped: skipped.length
				}
			});
		}
		return {
			apply: {
				ok: true,
				batch,
				done: result.done.map((c) => c.id),
				failed: result.failed,
				skipped
			}
		};
	}
};
