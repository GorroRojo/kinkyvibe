import { describe, expect, it } from 'vitest';
import { zoneTime } from './horaZona.js';

describe('zoneTime', () => {
	// Viernes 2 de octubre de 2026, 22:00 en Argentina = 01:00 UTC del sábado.
	const start = '2026-10-03T01:00:00Z';

	it('en Argentina (u otra zona con la misma hora) no suma nada', () => {
		expect(zoneTime(start, 'America/Argentina/Cordoba')).toBeNull();
		expect(zoneTime(start, 'America/Sao_Paulo')).toBeNull();
	});

	it('en otra zona da el día y la hora de allá', () => {
		expect(zoneTime(start, 'Europe/Madrid')).toEqual({ when: 'sáb 3, 03:00', place: 'Madrid' });
		expect(zoneTime(start, 'America/Mexico_City')).toEqual({
			when: 'vie 2, 19:00',
			place: 'Mexico City'
		});
	});

	it('sin zona o con una fecha rara, nada', () => {
		expect(zoneTime(start, '')).toBeNull();
		expect(zoneTime('no es fecha', 'Europe/Madrid')).toBeNull();
		expect(zoneTime(start, 'Zona/Inventada')).toBeNull();
	});
});
