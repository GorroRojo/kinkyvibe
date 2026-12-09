import { describe, expect, it } from 'vitest';
import {
	DOOR_LIST_KEEP_DAYS,
	DOOR_LIST_LEGACY_KEEP_DAYS,
	doorListExpired,
	doorListKeepUntil
} from './doorListKeep.js';

const DAY = 24 * 60 * 60 * 1000;
const START = '2026-10-03T22:00:00-03:00';
const END = '2026-10-04T06:00:00-03:00';

describe('doorListKeepUntil', () => {
	it('dos días después del final del evento (o del comienzo, sin final)', () => {
		const now = Date.parse(START) - 5 * DAY;
		expect(DOOR_LIST_KEEP_DAYS).toBe(2);
		expect(doorListKeepUntil({ start: START, end: END, now })).toBe(Date.parse(END) + 2 * DAY);
		expect(doorListKeepUntil({ start: START, end: null, now })).toBe(Date.parse(START) + 2 * DAY);
	});

	it('con el evento ya pasado o sin fecha, dos días desde ahora', () => {
		const now = Date.parse(END) + 10 * DAY;
		expect(doorListKeepUntil({ start: START, end: END, now })).toBe(now + 2 * DAY);
		expect(doorListKeepUntil({ start: null, end: 'no es fecha', now })).toBe(now + 2 * DAY);
	});
});

describe('doorListExpired', () => {
	it('vence pasado keepUntil, nunca antes', () => {
		expect(doorListExpired({ keepUntil: 1000, savedAt: 1 }, 1000)).toBe(false);
		expect(doorListExpired({ keepUntil: 1000, savedAt: 1 }, 1001)).toBe(true);
	});

	it('sin keepUntil (guardada por una versión anterior), a los días de bajada', () => {
		const savedAt = Date.parse(END);
		const limit = savedAt + DOOR_LIST_LEGACY_KEEP_DAYS * DAY;
		expect(doorListExpired({ keepUntil: null, savedAt }, limit)).toBe(false);
		expect(doorListExpired({ keepUntil: null, savedAt }, limit + 1)).toBe(true);
		// Sin ninguna fecha, nunca.
		expect(doorListExpired({ keepUntil: null, savedAt: null }, Date.now())).toBe(false);
	});
});
