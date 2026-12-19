/**
 * `GET /api/fondo/propinas-total?mes=AAAA-MM`: cuánto entró en propinas al Fondo en un «mes
 * Fondo», para el porcentaje de fondo.kinkyvibe.ar (issue #265, docs/propinas.md).
 *
 * En orden:
 * 1. `x-fondo-secret` = FONDO_MAIL_SECRET, el mismo chequeo en tiempo constante que
 *    `/api/fondo/mi-link` (`isValidFondoSecret`). Sin secreto configurado o con uno incorrecto: 401.
 * 2. `mes` con forma `AAAA-MM` (mes 01 a 12): si no, 400.
 * 3. La suma de las propinas al Fondo **aprobadas** cuya fecha de aprobación (`approved_at`) cae en
 *    ese mes Fondo (`fondoTipTotals`, la misma definición que el panel). Las reembolsadas no
 *    cuentan (su estado ya no es `approved`), así que el total de un mes cerrado puede bajar. Si la
 *    base falla: 503.
 *
 * Cuentan todas las propinas al Fondo de Mercado Pago: las del pie de las publicaciones y las «Una
 * vez» que llegan desde fondo.kinkyvibe.ar (`source = 'fondo'`). La respuesta no tiene nombres,
 * mails, mensajes ni ids de pago ni de órdenes: solo `{ total, count, month, updatedAt }` y las
 * partes de abajo.
 * `Cache-Control: private, max-age=300` (nunca en un caché compartido).
 *
 * Con el interruptor `paypal` prendido se suma `paypal: { usd, ars, count }`: las propinas al Fondo
 * con PayPal aprobadas en ese mes, en dólares netos y en pesos estimados con el ajuste de ahora
 * ($lib/server/paypal/index.js). `total` y `count` siguen siendo solo de Mercado Pago: el Fondo
 * suma `paypal.ars` aparte. Apagado, la respuesta es la de siempre, sin `paypal`.
 *
 * Siempre van además (issue #878, decisiones 0044 y 0071; en ceros si no hay nada) lo que las
 * entradas mandan al Fondo, sin restar nunca lo que el Fondo cubre (`fondoOrderTotals`):
 * - `aportes_entradas: { ars, count }`: el aporte de las entradas solidarias / Sugar
 *   (`fondo_contribution`) de las órdenes **aprobadas**, en el mes de la venta como lo cuenta el
 *   panel (`SALE_AT_SQL`: el comienzo del evento, o la compra si el evento ya no está).
 * - `donadas: { ars, count }`: las compras donadas con «Donar al Fondo», por `donated_at`, con
 *   `donated_amount`. Una orden donada queda `refunded`, así que su aporte no cuenta también arriba.
 * El Fondo suma `aportes_entradas.ars + donadas.ars` aparte, como `paypal.ars`.
 */
import { logDBError } from '$lib/server/db';
import { fondoTipTotals } from '$lib/server/propinas/index.js';
import { getAdjustment, paypalTipTotals } from '$lib/server/paypal/index.js';
import { isValidFondoSecret } from './miLink.js';
import { arMidnight } from '$lib/utils/dates.js';
import { FONDO_CONTRIBUTION_SQL } from '$lib/utils/donation.js';
import { SALE_AT_SQL } from '$lib/server/admin/saleMonth.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

/** `AAAA-MM`, con el mes entre 01 y 12. */
export const FONDO_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** El mes Fondo empieza el día 5. */
const FONDO_MONTH_START_DAY = 5;

/**
 * El rango de un mes Fondo, en ms: desde el 5 de ese mes a las 00:00 de Argentina (inclusive)
 * hasta el 5 del mes siguiente a las 00:00 de Argentina (exclusive), o sea hasta el 4 a las
 * 23:59:59.999. `2026-10` = 2026-10-05T03:00:00Z a 2026-11-05T03:00:00Z. Con otra forma: `null`.
 *
 * @param {string} mes
 * @returns {{ from: number, to: number } | null}
 */
export function fondoMonthRange(mes) {
	if (typeof mes !== 'string' || !FONDO_MONTH_RE.test(mes)) return null;
	const year = Number(mes.slice(0, 4));
	const month = Number(mes.slice(5, 7)); // 1 a 12
	// arMidnight (como Date.UTC) pasa diciembre + 1 a enero del año siguiente solo.
	const from = arMidnight(year, month - 1, FONDO_MONTH_START_DAY);
	const to = arMidnight(year, month, FONDO_MONTH_START_DAY);
	return { from, to };
}

/** @typedef {{ ars: number, count: number }} FondoPart */

/**
 * Lo que las entradas mandan al Fondo en un mes Fondo, con la definición de «Aportes al fondo» del
 * panel (`FONDO_CONTRIBUTION_SQL`), separado en dos partes que no se pisan:
 * - `aportesEntradas`: órdenes `approved` con aporte, por el momento de la venta del panel
 *   (`SALE_AT_SQL`, docs/panel.md «Ventas por mes»). Una reembolsada no cuenta (ya no está
 *   aprobada).
 * - `donadas`: órdenes `refunded` con `donated_at` en el mes; `FONDO_CONTRIBUTION_SQL` da su
 *   `donated_amount`. Su `fondo_contribution` no suma en `aportesEntradas`: ya no está aprobada.
 *
 * @param {D1Database} db
 * @param {{ from: number, to: number }} range
 * @returns {Promise<{ aportesEntradas: FondoPart, donadas: FondoPart }>}
 */
export async function fondoOrderTotals(db, { from, to }) {
	const [aportes, donadas] = await db.batch([
		db
			.prepare(
				`SELECT COUNT(*) AS count, COALESCE(SUM(${FONDO_CONTRIBUTION_SQL}), 0) AS ars FROM orders o
				WHERE status = 'approved' AND COALESCE(fondo_contribution, 0) > 0
					AND ${SALE_AT_SQL} >= ?1 AND ${SALE_AT_SQL} < ?2`
			)
			.bind(from, to),
		db
			.prepare(
				`SELECT COUNT(*) AS count, COALESCE(SUM(${FONDO_CONTRIBUTION_SQL}), 0) AS ars FROM orders o
				WHERE status = 'refunded' AND donated_at IS NOT NULL
					AND donated_at >= ?1 AND donated_at < ?2`
			)
			.bind(from, to)
	]);
	/** @param {any} result @returns {FondoPart} */
	const read = (result) => {
		const row = result?.results?.[0];
		return { ars: Number(row?.ars ?? 0), count: Number(row?.count ?? 0) };
	};
	return { aportesEntradas: read(aportes), donadas: read(donadas) };
}

/**
 * Respuesta sin detalle (cuerpo vacío) y sin caché.
 * @param {number} status
 */
function bare(status) {
	return new Response(null, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * Atiende el pedido entero (la ruta solo junta el entorno).
 *
 * @param {{
 *   request: Request,
 *   url: URL,
 *   secret: string | undefined,
 *   db: D1Database | null | undefined,
 *   now?: number,
 *   paypal?: boolean | (() => Promise<boolean>)
 * }} input `paypal`: si se suma lo de PayPal (el interruptor; se lee recién después del secreto).
 * @returns {Promise<Response>}
 */
export async function handlePropinasTotal({
	request,
	url,
	secret,
	db,
	now = Date.now(),
	paypal = false
}) {
	if (!(await isValidFondoSecret(request.headers.get('x-fondo-secret'), secret))) {
		return bare(401);
	}
	const mes = url.searchParams.get('mes') ?? '';
	const range = fondoMonthRange(mes);
	if (!range) return bare(400);
	if (!db) return bare(503);
	let totals;
	/** @type {Awaited<ReturnType<typeof fondoOrderTotals>>} */
	let orderTotals;
	/** @type {{ usd: number, ars: number, count: number } | null} */
	let paypalTotals = null;
	try {
		totals = await fondoTipTotals(db, range);
		orderTotals = await fondoOrderTotals(db, range);
		if (typeof paypal === 'function' ? await paypal() : paypal) {
			const { pct } = await getAdjustment(db);
			paypalTotals = await paypalTipTotals(db, range, pct);
		}
	} catch (error) {
		logDBError('fondo propinas-total', error);
		return bare(503);
	}
	return Response.json(
		{
			total: totals.total,
			count: totals.count,
			month: mes,
			updatedAt: new Date(now).toISOString(),
			...(paypalTotals ? { paypal: paypalTotals } : {}),
			aportes_entradas: orderTotals.aportesEntradas,
			donadas: orderTotals.donadas
		},
		{ headers: { 'cache-control': 'private, max-age=300' } }
	);
}
