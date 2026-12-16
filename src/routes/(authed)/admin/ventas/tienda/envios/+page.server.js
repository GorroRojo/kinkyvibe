/**
 * Ventas › Tienda › Envíos digitales: los mails con archivos de la tienda que salieron (o no), con
 * «Reenviar» y «Cambiar el mail» (docs/tienda.md «Archivos digitales», decisión 0068). Solo admins
 * (el `load` y cada action llaman a `requireAdmin`). Muestra el mail y el nombre de quien compró:
 * lo único personal que se guarda.
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { getDB, isMissingTableError, logDBError } from '$lib/server/db';
import { isFlagOn } from '$lib/server/flags.js';
import { tiendaApi, tiendaConfig } from '$lib/server/tienda/config.js';
import { changeDeliveryEmail, cleanEmail, resendDelivery } from '$lib/server/tienda/archivos.js';
import { archivosDeps } from '$lib/server/tienda/archivosWeb.js';

/** Cuántos envíos muestra (los más nuevos). */
const SHOWN = 200;

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, url, platform, setHeaders }) {
	requireAdmin(locals, url);
	setHeaders({ 'cache-control': 'private, no-store' });
	const db = getDB(platform);
	const base = {
		enabled: await isFlagOn(db, 'tienda_archivos'),
		dbAvailable: Boolean(db),
		missingTable: false,
		deliveries: /** @type {{ order_id: number, order_number: string, email: string, name: string,
				status: string, products: string[], all_digital: boolean, attempts: number,
				last_error: string | null, created_at: number, sent_at: number | null,
				delivered_marked_at: number | null }[]} */ ([])
	};
	if (!db) return base;
	try {
		const { results } = await db
			.prepare(
				`SELECT order_id, order_number, email, name, status, items, attempts, last_error,
					created_at, sent_at, delivered_marked_at
				FROM tienda_entregas ORDER BY created_at DESC LIMIT ?1`
			)
			.bind(SHOWN)
			.all();
		base.deliveries = results.map((r) => {
			/** @type {{ name?: string, quantity?: number, physical?: boolean }[]} */
			let items = [];
			try {
				items = JSON.parse(String(r.items));
			} catch {
				// Queda vacío.
			}
			return {
				order_id: Number(r.order_id),
				order_number: String(r.order_number),
				email: String(r.email),
				name: String(r.name),
				status: String(r.status),
				products: items.map(
					(i) => `${i.name ?? ''}${Number(i.quantity) > 1 ? ` × ${i.quantity}` : ''}`
				),
				all_digital: items.length > 0 && items.every((i) => !i.physical),
				attempts: Number(r.attempts),
				last_error: r.last_error === null ? null : String(r.last_error),
				created_at: Number(r.created_at),
				sent_at: r.sent_at === null ? null : Number(r.sent_at),
				delivered_marked_at: r.delivered_marked_at === null ? null : Number(r.delivered_marked_at)
			};
		});
		return base;
	} catch (error) {
		if (isMissingTableError(error)) return { ...base, missingTable: true };
		logDBError('tienda: envíos digitales', error);
		return base;
	}
}

/**
 * Reenvía (con los links de ahora) y anota en Actividad.
 *
 * @param {{ db: import('@cloudflare/workers-types').D1Database, orderId: number,
 *   fetch: typeof fetch, origin: string, locals: App.Locals, what: string }} input
 */
async function resend({ db, orderId, fetch, origin, locals, what }) {
	const deps = await archivosDeps(db, fetch, { origin });
	if (!deps) {
		return fail(400, {
			ok: false,
			message: 'El interruptor «Tienda: archivos digitales» está apagado: no sale ningún mail.'
		});
	}
	const config = tiendaConfig();
	const result = await resendDelivery(orderId, {
		...deps,
		db,
		now: Date.now(),
		api: config ? tiendaApi(config, fetch) : null
	});
	await logAdminAction(db, locals, {
		action: 'tienda.archivos.reenviar',
		targetType: 'tienda',
		targetId: String(orderId),
		summary: `${what} los archivos de la orden ${orderId} de la tienda (${result === 'sent' ? 'salió' : result === 'failed' ? 'falló' : 'no se mandó'})`
	});
	if (result === 'sent') return { ok: true, message: 'Listo: el mail salió.' };
	if (result === 'failed') {
		return fail(502, { ok: false, message: 'El mail no salió. El error quedó en la lista.' });
	}
	return fail(409, {
		ok: false,
		message: 'No se puede mandar: la orden está cancelada o se está mandando en este momento.'
	});
}

/** @type {import('./$types').Actions} */
export const actions = {
	reenviar: async ({ locals, url, platform, request, fetch }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { ok: false, message: 'No hay base de datos disponible.' });
		const orderId = Number((await request.formData()).get('order_id'));
		if (!Number.isSafeInteger(orderId) || orderId <= 0) {
			return fail(400, { ok: false, message: 'Falta la orden.' });
		}
		try {
			return await resend({ db, orderId, fetch, origin: url.origin, locals, what: 'Reenvió' });
		} catch (error) {
			logDBError('tienda: reenviar archivos', error);
			return fail(500, { ok: false, message: 'No se pudo reenviar. Probá de nuevo.' });
		}
	},

	mail: async ({ locals, url, platform, request, fetch }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { ok: false, message: 'No hay base de datos disponible.' });
		const form = await request.formData();
		const orderId = Number(form.get('order_id'));
		const email = cleanEmail(form.get('email'));
		if (!Number.isSafeInteger(orderId) || orderId <= 0) {
			return fail(400, { ok: false, message: 'Falta la orden.' });
		}
		if (!email) return fail(400, { ok: false, message: 'Ese mail no parece válido.' });
		try {
			if (!(await changeDeliveryEmail(db, orderId, email, Date.now()))) {
				return fail(409, { ok: false, message: 'Esa orden está cancelada: no se cambia nada.' });
			}
			return await resend({
				db,
				orderId,
				fetch,
				origin: url.origin,
				locals,
				what: 'Cambió el mail y reenvió'
			});
		} catch (error) {
			logDBError('tienda: cambiar el mail de los archivos', error);
			return fail(500, { ok: false, message: 'No se pudo guardar. Probá de nuevo.' });
		}
	}
};
