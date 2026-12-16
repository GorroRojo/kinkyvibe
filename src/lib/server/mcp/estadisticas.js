/**
 * `uso_del_bot` y `visitas` (lectura) del conector de Claude (docs/conector-claude.md):
 * Estadísticas › Bot y Estadísticas › Visitas del panel (gorrite, 8/12: «el conector tiene que ver
 * todo lo que ve el panel»).
 *
 * - `uso_del_bot`: {@link loadBotUsage}, la misma función que la página, con el mismo período y la
 *   misma semana: quiénes usaron el bot (nombre y usuario de Telegram, su cuenta si está vinculada,
 *   nunca el id de Telegram), las semanas y, si la semana pasa el umbral, qué se buscó y qué se
 *   abrió (por debajo del umbral, como la página, no se muestra).
 * - `visitas`: {@link loadVisits} (o {@link loadPageVisits} con `pagina`), las mismas que la página:
 *   Cloudflare Web Analytics y el embudo de las compras. Sin las credenciales, lo mismo que la
 *   página: `configured: false` y qué falta.
 * - Solo leen. Actividad anota qué se miró y el período, nada más.
 */
import { env } from '$env/dynamic/private';
import { VISITS_DEFAULT_PERIOD, VISITS_PERIODS } from '$lib/admin/statsPeriod.js';
import { eventSlugsOf, loadPageVisits, safePagePath } from '$lib/server/analytics/page.js';
import { loadVisits } from '$lib/server/analytics/report.js';
import { isMissingTableError } from '$lib/server/db';
import { isFlagOn } from '$lib/server/flags.js';
import { inlineSource } from '$lib/server/telegram/inlineSource.js';
import { loadBotUsage, titlesFromSource } from '$lib/server/telegram/usoPanel.js';
import { getEventInfo, getEventTickets } from '$lib/server/tickets/events.js';
import { ToolInputError } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */

const PERIOD_IDS = VISITS_PERIODS.map((p) => p.id);

/**
 * El período pedido (7d, 30d o 90d), o el de por defecto de la página.
 * @param {unknown} v
 */
function periodOf(v) {
	const id = v == null || v === '' ? VISITS_DEFAULT_PERIOD : v;
	const p = VISITS_PERIODS.find((x) => x.id === id);
	if (!p) throw new ToolInputError(`\`periodo\` es uno de: ${PERIOD_IDS.join(', ')}.`);
	return p;
}

export const BOT_USAGE_TOOL = {
	definition: {
		name: 'uso_del_bot',
		title: 'Uso del bot de Telegram',
		description:
			'Estadísticas › Bot del panel: quiénes usaron el bot de Telegram en el período (nombre, ' +
			'usuario, su cuenta si la vinculó, cuántas veces y el último día), las semanas (cuántas ' +
			'personas y qué hicieron) y, de una semana (`semana`, por defecto la última), qué se buscó ' +
			'y qué se abrió, solo si esa semana pasa el umbral de personas (como la página). Nunca el ' +
			'id de Telegram. Son datos privados: usalos solo para lo que pidió le admin.',
		inputSchema: {
			type: 'object',
			properties: {
				periodo: { type: 'string', enum: PERIOD_IDS, default: VISITS_DEFAULT_PERIOD },
				semana: { type: 'string', description: 'La semana, como la da `semanas` (AAAA-MM-DD).' }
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
		const period = periodOf(args.periodo);
		const week = typeof args.semana === 'string' ? args.semana.trim().slice(0, 20) : null;
		const enabled = await isFlagOn(ctx.db, 'telegram_estadisticas');
		/** @type {import('$lib/server/telegram/usoPanel.js').BotUsage} */
		let usage = { available: false };
		try {
			usage = await loadBotUsage(ctx.db, {
				days: period.days ?? 30,
				week,
				now: ctx.now,
				titles: async (keys) => titlesFromSource(await inlineSource(ctx.platform))(keys)
			});
		} catch (error) {
			if (!isMissingTableError(error)) throw error;
		}
		const result = !usage.available
			? { periodo: period.id, se_cuenta: enabled, sin_datos: true }
			: {
					periodo: period.id,
					se_cuenta: enabled,
					personas: usage.people.map((p) => ({
						nombre: p.name,
						...(p.username ? { usuario: p.username } : {}),
						...(p.account ? { cuenta: p.account.label } : {}),
						...(p.admin ? { admin: p.admin } : {}),
						veces: p.total,
						ultimo_dia: p.lastDay
					})),
					semanas: usage.weeks,
					tipos: usage.tipos,
					semana: usage.week,
					detalle_de_la_semana: usage.detail.hidden
						? {
								oculto: `no pasa el umbral (${usage.detail.people} personas)`
							}
						: {
								personas: usage.detail.people,
								por_tipo: usage.detail.plain,
								listas: usage.detail.lists
							}
				};
		return {
			result: { ...result, panel: `/admin/estadisticas/bot?periodo=${period.id}` },
			log: {
				summary: `Claude: miró el uso del bot (${period.label})`,
				detail: { periodo: period.id, semana: week }
			}
		};
	}
};

export const VISITS_TOOL = {
	definition: {
		name: 'visitas',
		title: 'Visitas del sitio',
		description:
			'Estadísticas › Visitas del panel (Cloudflare Web Analytics): en el período, las visitas ' +
			'en total y por día, por mes, las páginas, de dónde vienen, países y dispositivos, y el ' +
			'embudo de compra de cada evento. Con `pagina` (una dirección del sitio, como ' +
			'`/calendario/fiesta`), solo esa página. Si faltan las credenciales, dice cuáles.',
		inputSchema: {
			type: 'object',
			properties: {
				periodo: { type: 'string', enum: PERIOD_IDS, default: VISITS_DEFAULT_PERIOD },
				pagina: { type: 'string', description: 'Una dirección del sitio (empieza con /).' }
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
		const period = periodOf(args.periodo);
		const analyticsEnv = {
			CF_ACCOUNT_ID: env.CF_ACCOUNT_ID,
			CF_ANALYTICS_TOKEN: env.CF_ANALYTICS_TOKEN
		};
		const raw = typeof args.pagina === 'string' ? args.pagina.trim() : '';
		if (raw) {
			const path = safePagePath(raw);
			if (!path)
				throw new ToolInputError('`pagina` es una dirección del sitio, como `/calendario/…`.');
			const [slug] = eventSlugsOf([path]);
			const tickets = slug ? Boolean(await getEventTickets(slug).catch(() => null)) : false;
			const page = await loadPageVisits({
				env: analyticsEnv,
				paths: [path],
				tickets,
				now: new Date(ctx.now),
				fetch: globalThis.fetch
			});
			return {
				result: {
					pagina: path,
					visitas: page,
					panel: `/admin/estadisticas/visitas?pagina=${encodeURIComponent(path)}`
				},
				log: { summary: `Claude: miró las visitas de ${path}` }
			};
		}
		const visits = await loadVisits({
			env: analyticsEnv,
			db: ctx.db,
			now: new Date(ctx.now),
			fetch: globalThis.fetch,
			titleOf: async (slugs) => {
				const infos = await Promise.all(slugs.map((s) => getEventInfo(s).catch(() => null)));
				return new Map(slugs.map((s, i) => [s, infos[i]?.title ?? s]));
			},
			days: period.days
		});
		return {
			result: {
				periodo: period.id,
				visitas: visits,
				panel: `/admin/estadisticas/visitas?periodo=${period.id}`
			},
			log: { summary: `Claude: miró las visitas (${period.label})`, detail: { periodo: period.id } }
		};
	}
};
