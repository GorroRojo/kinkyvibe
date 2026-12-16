import { describe, expect, it } from 'vitest';
import { personDetail, personDniHint, personKey, shouldSuggestPerson } from './doorPerson.js';

describe('shouldSuggestPerson', () => {
	const on = { online: true, enabled: true };
	it('desde 3 letras, sin contar espacios ni tildes', () => {
		expect(shouldSuggestPerson('Jo', on)).toBe(false);
		expect(shouldSuggestPerson(' J o ', on)).toBe(false);
		expect(shouldSuggestPerson('Joé', on)).toBe(true);
	});
	it('sin conexión o sin el permiso (link de puerta), nunca', () => {
		expect(shouldSuggestPerson('Mariana', { online: false, enabled: true })).toBe(false);
		expect(shouldSuggestPerson('Mariana', { online: true, enabled: false })).toBe(false);
	});
});

describe('personKey', () => {
	it('las flechas dan la vuelta', () => {
		expect(personKey('ArrowDown', -1, 3)).toEqual({ kind: 'move', active: 0 });
		expect(personKey('ArrowDown', 2, 3)).toEqual({ kind: 'move', active: 0 });
		expect(personKey('ArrowUp', -1, 3)).toEqual({ kind: 'move', active: 2 });
		expect(personKey('ArrowUp', 1, 3)).toEqual({ kind: 'move', active: 0 });
	});
	it('Enter elige solo con una marcada; si no, sigue de largo (vende)', () => {
		expect(personKey('Enter', 1, 3)).toEqual({ kind: 'pick', index: 1 });
		expect(personKey('Enter', -1, 3)).toBeNull();
	});
	it('Esc cierra; sin sugerencias ninguna tecla hace nada', () => {
		expect(personKey('Escape', 0, 2)).toEqual({ kind: 'close' });
		expect(personKey('Escape', -1, 0)).toBeNull();
		expect(personKey('ArrowDown', -1, 0)).toBeNull();
		expect(personKey('a', 0, 2)).toBeNull();
	});
});

describe('personDetail', () => {
	it('último evento y si tiene cuenta', () => {
		expect(personDetail({ lastEvent: 'Fiesta de prueba', hasAccount: true })).toBe(
			'Último evento: Fiesta de prueba · tiene cuenta'
		);
		expect(personDetail({ lastEvent: null, hasAccount: false })).toBe('');
	});
});

describe('personDniHint', () => {
	it('con DNI guardado y el campo vacío: los últimos 3', () => {
		expect(personDniHint({ dniTail: '123' }, '')).toBe('DNI: el que ya tenemos (termina en 123)');
		expect(personDniHint({ dniTail: '123' }, '  ')).toBe('DNI: el que ya tenemos (termina en 123)');
	});
	it('nada si se escribió otro DNI, si no tenemos su DNI o si no hay persona', () => {
		expect(personDniHint({ dniTail: '123' }, '40111222')).toBe('');
		expect(personDniHint({ dniTail: '' }, '')).toBe('');
		expect(personDniHint(null, '')).toBe('');
	});
});
