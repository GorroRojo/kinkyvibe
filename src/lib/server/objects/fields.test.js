import { describe, expect, it } from 'vitest';
import { validateFields } from './fields.js';

describe('campos datetime: se guardan en hora de Argentina', () => {
	const fields = { at: { kind: 'datetime', label: 'Cuándo' } };
	/** @param {string} value */
	const saved = (value) => {
		const r = /** @type {any} */ (validateFields(/** @type {any} */ (fields), { at: value }));
		return r.data?.at ?? r.errors ?? r;
	};

	it('reescribe un instante en UTC con −03:00', () => {
		expect(saved('2026-10-03T03:00:00Z')).toBe('2026-10-03T00:00-03:00');
	});
	it('un milisegundo antes de la medianoche de Argentina sigue siendo el día anterior', () => {
		expect(saved('2026-10-03T02:59:59.999Z')).toBe('2026-10-02T23:59:59.999-03:00');
	});
	it('una fecha que ya está en −03:00 queda tal cual', () => {
		expect(saved('2026-10-02T20:00-03:00')).toBe('2026-10-02T20:00-03:00');
	});
});
