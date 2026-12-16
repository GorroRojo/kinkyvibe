/**
 * El `load` y las actions de la ficha de una persona (src/lib/server/admin/ficha.js), compartidos
 * por sus dos direcciones: /admin/comunidad/personas/<id> (por el mail) y
 * /admin/comunidad/cuentas/<id> (por la cuenta). Las dos muestran la misma ficha, así que los
 * links viejos (del panel, de Actividad o de mails ya mandados) siguen andando.
 *
 * Solo admins: el `load` y cada action llaman a `requireAdmin`. Lo que cambia algo o muestra un
 * DNI queda en el registro de actividad, sin mails, sin el texto de las notas y sin el DNI. Abrir
 * la ficha también (`person.view`, una vez por admin, persona y día): si llega una queja contra
 * alguien del equipo, se puede saber qué fichas miró.
 */
import { error, fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { getDB, logDBError } from '$lib/server/db';
import { isFlagOn } from '$lib/server/flags.js';
import { buyerStoreOrders } from '$lib/server/tienda/pedidos.js';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { setProfilePermission } from '$lib/server/admin/cuentas.js';
import { addNote, deleteNote, personId, validateNote } from '$lib/server/admin/people.js';
import { orderReference } from '$lib/utils/tickets.js';
import { arClock, arMidnight } from '$lib/utils/dates.js';
import { suspendAccount, unsuspendAccount } from '$lib/server/cuentas/suspension.js';
import { accountIdOf, loadFicha, revealDni } from './ficha.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./ficha.js').FichaKey} FichaKey */
/** @typedef {(db: D1Database, params: Record<string, string>) => Promise<FichaKey | null>} ResolveKey */

/** Cabeceras de la ficha: nada en caché ni en el Referer. */
const HEADERS = { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' };

/**
 * El `load` de la ficha.
 * @param {ResolveKey} resolve
 * @param {string} notFound
 */
export function fichaLoad(resolve, notFound) {
	/** @param {import('@sveltejs/kit').ServerLoadEvent<Record<string, string>, any, any>} event */
	return async ({ locals, url, params, platform, setHeaders }) => {
		requireAdmin(locals, url);
		setHeaders(HEADERS);
		const db = getDB(platform);
		if (!db) error(503, 'No hay base de datos disponible.');
		const key = await resolve(db, params);
		const data = key ? await loadFicha(db, key) : null;
		if (!data) error(404, notFound);
		await logFichaView(db, locals, key);
		return { ...data, tiendaOrders: await fichaStoreOrders(db, data) };
	};
}

/**
 * «Compras en la tienda» de la ficha (docs/tienda.md «Pedidos», decisión 0069): las órdenes de la
 * tienda hechas con el mail de la persona (o el de su cuenta). `null` con el interruptor
 * `tienda_compradores` apagado (la ficha no muestra el bloque). Solo admins: lo pide el `load` de
 * la ficha, que ya llamó a `requireAdmin`. Si falla (por ejemplo, sin la migración 0095), `[]`.
 *
 * @param {D1Database} db
 * @param {{ key: { email: string }, account?: { email?: string | null } | null }} ficha
 * @returns {Promise<import('$lib/server/tienda/pedidos.js').BuyerStoreOrder[] | null>}
 */
async function fichaStoreOrders(db, ficha) {
	if (!(await isFlagOn(db, 'tienda_compradores'))) return null;
	try {
		return await buyerStoreOrders(db, ficha.key.email || ficha.account?.email || '');
	} catch (e) {
		logDBError('ficha: compras en la tienda', e);
		return [];
	}
}

/**
 * Registra en Actividad que une admin abrió la ficha de una persona (`person.view`), con el mismo
 * destino que las notas (nunca el mail), una vez por admin, persona y día de Argentina. Un fallo
 * del registro no rompe la ficha.
 *
 * @param {D1Database} db
 * @param {App.Locals} locals
 * @param {FichaKey | null} key
 * @param {number} [now]
 */
export async function logFichaView(db, locals, key, now = Date.now()) {
	try {
		if (!key) return;
		const target = await noteTarget(db, key);
		if (!target) return;
		const { targetType, targetId } = target.audit;
		const ar = arClock(now);
		const dayStart = arMidnight(ar.getUTCFullYear(), ar.getUTCMonth(), ar.getUTCDate());
		const seen = await db
			.prepare(
				`SELECT 1 FROM admin_audit WHERE action = 'person.view' AND actor_login = ?1
					AND target_type = ?2 AND target_id = ?3 AND at >= ?4 LIMIT 1`
			)
			.bind(String(locals.user?.login ?? 'desconocide'), targetType, targetId, dayStart)
			.first();
		if (seen) return;
		await logAdminAction(
			db,
			locals,
			{
				action: 'person.view',
				targetType,
				targetId,
				summary: 'Abrió la ficha de una persona'
			},
			{ now }
		);
	} catch (e) {
		console.error('[ficha] no se pudo registrar la vista', e);
	}
}

/**
 * A quién van las notas de esta ficha: el mail, si hay; si no (una cuenta borrada), la cuenta
 * (`account_id`, migración 0045). Con lo que se anota en Actividad (sin el mail). `null` si no hay
 * ni mail ni cuenta.
 *
 * @param {D1Database} db
 * @param {FichaKey} key
 * @returns {Promise<{ where: { email?: string, accountId?: string }, audit: { targetType: string, targetId: string } } | null>}
 */
async function noteTarget(db, key) {
	if (key.email) {
		return {
			where: { email: key.email },
			audit: { targetType: 'person', targetId: await personId(key.email) }
		};
	}
	const accountId = await accountIdOf(db, key);
	return accountId
		? { where: { accountId }, audit: { targetType: 'account', targetId: accountId } }
		: null;
}

/**
 * Las actions de la ficha: el permiso «puede tener perfiles», suspender la cuenta (y levantar la
 * suspensión), las notas y «Mostrar» un DNI.
 * @param {ResolveKey} resolve
 */
export function fichaActions(resolve) {
	/**
	 * La base y la persona, o la respuesta de error de la action.
	 * @param {import('@sveltejs/kit').RequestEvent} event
	 * @param {string} form la clave de la respuesta (`permiso`, `note`, `dni`)
	 */
	async function open({ platform, params }, form) {
		const db = getDB(platform);
		if (!db) return { failed: fail(503, { [form]: { ok: false, message: 'Sin base de datos.' } }) };
		const key = await resolve(db, params);
		if (!key) {
			return {
				failed: fail(404, { [form]: { ok: false, message: 'No encontramos a esa persona.' } })
			};
		}
		return { db, key };
	}

	return {
		// Prender o apagar «puede tener perfiles».
		/** @param {import('@sveltejs/kit').RequestEvent} event */
		permiso: async (event) => {
			requireAdmin(event.locals, event.url);
			const o = await open(event, 'permiso');
			if (!o.db) return o.failed;
			const value = (await event.request.formData()).get('valor');
			if (value !== '1' && value !== '0') {
				return fail(400, { permiso: { ok: false, message: 'No sabemos qué cambiar.' } });
			}
			const on = value === '1';
			const accountId = await accountIdOf(o.db, o.key);
			const result = accountId ? await setProfilePermission(o.db, accountId, on) : 'not_found';
			if (result === 'not_found') {
				return fail(404, {
					permiso: { ok: false, message: 'Esa cuenta no existe o está borrada.' }
				});
			}
			if (result === 'changed') {
				await logAdminAction(o.db, event.locals, {
					action: 'account.profiles_permission',
					targetType: 'account',
					targetId: accountId,
					summary: on
						? 'Le dio a una cuenta el permiso para tener perfiles'
						: 'Le sacó a una cuenta el permiso para tener perfiles',
					detail: { canHaveProfiles: on }
				});
			}
			return {
				permiso: {
					ok: true,
					message: on
						? 'Listo: esta cuenta puede tener perfiles.'
						: 'Listo: esta cuenta ya no puede tener perfiles (no los ve, pero quedan guardados).'
				}
			};
		},

		// Suspender la cuenta (src/lib/server/cuentas/suspension.js): cierra sus sesiones, no la deja
		// entrar y desvincula su Telegram. El motivo (opcional) queda solo en esta ficha: nunca va a
		// Actividad. Les admins entran con GitHub, así que suspender una cuenta del sitio no saca a
		// nadie del panel; igual no se puede suspender la cuenta con la que une está en este navegador.
		/** @param {import('@sveltejs/kit').RequestEvent} event */
		suspender: async (event) => {
			const admin = requireAdmin(event.locals, event.url);
			const o = await open(event, 'suspension');
			if (!o.db) return o.failed;
			const accountId = await accountIdOf(o.db, o.key);
			if (!accountId) {
				return fail(404, {
					suspension: { ok: false, message: 'Esa cuenta no existe o está borrada.' }
				});
			}
			if (event.locals.member?.id === accountId) {
				return fail(400, {
					suspension: {
						ok: false,
						message: 'Es la cuenta con la que entraste en este navegador: no podés suspenderte.'
					}
				});
			}
			const reason = (await event.request.formData()).get('motivo');
			const r = await suspendAccount(o.db, accountId, { by: admin.login, reason });
			if (r.result === 'not_found') {
				return fail(404, {
					suspension: { ok: false, message: 'Esa cuenta no existe o está borrada.' }
				});
			}
			if (r.result === 'already') {
				return { suspension: { ok: true, message: 'Esta cuenta ya estaba suspendida.' } };
			}
			await logAdminAction(o.db, event.locals, {
				action: 'account.suspend',
				targetType: 'account',
				targetId: accountId,
				summary: 'Suspendió una cuenta',
				// Sin el motivo: es privado y queda solo en la ficha.
				detail: { sessionsClosed: r.sessions, telegramUnlinked: r.telegram }
			});
			return {
				suspension: {
					ok: true,
					message: 'Listo: la cuenta está suspendida. Cerramos sus sesiones y ya no puede entrar.'
				}
			};
		},

		// Levantar la suspensión: puede volver a entrar (las sesiones y el Telegram no vuelven).
		/** @param {import('@sveltejs/kit').RequestEvent} event */
		levantarSuspension: async (event) => {
			requireAdmin(event.locals, event.url);
			const o = await open(event, 'suspension');
			if (!o.db) return o.failed;
			const accountId = await accountIdOf(o.db, o.key);
			const r = accountId ? await unsuspendAccount(o.db, accountId) : 'not_found';
			if (r === 'not_found') {
				return fail(404, {
					suspension: { ok: false, message: 'Esa cuenta no existe o está borrada.' }
				});
			}
			if (r === 'not_suspended') {
				return { suspension: { ok: true, message: 'Esta cuenta no estaba suspendida.' } };
			}
			await logAdminAction(o.db, event.locals, {
				action: 'account.unsuspend',
				targetType: 'account',
				targetId: accountId,
				summary: 'Levantó la suspensión de una cuenta'
			});
			return {
				suspension: {
					ok: true,
					message: 'Listo: levantamos la suspensión. La cuenta ya puede volver a entrar.'
				}
			};
		},

		// Una nota: por el mail de la persona o, si no tiene (una cuenta borrada), atada a la cuenta.
		/** @param {import('@sveltejs/kit').RequestEvent} event */
		addNote: async (event) => {
			const admin = requireAdmin(event.locals, event.url);
			const o = await open(event, 'note');
			if (!o.db) return o.failed;
			const target = await noteTarget(o.db, o.key);
			if (!target) {
				return fail(404, { note: { ok: false, message: 'No encontramos a esa persona.' } });
			}
			const v = validateNote(
				String((await event.request.formData()).get('body') ?? '').slice(0, 3000)
			);
			if (!v.ok) return fail(400, { note: { ok: false, message: v.error } });
			await addNote(o.db, { ...target.where, body: v.body, by: admin.login });
			// El texto de la nota no va al registro (puede ser sensible): solo que se agregó.
			await logAdminAction(o.db, event.locals, {
				action: 'person.note.add',
				...target.audit,
				summary: target.where.email
					? 'Agregó una nota a una persona'
					: 'Agregó una nota a una cuenta borrada'
			});
			return { note: { ok: true, message: 'Nota creada.' } };
		},

		/** @param {import('@sveltejs/kit').RequestEvent} event */
		// Borrar es suave (decisión 0033): se recupera desde Actividad.
		deleteNote: async (event) => {
			const admin = requireAdmin(event.locals, event.url);
			const o = await open(event, 'note');
			if (!o.db) return o.failed;
			const id = Number((await event.request.formData()).get('id'));
			const target = await noteTarget(o.db, o.key);
			if (
				!target ||
				!Number.isSafeInteger(id) ||
				!(await deleteNote(o.db, { ...target.where, id, by: admin.login }))
			) {
				return fail(404, { note: { ok: false, message: 'Esa nota ya no está.' } });
			}
			await logAdminAction(o.db, event.locals, {
				action: 'person.note.delete',
				...target.audit,
				summary: target.where.email
					? 'Borró una nota de una persona'
					: 'Borró una nota de una cuenta borrada'
			});
			return {
				note: {
					ok: true,
					message: 'Nota borrada. Si te equivocaste, la recuperás desde Actividad.'
				}
			};
		},

		// «Mostrar» un DNI: el de una orden (`orden`) o el guardado en «Mis datos» (`guardado`).
		// Cada vez queda en Actividad, sin el DNI.
		/** @param {import('@sveltejs/kit').RequestEvent} event */
		dni: async (event) => {
			requireAdmin(event.locals, event.url);
			const o = await open(event, 'dni');
			if (!o.db) return o.failed;
			const form = await event.request.formData();
			const orderId = String(form.get('orden') ?? '');
			const saved = form.get('guardado') === '1';
			if (!orderId && !saved) {
				return fail(400, { dni: { ok: false, key: '', message: 'No sabemos qué DNI mostrar.' } });
			}
			const key = saved ? 'guardado' : `orden:${orderId}`;
			const value = await revealDni(o.db, o.key, saved ? { saved: true } : { orderId });
			if (!value) return fail(404, { dni: { ok: false, key, message: 'No hay DNI.' } });
			if (saved) {
				await logAdminAction(o.db, event.locals, {
					action: 'person.dni.reveal',
					targetType: 'account',
					targetId: await accountIdOf(o.db, o.key),
					summary: 'Miró el DNI guardado en «Mis datos» de una cuenta'
				});
			} else {
				await logAdminAction(o.db, event.locals, {
					action: 'person.dni.reveal',
					targetType: 'order',
					targetId: orderId,
					summary: `Miró el DNI de la compra ${orderReference(orderId)}`
				});
			}
			return { dni: { ok: true, key, value } };
		}
	};
}
