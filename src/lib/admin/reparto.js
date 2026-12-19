/**
 * Gastos y reparto de un evento que vende entradas (docs/tickets.md, «Gastos y reparto»). Funciones puras, las mismas en el servidor y en la página:
 *
 * - lo que entró, de las órdenes del evento (`eventIncome`), con el Fondo calculado orden por
 *   orden (lo que cubrió con su descuento y lo que recibió de las solidarias) y los extras de la
 *   compra aparte (`extras_amount` y `order_extras`, migración 0077);
 * - el costo del lugar en sus cuatro formas (`venueCost`);
 * - la cuenta entera (`computeAccount`): ingresos, lugar, contrataciones, otros gastos, ganancia,
 *   el reparto entre las partes (`splitProfit`: cada una con un porcentaje, un monto fijo o «lo
 *   que sobra») y «quién le pasa a quién»;
 * - el resumen que se guarda al cerrar la cuenta (`closingSummary`).
 *
 * Todo en pesos enteros. La Caja KV es la plata de Kinky Vibe (no es el Fondo): siempre está en
 * el reparto y se queda con lo que sobra, incluidos los pesos del redondeo.
 */

import { formatARS as fmtARS } from '$lib/utils/money.js';
import { orderMpFeeEstimated, paymentMpFee } from '$lib/utils/salesGoal.js';

/** @typedef {import('$lib/server/tickets/orders.js').Order} Order */

/**
 * @typedef {object} IncomeRow
 * @prop {string} key de dónde vino la plata (`mercadopago`, `transferencia`, `puerta-efectivo`…)
 * @prop {string} label
 * @prop {'preventa' | 'puerta'} part
 * @prop {number} orders
 * @prop {number} tickets
 * @prop {number} amount lo cobrado por las entradas (el `total` de las órdenes, con el recargo)
 * @prop {number} extras lo cobrado por los extras (`extras_amount`, a precio de lista; sin recargo:
 *   el recargo de MP de los extras ya está en `total`)
 * @prop {number} mpFee la comisión del medio de pago de esas órdenes: la que cobró Mercado Pago (o
 *   PayPal) de verdad, o el recargo si no la informó (`paymentMpFee`, decisión 0065)
 */

/**
 * Un extra vendido (de las órdenes aprobadas, solo lo que se cobró: sin las cortesías a $ 0).
 * @typedef {object} ExtraIncome
 * @prop {string} id
 * @prop {string} name
 * @prop {number} quantity
 * @prop {number} amount
 */

/**
 * @typedef {object} Income
 * @prop {IncomeRow[]} rows solo las que cobraron algo
 * @prop {number} gross lo cobrado por las entradas (con el recargo de MP de todo, sin los extras)
 * @prop {number} mpFee la comisión de MP y PayPal: la que cobraron de verdad (`mp_fee_amount`) o,
 *   si el pago no la informó, el recargo que pagó quien compró (`orderMpFee`, decisión 0065), más la
 *   de las diferencias cobradas aparte (`charged_fee_amount`)
 * @prop {number} [mpFeeEstimated] la parte de `mpFee` que es el recargo porque el medio de pago no
 *   informó la comisión. Las fotos de las cuentas cerradas antes de la decisión 0065 no lo tienen:
 *   ahí `mpFee` era todo el recargo (`cleanIncome` lo deja igual a `mpFee`)
 * @prop {number} fondoUsed lo que cubrió el Fondo con su descuento (`fondo_amount`)
 * @prop {number} fondoContributed lo que se pagó de más para el Fondo (`fondo_contribution`)
 * @prop {number} tickets entradas de las órdenes aprobadas
 * @prop {number} presale lo que pagó la gente por las entradas antes del evento (online y a mano),
 *   sin la comisión de MP ni los aportes al Fondo
 * @prop {number} door lo mismo, en la puerta
 * @prop {number} extras lo que se pagó por los extras de la compra (online, puerta o a mano), a
 *   precio de lista: sin el recargo de MP (está en `total`) y sin Fondo ni descuento
 * @prop {ExtraIncome[]} extrasLines los extras, uno por uno (si se tienen las filas de
 *   `order_extras`)
 * @prop {{ orders: number, amount: number }} refunded reembolsadas: no cuentan (con sus extras)
 * @prop {{ orders: number, amount: number }} [charged] lo cobrado aparte con «Cobrar la diferencia»
 *   al pasar una compra a un evento más caro (decisión 0062; `charged_amount`), ya sumado en
 *   `gross` y en `presale` (sin su comisión de MP, que va en `mpFee`) y en la fila `diferencia`
 * @prop {{ orders: number, amount: number }} [partial] lo devuelto de órdenes que siguen aprobadas
 *   (`refunded_amount`: reembolsos parciales de MP y la diferencia de «Pasar a otro evento»), ya
 *   restado de lo de arriba (las fotos de antes no lo tienen)
 * @prop {{ orders: number, amount: number }} awaiting transferencias sin confirmar: no cuentan
 * @prop {{ orders: number, amount: number }} [donated] compras donadas al Fondo (decisión 0071):
 *   lo donado (lo pagado sin la comisión) está en `fondoContributed`, no en los ingresos; la plata
 *   sigue en `rows` (la tiene quien cobró) y la comisión en `mpFee`, así «quién le pasa a quién»
 *   le pasa lo donado al Fondo (las fotos de antes no lo tienen)
 * @prop {Record<string, number>} [sales] las ventas de cada tipo de entrada (por id): lo que pagó
 *   la gente (online, a mano y en la puerta, con el descuento de su código, y una diferencia
 *   cobrada aparte, sin su comisión) más lo que cubrió el
 *   Fondo, sin el aporte de las solidarias, el recargo ni lo devuelto; sin los extras. Suman
 *   `presale + door + fondoUsed`. Para las contrataciones con un % de las ventas (`feeCost`); las
 *   fotos de antes no lo tienen
 */

const SOURCE_LABELS = /** @type {Record<string, string>} */ ({
	mercadopago: 'Mercado Pago (online)',
	paypal: 'PayPal (online)',
	transferencia: 'Transferencias (online)',
	'puerta-efectivo': 'Puerta: efectivo',
	'puerta-transferencia': 'Puerta: transferencia',
	'puerta-mercadopago': 'Puerta: Mercado Pago',
	'puerta-otro': 'Puerta: otro medio',
	manual: 'Cargadas a mano en el panel',
	diferencia: 'Diferencias cobradas al pasar compras (Mercado Pago)'
});

/** Quién puede tener plata o pagar algo, además de las personas: la caja de Kinky Vibe. */
export const CAJA = 'caja';
export const CAJA_LABEL = 'Caja KV';

/**
 * De dónde vino la plata de una orden: la puerta por medio de pago, lo cargado a mano junto, y lo
 * online por medio de pago.
 * @param {Pick<Order, 'payment_method' | 'channel'>} o
 */
export function incomeSource(o) {
	if (o.channel === 'puerta') return `puerta-${o.payment_method}`;
	if (o.channel === 'manual') return 'manual';
	return o.payment_method;
}

/** @param {string} key */
export function incomeLabel(key) {
	return SOURCE_LABELS[key] ?? key;
}

/** @param {unknown} x */
const int = (x) => {
	const n = Math.round(Number(x));
	return Number.isFinite(n) ? n : 0;
};

/**
 * Lo que entró con un evento, de sus órdenes (`listOrders`). Como el resto del panel: solo las
 * aprobadas. La comisión de MP (o PayPal) es la que cobró de verdad en cada pago, o el recargo si el
 * pago no la informó (`paymentMpFee`, la misma de la meta neta; decisión 0065, docs/tickets.md, «Meta
 * de venta»): la diferencia entre el recargo y la comisión real queda en la cuenta. El Fondo, orden por orden: `fondo_amount` (lo que cubrió su
 * descuento) y `fondo_contribution` (el aporte de las solidarias), nunca un promedio.
 *
 * Los extras (migración 0077) van aparte: `extras_amount` de cada orden aprobada, en su fuente (la
 * plata entró con el mismo pago) y en `extras`. La comisión de MP es de todo el pago (entradas y
 * extras) y se resta una sola vez, de lo de las entradas (como el recargo, que está en `total`). Con `extrasByOrder` (las filas de
 * `order_extras` por orden), además el detalle por extra. Lo entregado no importa: cuenta lo pagado.
 *
 * Lo devuelto de una orden que sigue aprobada (`refunded_amount`: reembolsos parciales de MP y la
 * diferencia de «Pasar a otro evento», decisión 0062) se resta de lo que entró (`partial` dice
 * cuánto), igual que en «Recaudado» (`REVENUE_SQL`).
 *
 * Lo cobrado aparte con «Cobrar la diferencia» (`charged_amount`, migración 0090, decisión 0062)
 * es plata de la orden, del evento en el que está: va en su propia fila (`diferencia`, siempre
 * Mercado Pago, sea cual sea el medio de la orden) y en lo de antes del evento (`presale`), menos
 * la comisión que cobró MP por esos pagos (`charged_fee_amount`, en `mpFee`: no tienen recargo).
 *
 * Una compra donada al Fondo (decisión 0071; `refunded` con `donated_at`) no es del evento: no
 * suma entradas, preventa, puerta ni extras, y lo donado (`donated_amount`: lo pagado menos la
 * comisión) es un aporte al Fondo (`fondoContributed`). Lo cobrado y la comisión siguen en su
 * fuente (la plata está en esa cuenta): quien la tiene se la pasa al Fondo. La ganancia no cambia.
 *
 * Las ventas de cada tipo de entrada (`sales`, por `ticket_type`) son lineales como el resto: la
 * ganancia (ganancia.js) las suma en SQL agrupando también por tipo.
 *
 * @param {(Pick<Order, 'status' | 'quantity' | 'total' | 'payment_method' | 'channel' | 'surcharge_amount' | 'fondo_amount' | 'fondo_contribution'> & { id?: string, extras_amount?: number | null, ticket_type?: string | null, refunded_amount?: number | null, mp_fee_amount?: number | null, charged_amount?: number | null, charged_fee_amount?: number | null, donated_at?: number | null, donated_amount?: number | null })[]} orders
 * @param {Map<string, { id: string, name: string, price: number, quantity: number }[]>} [extrasByOrder]
 * @returns {Income}
 */
export function eventIncome(orders, extrasByOrder = new Map()) {
	/** @type {Map<string, IncomeRow>} */
	const by = new Map();
	const out = {
		gross: 0,
		mpFee: 0,
		mpFeeEstimated: 0,
		fondoUsed: 0,
		fondoContributed: 0,
		tickets: 0,
		presale: 0,
		door: 0,
		extras: 0,
		refunded: { orders: 0, amount: 0 },
		partial: { orders: 0, amount: 0 },
		charged: { orders: 0, amount: 0 },
		awaiting: { orders: 0, amount: 0 },
		donated: { orders: 0, amount: 0 }
	};
	/** @type {Map<string, ExtraIncome>} */
	const lines = new Map();
	/** @type {Record<string, number>} */
	const sales = {};
	for (const o of orders) {
		const total = int(o.total);
		const extras = Math.max(0, int(o.extras_amount));
		if (o.status === 'refunded' && o.donated_at != null) {
			const key = incomeSource(o);
			const row = by.get(key) ?? newRow(key, o.channel === 'puerta' ? 'puerta' : 'preventa');
			const fee = int(paymentMpFee(o));
			const back = Math.min(Math.max(0, int(o.refunded_amount)), Math.max(0, total));
			const donated = Math.max(0, int(o.donated_amount));
			row.amount += total - back;
			row.extras += extras;
			row.mpFee += fee;
			by.set(key, row);
			// Lo cobrado aparte (una diferencia de un pase) también se dona: sigue en su fila.
			const charged = Math.max(0, int(o.charged_amount));
			const chargedFee = charged > 0 ? Math.max(0, int(o.charged_fee_amount)) : 0;
			if (charged > 0) {
				const c = by.get('diferencia') ?? newRow('diferencia', 'preventa');
				c.amount += charged;
				c.mpFee += chargedFee;
				by.set('diferencia', c);
			}
			out.gross += total - back + charged;
			out.mpFee += fee + chargedFee;
			out.mpFeeEstimated += int(orderMpFeeEstimated(o));
			out.fondoContributed += donated;
			out.donated.orders += 1;
			out.donated.amount += donated;
			continue;
		}
		if (o.status === 'refunded') {
			out.refunded.orders += 1;
			out.refunded.amount += total + extras;
			continue;
		}
		if (o.status === 'awaiting_transfer') {
			out.awaiting.orders += 1;
			out.awaiting.amount += total + extras;
			continue;
		}
		if (o.status !== 'approved') continue;
		const key = incomeSource(o);
		/** @type {'preventa' | 'puerta'} */
		const part = o.channel === 'puerta' ? 'puerta' : 'preventa';
		const row = by.get(key) ?? newRow(key, part);
		// La comisión del medio de pago (MP o PayPal) no es plata del evento: la que cobró de verdad,
		// o el recargo si el pago no la informó (decisión 0065). Solo la del pago de la orden: la de
		// lo cobrado aparte (`charged_fee_amount`) va en su propia fila, más abajo.
		const fee = int(paymentMpFee(o));
		const contribution = int(o.fondo_contribution);
		const quantity = int(o.quantity);
		// Lo devuelto de una orden que sigue aprobada (`refunded_amount`: un reembolso parcial de MP
		// o la diferencia de un pase) no es del evento: sale de lo cobrado, como en `REVENUE_SQL`
		// (del total; tope `total`, como lo anotan el aviso de MP y el pase). Todo de lo de las
		// entradas, aunque sea de un extra: así es lineal y la ganancia (ganancia.js) suma en SQL.
		const back = Math.min(Math.max(0, int(o.refunded_amount)), Math.max(0, total));
		if (back > 0) {
			out.partial.orders += 1;
			out.partial.amount += back;
		}
		row.orders += 1;
		row.tickets += quantity;
		row.amount += total - back;
		row.extras += extras;
		row.mpFee += fee;
		by.set(key, row);
		out.gross += total - back;
		out.mpFee += fee;
		out.mpFeeEstimated += int(orderMpFeeEstimated(o));
		out.tickets += quantity;
		out.fondoUsed += int(o.fondo_amount);
		out.fondoContributed += contribution;
		// Lo que pagó por las entradas: sin la comisión (de MP) ni el aporte (del Fondo) ni lo devuelto.
		out[part === 'puerta' ? 'door' : 'presale'] += total - fee - contribution - back;
		const type = String(o.ticket_type ?? '');
		sales[type] = (sales[type] ?? 0) + total - fee - contribution - back + int(o.fondo_amount);
		out.extras += extras;
		// Lo cobrado aparte (una diferencia de un pase): su fila, siempre de MP y antes del evento.
		const charged = Math.max(0, int(o.charged_amount));
		if (charged > 0) {
			const chargedFee = Math.max(0, int(o.charged_fee_amount));
			const c = by.get('diferencia') ?? {
				key: 'diferencia',
				label: incomeLabel('diferencia'),
				part: /** @type {'preventa'} */ ('preventa'),
				orders: 0,
				tickets: 0,
				amount: 0,
				extras: 0,
				mpFee: 0
			};
			c.orders += 1;
			c.amount += charged;
			c.mpFee += chargedFee;
			by.set('diferencia', c);
			out.charged.orders += 1;
			out.charged.amount += charged;
			out.gross += charged;
			out.mpFee += chargedFee;
			out.presale += charged - chargedFee;
			// También en las ventas de su tipo (lo que pagó por esa entrada).
			sales[type] = (sales[type] ?? 0) + charged - chargedFee;
		}
		if (extras > 0 && o.id) {
			for (const x of extrasByOrder.get(o.id) ?? []) {
				const amount = int(x.price) * int(x.quantity);
				// Una cortesía cargada a mano lleva sus extras a $ 0: no es plata que entró.
				if (amount <= 0) continue;
				const line = lines.get(x.id) ?? { id: x.id, name: x.name, quantity: 0, amount: 0 };
				line.quantity += int(x.quantity);
				line.amount += amount;
				lines.set(x.id, line);
			}
		}
	}
	const order = Object.keys(SOURCE_LABELS);
	const rows = [...by.values()]
		.filter((r) => r.amount + r.extras > 0)
		.sort((a, b) => rank(order, a.key) - rank(order, b.key));
	return { rows, ...out, extrasLines: [...lines.values()], sales };
}

/**
 * Lo que entró, de la foto de una cuenta cerrada: las cerradas antes de los extras no los tienen
 * (quedan en 0) y siguen dando los mismos números. Sin foto (o sin filas), `null`.
 *
 * @param {any} raw
 * @returns {Income | null}
 */
export function cleanIncome(raw) {
	if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rows)) return null;
	return {
		...raw,
		rows: raw.rows.map((/** @type {any} */ r) => ({ ...r, extras: int(r?.extras) })),
		extras: int(raw.extras),
		// Antes de la decisión 0065 la foto restaba el recargo: todo «estimado».
		mpFeeEstimated: raw.mpFeeEstimated === undefined ? int(raw.mpFee) : int(raw.mpFeeEstimated),
		extrasLines: Array.isArray(raw.extrasLines) ? raw.extrasLines : [],
		partial: {
			orders: int(raw.partial?.orders),
			amount: int(raw.partial?.amount)
		},
		charged: {
			orders: int(raw.charged?.orders),
			amount: int(raw.charged?.amount)
		}
	};
}

/**
 * «2 × Trago $ 4.000» (un extra en Ingresos).
 * @param {Pick<ExtraIncome, 'name' | 'quantity' | 'amount'>} line
 * @param {(n: number) => string} [fmt]
 */
export function extraIncomeText(line, fmt = fmtARS) {
	return `${line.quantity} × ${line.name} ${fmt(line.amount)}`;
}

/**
 * Una fila vacía de «Lo que entró».
 * @param {string} key @param {'preventa' | 'puerta'} part
 * @returns {IncomeRow}
 */
const newRow = (key, part) => ({
	key,
	label: incomeLabel(key),
	part,
	orders: 0,
	tickets: 0,
	amount: 0,
	extras: 0,
	mpFee: 0
});

/** @param {string[]} order @param {string} key */
const rank = (order, key) => (order.includes(key) ? order.indexOf(key) : order.length);

/**
 * El Fondo con el evento, neto: lo que cubrió en descuentos menos lo que recibió en aportes.
 * Positivo: el Fondo le pasa esa plata al evento; negativo: el evento se la pasa al Fondo.
 *
 * @param {Pick<Income, 'fondoUsed' | 'fondoContributed'>} income
 */
export function fondoNet(income) {
	return income.fondoUsed - income.fondoContributed;
}

/**
 * La línea del Fondo, para leer de un vistazo. Por ejemplo: «Fondo: cubrió $ 30.000 en descuentos
 * − recibió $ 8.000 en aportes = el Fondo le pasa $ 22.000 al evento».
 *
 * @param {Pick<Income, 'fondoUsed' | 'fondoContributed'>} income
 * @param {(n: number) => string} fmt
 */
export function fondoLine(income, fmt) {
	const net = fondoNet(income);
	const result =
		net > 0
			? `el Fondo le pasa ${fmt(net)} al evento`
			: net < 0
				? `el evento le pasa ${fmt(-net)} al Fondo`
				: 'quedan a mano';
	return `Fondo: cubrió ${fmt(income.fondoUsed)} en descuentos − recibió ${fmt(income.fondoContributed)} en aportes = ${result}`;
}

/**
 * La nota de la comisión debajo de «Lo que entró» (decisión 0065): la que cobró MP de verdad, con
 * la parte que es el recargo (MP no la informó); si es todo recargo (o una foto de antes), como
 * antes.
 * @param {number} fee `income.mpFee`
 * @param {number} estimated `income.mpFeeEstimated`
 * @param {(n: number) => string} [fmt]
 */
export function feeNote(fee, estimated, fmt = fmtARS) {
	if (estimated >= fee)
		return `Sin el recargo de Mercado Pago (${fmt(fee)}): lo pagó quien compró y se lo quedó MP.`;
	if (estimated > 0)
		return `Sin la comisión que cobró Mercado Pago (${fmt(fee)}; ${fmt(estimated)} es el recargo de las compras en las que MP no la informó).`;
	return `Sin la comisión que cobró Mercado Pago (${fmt(fee)}).`;
}

/**
 * Reparte `total` pesos enteros según `weights` (≥ 0), sin perder ni sumar pesos: cada parte se
 * redondea para abajo y los pesos que sobran van a las partes con el resto más grande (y, si
 * empatan, a las primeras). Funciona igual con un total negativo (una pérdida).
 *
 * @param {number} total
 * @param {number[]} weights
 * @returns {number[]}
 */
export function splitWhole(total, weights) {
	const sum = weights.reduce((s, w) => s + Math.max(0, w), 0);
	if (!weights.length) return [];
	if (sum <= 0) return weights.map(() => 0);
	const sign = total < 0 ? -1 : 1;
	const abs = Math.abs(Math.round(total));
	const exact = weights.map((w) => (abs * Math.max(0, w)) / sum);
	const parts = exact.map(Math.floor);
	let left = abs - parts.reduce((s, p) => s + p, 0);
	const byRemainder = exact
		.map((x, i) => ({ i, r: x - Math.floor(x) }))
		.filter((x) => weights[x.i] > 0)
		.sort((a, b) => b.r - a.r || a.i - b.i);
	for (let k = 0; left > 0 && byRemainder.length; k = (k + 1) % byRemainder.length, left--) {
		parts[byRemainder[k].i] += 1;
	}
	return parts.map((p) => sign * p || 0);
}

// ---------------------------------------------------------------------------------------------
// El lugar

/**
 * Cómo cobra el lugar. `fijo`: un monto. `hora`: horas × precio por hora. `porcentaje`: un % de
 * los ingresos por entradas (y de los extras, si la cuenta lo dice: `extrasTo: 'porcentaje'`).
 * `porcentaje_minimo`: ese %, pero nunca menos que un mínimo, que es fijo (`minKind: 'fijo'`, `minAmount`) o por hora (`minKind: 'hora'`, horas × `rate`).
 *
 * @typedef {'fijo' | 'hora' | 'porcentaje' | 'porcentaje_minimo'} VenueKind
 */
export const VENUE_KINDS = /** @type {const} */ ([
	'fijo',
	'hora',
	'porcentaje',
	'porcentaje_minimo'
]);

/**
 * @typedef {object} VenueRule
 * @prop {VenueKind} kind
 * @prop {number} [amount] `fijo`
 * @prop {number} [hours] `hora` y el mínimo por hora (se carga en cada evento)
 * @prop {number} [rate] precio por hora (`hora` y el mínimo por hora)
 * @prop {number} [pct] `porcentaje` y `porcentaje_minimo`
 * @prop {'fijo' | 'hora'} [minKind]
 * @prop {number} [minAmount] el mínimo fijo
 */

/**
 * Adónde van los extras de la compra (gorrite, #642: «¿puedo elegir adónde van los extras?»):
 * `reparto` (lo de siempre: son ingresos como el resto), `lugar` (todo lo de los extras es del
 * lugar: un gasto más del lugar, no llega a la ganancia) o `porcentaje` (el lugar cobra su %
 * también sobre los extras).
 * @typedef {'reparto' | 'lugar' | 'porcentaje'} ExtrasTo
 */
export const EXTRAS_TO = /** @type {const} */ (['reparto', 'lugar', 'porcentaje']);

/** La regla de los talleres: 30 % de los ingresos para el lugar. */
export const DEFAULT_VENUE_RULE = Object.freeze(
	/** @type {VenueRule} */ ({ kind: 'porcentaje', pct: 30 })
);

/** @param {unknown} x */
const nonNeg = (x) => Math.max(0, Number(x) || 0);

/**
 * Una regla del lugar limpia (de un formulario o de la base). Lo que no es una regla da `null`.
 * @param {unknown} raw
 * @returns {VenueRule | null}
 */
export function cleanVenueRule(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const r = /** @type {Record<string, unknown>} */ (raw);
	const kind = /** @type {VenueKind} */ (r.kind);
	if (!VENUE_KINDS.includes(kind)) return null;
	/** @type {VenueRule} */
	const out = { kind };
	if (kind === 'fijo') out.amount = int(nonNeg(r.amount));
	if (kind === 'hora' || (kind === 'porcentaje_minimo' && r.minKind === 'hora')) {
		out.hours = Math.round(nonNeg(r.hours) * 100) / 100;
		out.rate = int(nonNeg(r.rate));
	}
	if (kind === 'porcentaje' || kind === 'porcentaje_minimo') {
		out.pct = Math.min(100, Math.round(nonNeg(r.pct) * 100) / 100);
	}
	if (kind === 'porcentaje_minimo') {
		out.minKind = r.minKind === 'hora' ? 'hora' : 'fijo';
		if (out.minKind === 'fijo') out.minAmount = int(nonNeg(r.minAmount));
	}
	return out;
}

/**
 * Lo que cobra el lugar con una regla, sobre `base` (los ingresos por entradas, con lo que cubrió
 * el Fondo). Los porcentajes se redondean al peso.
 *
 * @param {VenueRule | null | undefined} rule
 * @param {number} base
 * @returns {{ amount: number, byPct: number, min: number, usedMin: boolean }}
 */
export function venueCost(rule, base) {
	const r = cleanVenueRule(rule);
	const zero = { amount: 0, byPct: 0, min: 0, usedMin: false };
	if (!r) return zero;
	const perHour = int((r.hours ?? 0) * (r.rate ?? 0));
	if (r.kind === 'fijo') return { ...zero, amount: r.amount ?? 0 };
	if (r.kind === 'hora') return { ...zero, amount: perHour };
	const byPct = Math.max(0, Math.round((Math.max(0, base) * (r.pct ?? 0)) / 100));
	if (r.kind === 'porcentaje') return { ...zero, amount: byPct, byPct };
	const min = r.minKind === 'hora' ? perHour : (r.minAmount ?? 0);
	return { amount: Math.max(byPct, min), byPct, min, usedMin: min > byPct };
}

// ---------------------------------------------------------------------------------------------
// La cuenta

/**
 * Un gasto pagado (o por pagar). `paidBy`: el id de una parte, `caja`, u otro texto (quien
 * pagó, si no está en la cuenta); vacío, falta pagarlo. Nunca alias ni CBU.
 * @typedef {object} Payment
 * @prop {string} paidBy
 * @prop {string} paidAt fecha `AAAA-MM-DD`, o vacía
 */

/**
 * Una contratación (monitore, fotografe, técnica…). Si es del equipo de KV, `keep` dice si cobra
 * (`cobra`) o lo deja en la caja (`caja`).
 *
 * Cobra un monto fijo (`pay: 'fijo'`, `amount`) o un % de las ventas (`pay: 'ventas'`, `pct`),
 * nunca menos que `minAmount` (0: sin mínimo), como el lugar con `porcentaje_minimo`. Las ventas
 * que cuentan: las de todos los tipos de entrada (`allTypes`) o solo las de `types`, cada uno con
 * su parte (`share`, en %: un pase que cubre otros bloques cuenta en parte). Ver `feeCost`.
 * @typedef {Payment & { id: string, concept: string, amount: number, team: boolean, keep: 'cobra' | 'caja', pay: FeePay, pct: number, minAmount: number, allTypes: boolean, types: FeeType[] }} Fee
 */

/** @typedef {'fijo' | 'ventas'} FeePay */
/** @typedef {{ id: string, share: number }} FeeType */

/** @typedef {Payment & { id: string, concept: string, amount: number }} Expense */

/**
 * Otro ingreso (barra, sponsor, efectivo que no se cargó en la puerta): quién lo tiene.
 * @typedef {{ id: string, concept: string, amount: number, heldBy: string }} OtherIncome
 */

/**
 * Cómo se lleva lo suyo una parte del reparto: `pct`, un porcentaje de la ganancia; `fijo`, un
 * monto; `resto`, lo que sobra (entre todas las partes con `resto`, en partes iguales).
 * @typedef {'pct' | 'fijo' | 'resto'} PartRule
 */
export const PART_RULES = /** @type {const} */ (['pct', 'fijo', 'resto']);

/**
 * Qué es la parte, solo para los atajos y el nombre que se ve si no tiene (no cambia la cuenta):
 * `facilita` (une facilitadore: quien facilita o enseña), `produce` (quien co-produce con la Caja
 * KV) u otra (vacío).
 * @typedef {'' | 'facilita' | 'produce'} PartRole
 */

/**
 * Una parte del reparto de la ganancia: una persona, la producción, la Caja KV, otra
 * organización… La de id `caja` es la de la Caja KV (siempre del equipo).
 * @typedef {object} Part
 * @prop {string} id
 * @prop {string} name
 * @prop {boolean} team es del equipo de KV: lo suyo va a la Caja KV
 * @prop {PartRole} role
 * @prop {PartRule} rule
 * @prop {number} pct el % de la ganancia (`rule: 'pct'`)
 * @prop {number} amount el monto (`rule: 'fijo'`)
 * @prop {boolean} coversLoss pone si hay pérdida (con `loss: 'marcadas'`)
 */

/**
 * Quién pone si hay pérdida: todas las partes o solo las marcadas («Pone si hay pérdida»), cada
 * una según su parte (ver `lossWeights`). Sin ninguna marcada, la pone la Caja KV.
 * @typedef {'todes' | 'marcadas'} LossRule
 */

/** La producción de la regla de talleres: 30 % de la ganancia. */
export const USUAL_PRODUCTION_PCT = 30;

/**
 * Todo lo que se carga a mano de la cuenta de un evento (lo que se guarda en `event_accounts`).
 * @typedef {object} AccountData
 * @prop {VenueRule} venue
 * @prop {ExtrasTo} extrasTo adónde van los extras (por defecto, al reparto)
 * @prop {Payment} venuePayment
 * @prop {Fee[]} fees
 * @prop {Expense[]} expenses
 * @prop {OtherIncome[]} otherIncome
 * @prop {Part[]} parts el reparto, en el orden en que se ve
 * @prop {LossRule} loss
 * @prop {Record<string, string>} holders de cada fuente de plata (`IncomeRow.key`), quién la tiene
 */

/**
 * Una cuenta vacía, con la regla del lugar (la del perfil del lugar, si tiene) y la de talleres.
 * Sin partes, la ganancia queda en la Caja KV.
 * @param {VenueRule | null} [venueDefault]
 * @returns {AccountData}
 */
export function emptyAccount(venueDefault = null) {
	return {
		venue: { ...(venueDefault ?? DEFAULT_VENUE_RULE) },
		extrasTo: 'reparto',
		venuePayment: { paidBy: '', paidAt: '' },
		fees: [],
		expenses: [],
		otherIncome: [],
		parts: [],
		loss: 'marcadas',
		holders: {}
	};
}

/**
 * La cuenta que muestra Gastos y reparto: la guardada o, sin nada guardado, la vacía con la regla
 * por defecto del lugar ({@link emptyAccount}: la del perfil del lugar, si tiene; si no, la de
 * talleres). La misma para la página y para la ganancia estimada ($lib/admin/ganancia.js).
 * @param {AccountData | null | undefined} saved
 * @param {VenueRule | null} [venueDefault]
 * @returns {AccountData}
 */
export function shownAccount(saved, venueDefault = null) {
	return saved ?? emptyAccount(venueDefault);
}

const MAX_LINES = 100;
const MAX_PARTS = 30;
const MAX_TEXT = 120;
/** @param {unknown} s */
const str = (s) => String(s ?? '').slice(0, MAX_TEXT);
/** @param {unknown} s */
const date = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? String(s) : '');
/** @param {unknown} s */
const id = (s) =>
	String(s ?? '')
		.replace(/[^\w-]/g, '')
		.slice(0, 40);
/** @param {unknown} a */
const list = (a) => (Array.isArray(a) ? a.slice(0, MAX_LINES) : []);
/** Un porcentaje entre 0 y 100, con hasta 4 decimales. @param {unknown} x */
const pct = (x) => Math.min(100, Math.round(nonNeg(x) * 10000) / 10000);

/**
 * Una parte nueva, con lo que falta completado.
 * @param {Partial<Part> & { id: string }} p
 * @returns {Part}
 */
export function newPart(p) {
	return {
		name: '',
		team: false,
		role: '',
		rule: 'resto',
		pct: 0,
		amount: 0,
		coversLoss: false,
		...p
	};
}

/** La parte de la Caja KV. @param {Partial<Part>} [p] @returns {Part} */
export const cajaPart = (p = {}) =>
	newPart({ rule: 'pct', ...p, id: CAJA, name: CAJA_LABEL, team: true, role: '' });

/**
 * Las partes limpias (de la página o de la base). Una sola de la Caja KV (la primera).
 * @param {unknown} raw
 * @returns {Part[]}
 */
function cleanParts(raw) {
	/** @type {Part[]} */
	const out = [];
	for (const p of (Array.isArray(raw) ? raw : []).slice(0, MAX_PARTS)) {
		const partId = id(p?.id);
		if (partId === CAJA && out.some((x) => x.id === CAJA)) continue;
		/** @type {Part} */
		const part = {
			id: partId,
			name: str(p?.name),
			team: p?.team === true,
			role: p?.role === 'facilita' || p?.role === 'produce' ? p.role : '',
			rule: PART_RULES.includes(p?.rule) ? p.rule : 'resto',
			pct: pct(p?.pct),
			amount: int(nonNeg(p?.amount)),
			coversLoss: p?.coversLoss === true
		};
		out.push(partId === CAJA ? cajaPart(part) : part);
	}
	return out;
}

/**
 * Las partes de una cuenta guardada antes de que el reparto fuera una lista libre (#549, hasta
 * el 5/11): `split` (`productionPct`, `mode`, `lossBy`), `people` (les facilitadores) y
 * `coproducers` (su parte de la producción). Da las mismas cuentas:
 *
 * - la producción pasa a ser la Caja KV con su porcentaje (`productionPct` × lo que le queda de
 *   la producción) y cada co-productore con el suyo (`productionPct` × su parte);
 * - cada facilitadore, «lo que sobra» (partes iguales) o `(100 − productionPct)` × su porcentaje;
 * - sin facilitadores, todo era de la producción: la Caja KV se lleva lo que sobra y cada
 *   co-productore su parte del total;
 * - co-productores que sumaban más de 100 % ya eran un error: siguen avisando;
 * - «Quienes producen» (`lossBy: 'produccion'`) pasa a «Las marcadas», con la Caja KV y les
 *   co-productores marcades; «Todes, como la ganancia», a «Todes».
 *
 * @param {Record<string, any>} r
 * @returns {{ parts: Part[], loss: LossRule }}
 */
export function legacyParts(r) {
	const prodPct = pct(r.split?.productionPct ?? USUAL_PRODUCTION_PCT);
	const byPct = r.split?.mode === 'porcentajes';
	const people = list(r.people).slice(0, MAX_PARTS - 11);
	const cops = list(r.coproducers)
		.slice(0, 10)
		.map((c) => ({ id: id(c?.id), name: str(c?.name), share: pct(c?.share) }));
	const copSum = cops.reduce((t, c) => t + c.share, 0);
	/** @type {Part[]} */
	const parts = [];
	if (!people.length && copSum <= 100) {
		parts.push(cajaPart({ rule: 'resto', coversLoss: true }));
		for (const c of cops) {
			parts.push(
				newPart({
					id: c.id,
					name: c.name,
					role: 'produce',
					rule: 'pct',
					pct: c.share,
					coversLoss: true
				})
			);
		}
	} else {
		parts.push(
			cajaPart({ pct: pct((prodPct * Math.max(0, 100 - copSum)) / 100), coversLoss: true })
		);
		for (const c of cops) {
			parts.push(
				newPart({
					id: c.id,
					name: c.name,
					role: 'produce',
					rule: 'pct',
					// Si pasaban de 100 % ya era un error (no se podía cerrar): siguen avisando.
					pct: copSum > 100 ? c.share : pct((prodPct * c.share) / 100),
					coversLoss: true
				})
			);
		}
		for (const p of people) {
			parts.push(
				newPart({
					id: id(p?.id),
					name: str(p?.name),
					team: p?.team === true,
					role: 'facilita',
					rule: byPct ? 'pct' : 'resto',
					pct: byPct ? pct(((100 - prodPct) * nonNeg(p?.pct)) / 100) : 0
				})
			);
		}
	}
	return { parts, loss: r.split?.lossBy === 'todes' ? 'todes' : 'marcadas' };
}

/**
 * «Lo de siempre» (la regla de talleres): la producción (`productionPct`, 30 %) entre la Caja KV y
 * quienes co-producen (las partes `produce`), en partes iguales, y lo que sobra entre les
 * facilitadores (las partes `facilita`; si no hay, suma une). Si hay pérdida, la ponen quienes
 * producen. Las otras partes quedan como estaban, al final.
 *
 * @param {Part[]} parts
 * @param {() => string} makeId
 * @param {number} [productionPct]
 * @returns {Part[]}
 */
export function usualParts(parts, makeId, productionPct = USUAL_PRODUCTION_PCT) {
	const producers = parts.filter((p) => p.id !== CAJA && p.role === 'produce');
	let facilitators = parts.filter((p) => p.id !== CAJA && p.role === 'facilita');
	const others = parts.filter((p) => p.id !== CAJA && !p.role);
	const each = Math.floor((productionPct / (producers.length + 1)) * 100) / 100;
	if (!facilitators.length) facilitators = [newPart({ id: makeId(), role: 'facilita' })];
	return [
		cajaPart({ pct: pct(productionPct - each * producers.length), coversLoss: true }),
		...producers.map((p) => ({
			...p,
			rule: /** @type {const} */ ('pct'),
			pct: each,
			coversLoss: true
		})),
		...facilitators.map((p) => ({ ...p, rule: /** @type {const} */ ('resto'), coversLoss: false })),
		...others
	];
}

/**
 * Una contratación limpia. Las guardadas antes del % de las ventas cobran un monto fijo.
 * @param {any} f
 * @returns {Fee}
 */
function cleanFee(f) {
	/** @type {FeeType[]} */
	const types = [];
	for (const t of (Array.isArray(f?.types) ? f.types : []).slice(0, 50)) {
		const typeId = str(t?.id);
		if (typeId && !types.some((x) => x.id === typeId)) {
			types.push({ id: typeId, share: t?.share == null ? 100 : pct(t.share) });
		}
	}
	return {
		id: id(f?.id),
		concept: str(f?.concept),
		amount: int(nonNeg(f?.amount)),
		team: f?.team === true,
		keep: f?.keep === 'caja' ? 'caja' : 'cobra',
		pay: f?.pay === 'ventas' ? 'ventas' : 'fijo',
		pct: Math.min(100, Math.round(nonNeg(f?.pct) * 100) / 100),
		minAmount: int(nonNeg(f?.minAmount)),
		allTypes: f?.allTypes !== false,
		types,
		paidBy: str(f?.paidBy),
		paidAt: date(f?.paidAt)
	};
}

/**
 * Una contratación nueva, de monto fijo, con lo que falta completado.
 * @param {Partial<Fee> & { id: string }} f
 * @returns {Fee}
 */
export function newFee(f) {
	return cleanFee({ concept: '', amount: 0, ...f });
}

/**
 * Las ventas que cuentan para una contratación con un % de las ventas: todas (lo mismo que la base
 * del lugar sin extras: `presale + door + fondoUsed`) o las de los tipos elegidos, cada uno con su
 * parte. Se redondea al peso una sola vez, al final.
 *
 * @param {Pick<Fee, 'allTypes' | 'types'>} fee
 * @param {Pick<Income, 'presale' | 'door' | 'fondoUsed' | 'sales'>} income
 * @returns {number | null} `null` si no se puede saber (una foto sin ventas por tipo)
 */
export function feeSales(fee, income) {
	if (fee.allTypes) return int(income.presale) + int(income.door) + int(income.fondoUsed);
	if (!income.sales) return null;
	const sales = income.sales;
	return Math.round(fee.types.reduce((s, t) => s + ((sales[t.id] ?? 0) * t.share) / 100, 0));
}

/**
 * Lo que cobra una contratación: su monto fijo o, con `pay: 'ventas'`, lo mayor entre su % de las
 * ventas que cuentan y su mínimo (la misma cuenta que el lugar, `venueCost`). Si no se pueden saber
 * las ventas por tipo (una foto vieja), el monto guardado.
 *
 * @param {Fee} fee
 * @param {Pick<Income, 'presale' | 'door' | 'fondoUsed' | 'sales'>} income
 * @returns {{ amount: number, base: number, byPct: number, min: number, usedMin: boolean }}
 */
export function feeCost(fee, income) {
	const fixed = { amount: fee.amount, base: 0, byPct: 0, min: 0, usedMin: false };
	if (fee.pay !== 'ventas') return fixed;
	const base = feeSales(fee, income);
	if (base === null) return fixed;
	const rule = {
		kind: /** @type {const} */ ('porcentaje_minimo'),
		pct: fee.pct,
		minAmount: fee.minAmount
	};
	return { ...venueCost(rule, base), base };
}

/**
 * «35 % de $ 76.875 = $ 26.906; cobra el mínimo» (cómo se calculó lo de una contratación con un %
 * de las ventas).
 * @param {Pick<Fee, 'pct'>} fee
 * @param {ReturnType<typeof feeCost>} cost
 * @param {(n: number) => string} [fmt]
 */
export function feeCostText(fee, cost, fmt = fmtARS) {
	const text = `${fmtPct(fee.pct)} % de ${fmt(cost.base)} = ${fmt(cost.byPct)}`;
	return cost.usedMin ? `${text}; cobra el mínimo` : text;
}

/**
 * Lo de una contratación en una línea: «$ 10.000 fijo» o «35 % de las ventas de Taller y Pase
 * completo · mínimo $ 35.000 · cobra el mínimo» (el resumen de la página y del conector). Con
 * `shares`, cada tipo que cuenta en parte lleva su parte: «Pase completo (62,5 %)».
 *
 * @param {Fee} fee
 * @param {{ usedMin: boolean } | undefined} cost
 * @param {(id: string) => string} typeName
 * @param {{ shares?: boolean, fmt?: (n: number) => string }} [opts]
 */
export function feeSummaryText(fee, cost, typeName, { shares = false, fmt = fmtARS } = {}) {
	if (fee.pay !== 'ventas') return `${fmt(fee.amount)} fijo`;
	const names = fee.types.map(
		(t) => typeName(t.id) + (shares && t.share !== 100 ? ` (${fmtPct(t.share)} %)` : '')
	);
	const list =
		names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`;
	return [
		`${fmtPct(fee.pct)} % de las ventas` + (fee.allTypes || !list ? '' : ` de ${list}`),
		fee.minAmount ? `mínimo ${fmt(fee.minAmount)}` : '',
		cost?.usedMin ? 'cobra el mínimo' : ''
	]
		.filter(Boolean)
		.join(' · ');
}

/**
 * La parte sugerida de un tipo de entrada que se marca, según los precios de hoy: si ya cuentan
 * enteros otros tipos (por ejemplo, el taller), es un pase que cubre también otros bloques, y
 * cuenta en proporción a su precio: los enteros sobre los enteros más los que no cuentan y son más
 * baratos que él (los otros bloques del pase). Un taller a $ 25.000 y otro bloque a $ 15.000: el
 * pase cuenta 25 / (25 + 15) = 62,5 %. Si no, 100 %.
 *
 * @param {{ id: string, price: number }[]} ticketTypes
 * @param {FeeType[]} chosen los tipos ya marcados
 * @param {string} typeId el que se marca
 */
export function suggestShare(ticketTypes, chosen, typeId) {
	const price = (/** @type {string} */ x) => int(ticketTypes.find((t) => t.id === x)?.price);
	const own = price(typeId);
	const whole = chosen
		.filter((t) => t.id !== typeId && t.share >= 100)
		.reduce((s, t) => s + price(t.id), 0);
	const others = ticketTypes
		.filter((t) => t.id !== typeId && !chosen.some((c) => c.id === t.id) && int(t.price) < own)
		.reduce((s, t) => s + int(t.price), 0);
	if (whole <= 0 || others <= 0) return 100;
	return pct((whole * 100) / (whole + others));
}

/**
 * Una cuenta limpia (lo que manda la página, o lo leído de la base). Saca lo que no va, recorta
 * textos y listas, y completa lo que falta. Una cuenta guardada con el reparto de antes (sin
 * `parts`) pasa a partes (`legacyParts`).
 *
 * @param {unknown} raw
 * @returns {AccountData}
 */
export function cleanAccount(raw) {
	const r = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
	const base = emptyAccount();
	/** @param {any} p @returns {Payment} */
	const payment = (p) => ({ paidBy: str(p?.paidBy), paidAt: date(p?.paidAt) });
	const holders = /** @type {Record<string, string>} */ ({});
	if (r.holders && typeof r.holders === 'object') {
		for (const [k, v] of Object.entries(r.holders).slice(0, 20)) holders[id(k)] = str(v);
	}
	// La forma de antes: `split`, `people` y `coproducers`, sin partes.
	const legacy =
		!(Array.isArray(r.parts) && r.parts.length) &&
		Boolean(r.split || Array.isArray(r.people) || Array.isArray(r.coproducers));
	const split = legacy
		? legacyParts(r)
		: { parts: cleanParts(r.parts), loss: r.loss === 'todes' ? 'todes' : base.loss };
	return {
		venue: cleanVenueRule(r.venue) ?? base.venue,
		// Una cuenta guardada con la casilla de antes (`venueOnExtras`) pasa a `porcentaje`.
		extrasTo: EXTRAS_TO.includes(r.extrasTo)
			? r.extrasTo
			: r.venueOnExtras === true
				? 'porcentaje'
				: 'reparto',
		venuePayment: payment(r.venuePayment),
		fees: list(r.fees).map(cleanFee),
		expenses: list(r.expenses).map((x) => ({
			id: id(x?.id),
			concept: str(x?.concept),
			amount: int(nonNeg(x?.amount)),
			...payment(x)
		})),
		otherIncome: list(r.otherIncome).map((x) => ({
			id: id(x?.id),
			concept: str(x?.concept),
			amount: int(nonNeg(x?.amount)),
			heldBy: str(x?.heldBy)
		})),
		parts: split.parts,
		loss: /** @type {LossRule} */ (split.loss),
		holders
	};
}

/**
 * El nombre que se ve de cada parte: el suyo, o «Facilitadore 2», «Co-productore 1», «Parte 3»
 * (contando las del mismo tipo). La de la Caja KV, siempre «Caja KV».
 * @param {Pick<Part, 'id' | 'name' | 'role'>[]} parts
 * @returns {string[]}
 */
export function partNames(parts) {
	/** @type {Record<string, number>} */
	const seen = {};
	return parts.map((p) => {
		const n = (seen[p.role] = (seen[p.role] ?? 0) + 1);
		if (p.id === CAJA) return CAJA_LABEL;
		const fallback =
			p.role === 'facilita' ? 'Facilitadore' : p.role === 'produce' ? 'Co-productore' : 'Parte';
		return p.name.trim() || `${fallback} ${n}`;
	});
}

/**
 * @typedef {object} Share
 * @prop {string} id
 * @prop {string} name
 * @prop {boolean} team del equipo de KV (o la Caja KV misma): lo suyo va a la Caja KV
 * @prop {PartRole} role
 * @prop {number} amount lo suyo de la ganancia; con pérdida, negativo: lo que pone
 */

/** Para que 0,1 + 0,2 no quede en 0,30000000000000004 y redondee para abajo un peso de más. */
const EPS = 1e-6;
/** @param {number} x */
const down = (x) => Math.floor(x + EPS);
/** @param {number} x */
const round4 = (x) => Math.round(x * 10000) / 10000;

/**
 * El peso de cada parte para repartir una pérdida, «según su parte»: su porcentaje; las de «lo que
 * sobra» se reparten en partes iguales el porcentaje que queda (100 − la suma de los
 * porcentajes); un monto fijo, nada (se lleva lo suyo solo si hay ganancia: lo que se paga igual
 * va en Contrataciones).
 * @param {Part[]} parts
 */
export function lossWeights(parts) {
	const pctSum = parts.filter((p) => p.rule === 'pct').reduce((t, p) => t + p.pct, 0);
	const rest = parts.filter((p) => p.rule === 'resto').length;
	const restPct = Math.max(0, 100 - pctSum);
	return parts.map((p) => (p.rule === 'pct' ? p.pct : p.rule === 'resto' ? restPct / rest : 0));
}

/**
 * El reparto de la ganancia entre las partes, en pesos enteros. Primero los porcentajes (de la
 * ganancia) y los montos fijos; lo que queda, entre las partes de «lo que sobra», en partes
 * iguales. Cada parte se redondea para abajo; lo de las partes del equipo de KV va a la Caja KV,
 * y la Caja KV se queda con los pesos del redondeo (y con todo si no hay partes).
 *
 * Avisa (`problem`, y entonces no reparte: todo queda en la Caja KV) si los porcentajes pasan de
 * 100 %, si los montos fijos (o con los porcentajes) pasan de la ganancia, o si sobra plata y
 * ninguna parte se lleva «lo que sobra» (`unassigned`: lo sin repartir).
 *
 * Con pérdida la ponen todas las partes o las marcadas (`loss`), según su parte
 * (`lossWeights`; si ninguna tiene parte, en partes iguales). Sin ninguna, la pone la Caja KV.
 * Cada una pone lo suyo redondeado para abajo y la Caja KV, lo que falta.
 *
 * @param {number} profit
 * @param {Part[]} parts
 * @param {LossRule} loss
 * @returns {{ shares: Share[], caja: number, unassigned: number, problem: string }}
 */
export function splitProfit(profit, parts, loss) {
	const names = partNames(parts);
	/** @param {number[]} amounts @param {string} [problem] @param {number} [unassigned] */
	const result = (amounts, problem = '', unassigned = 0) => {
		const shares = parts.map((p, i) => ({
			id: p.id,
			name: names[i],
			team: p.id === CAJA || p.team,
			role: p.role,
			amount: amounts[i] ?? 0
		}));
		const handed = shares.filter((s) => !s.team).reduce((t, s) => t + s.amount, 0);
		return { shares, caja: profit - handed, unassigned, problem };
	};
	const pctSum = round4(parts.filter((p) => p.rule === 'pct').reduce((t, p) => t + p.pct, 0));
	if (pctSum > 100) {
		return result([], `Los porcentajes suman ${fmtPct(pctSum)} %: no pueden pasar de 100 %.`);
	}
	if (profit === 0 || !parts.length) return result([]);
	if (profit < 0) {
		const weights = lossWeights(parts);
		const chosen = parts.map((p) => loss === 'todes' || p.coversLoss);
		if (!chosen.some(Boolean)) return result([]);
		let w = weights.map((x, i) => (chosen[i] ? x : 0));
		if (w.every((x) => x <= 0)) w = chosen.map((c) => (c ? 1 : 0));
		const sum = w.reduce((t, x) => t + x, 0);
		return result(w.map((x) => -down((-profit * x) / sum) || 0));
	}
	const fixed = parts.filter((p) => p.rule === 'fijo').reduce((t, p) => t + p.amount, 0);
	const byPct = (profit * pctSum) / 100;
	if (fixed > profit) {
		return result(
			[],
			`Los montos fijos suman ${fmtARS(fixed)}: es más que la ganancia (${fmtARS(profit)}).`
		);
	}
	if (fixed + byPct > profit + EPS) {
		return result(
			[],
			`Los porcentajes (${fmtARS(Math.round(byPct))}) y los montos fijos (${fmtARS(fixed)}) se llevan más que la ganancia (${fmtARS(profit)}).`
		);
	}
	const rest = Math.max(0, down(profit - fixed - byPct));
	const restCount = parts.filter((p) => p.rule === 'resto').length;
	if (!restCount && rest > 0) {
		return result(
			[],
			`Sin repartir: ${fmtARS(rest)}. Sumá una parte que se lleve «lo que sobra» o ajustá los porcentajes.`,
			rest
		);
	}
	return result(
		parts.map((p) =>
			p.rule === 'pct'
				? down((profit * p.pct) / 100)
				: p.rule === 'fijo'
					? p.amount
					: down(rest / restCount)
		)
	);
}

/** @param {number} x */
const fmtPct = (x) => String(x).replace('.', ',');

/**
 * @typedef {object} Party alguien en la cuenta final: la Caja KV, une facilitadore, el Fondo, el
 *   lugar o alguien a quien se le debe un gasto o una contratación.
 * @prop {string} id
 * @prop {string} name
 * @prop {'caja' | 'parte' | 'fondo' | 'pendiente'} kind
 * @prop {number} share lo que le toca (su parte, o lo que se le debe)
 * @prop {number} paid lo que ya puso (gastos que pagó)
 * @prop {number} held la plata del evento que tiene (su cuenta de MP, su alias, la caja de la puerta)
 * @prop {number} balance share + paid − held: positivo, le tienen que pasar; negativo, tiene que pasar
 */

/**
 * La cuenta entera de un evento.
 *
 * @param {Income} income
 * @param {AccountData} data
 */
export function computeAccount(income, data) {
	const fondo = fondoNet(income);
	// La base del % del lugar: lo que pagó la gente por las entradas más lo que cubrió el Fondo,
	// sin los aportes al Fondo ni la comisión de MP («IIBB con fondo» de las planillas).
	const ticketIncome = income.presale + income.door + income.fondoUsed;
	// Los extras (a precio de lista, sin el recargo) suman a los ingresos. Si van al lugar, todo lo
	// suyo es un gasto del lugar; con `porcentaje`, entran en la base del % del lugar. Una foto de
	// antes de los extras no los tiene.
	const extras = int(income.extras);
	const extrasToVenue = data.extrasTo === 'lugar' ? extras : 0;
	const venueBase = ticketIncome + (data.extrasTo === 'porcentaje' ? extras : 0);
	const otherIncome = data.otherIncome.reduce((s, x) => s + x.amount, 0);
	const totalIncome = ticketIncome + extras + otherIncome;
	const venue = venueCost(data.venue, venueBase);
	// Lo de cada contratación (en el orden de `data.fees`): su monto fijo o su % de las ventas.
	const feeCosts = data.fees.map((f) => feeCost(f, income));
	const fees = data.fees
		.map((f, i) => ({ ...f, amount: feeCosts[i].amount }))
		.filter((f) => f.amount > 0);
	const expenses = data.expenses.filter((x) => x.amount > 0);
	const feesTotal = fees.reduce((s, f) => s + f.amount, 0);
	const expensesTotal = expenses.reduce((s, x) => s + x.amount, 0);
	// Lo del lugar: lo que cobra por su regla más los extras, si van todos para el lugar.
	const venueTotal = venue.amount + extrasToVenue;
	const allExpenses = venueTotal + feesTotal + expensesTotal;
	const profit = totalIncome - allExpenses;
	const split = splitProfit(profit, data.parts, data.loss);
	// Lo que las contrataciones del equipo dejan en la caja: va a la Caja KV.
	const feesToCaja = fees
		.filter((f) => f.team && f.keep === 'caja')
		.reduce((s, f) => s + f.amount, 0);
	const caja = split.caja + feesToCaja;

	/** @type {Party[]} */
	const parties = [
		{ id: CAJA, name: CAJA_LABEL, kind: 'caja', share: caja, paid: 0, held: 0, balance: 0 }
	];
	// Cada parte (menos la Caja KV misma) puede tener plata o haber pagado algo; lo suyo, si es del
	// equipo, ya está en la Caja KV.
	for (const s of split.shares) {
		if (s.id === CAJA) continue;
		parties.push({
			id: s.id,
			name: s.name,
			kind: 'parte',
			share: s.team ? 0 : s.amount,
			paid: 0,
			held: 0,
			balance: 0
		});
	}
	const byId = new Map(parties.map((p) => [p.id, p]));
	/**
	 * Quien tiene plata o pagó algo: una parte de la cuenta, la Caja KV, o alguien más (se suma
	 * como parte, con su nombre).
	 * @param {string} who
	 */
	const party = (who) => {
		const key = who.trim();
		const found =
			byId.get(key) ?? parties.find((p) => p.kind === 'pendiente' && p.id === `otro:${key}`);
		if (found) return found;
		/** @type {Party} */
		const p = {
			id: `otro:${key}`,
			name: key,
			kind: 'pendiente',
			share: 0,
			paid: 0,
			held: 0,
			balance: 0
		};
		parties.push(p);
		return p;
	};
	if (fondo !== 0) {
		// El Fondo «tiene» lo que cubrió (nadie lo cobró) y le toca lo que recibió en aportes.
		parties.push({
			id: 'fondo',
			name: 'Fondo Kinky Vibe',
			kind: 'fondo',
			share: income.fondoContributed,
			paid: 0,
			held: income.fondoUsed,
			balance: 0
		});
	}
	// La plata cobrada: cada fuente la tiene alguien (sin la comisión de MP: se la quedó MP), con los
	// extras de esa fuente (entraron con el mismo pago). Sin elegir, la Caja KV.
	// Las diferencias cobradas entran a la misma cuenta de Mercado Pago que las ventas online: sin
	// elegir, las tiene quien tiene esas.
	for (const row of income.rows) {
		const holder =
			data.holders[row.key] || (row.key === 'diferencia' ? data.holders.mercadopago : '') || CAJA;
		party(holder).held += row.amount + int(row.extras) - row.mpFee;
	}
	for (const x of data.otherIncome) if (x.amount > 0) party(x.heldBy || CAJA).held += x.amount;
	/**
	 * Un pago: si alguien ya lo pagó, lo puso; si falta, se le debe a quien cobra.
	 * @param {Payment} p @param {number} amount @param {string} payee
	 */
	const pay = (p, amount, payee) => {
		if (p.paidBy.trim()) party(p.paidBy).paid += amount;
		else party(payee).share += amount;
	};
	if (venue.amount > 0) pay(data.venuePayment, venue.amount, 'Lugar');
	// Los extras que son del lugar: quien tiene esa plata se la pasa al lugar.
	if (extrasToVenue > 0) party('Lugar').share += extrasToVenue;
	for (const f of fees) {
		if (f.team && f.keep === 'caja') continue;
		pay(f, f.amount, f.concept.trim() || 'Contratación');
	}
	for (const x of expenses) pay(x, x.amount, x.concept.trim() || 'Gasto sin nombre');
	for (const p of parties) p.balance = p.share + p.paid - p.held;
	return {
		fondo,
		ticketIncome,
		extras,
		venueBase,
		extrasToVenue,
		otherIncome,
		totalIncome,
		venue,
		venueTotal,
		feeCosts,
		feesTotal,
		feesToCaja,
		expensesTotal,
		allExpenses,
		profit,
		split,
		caja,
		parties,
		transfers: split.problem ? [] : settleUp(parties)
	};
}

/**
 * Quién le pasa cuánto a quién para quedar a mano: el que más debe le paga al que más le deben,
 * hasta que no quede nada. Da a lo sumo una transferencia menos que la cantidad de partes (no
 * siempre la cantidad mínima posible, pero casi siempre sí, y es fácil de seguir).
 *
 * @param {Pick<Party, 'id' | 'name' | 'balance'>[]} parties
 * @returns {{ from: string, fromName: string, to: string, toName: string, amount: number }[]}
 */
export function settleUp(parties) {
	const owes = parties
		.filter((p) => p.balance < 0)
		.map((p) => ({ ...p, left: -p.balance }))
		.sort((a, b) => b.left - a.left);
	const gets = parties
		.filter((p) => p.balance > 0)
		.map((p) => ({ ...p, left: p.balance }))
		.sort((a, b) => b.left - a.left);
	/** @type {{ from: string, fromName: string, to: string, toName: string, amount: number }[]} */
	const out = [];
	let i = 0;
	let j = 0;
	while (i < owes.length && j < gets.length) {
		const amount = Math.min(owes[i].left, gets[j].left);
		if (amount > 0)
			out.push({
				from: owes[i].id,
				fromName: owes[i].name,
				to: gets[j].id,
				toName: gets[j].name,
				amount
			});
		owes[i].left -= amount;
		gets[j].left -= amount;
		if (owes[i].left === 0) i++;
		if (gets[j].left === 0) j++;
	}
	return out;
}

/**
 * La cuenta como se guarda en la foto del cierre: cada contratación con un % de las ventas lleva en
 * `amount` lo que cobró al cerrar (las ventas por tipo también quedan en la foto, en `income.sales`).
 * @param {AccountData} data
 * @param {ReturnType<typeof computeAccount>} result
 * @returns {AccountData}
 */
export function closingData(data, result) {
	return {
		...data,
		fees: data.fees.map((f, i) =>
			f.pay === 'ventas' ? { ...f, amount: result.feeCosts[i]?.amount ?? f.amount } : f
		)
	};
}

/**
 * El renglón del resumen que se guarda al cerrar la cuenta (`event_account_closings`), con las
 * columnas de las planillas. `extras` no es una columna de la tabla (no hizo falta migración): se
 * lee de la foto (`income.extras`, ver `listClosings`); `income_total` ya los suma.
 *
 * @param {Income} income
 * @param {ReturnType<typeof computeAccount>} result
 */
export function closingSummary(income, result) {
	return {
		tickets: income.tickets,
		presale: income.presale,
		door: income.door,
		fondo_net: result.fondo,
		extras: result.extras,
		other_income: result.otherIncome,
		income_total: result.totalIncome,
		venue: result.venueTotal,
		fees: result.feesTotal,
		other_expenses: result.expensesTotal,
		expenses_total: result.allExpenses,
		caja: result.caja,
		profit: result.profit
	};
}

/** @typedef {ReturnType<typeof closingSummary>} ClosingSummary */

/**
 * Los resúmenes cerrados de un año, por mes (el del evento) y el total.
 *
 * @param {(ClosingSummary & { event_date: string })[]} rows
 */
export function yearSummary(rows) {
	const keys = /** @type {(keyof ClosingSummary)[]} */ ([
		'tickets',
		'presale',
		'door',
		'fondo_net',
		'extras',
		'other_income',
		'income_total',
		'venue',
		'fees',
		'other_expenses',
		'expenses_total',
		'caja',
		'profit'
	]);
	const zero = () =>
		/** @type {ClosingSummary & { events: number }} */ (
			Object.fromEntries([['events', 0], ...keys.map((k) => [k, 0])])
		);
	/** @type {Map<string, ClosingSummary & { events: number }>} */
	const months = new Map();
	const total = zero();
	for (const r of rows) {
		const month = String(r.event_date).slice(0, 7);
		const m = months.get(month) ?? zero();
		m.events += 1;
		total.events += 1;
		for (const k of keys) {
			m[k] += Number(r[k]) || 0;
			total[k] += Number(r[k]) || 0;
		}
		months.set(month, m);
	}
	return {
		months: [...months.entries()]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([month, sums]) => ({ month, ...sums })),
		total
	};
}

/**
 * Lo que le tocó a cada parte en los cierres de un año: la Caja KV (su columna del cierre, con lo
 * de las partes del equipo y las contrataciones que quedan en la caja) y cada parte de afuera del
 * equipo, por nombre (sin distinguir mayúsculas). Sale de la foto de cada cierre (la cuenta se
 * vuelve a hacer con lo guardado). Con pérdida, lo que puso cuenta en negativo. Tiene nombres de
 * personas: solo para la página de admins, nunca para un CSV.
 *
 * @param {{ caja: number, snapshot: unknown }[]} closings
 * @returns {{ rows: { name: string, team: boolean, events: number, amount: number }[], skipped: number }}
 */
export function yearShares(closings) {
	/** @type {Map<string, { name: string, team: boolean, events: number, amount: number }>} */
	const map = new Map();
	/** @param {string} key @param {string} name @param {boolean} team @param {number} amount */
	const add = (key, name, team, amount) => {
		const r = map.get(key) ?? { name, team, events: 0, amount: 0 };
		r.events += 1;
		r.amount += amount;
		map.set(key, r);
	};
	let skipped = 0;
	for (const c of closings) {
		add(CAJA, CAJA_LABEL, true, Number(c.caja) || 0);
		const snap = /** @type {{ income?: unknown, data?: unknown } | null} */ (c.snapshot);
		const income = cleanIncome(snap?.income);
		if (!income || !snap?.data) {
			skipped += 1;
			continue;
		}
		const { split } = computeAccount(income, cleanAccount(snap.data));
		for (const s of split.shares) {
			if (s.team || s.id === CAJA) continue;
			add(`parte:${s.name.trim().toLocaleLowerCase('es')}`, s.name.trim(), false, s.amount);
		}
	}
	const rows = [...map.values()].sort(
		(a, b) => Number(b.team) - Number(a.team) || b.amount - a.amount
	);
	return { rows, skipped };
}

/**
 * Las columnas del CSV de Cuentas del año: una fila por cierre, sin nada de las partes.
 * @type {ReadonlyArray<import('$lib/admin/csv.js').CsvColumn<any>>}
 */
export const CLOSINGS_CSV_COLUMNS = Object.freeze([
	{ key: 'event_date', label: 'fecha' },
	{ key: 'event_title', label: 'evento' },
	{ key: 'income_total', label: 'ingresos' },
	{ key: 'expenses_total', label: 'gastos' },
	{ key: 'profit', label: 'ganancia' },
	{ key: 'caja', label: 'caja_kv' }
]);
