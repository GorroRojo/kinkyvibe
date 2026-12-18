/**
 * Datos de los gráficos de Estadísticas (`/admin/estadisticas`): ventas en el tiempo,
 * asistencia y vuelta, y Fondo y finanzas. Puras: reciben las órdenes que ya carga la página
 * (`loadPeopleOrders`, una sola consulta) y lo que calcula `computeStats`, así no hay consultas
 * de más contra D1.
 *
 * Solo agregados: nada de lo que sale de acá tiene nombres ni mails (los mails se usan adentro
 * para contar quién vuelve y no salen).
 */
import { dayNumber } from '$lib/admin/salesChart.js';
import { eventSeriesTags, seriesTagIndex } from '$lib/utils/series.js';
import { normalizeEmail } from './people.js';
import { lastMonths, monthKey, monthLabel } from './stats.js';
import { saleAt } from './saleMonth.js';
import { orderMpFee, orderMpFeeEstimated, orderRevenue } from '$lib/utils/salesGoal.js';
import { isDonated } from '$lib/utils/donation.js';

/** @typedef {import('./people.js').PersonOrder} PersonOrder */
/** @typedef {import('./people.js').EventInfo} EventInfo */
/** @typedef {ReturnType<typeof import('./stats.js').computeStats>} Stats */

/**
 * @typedef {{ day: number, slug: string, tickets: number, revenue: number }} SalesDay
 */

/**
 * Entradas y plata por evento y por día de compra (hora de Argentina), solo aprobadas. Es lo que
 * viaja a la página: con esto el navegador arma día/semana y general/por evento
 * (`bucketSales` de $lib/admin/chartSeries.js) sin volver a pedir nada.
 * @param {PersonOrder[]} orders
 * @returns {SalesDay[]} ordenado por día
 */
export function salesByDay(orders) {
	/** @type {Map<string, SalesDay>} */
	const map = new Map();
	for (const o of orders) {
		if (o.status !== 'approved') continue;
		const day = dayNumber(o.created_at);
		const key = `${day}|${o.event_slug}`;
		const r = map.get(key) ?? { day, slug: o.event_slug, tickets: 0, revenue: 0 };
		r.tickets += o.quantity;
		r.revenue += orderRevenue(o);
		map.set(key, r);
	}
	return [...map.values()].sort((a, b) => a.day - b.day || a.slug.localeCompare(b.slug));
}

/**
 * Eventos con ventas para el selector del gráfico, del más nuevo al más viejo.
 * @param {SalesDay[]} days
 * @param {Map<string, EventInfo>} events
 */
export function salesEvents(days, events) {
	const slugs = [...new Set(days.map((d) => d.slug))];
	return slugs
		.map((slug) => ({
			slug,
			title: events.get(slug)?.title ?? slug,
			start: events.get(slug)?.start ?? null
		}))
		.sort((a, b) => (b.start ?? '').localeCompare(a.start ?? ''));
}

/**
 * Asistencia y vuelta por evento pasado: vendidas y con check-in (de `computeStats().perEvent`),
 * y de quienes entraron, cuántes venían por primera vez a KinkyVibe (cualquier serie) y cuántes
 * ya habían venido a otro evento antes. Más el total: de todas las personas que entraron alguna
 * vez, cuántas volvieron a otro evento.
 *
 * Y lo mismo dentro de la serie: las series de un evento son sus etiquetas hijas o nietas de
 * «evento recurrente» (`$lib/utils/series.js`). Por evento con serie, cuántes entraban por
 * primera vez a esa serie y cuántes ya habían venido a un evento de la misma serie
 * (`seriesNewcomers` / `seriesReturning`; `null` en eventos sin serie). Total: de quienes
 * entraron a algún evento con serie, cuántes volvieron a la misma serie.
 * @param {PersonOrder[]} orders
 * @param {Stats['perEvent']} perEvent
 * @param {Map<string, EventInfo>} [events] para las etiquetas de cada evento
 * @param {Map<string, string>} [seriesIndex] de `seriesTagIndex`
 */
export function attendanceReturn(orders, perEvent, events = new Map(), seriesIndex) {
	const index = seriesIndex ?? seriesTagIndex();
	/** @type {Map<string, Set<string>>} quién entró a cada evento */
	const bySlug = new Map();
	for (const o of orders) {
		if (o.status !== 'approved' || o.checked <= 0) continue;
		const email = normalizeEmail(o.buyer_email);
		if (!email) continue;
		const set = bySlug.get(o.event_slug) ?? new Set();
		set.add(email);
		bySlug.set(o.event_slug, set);
	}
	// perEvent viene del más nuevo al más viejo: se recorre al revés para saber quién ya vino.
	const chronological = [...perEvent].sort(
		(a, b) => Date.parse(a.start ?? '') - Date.parse(b.start ?? '')
	);
	/** @type {Map<string, number>} */
	const visits = new Map();
	/** @type {Map<string, Map<string, number>>} por serie: persona → eventos de la serie */
	const seriesVisits = new Map();
	const rows = chronological.map((e) => {
		const people = [...(bySlug.get(e.slug) ?? [])];
		const returning = people.filter((p) => visits.has(p)).length;
		for (const p of people) visits.set(p, (visits.get(p) ?? 0) + 1);

		const series = eventSeriesTags(events.get(e.slug)?.tags, index);
		const maps = series.map((s) => seriesVisits.get(s) ?? new Map());
		const seriesReturning = series.length
			? people.filter((p) => maps.some((m) => m.has(p))).length
			: null;
		series.forEach((s, i) => {
			for (const p of people) maps[i].set(p, (maps[i].get(p) ?? 0) + 1);
			seriesVisits.set(s, maps[i]);
		});
		return {
			slug: e.slug,
			title: e.title,
			start: e.start,
			sold: e.sold,
			checked: e.checked,
			noShow: Math.max(0, e.sold - e.checked),
			newcomers: people.length - returning,
			returning,
			series: series.join(', '),
			seriesNewcomers: seriesReturning === null ? null : people.length - seriesReturning,
			seriesReturning
		};
	});
	const counts = [...visits.values()];
	/** @type {Set<string>} */
	const seriesPeople = new Set();
	/** @type {Set<string>} */
	const seriesCameBack = new Set();
	for (const m of seriesVisits.values()) {
		for (const [p, n] of m) {
			seriesPeople.add(p);
			if (n >= 2) seriesCameBack.add(p);
		}
	}
	return {
		rows,
		people: counts.length,
		cameBack: counts.filter((n) => n >= 2).length,
		seriesPeople: seriesPeople.size,
		seriesCameBack: seriesCameBack.size
	};
}

/**
 * Fondo y finanzas por mes (el mes del evento, ./saleMonth.js; aprobadas): lo que cubrió el Fondo (descuentos
 * `fondo`), lo que se aportó (opciones solidarias y compras donadas al Fondo, decisión 0070), el neto (aportado − usado), el recargo de
 * Mercado Pago que pagaron les compradores y la comisión de MP (`mpFee`: la que cobró MP o, si no
 * la informó, la estimada; `mpFeeEstimated`: la parte estimada, así un mes mezclado dice cuánto es
 * estimado).
 * @param {PersonOrder[]} orders
 * @param {{ now?: number, months?: number }} [opts]
 */
export function fondoByMonth(orders, { now = Date.now(), months = 12 } = {}) {
	const map = new Map(
		lastMonths(now, months).map((m) => [
			m,
			{
				month: m,
				label: monthLabel(m),
				used: 0,
				contributed: 0,
				net: 0,
				surcharge: 0,
				mpFee: 0,
				mpFeeEstimated: 0
			}
		])
	);
	for (const o of orders) {
		if (isDonated(o)) {
			// Donada al Fondo: lo donado es un aporte (sin comisión: ya está restada).
			const d = map.get(monthKey(saleAt(o)));
			if (d) d.contributed += Number(o.donated_amount) || 0;
			continue;
		}
		if (o.status !== 'approved') continue;
		const r = map.get(monthKey(saleAt(o)));
		if (!r) continue;
		r.used += o.fondo_amount;
		r.contributed += o.fondo_contribution;
		r.surcharge += o.surcharge_amount ?? 0;
		r.mpFee += orderMpFee(o);
		r.mpFeeEstimated += orderMpFeeEstimated(o);
	}
	const rows = [...map.values()].map((r) => ({
		...r,
		net: r.contributed - r.used,
		// La comisión que informó MP (lo demás de `mpFee` es estimado).
		mpFeeCharged: r.mpFee - r.mpFeeEstimated
	}));
	const sum = (/** @type {'used'|'contributed'|'surcharge'|'mpFee'|'mpFeeEstimated'} */ k) =>
		rows.reduce((s, r) => s + r[k], 0);
	return {
		rows,
		totals: {
			used: sum('used'),
			contributed: sum('contributed'),
			net: sum('contributed') - sum('used'),
			surcharge: sum('surcharge'),
			mpFee: sum('mpFee'),
			mpFeeEstimated: sum('mpFeeEstimated')
		}
	};
}

/**
 * Propinas recibidas por mes (hora de Argentina) y su reparto entre Kinky Vibe y el Fondo, para
 * los meses dados (de la más vieja a la más nueva). `tipsByMonthDestination` trae las filas.
 * @param {{ month: string, destination: string, count: number, total: number }[]} tipRows
 * @param {string[]} monthKeys
 */
export function tipsByMonth(tipRows, monthKeys) {
	const map = new Map(
		monthKeys.map((m) => [m, { month: m, label: monthLabel(m), kinkyvibe: 0, fondo: 0, count: 0 }])
	);
	for (const r of tipRows) {
		const row = map.get(r.month);
		if (!row) continue;
		if (r.destination === 'fondo') row.fondo += r.total;
		else row.kinkyvibe += r.total;
		row.count += r.count;
	}
	const rows = [...map.values()].map((r) => ({ ...r, total: r.kinkyvibe + r.fondo }));
	const sum = (/** @type {'kinkyvibe'|'fondo'|'count'} */ k) => rows.reduce((s, r) => s + r[k], 0);
	return {
		rows,
		totals: {
			kinkyvibe: sum('kinkyvibe'),
			fondo: sum('fondo'),
			total: sum('kinkyvibe') + sum('fondo'),
			count: sum('count')
		}
	};
}

/**
 * Todo lo de los gráficos, de una vez.
 * @param {PersonOrder[]} orders
 * @param {Map<string, EventInfo>} events
 * @param {Stats} stats
 * @param {{ now?: number }} [opts]
 */
export function computeCharts(orders, events, stats, { now = Date.now() } = {}) {
	const days = salesByDay(orders);
	return {
		sales: { days, events: salesEvents(days, events), today: dayNumber(now) },
		attendance: attendanceReturn(orders, stats.perEvent, events),
		fondo: fondoByMonth(orders, { now })
	};
}
