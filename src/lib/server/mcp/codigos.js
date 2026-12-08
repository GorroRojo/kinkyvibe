/**
 * `codigos` (lectura) del conector de Claude (docs/conector-claude.md): los códigos de descuento
 * como Ventas › Códigos del panel (o, con `evento`, la pestaña Códigos de su ficha), con sus usos
 * (gorrite, 8/12: «el conector tiene que ver todo lo que ve el panel»).
 *
 * - Sale de {@link listDiscountCodes}, la misma función que las dos páginas: cada código con su
 *   descuento, evento, fechas, límites, si está prendido y sus usos (aprobados, en reserva y cuánto
 *   se descontó). El estado («Activo», «Vencido»…) se calcula como la tabla del panel.
 * - Con `evento` y el interruptor `combo_codigos`, también los combos de la ficha ({@link listCombos}).
 * - Solo lee: crear uno es `crear_borrador` (con los cambios) y prenderlo o apagarlo, del panel.
 * - Actividad anota qué se miró, nunca los códigos de nadie.
 */
import { eventHref } from '$lib/admin/nav.js';
import { isFlagOn } from '$lib/server/flags.js';
import { comboDiscountText, listCombos } from '$lib/server/tickets/combos.js';
import { listDiscountCodes } from '$lib/server/tickets/discounts.js';
import { getEventTickets, listTicketedEvents } from '$lib/server/tickets/events.js';
import { formatARS } from '$lib/utils/money.js';
import { normalizeCode } from '$lib/utils/tickets.js';
import { eventNotFound } from './listaEspera.js';
import { ToolInputError, resolveEvent } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */
/** @typedef {Awaited<ReturnType<typeof listDiscountCodes>>[number]} CodeRow */

/** @param {number | null | undefined} t */
const iso = (t) => (t == null ? undefined : new Date(t).toISOString());

/**
 * El estado de un código, como la tabla de Ventas › Códigos.
 * @param {CodeRow} c
 * @param {number} now
 */
export function codeState(c, now) {
	if (!c.active) return 'Apagado';
	if (c.ends_at !== null && now >= c.ends_at) return 'Vencido';
	if (c.starts_at !== null && now < c.starts_at) return 'Todavía no empieza';
	if (c.max_uses !== null && c.approved + c.held >= c.max_uses) return 'Sin usos disponibles';
	return 'Activo';
}

/**
 * Un código con los nombres del conector.
 * @param {CodeRow} c
 * @param {Record<string, string>} titles
 * @param {number} now
 */
function codeOut(c, titles, now) {
	return {
		codigo: c.code,
		estado: codeState(c, now),
		descuento: c.kind === 'percent' ? `${c.value} %` : `${formatARS(c.value)} por entrada`,
		evento: c.event_slug
			? { slug: c.event_slug, titulo: titles[c.event_slug] ?? c.event_slug }
			: 'todos los eventos',
		desde: iso(c.starts_at) ?? 'ya',
		hasta: iso(c.ends_at) ?? 'sin fecha de fin',
		usos_maximos: c.max_uses ?? 'sin límite',
		entradas_por_compra: c.max_tickets ?? 'sin límite',
		usos_aprobados: c.approved,
		en_reserva: c.held,
		descontado: formatARS(c.discounted),
		creado: iso(c.created_at),
		creado_por: c.created_by
	};
}

export const CODES_TOOL = {
	definition: {
		name: 'codigos',
		title: 'Códigos de descuento',
		description:
			'Los códigos de descuento, como Ventas › Códigos del panel: cada uno con su estado ' +
			'(Activo, Apagado, Vencido, Todavía no empieza, Sin usos disponibles), descuento, evento ' +
			'(o todos), desde y hasta, límites de usos y de entradas por compra, y sus usos (aprobados, ' +
			'en reserva y cuánto se descontó). Con `evento`, como la pestaña Códigos de su ficha: los ' +
			'de ese evento, los que valen para todos y, si están prendidos, los combos con otros ' +
			'eventos. Con `codigo`, solo ese.',
		inputSchema: {
			type: 'object',
			properties: {
				evento: { type: 'string', description: 'La dirección (slug) o el nombre del evento.' },
				codigo: { type: 'string', description: 'Un código exacto (sin importar mayúsculas).' }
			},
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
		const rawCode = args.codigo == null || args.codigo === '' ? null : args.codigo;
		const wanted = rawCode === null ? null : normalizeCode(rawCode);
		if (rawCode !== null && !wanted)
			throw new ToolInputError('`codigo` va como texto: de 3 a 32 letras, números, - o _.');

		/** @type {{ slug: string, title: string } | null} */
		let event = null;
		if (query) {
			const r = await resolveEvent(query);
			if (!r.event) return eventNotFound(query, r, 'los códigos');
			event = { slug: r.event.slug, title: r.event.title };
			if (!(await getEventTickets(event.slug)))
				throw new ToolInputError(`«${event.title}» no vende entradas: no tiene códigos.`);
		}

		const [all, ticketed] = await Promise.all([
			listDiscountCodes(ctx.db, ctx.now),
			listTicketedEvents()
		]);
		/** @type {Record<string, string>} */
		const titles = Object.fromEntries(ticketed.map((e) => [e.slug, e.config.title || e.slug]));
		const scopeSlug = event?.slug;
		const inScope = scopeSlug
			? all.filter((c) => c.event_slug === scopeSlug || c.event_slug === null)
			: all;
		const codes = wanted ? inScope.filter((c) => c.code.toUpperCase() === wanted) : inScope;

		/** @type {unknown[] | null} */
		let combos = null;
		if (event && !wanted && (await isFlagOn(ctx.db, 'combo_codigos'))) {
			combos = (await listCombos(ctx.db, event.slug, ctx.now)).map((c) => ({
				para: { slug: c.target_slug, titulo: titles[c.target_slug] ?? c.target_slug },
				descuento: comboDiscountText(c),
				hasta: iso(c.ends_at) ?? 'sin fecha de fin',
				prendido: Boolean(c.active),
				codigos_generados: c.issued,
				usados: c.used,
				en_reserva: c.held,
				anulados: c.revoked
			}));
		}

		const what = wanted ? `el código ${wanted}` : 'los códigos';
		return {
			result: {
				...(event ? { evento: { slug: event.slug, titulo: event.title } } : {}),
				codigos: codes.map((c) => codeOut(c, titles, ctx.now)),
				total: codes.length,
				...(wanted && !codes.length ? { mensaje: `No hay un código ${wanted}.` } : {}),
				...(combos ? { combos } : {}),
				panel: event ? eventHref(event.slug, 'codigos') : '/admin/ventas/codigos'
			},
			log: {
				summary: `Claude: miró ${what}${event ? ` de «${event.title}»` : ''} (${codes.length})`,
				...(event ? { targetType: 'event', targetId: event.slug } : {})
			}
		};
	}
};
