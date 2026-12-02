import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	clearDraft,
	draftKey,
	mergePicks,
	readDraft,
	reorderSubset,
	writeDraft
} from './agendaInstagramDraft.js';

describe('el borrador en el navegador', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('guarda cada parte sin pisar la otra y se borra', () => {
		/** @type {Map<string, string>} */
		const store = new Map();
		vi.stubGlobal('localStorage', {
			getItem: (/** @type {string} */ k) => store.get(k) ?? null,
			setItem: (/** @type {string} */ k, /** @type {string} */ v) => store.set(k, v),
			removeItem: (/** @type {string} */ k) => store.delete(k)
		});
		const key = draftKey({ from: '2026-12-01', to: '2026-12-31' });
		expect(writeDraft(key, 'posts', { coverText: 'hola' })).toBe(true);
		expect(writeDraft(key, 'picks', { order: ['a'] })).toBe(true);
		expect(readDraft(key)).toEqual({ posts: { coverText: 'hola' }, picks: { order: ['a'] } });
		clearDraft(key);
		expect(readDraft(key)).toBeNull();
	});

	it('sin localStorage (o lleno), no rompe nada', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('bloqueado');
			},
			setItem: () => {
				throw new Error('lleno');
			},
			removeItem: () => {
				throw new Error('bloqueado');
			}
		});
		expect(readDraft('x')).toBeNull();
		expect(writeDraft('x', 'posts', {})).toBe(false);
		expect(() => clearDraft('x')).not.toThrow();
	});

	it('lo elegido guardado se junta con los eventos de ahora; los nuevos entran tildados', () => {
		const saved = { order: ['b', 'a', 'viejo'], checked: ['b', 'viejo'] };
		expect(mergePicks(saved, ['a', 'b', 'c'])).toEqual({
			order: ['b', 'a', 'c'],
			checked: ['b', 'c']
		});
		expect(mergePicks({}, ['a'])).toEqual({ order: ['a'], checked: ['a'] });
	});

	it('reordena solo los que se movieron, sin tocar los destildados', () => {
		expect(reorderSubset(['a', 'x', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'x', 'a', 'b']);
	});
});
