import { describe, expect, it } from 'vitest';
import {
	REFUND_WORKING_DAYS,
	refundDeadline,
	refundDeadlineText,
	refundInfo,
	refundLine
} from './refundDeadline.js';

/** Un instante en hora de Argentina. @param {string} local `2026-11-28T23:59:59` */
const ar = (local) => Date.parse(`${local}-03:00`);

describe('refundDeadline', () => {
	it('evento el sábado 5/12: hasta el sábado 28/11 a las 23:59:59 (vie, jue, mié, mar, sáb)', () => {
		const d = refundDeadline('2026-12-05T22:00-03:00');
		expect(d).toBe(ar('2026-11-28T23:59:59.999'));
	});

	it('el día del evento no cuenta, sea la hora que sea', () => {
		const early = refundDeadline('2026-12-05T00:30-03:00');
		const late = refundDeadline('2026-12-05T23:30-03:00');
		expect(early).toBe(late);
	});

	it('domingo y lunes no son hábiles', () => {
		// Martes 8/12: lun 7 y dom 6 no cuentan → sáb 5, vie 4, jue 3, mié 2, mar 1.
		expect(refundDeadline('2026-12-08T20:00-03:00')).toBe(ar('2026-12-01T23:59:59.999'));
		// Lunes 21/12: dom 20 no cuenta → sáb 19, vie 18, jue 17, mié 16, mar 15.
		expect(refundDeadline('2026-12-21T22:00-03:00')).toBe(ar('2026-12-15T23:59:59.999'));
	});

	it('usa la hora de Argentina, no la del entorno (un comienzo en UTC del día siguiente)', () => {
		// 01:00 UTC del 6/12 es el sábado 5/12 a las 22:00 en Argentina.
		expect(refundDeadline('2026-12-06T01:00:00.000Z')).toBe(ar('2026-11-28T23:59:59.999'));
		expect(refundDeadline(Date.parse('2026-12-06T01:00:00Z'))).toBe(ar('2026-11-28T23:59:59.999'));
		expect(refundDeadline(new Date('2026-12-06T01:00:00Z'))).toBe(ar('2026-11-28T23:59:59.999'));
	});

	it('cruza el año', () => {
		// Martes 5/1/2027: lun 4, dom 3 no; sáb 2, vie 1, jue 31, mié 30, mar 29.
		expect(refundDeadline('2027-01-05T20:00-03:00')).toBe(ar('2026-12-29T23:59:59.999'));
	});

	it('sin comienzo o ilegible: null', () => {
		expect(refundDeadline(null)).toBeNull();
		expect(refundDeadline(undefined)).toBeNull();
		expect(refundDeadline('')).toBeNull();
		expect(refundDeadline('mañana')).toBeNull();
	});

	it('cinco días hábiles', () => {
		expect(REFUND_WORKING_DAYS).toBe(5);
	});
});

describe('refundDeadlineText', () => {
	it('el día en palabras, sin año si es el del evento', () => {
		const start = '2026-12-05T22:00-03:00';
		expect(refundDeadlineText(/** @type {number} */ (refundDeadline(start)), start)).toBe(
			'sábado 28 de noviembre'
		);
	});

	it('con el año si no es el del evento', () => {
		const start = '2027-01-05T20:00-03:00';
		expect(refundDeadlineText(/** @type {number} */ (refundDeadline(start)), start)).toBe(
			'martes 29 de diciembre de 2026'
		);
	});
});

describe('refundInfo y refundLine', () => {
	const info = /** @type {{ until: number, day: string }} */ (refundInfo('2026-12-05T22:00-03:00'));

	it('el vencimiento y su día', () => {
		expect(info).toEqual({ until: ar('2026-11-28T23:59:59.999'), day: 'sábado 28 de noviembre' });
	});

	it('antes del vencimiento (incluido su último segundo): hasta cuándo', () => {
		const text = 'Podés pedir la devolución hasta el sábado 28 de noviembre.';
		expect(refundLine(info, ar('2026-11-20T12:00:00'))).toEqual({ open: true, text });
		expect(refundLine(info, ar('2026-11-28T23:59:59'))).toEqual({ open: true, text });
	});

	it('después: ya no tiene devolución', () => {
		expect(refundLine(info, ar('2026-11-29T00:00:00'))).toEqual({
			open: false,
			text: 'Esta compra ya no tiene devolución.'
		});
	});

	it('sin comienzo: nada', () => {
		expect(refundInfo(null)).toBeNull();
		expect(refundInfo('no es una fecha')).toBeNull();
	});
});
