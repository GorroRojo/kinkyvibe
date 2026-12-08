/**
 * Hasta cuándo se puede pedir la devolución de una compra (la política de `refundPolicy`,
 * src/lib/utils/tickets.js).
 *
 * Una sola regla: hasta el final (23:59:59, hora de Argentina) del **5.º día hábil antes del día
 * del evento**. El día del evento no cuenta: se cuenta para atrás desde el día anterior. Los días
 * hábiles son los de la organización (`TRANSFER_WORKING_DAYS`, de martes a sábado, decisión 0031)
 * y, como ahí, los feriados no se tienen en cuenta. En un taller en varias partes, el evento es el
 * que se compra (la parte 1).
 *
 * Ejemplo: evento el sábado 5 de diciembre → hasta el sábado 28 de noviembre (vie 4, jue 3,
 * mié 2, mar 1, sáb 28).
 *
 * Funciones puras, para el servidor y el navegador; no dependen de la zona horaria del entorno
 * (Argentina es UTC−3 fijo, `AR_UTC_OFFSET_MS`).
 */
import { AR_UTC_OFFSET_MS, MONTHS_ES, WEEKDAYS_ES, arClock, parseSiteDate } from './dates.js';
import { TRANSFER_WORKING_DAYS } from './transferDeadline.js';

/** Cuántos días hábiles antes del evento se puede pedir la devolución. */
export const REFUND_WORKING_DAYS = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * El último instante en que se puede pedir la devolución: las 23:59:59.999 (Argentina) del
 * {@link REFUND_WORKING_DAYS}.º día hábil antes del día del evento.
 *
 * @param {number | string | Date | null | undefined} eventStart el comienzo del evento (un
 *   timestamp, un `Date` o una fecha del sitio)
 * @returns {number | null} ms, o `null` sin comienzo o si no se puede leer
 */
export function refundDeadline(eventStart) {
	if (eventStart === null || eventStart === undefined || eventStart === '') return null;
	const start = parseSiteDate(eventStart).getTime();
	if (!Number.isFinite(start)) return null;
	const local = arClock(start);
	// Medianoche (Argentina) del día del evento, contada como si fuera UTC.
	let day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
	let counted = 0;
	while (counted < REFUND_WORKING_DAYS) {
		day -= DAY_MS;
		if (TRANSFER_WORKING_DAYS.includes(new Date(day).getUTCDay())) counted++;
	}
	// El final de ese día, en Argentina.
	return day + DAY_MS - 1 - AR_UTC_OFFSET_MS;
}

/**
 * El día del vencimiento en palabras: «sábado 28 de noviembre», con «de 2027» solo si el año no
 * es el del evento.
 *
 * @param {number} deadline ms (de {@link refundDeadline})
 * @param {number | string | Date | null} [eventStart] para saber si va el año
 */
export function refundDeadlineText(deadline, eventStart = null) {
	const d = arClock(deadline);
	const start = eventStart == null || eventStart === '' ? NaN : parseSiteDate(eventStart).getTime();
	const sameYear =
		!Number.isFinite(start) || arClock(start).getUTCFullYear() === d.getUTCFullYear();
	return `${WEEKDAYS_ES[d.getUTCDay()]} ${d.getUTCDate()} de ${MONTHS_ES[d.getUTCMonth()]}${sameYear ? '' : ` de ${d.getUTCFullYear()}`}`;
}

/**
 * El vencimiento de la devolución de un evento, con su día en palabras: lo que la página de la
 * compra recibe del servidor (la línea se arma al mostrarla, con la hora de ese momento).
 *
 * @param {number | string | Date | null | undefined} eventStart
 * @returns {{ until: number, day: string } | null} `null` sin comienzo o si no se puede leer
 */
export function refundInfo(eventStart) {
	const until = refundDeadline(eventStart);
	if (until === null) return null;
	return { until, day: refundDeadlineText(until, eventStart ?? null) };
}

/**
 * La línea para quien compra: «Podés pedir la devolución hasta el sábado 28 de noviembre.»
 * mientras se puede (`open`), «Esta compra ya no tiene devolución.» después.
 *
 * @param {{ until: number, day: string }} info de {@link refundInfo}
 * @param {number} now ms
 * @returns {{ open: boolean, text: string }}
 */
export function refundLine(info, now) {
	return now <= info.until
		? { open: true, text: `Podés pedir la devolución hasta el ${info.day}.` }
		: { open: false, text: 'Esta compra ya no tiene devolución.' };
}
