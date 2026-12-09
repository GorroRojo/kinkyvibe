/**
 * `propinas` (lectura) del conector de Claude (docs/conector-claude.md): las propinas y el Fondo
 * como Estadísticas › Propinas y Ajustes › Fondo del panel (gorrite, 8/12: «el conector tiene que
 * ver todo lo que ve el panel»).
 *
 * - Las mismas funciones que esas páginas: {@link tipSummary} (total, por destino, por mes, por
 *   publicación y las que no se aprobaron), {@link listTips} (la lista, sin las que nunca se
 *   pagaron, como la página) y, con el interruptor `paypal`, {@link loadPaypalPanel} (el reparto
 *   por mes Fondo, la cotización y los retiros). El porcentaje del Fondo de ahora y de dónde sale,
 *   por {@link resolveFondoPercent}, como Ajustes › Fondo.
 * - Una propina no tiene datos de quien la dio (ni nombre ni mail): solo el monto, el mensaje que
 *   dejó y a qué publicación. Los ids de pago de Mercado Pago y PayPal no van (el panel no los
 *   muestra en la lista).
 * - Solo lee: la cotización, el ajuste y los retiros se cambian en el panel.
 */
import { isFlagOn } from '$lib/server/flags.js';
import { loadPaypalPanel } from '$lib/server/paypal/index.js';
import { listTips, tipSummary } from '$lib/server/propinas/index.js';
import { resolveFondoPercent } from '$lib/server/tickets/fondo.js';
import { formatARS } from '$lib/utils/money.js';
import { fondoMonthSpan, formatUSD } from '$lib/utils/paypal.js';
import {
	TIP_DESTINATIONS,
	TIP_DESTINATION_LABELS,
	TIP_SOURCE_LABELS,
	TIP_STATUS_LABELS
} from '$lib/utils/propinas.js';
import { ToolInputError } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */

/** @param {number | null | undefined} t */
const iso = (t) => (t == null ? undefined : new Date(t).toISOString());

/** @param {Record<string, string>} labels @param {string} key */
const label = (labels, key) => labels[key] ?? key;

/** De dónde sale el porcentaje del Fondo, como lo dice Ajustes › Fondo. */
const PERCENT_SOURCE = /** @type {Record<string, string>} */ ({
	admin: 'fijado a mano en Ajustes › Fondo',
	live: 'el del mes de fondo.kinkyvibe.ar',
	stored: 'el último dato de fondo.kinkyvibe.ar (ahora no responde)',
	override: 'la variable de Cloudflare',
	none: 'sin dato: sin descuento'
});

/** La publicación de una propina (las de fondo.kinkyvibe.ar no tienen). @param {{ source: string, category: string, slug: string }} p */
const postOf = (p) =>
	p.source === 'fondo' ? 'fondo.kinkyvibe.ar (sin publicación)' : `${p.category}/${p.slug}`;

export const TIPS_TOOL = {
	definition: {
		name: 'propinas',
		title: 'Propinas y Fondo',
		description:
			'Las propinas y el Fondo, como Estadísticas › Propinas y Ajustes › Fondo del panel: el ' +
			'porcentaje del Fondo que se aplica ahora y de dónde sale; el total de las propinas de ' +
			'Mercado Pago aprobadas, por destino, por mes y por publicación, y cuántas quedaron ' +
			'pendientes, rechazadas o reembolsadas; la lista (monto, estado, destino, publicación y el ' +
			'mensaje que dejaron; nunca quién) y, con PayPal prendido, el reparto por mes Fondo (Mercado ' +
			'Pago en pesos, PayPal en dólares netos y en pesos estimados), la cotización y los retiros.',
		inputSchema: {
			type: 'object',
			properties: {
				destino: {
					type: 'string',
					enum: [...TIP_DESTINATIONS],
					description: 'Solo las propinas de ese destino en la lista (como el filtro del panel).'
				},
				limite: { type: 'integer', minimum: 1, maximum: 200, default: 50 }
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
		const destino = args.destino == null || args.destino === '' ? null : args.destino;
		if (destino !== null && !TIP_DESTINATIONS.includes(/** @type {any} */ (destino)))
			throw new ToolInputError(`\`destino\` es uno de: ${TIP_DESTINATIONS.join(', ')}.`);
		const destination = /** @type {import('$lib/utils/propinas.js').TipDestination | null} */ (
			destino
		);
		const limite =
			typeof args.limite === 'number' && Number.isFinite(args.limite)
				? Math.min(200, Math.max(1, Math.floor(args.limite)))
				: 50;

		const [summary, tips, fondo, withPaypal] = await Promise.all([
			tipSummary(ctx.db),
			listTips(ctx.db, { destination, limit: limite }),
			resolveFondoPercent({ db: ctx.db, fetch: ctx.fetch, now: ctx.now }),
			isFlagOn(ctx.db, 'paypal')
		]);
		const paypal = withPaypal ? await loadPaypalPanel(ctx.db, ctx.now) : null;

		return {
			result: {
				fondo: {
					porcentaje_ahora: fondo.percent,
					de_donde_sale: PERCENT_SOURCE[fondo.source] ?? fondo.source,
					...(fondo.updatedAt ? { ultimo_dato: iso(fondo.updatedAt) } : {})
				},
				resumen_mercado_pago: {
					aprobadas: summary.count,
					total: formatARS(summary.total),
					por_destino: Object.fromEntries(
						Object.entries(summary.byDestination).map(([d, v]) => [
							label(TIP_DESTINATION_LABELS, d),
							{ cantidad: v.count, total: formatARS(v.total) }
						])
					),
					por_mes: summary.byMonth.map((m) => ({
						mes: m.month,
						cantidad: m.count,
						total: formatARS(m.total)
					})),
					por_publicacion: summary.byPost.map((p) => ({
						publicacion: postOf(p),
						cantidad: p.count,
						total: formatARS(p.total)
					})),
					sin_aprobar: {
						pendientes: summary.counts.pending ?? 0,
						rechazadas: summary.counts.rejected ?? 0,
						reembolsadas: summary.counts.refunded ?? 0
					}
				},
				propinas: tips.map((t) => ({
					cuando: iso(t.created_at),
					...(t.approved_at ? { aprobada: iso(t.approved_at) } : {}),
					estado: label(TIP_STATUS_LABELS, t.status),
					monto:
						t.provider === 'paypal' && t.usd_gross_cents != null
							? formatUSD(t.usd_gross_cents)
							: formatARS(t.amount),
					...(t.provider === 'paypal' ? { por: 'PayPal' } : {}),
					destino: label(TIP_DESTINATION_LABELS, t.destination),
					origen: label(TIP_SOURCE_LABELS, t.source),
					...(t.source === 'fondo' ? {} : { publicacion: `${t.post_category}/${t.post_slug}` }),
					...(t.message ? { mensaje: t.message } : {})
				})),
				...(destination ? { filtro: label(TIP_DESTINATION_LABELS, destination) } : {}),
				...(paypal
					? {
							paypal: paypal.error
								? { error: 'no se pudo leer la parte de PayPal' }
								: {
										ajuste: `${paypal.adjustment.pct} %`,
										cotizacion: paypal.quote
											? {
													base: paypal.quote.base,
													con_ajuste: paypal.quote.rate,
													del_dia: paypal.quote.date,
													vieja: paypal.quote.stale
												}
											: null,
										reparto_por_mes_fondo: paypal.split.map((m) => ({
											mes: m.month,
											dias: fondoMonthSpan(m.month),
											mercado_pago: formatARS(m.mpArs),
											propinas_mercado_pago: m.mpCount,
											paypal_netos: formatUSD(m.paypalUsdCents),
											paypal_en_pesos_estimados: formatARS(m.paypalArs),
											propinas_paypal: m.paypalCount,
											total_en_pesos: formatARS(m.totalArs)
										})),
										retiros: paypal.withdrawals.map((w) => ({
											dia: w.day,
											dolares: formatUSD(w.usdCents),
											pesos: formatARS(w.ars),
											cotizacion_real: w.realRate,
											...(w.estimatedRate != null ? { cotizacion_estimada: w.estimatedRate } : {}),
											...(w.note ? { nota: w.note } : {}),
											cargado_por: w.createdBy
										}))
									}
						}
					: {}),
				panel: { propinas: '/admin/estadisticas/propinas', fondo: '/admin/ajustes/fondo' }
			},
			log: { summary: `Claude: miró las propinas y el Fondo (${tips.length})` }
		};
	}
};
