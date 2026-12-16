import { describe, expect, it } from 'vitest';
import { doorNoticeExpiry, doorNoticeMaxDate } from './doorNotices.js';

describe('avisos de puerta: días de Argentina', () => {
	const NOW = Date.parse('2031-01-10T12:00:00-03:00');

	it('una fecha vence a las 23:59:59.999 de ese día en Argentina', () => {
		expect(doorNoticeExpiry('2031-02-01', NOW)).toBe(Date.parse('2031-02-01T23:59:59.999-03:00'));
	});
	it('la fecha de hoy ya vencida (el final del día pasó) no se acepta', () => {
		const justAfter = Date.parse('2031-01-11T00:00:00-03:00');
		expect(doorNoticeExpiry('2031-01-10', justAfter)).toBeNull();
		expect(doorNoticeExpiry('2031-01-10', justAfter - 2)).toBe(
			Date.parse('2031-01-10T23:59:59.999-03:00')
		);
	});
	it('la fecha máxima es el último día cuyo final entra en el máximo, cambia en el milisegundo justo', () => {
		const midnight = Date.parse('2031-01-11T00:00:00-03:00');
		// El final del 9/1/2033 (Argentina) está a 730 días menos 1 ms de `midnight`.
		const edge = midnight - 1;
		expect(doorNoticeMaxDate(edge - 1)).toBe('2033-01-08');
		expect(doorNoticeMaxDate(edge)).toBe('2033-01-09');
		expect(doorNoticeExpiry('2033-01-09', edge)).not.toBeNull();
		expect(doorNoticeExpiry('2033-01-09', edge - 1)).toBeNull();
	});
});
