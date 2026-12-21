/**
 * `persona` (lectura) del conector de Claude (docs/conector-claude.md): la ficha de una persona
 * del panel (Comunidad › Personas › <persona>, la misma de Comunidad › Cuentas › <cuenta>), con sus
 * notas internas (gorrite, 8/12: «el conector tiene que ver todo lo que ve el panel»).
 *
 * - Sale de {@link loadFicha}, la misma función que la ficha: el resumen como en Personas, las
 *   notas (las del mail y las de la cuenta), sus compras, sus perfiles, sus pedidos «Es mi perfil»,
 *   las invitaciones a manejar un perfil y lo que se hizo sobre ella en Actividad.
 * - Del DNI, nunca el número: la ficha lo muestra solo con «Mostrar» (que queda en Actividad);
 *   acá va solo si la compra tiene uno. Las sesiones, solo cuántas y la última vez. De una
 *   suspensión, solo desde cuándo: el motivo queda solo en la ficha del panel (lo cuida
 *   src/lib/server/cuentas/suspension.test.js).
 * - La persona se pide por su mail exacto, o por parte del nombre o del mail entre quienes
 *   compraron (como el buscador de Personas); si coinciden varias, van las opciones.
 * - Solo lee: anotar, borrar una nota, suspender o «Mostrar» un DNI siguen siendo del panel.
 * - Actividad anota el id corto de la persona (el de la dirección de la ficha), nunca el mail.
 * - Con el interruptor `tienda_compradores`, `compras_en_la_tienda`: sus órdenes de la tienda
 *   online por el mail (src/lib/server/tienda/pedidos.js), lo mismo que muestra la ficha.
 */
import { loadFicha } from '$lib/server/admin/ficha.js';
import {
	groupPeople,
	loadEventInfo,
	loadPeopleOrders,
	matchesPerson,
	normalizeEmail,
	personId
} from '$lib/server/admin/people.js';
import { isFlagOn } from '$lib/server/flags.js';
import { buyerStoreOrders } from '$lib/server/tienda/pedidos.js';
import { ToolInputError } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */

/** @param {number | null | undefined} t */
const iso = (t) => (t == null ? undefined : new Date(t).toISOString());

const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** Estados de una orden, como los dice el panel. */
const ORDER_STATUS = /** @type {Record<string, string>} */ ({
	pending: 'pendiente',
	awaiting_transfer: 'espera transferencia',
	approved: 'aprobada',
	rejected: 'rechazada',
	cancelled: 'cancelada',
	refunded: 'reembolsada',
	expired: 'vencida'
});

export const PERSON_TOOL = {
	definition: {
		name: 'persona',
		title: 'Ficha de una persona',
		description:
			'La ficha de una persona del panel (Comunidad › Personas), con sus notas internas: el ' +
			'resumen (nombres, pronombres, compras, gastado, a cuántos fue y faltó, primera y última ' +
			'vez), las notas de les admins, su cuenta (si tiene), sus compras, sus perfiles, sus pedidos ' +
			'«Es mi perfil», las invitaciones a manejar un perfil y lo que se hizo sobre ella en ' +
			'Actividad. Con el interruptor «Tienda: compras en la ficha», también sus compras en la ' +
			'tienda online (por el mail). Del DNI, nunca el número. Se pide por el mail exacto o por ' +
			'parte del nombre o ' +
			'del mail. Son datos privados: usalos solo para lo que pidió le admin.',
		inputSchema: {
			type: 'object',
			properties: {
				persona: {
					type: 'string',
					description: 'El mail exacto, o parte del nombre o del mail de quien compró.'
				}
			},
			required: ['persona'],
			additionalProperties: false
		}
	},
	/**
	 * @param {ToolContext} ctx
	 * @param {Record<string, unknown>} args
	 * @returns {Promise<ToolOutput>}
	 */
	async run(ctx, args) {
		const query = typeof args.persona === 'string' ? args.persona.trim().slice(0, 200) : '';
		if (!query) throw new ToolInputError('Falta `persona`.');

		let email = EMAIL.test(query) ? normalizeEmail(query) : '';
		if (!email) {
			const orders = await loadPeopleOrders(ctx.db);
			const people = groupPeople(orders, await loadEventInfo(orders), { now: ctx.now }).filter(
				(p) => matchesPerson(p, query)
			);
			if (people.length !== 1) {
				return {
					result: {
						encontrada: false,
						mensaje: people.length
							? 'Coinciden varias personas: volvé a pedir con el mail.'
							: 'No encontré a nadie con ese nombre o mail entre quienes compraron.',
						opciones: people.slice(0, 10).map((p) => ({ nombres: p.names, mail: p.email }))
					},
					log: { summary: 'Claude: buscó una persona (sin una sola coincidencia)' }
				};
			}
			email = people[0].email;
		}

		const pid = await personId(email);
		const f = await loadFicha(ctx.db, { email, accountId: '' }, { now: ctx.now });
		if (!f) {
			return {
				result: { encontrada: false, mensaje: 'No hay nada de esa persona en el sitio.' },
				log: { summary: 'Claude: buscó una persona (no hay nada)' }
			};
		}
		const s = f.summary;
		// Lo mismo que «Compras en la tienda» de la ficha (decisión 0069), con el mismo interruptor.
		const tienda = (await isFlagOn(ctx.db, 'tienda_compradores'))
			? await buyerStoreOrders(ctx.db, email).catch(() => [])
			: null;
		return {
			result: {
				encontrada: true,
				mail: email,
				...(s
					? {
							resumen: {
								nombres: s.names,
								pronombres: s.pronouns,
								compras: s.orders,
								gastado: s.spent,
								reembolsado: s.refunded,
								eventos_comprados: s.bought,
								fue: s.attended,
								falto: s.noShows,
								primera_vez: s.firstVisit,
								ultima_vez: s.lastVisit
							}
						}
					: {}),
				notas: f.notes.map((n) => ({
					cuando: iso(n.createdAt),
					quien: n.createdBy,
					nota: n.body
				})),
				cuenta: f.account
					? {
							mail: f.account.email,
							creada: iso(f.account.createdAt),
							...(f.account.suspendedAt ? { suspendida: iso(f.account.suspendedAt) } : {}),
							...(f.account.deletedAt ? { borrada: iso(f.account.deletedAt) } : {}),
							sesiones: f.sessions.total,
							...(f.sessions.lastSeen ? { ultima_vez: iso(f.sessions.lastSeen) } : {})
						}
					: null,
				compras: f.orders.map((o) => ({
					evento: { slug: o.slug, titulo: o.event },
					cuando: iso(o.createdAt),
					estado:
						o.status === 'refunded' && o.donatedAt
							? 'donada al Fondo'
							: (ORDER_STATUS[o.status] ?? o.status),
					entradas: o.quantity,
					total: o.total,
					// Donada al Fondo (decisión 0071): lo que fue al Fondo (cuenta en `gastado`).
					...(o.donatedAt ? { donada_al_fondo: o.donatedAmount ?? 0 } : {}),
					...(o.name ? { nombre: o.name } : {}),
					...(o.hasDni ? { con_dni: true } : {}),
					...(o.adminNote ? { nota_de_la_orden: o.adminNote } : {})
				})),
				...(tienda
					? {
							compras_en_la_tienda: tienda.map((t) => ({
								orden: t.number,
								cuando: iso(t.at),
								estado: t.status,
								total: t.total,
								...(t.currency !== 'ARS' ? { moneda: t.currency } : {}),
								productos: t.products.map((p) => ({ nombre: p.name, cantidad: p.quantity }))
							}))
						}
					: {}),
				perfiles: f.profiles.map((/** @type {any} */ p) => ({
					slug: p.slug,
					titulo: p.title,
					...(p.role ? { rol: p.role } : {}),
					...(p.deletedAt ? { borrado: true } : {})
				})),
				pedidos_es_mi_perfil: f.claims.map((c) => ({
					perfil: c.title,
					estado: c.status,
					mensaje: c.message,
					cuando: iso(c.createdAt)
				})),
				invitaciones_a_manejar: f.invites.map((i) => ({
					perfil: i.title,
					de: i.invitedBy ?? 'les admins',
					hasta: iso(i.expiresAt),
					...(i.expired ? { vencida: true } : {})
				})),
				actividad: f.activity.map((a) => ({
					cuando: iso(a.at),
					quien: a.by,
					accion: a.action,
					resumen: a.summary
				})),
				panel: `/admin/comunidad/personas/${pid}`
			},
			log: {
				summary: 'Claude: miró la ficha de una persona',
				targetType: 'person',
				targetId: pid
			}
		};
	}
};
