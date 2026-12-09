/**
 * `lista_de_espera` (lectura) del conector de Claude (docs/conector-claude.md): la lista de espera
 * de un evento como su pestaña del panel, Ventas › Lista de espera (gorrite, 8/12: «el conector
 * tiene que ver todo lo que ve el panel»).
 *
 * - Sale de {@link waitlistPanel}, la misma función que la pestaña: las cuentas por alcance (todo
 *   el evento o cada tipo con cupo) y las anotaciones (las vivas y compradas todas; de las
 *   terminadas, las últimas 200), con el mail de cada una, como la pestaña.
 * - Solo lee: terminar una reserva, sacar de la lista, ofrecer, cerrarla o reintentar mails siguen
 *   siendo del panel.
 * - Actividad anota qué evento se miró, nunca mails.
 */
import { eventHref } from '$lib/admin/nav.js';
import { isFlagOn } from '$lib/server/flags.js';
import { getEventTickets } from '$lib/server/tickets/events.js';
import {
	WAITLIST_END_LABELS,
	WAITLIST_STATUS_LABELS,
	emptyScopeCounts,
	waitlistPanel
} from '$lib/server/tickets/waitlistAdmin.js';
import { ToolInputError, resolveEvent } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */

/** @param {number | null | undefined} t */
const iso = (t) => (t == null ? undefined : new Date(t).toISOString());

/** @param {Record<string, string>} labels @param {string | null} key */
const labelOf = (labels, key) => (key ? (labels[key] ?? key) : undefined);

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

/**
 * La respuesta cuando el nombre no alcanza para un evento (ninguno o varios).
 * @param {string} query
 * @param {{ options?: unknown[] }} r
 * @param {string} what
 * @returns {ToolOutput}
 */
export function eventNotFound(query, r, what) {
	return {
		result: {
			encontrado: false,
			mensaje: r.options?.length
				? 'Hay varios eventos que coinciden: volvé a pedir con el slug.'
				: 'No encontré ningún evento con ese nombre.',
			opciones: r.options ?? []
		},
		log: { summary: `Claude: buscó ${what} de «${query}» (sin un evento)`, detail: { query } }
	};
}

export const WAITLIST_TOOL = {
	definition: {
		name: 'lista_de_espera',
		title: 'Lista de espera de un evento',
		description:
			'La lista de espera de un evento, como su pestaña Ventas › Lista de espera del panel: si ' +
			'la lista está prendida, las cuentas por alcance (todo el evento o cada tipo de entrada con ' +
			'cupo: esperando, con lugar ofrecido, compraron, terminaron, salieron, sin confirmar, mails ' +
			'que no salieron) y cada anotación con su mail, estado, lugar en la fila, la oferta y cómo ' +
			'terminó (de las terminadas, las últimas 200). Los mails son datos privados: usalos solo ' +
			'para lo que pidió le admin.',
		inputSchema: {
			type: 'object',
			properties: {
				evento: { type: 'string', description: 'La dirección (slug) o el nombre del evento.' }
			},
			required: ['evento'],
			additionalProperties: false
		}
	},
	/**
	 * @param {ToolContext} ctx
	 * @param {Record<string, unknown>} args
	 * @returns {Promise<ToolOutput>}
	 */
	async run(ctx, args) {
		const query = typeof args.evento === 'string' ? args.evento.trim().slice(0, 200) : '';
		if (!query) throw new ToolInputError('Falta `evento`.');
		const r = await resolveEvent(query);
		if (!r.event) return eventNotFound(query, r, 'la lista de espera');
		const { slug, title } = r.event;
		const config = await getEventTickets(slug);
		if (!config)
			throw new ToolInputError(`«${title}» no vende entradas: no tiene lista de espera.`);

		const [enabled, panel] = await Promise.all([
			isFlagOn(ctx.db, 'lista_espera'),
			waitlistPanel(ctx.db, slug, { now: ctx.now })
		]);
		const list = config.waitlist;
		const names = Object.fromEntries(config.types.map((t) => [t.id, t.name]));
		// Los alcances como la pestaña: los de la lista y los que quedaron con anotaciones.
		const keys = !list
			? []
			: list.scope === 'event'
				? ['']
				: config.types.filter((t) => t.capacity != null).map((t) => t.id);
		for (const k of Object.keys(panel.scopes)) if (!keys.includes(k)) keys.push(k);
		const scopeName = (/** @type {string} */ k) => (k ? (names[k] ?? k) : 'Todo el evento');

		const alcances = keys.map((k) => {
			const c = panel.scopes[k] ?? emptyScopeCounts();
			return {
				alcance: scopeName(k),
				esperando: c.waiting,
				con_lugar_ofrecido: c.offered,
				...(c.nextHoldUntil ? { primera_reserva_vence: iso(c.nextHoldUntil) } : {}),
				avisades_a_todes: c.broadcast,
				compraron: c.purchased,
				terminaron: c.expired,
				salieron: c.left,
				sacades_desde_el_panel: c.removed,
				sin_confirmar: c.pending,
				mails_que_no_salieron: c.failedMails
			};
		});
		const anotaciones = panel.entries.map((e) => ({
			mail: e.email,
			alcance: scopeName(e.ticketType ?? ''),
			estado: labelOf(WAITLIST_STATUS_LABELS, e.status),
			...(e.position ? { lugar_en_la_fila: e.position } : {}),
			anotade: iso(e.createdAt),
			confirmo: iso(e.confirmedAt),
			...(e.offeredAt ? { se_le_ofrecio: iso(e.offeredAt), veces_ofrecido: e.offerCount } : {}),
			...(e.holdUntil ? { reserva_hasta: iso(e.holdUntil) } : {}),
			...(e.orderStatus ? { su_compra: ORDER_STATUS[e.orderStatus] ?? e.orderStatus } : {}),
			...(e.endedAt
				? {
						termino: iso(e.endedAt),
						por_que: labelOf(WAITLIST_END_LABELS, e.endReason),
						...(e.endedBy ? { quien: e.endedBy } : {})
					}
				: {}),
			...(e.failedMails ? { mails_que_no_salieron: e.failedMails } : {})
		}));

		return {
			result: {
				encontrado: true,
				slug,
				titulo: title,
				lista_prendida_en_el_sitio: enabled,
				lista: list
					? {
							alcance: list.scope === 'event' ? 'todo el evento' : 'por tipo de entrada',
							a_todes_juntes: Boolean(list.allAtOnce)
						}
					: null,
				alcances,
				anotaciones,
				...(panel.endedHidden ? { terminadas_que_no_se_muestran: panel.endedHidden } : {}),
				panel: eventHref(slug, 'lista-espera')
			},
			log: {
				summary: `Claude: miró la lista de espera de «${title}» (${anotaciones.length})`,
				targetType: 'event',
				targetId: slug
			}
		};
	}
};
