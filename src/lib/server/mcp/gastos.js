/**
 * `gastos` (lectura) del conector de Claude (docs/conector-claude.md): Gastos y reparto con su
 * detalle (gorrite, 8/12: «el conector tiene que ver todo lo que ve el panel»; `ventas` ya da la
 * ganancia, esto da de dónde sale).
 *
 * - Con `evento`: la pestaña Gastos de su ficha. Lo que entró (`eventIncome` sobre las órdenes y
 *   los extras, como la página), la cuenta guardada (`getAccount` y `shownAccount`, con la regla
 *   del lugar de su perfil) o, si está cerrada, la foto del cierre (`getClosing`), y la cuenta hecha
 *   con la misma función que la página (`computeAccount`): ingresos, lugar, contrataciones, gastos,
 *   ganancia, el reparto y quién le pasa a quién.
 * - Sin `evento`: Ventas › Cuentas del año (`listClosings`, `yearSummary` y `yearShares`): los
 *   cierres, por mes, el total y lo que le tocó a cada parte.
 * - Nunca alias ni CBU: la cuenta no los guarda (solo quién pagó o quién tiene la plata).
 * - Solo lee: guardar, cerrar o reabrir una cuenta sigue siendo del panel.
 */
import { eventHref } from '$lib/admin/nav.js';
import {
	CAJA,
	CAJA_LABEL,
	cleanAccount,
	cleanIncome,
	computeAccount,
	eventIncome,
	feeCostText,
	incomeLabel,
	shownAccount,
	yearShares,
	yearSummary
} from '$lib/admin/reparto.js';
import { eventVenue } from '$lib/server/amigues/venues.js';
import {
	MISSING_MIGRATION,
	accountsReady,
	closingYears,
	getAccount,
	getClosing,
	getVenueRule,
	listClosingSnapshots,
	listClosings
} from '$lib/server/tickets/cuentas.js';
import { getEventTickets } from '$lib/server/tickets/events.js';
import { extrasByOrder } from '$lib/server/tickets/extras.js';
import { listOrders } from '$lib/server/tickets/orders.js';
import { todayInArgentina } from '$lib/utils/eventDraft.js';
import { ToolInputError, resolveEvent } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */
/** @typedef {import('$lib/admin/reparto.js').AccountData} AccountData */
/** @typedef {import('$lib/admin/reparto.js').Income} Income */

/** @param {number | null | undefined} t */
const iso = (t) => (t == null ? undefined : new Date(t).toISOString());

/** Cómo cobra el lugar, en palabras. @param {import('$lib/admin/reparto.js').VenueRule} r */
function venueRuleText(r) {
	const perHour = `${r.hours ?? 0} h a $ ${r.rate ?? 0} la hora`;
	if (r.kind === 'fijo') return `monto fijo de $ ${r.amount ?? 0}`;
	if (r.kind === 'hora') return `por hora: ${perHour}`;
	if (r.kind === 'porcentaje') return `${r.pct ?? 0} % de los ingresos por entradas`;
	const min = r.minKind === 'hora' ? perHour : `$ ${r.minAmount ?? 0}`;
	return `${r.pct ?? 0} % de los ingresos por entradas, con un mínimo de ${min}`;
}

/** Adónde van los extras de la compra. */
const EXTRAS_TO = /** @type {Record<string, string>} */ ({
	reparto: 'al reparto, como el resto de los ingresos',
	lugar: 'todo al lugar',
	porcentaje: 'el lugar cobra su % también sobre los extras'
});

/** Cómo se lleva lo suyo una parte. @param {import('$lib/admin/reparto.js').Part} p */
const partRule = (p) =>
	p.rule === 'pct' ? `${p.pct} %` : p.rule === 'fijo' ? `$ ${p.amount} fijo` : 'lo que sobra';

/**
 * El nombre de quien pagó o tiene la plata: una parte, la Caja KV u otro texto.
 * @param {AccountData} data
 * @param {string} who
 */
function whoName(data, who) {
	if (!who) return '';
	if (who === CAJA) return CAJA_LABEL;
	return data.parts.find((p) => p.id === who)?.name || who;
}

/**
 * Lo que entró, como la tarjeta «Lo que entró».
 * @param {Income} income
 */
function incomeOut(income) {
	return {
		por_fuente: income.rows.map((r) => ({
			fuente: r.label || incomeLabel(r.key),
			cuando: r.part,
			ordenes: r.orders,
			entradas: r.tickets,
			cobrado: r.amount,
			...(r.extras ? { extras: r.extras } : {}),
			...(r.mpFee ? { comision_mp: r.mpFee } : {})
		})),
		entradas: income.tickets,
		cobrado_por_entradas: income.gross,
		// La que cobró MP de verdad (o el recargo si no la informó; decisión 0065).
		comision_mp: income.mpFee,
		...(income.mpFeeEstimated
			? { comision_mp_estimada_con_el_recargo: income.mpFeeEstimated }
			: {}),
		preventa: income.presale,
		puerta: income.door,
		cubrio_el_fondo: income.fondoUsed,
		// Con lo donado al Fondo (decisión 0071): no es ingreso del evento, se le pasa al Fondo.
		aportes_al_fondo: income.fondoContributed,
		...(income.donated?.orders
			? { donadas_al_fondo: { ordenes: income.donated.orders, monto: income.donated.amount } }
			: {}),
		extras: income.extras,
		...(income.extrasLines?.length
			? {
					extras_uno_por_uno: income.extrasLines.map((x) => ({
						extra: x.name,
						cantidad: x.quantity,
						monto: x.amount
					}))
				}
			: {}),
		reembolsadas: { ordenes: income.refunded.orders, monto: income.refunded.amount },
		transferencias_sin_confirmar: { ordenes: income.awaiting.orders, monto: income.awaiting.amount }
	};
}

/**
 * Cómo cobra una contratación con un % de las ventas, y cuánto le da (como la página).
 * @param {import('$lib/admin/reparto.js').Fee} f
 * @param {ReturnType<typeof computeAccount>['feeCosts'][number] | undefined} cost
 * @param {(id: string) => string} typeName
 */
function feePayOut(f, cost, typeName) {
	if (f.pay !== 'ventas' || !cost) return { cobra: 'fijo' };
	return {
		cobra: 'ventas',
		porcentaje: f.pct,
		...(f.minAmount ? { minimo: f.minAmount } : {}),
		entradas: f.allTypes
			? 'todas'
			: f.types.map((t) => ({ tipo: typeName(t.id), cuenta: t.share })),
		ventas_que_cuentan: cost.base,
		cuenta: feeCostText(f, cost)
	};
}

/**
 * Lo cargado a mano en la cuenta. Cada renglón con su `id` (para cambiarlo con `editar_evento`,
 * `cambios.gastos`) y la forma que lee esa herramienta.
 * @param {AccountData} data
 * @param {ReturnType<typeof computeAccount>} r la cuenta hecha (lo de cada contratación)
 * @param {(id: string) => string} typeName
 */
function accountOut(data, r, typeName) {
	/** @param {{ paidBy: string, paidAt: string }} p */
	const paid = (p) =>
		p.paidBy
			? { pago: whoName(data, p.paidBy), ...(p.paidAt ? { el: p.paidAt } : {}) }
			: { pago: 'falta pagar' };
	return {
		lugar: { regla: venueRuleText(data.venue), ...paid(data.venuePayment) },
		extras_van: EXTRAS_TO[data.extrasTo] ?? data.extrasTo,
		contrataciones: data.fees.map((f, i) => ({
			id: f.id,
			concepto: f.concept,
			monto: r.feeCosts[i]?.amount ?? f.amount,
			...feePayOut(f, r.feeCosts[i], typeName),
			...(f.team ? { del_equipo: true, lo_deja_en_la_caja: f.keep === 'caja' } : {}),
			...paid(f)
		})),
		otros_gastos: data.expenses.map((x) => ({
			id: x.id,
			concepto: x.concept,
			monto: x.amount,
			...paid(x)
		})),
		otros_ingresos: data.otherIncome.map((x) => ({
			id: x.id,
			concepto: x.concept,
			monto: x.amount,
			lo_tiene: whoName(data, x.heldBy)
		})),
		partes: data.parts.map((p) => ({
			nombre: p.id === CAJA ? CAJA_LABEL : p.name,
			se_lleva: partRule(p),
			...(p.team ? { del_equipo: true } : {}),
			...(p.coversLoss ? { pone_si_hay_perdida: true } : {})
		})),
		si_hay_perdida: data.loss === 'todes' ? 'ponen todas las partes' : 'ponen las marcadas',
		quien_tiene_la_plata: Object.fromEntries(
			Object.entries(data.holders)
				.filter(([, who]) => who)
				.map(([source, who]) => [incomeLabel(source), whoName(data, who)])
		)
	};
}

/**
 * La cuenta hecha, como la página.
 * @param {ReturnType<typeof computeAccount>} r
 */
function resultOut(r) {
	return {
		ingresos_por_entradas: r.ticketIncome,
		extras: r.extras,
		otros_ingresos: r.otherIncome,
		ingresos_total: r.totalIncome,
		fondo_neto: r.fondo,
		lugar: r.venueTotal,
		...(r.venue.usedMin ? { lugar_cobro_el_minimo: true } : {}),
		contrataciones: r.feesTotal,
		otros_gastos: r.expensesTotal,
		gastos_total: r.allExpenses,
		ganancia: r.profit,
		reparto: r.split.shares.map((s) => ({
			parte: s.id === CAJA ? CAJA_LABEL : s.name,
			monto: s.amount,
			...(s.team ? { del_equipo: true } : {})
		})),
		caja_kv: r.caja,
		...(r.split.problem ? { problema: r.split.problem } : {}),
		...(r.split.unassigned ? { sin_repartir: r.split.unassigned } : {}),
		quien_le_pasa_a_quien: r.transfers.map((t) => ({
			de: t.fromName,
			a: t.toName,
			monto: t.amount
		}))
	};
}

/**
 * Lo que necesita la cuenta de un evento, como la página: lo que entró (`eventIncome` con los
 * extras), el lugar y su regla, lo guardado y el cierre. Lo usa también `editar_evento` con
 * `cambios.gastos` (./gastosEdicion.js).
 * @param {ToolContext} ctx
 * @param {string} slug
 */
export async function eventAccountState(ctx, slug) {
	const ready = await accountsReady(ctx.db);
	const orders = await listOrders(ctx.db, slug);
	const lines = orders.some((o) => Number(o.extras_amount ?? 0) > 0)
		? await extrasByOrder(ctx.db, slug)
		: new Map();
	const income = eventIncome(orders, lines);
	const link = ready ? await eventVenue(ctx.db, slug) : null;
	const [rule, saved, closing] = ready
		? await Promise.all([
				link ? getVenueRule(ctx.db, link.venue.id) : null,
				getAccount(ctx.db, slug),
				getClosing(ctx.db, slug)
			])
		: [null, null, null];
	return { ready, income, link, rule, saved, closing };
}

/**
 * La pestaña Gastos de un evento.
 * @param {ToolContext} ctx
 * @param {{ slug: string, title: string }} event
 * @returns {Promise<ToolOutput>}
 */
async function eventAccount(ctx, { slug, title }) {
	const config = await getEventTickets(slug);
	if (!config) throw new ToolInputError(`«${title}» no vende entradas: no tiene Gastos y reparto.`);
	const { ready, income, link, rule, saved, closing } = await eventAccountState(ctx, slug);
	/** @param {string} id */
	const typeName = (id) => config.types.find((t) => t.id === id)?.name ?? id;
	const snapshot = /** @type {{ income?: any, data?: any } | null} */ (closing?.snapshot ?? null);
	const shownIncome = closing ? (cleanIncome(snapshot?.income) ?? income) : income;
	const data = closing ? cleanAccount(snapshot?.data) : shownAccount(saved?.data, rule);
	const r = computeAccount(shownIncome, data);
	const changed =
		closing &&
		((snapshot?.income?.gross ?? income.gross) !== income.gross ||
			(snapshot?.income?.tickets ?? income.tickets) !== income.tickets ||
			(snapshot?.income?.extras ?? income.extras) !== income.extras);
	return {
		result: {
			encontrado: true,
			slug,
			titulo: title,
			...(ready ? {} : { aviso: MISSING_MIGRATION }),
			estado: closing ? 'cerrada' : saved ? 'abierta' : 'sin empezar',
			...(closing
				? {
						cierre: {
							cuando: iso(closing.closed_at),
							quien: closing.closed_by,
							...(changed ? { las_ventas_cambiaron_desde_el_cierre: true } : {})
						}
					}
				: saved
					? { guardada: { cuando: iso(saved.updatedAt), quien: saved.updatedBy } }
					: {}),
			...(link ? { lugar: link.venue.title } : {}),
			lo_que_entro: incomeOut(shownIncome),
			cuenta: accountOut(data, r, typeName),
			resultado: resultOut(r),
			panel: eventHref(slug, 'gastos')
		},
		log: {
			summary: `Claude: miró los gastos y el reparto de «${title}»`,
			targetType: 'event',
			targetId: slug
		}
	};
}

export const ACCOUNTS_DETAIL_TOOL = {
	definition: {
		name: 'gastos',
		title: 'Gastos y reparto',
		description:
			'Gastos y reparto, como el panel. Con `evento`, su pestaña Gastos: lo que entró (por ' +
			'fuente, preventa y puerta, el Fondo, los extras, reembolsadas y transferencias sin ' +
			'confirmar), la cuenta (regla del lugar, contrataciones con su monto fijo o su % de las ventas, otros gastos y quién los pagó, otros ' +
			'ingresos, las partes del reparto y quién tiene la plata), y la cuenta hecha: ingresos, ' +
			'gastos, ganancia, lo de cada parte, la Caja KV y quién le pasa a quién; si está cerrada, la ' +
			'del cierre. Sin `evento`, Ventas › Cuentas del año (`anio`, por defecto el de hoy): cada ' +
			'cierre, por mes, el total y lo que le tocó a cada parte.',
		inputSchema: {
			type: 'object',
			properties: {
				evento: { type: 'string', description: 'La dirección (slug) o el nombre del evento.' },
				anio: { type: 'integer', minimum: 2001, maximum: 2999 }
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
		if (query) {
			const r = await resolveEvent(query);
			if (!r.event) {
				return {
					result: {
						encontrado: false,
						mensaje: r.options?.length
							? 'Hay varios eventos que coinciden: volvé a pedir con el slug.'
							: 'No encontré ningún evento con ese nombre.',
						opciones: r.options ?? []
					},
					log: {
						summary: `Claude: buscó los gastos de «${query}» (sin un evento)`,
						detail: { query }
					}
				};
			}
			return eventAccount(ctx, r.event);
		}
		const thisYear = Number(todayInArgentina(new Date(ctx.now)).slice(0, 4));
		const asked = Number(args.anio);
		const year = Number.isInteger(asked) && asked > 2000 && asked < 3000 ? asked : thisYear;
		const ready = await accountsReady(ctx.db);
		const [rows, years, snapshots] = ready
			? await Promise.all([
					listClosings(ctx.db, year),
					closingYears(ctx.db),
					listClosingSnapshots(ctx.db, year)
				])
			: [[], [], []];
		const { months, total } = yearSummary(rows);
		const shares = yearShares(snapshots);
		/** @param {Record<string, number>} s */
		const sums = (s) => ({
			eventos: s.events,
			entradas: s.tickets,
			preventa: s.presale,
			puerta: s.door,
			fondo_neto: s.fondo_net,
			extras: s.extras,
			otros_ingresos: s.other_income,
			ingresos_total: s.income_total,
			lugar: s.venue,
			contrataciones: s.fees,
			otros_gastos: s.other_expenses,
			gastos_total: s.expenses_total,
			caja_kv: s.caja,
			ganancia: s.profit
		});
		return {
			result: {
				anio: year,
				...(ready ? {} : { aviso: MISSING_MIGRATION }),
				anios_con_cierres: [...new Set([thisYear, year, ...years])].sort((a, b) => b - a),
				cierres: rows.map((r) => ({
					evento: { slug: r.event_slug, titulo: r.event_title },
					dia: r.event_date,
					ingresos_total: r.income_total,
					gastos_total: r.expenses_total,
					ganancia: r.profit,
					caja_kv: r.caja,
					cerrada: iso(r.closed_at),
					por: r.closed_by
				})),
				por_mes: months.map((m) => ({ mes: m.month, ...sums(/** @type {any} */ (m)) })),
				total: sums(/** @type {any} */ (total)),
				lo_de_cada_parte: shares.rows.map((s) => ({
					parte: s.name,
					...(s.team ? { del_equipo: true } : {}),
					eventos: s.events,
					monto: s.amount
				})),
				...(shares.skipped ? { cierres_sin_foto: shares.skipped } : {}),
				panel: `/admin/ventas/cuentas?anio=${year}`
			},
			log: { summary: `Claude: miró las cuentas de ${year} (${rows.length} cierres)` }
		};
	}
};
