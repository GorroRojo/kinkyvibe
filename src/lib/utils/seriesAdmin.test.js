import { describe, expect, it } from 'vitest';
import {
	filterSeries,
	readSeriesChoice,
	seriesCreateOps,
	seriesEditOps,
	seriesPromptFor
} from './seriesAdmin.js';
import { SERIES_PARENT } from './series.js';

describe('seriesCreateOps', () => {
	it('una etiqueta hija de «evento recurrente», con imagen y descripción si las hay', () => {
		expect(seriesCreateOps({ name: '  Fiesta   Rara ', image: '', description: '' })).toEqual({
			ok: true,
			name: 'Fiesta Rara',
			parent: SERIES_PARENT,
			ops: [{ type: 'create', id: 'Fiesta Rara', parent: SERIES_PARENT }]
		});
		expect(
			seriesCreateOps({ name: 'Fiesta Rara', image: 'fiesta.webp', description: 'Una fiesta.' })
		).toEqual({
			ok: true,
			name: 'Fiesta Rara',
			parent: SERIES_PARENT,
			ops: [
				{ type: 'create', id: 'Fiesta Rara', parent: SERIES_PARENT, description: 'Una fiesta.' },
				{ type: 'update', id: 'Fiesta Rara', set: { image: 'fiesta.webp' } }
			]
		});
	});
	it('errores: sin nombre, nombre tomado, imagen que no es de assets', () => {
		expect(seriesCreateOps({ name: '' })).toMatchObject({ ok: false });
		expect(seriesCreateOps({ name: 'Tomada' }, { exists: (n) => n === 'Tomada' })).toEqual({
			ok: false,
			error: 'Ya existe una etiqueta «Tomada».'
		});
		expect(seriesCreateOps({ name: 'X', image: '../secreto.webp' })).toMatchObject({ ok: false });
	});
	it('serie hija: dentro de una serie que existe, con su ícono', () => {
		expect(
			seriesCreateOps(
				{ name: 'Serie Madre 2026', parent: 'Serie Madre', icon: '🪢' },
				{ seriesIds: ['Serie Madre'] }
			)
		).toEqual({
			ok: true,
			name: 'Serie Madre 2026',
			parent: 'Serie Madre',
			ops: [{ type: 'create', id: 'Serie Madre 2026', parent: 'Serie Madre', icon: '🪢' }]
		});
		// Una madre que no es serie no se acepta (ni una etiqueta cualquiera).
		expect(
			seriesCreateOps({ name: 'Otra', parent: 'taller' }, { seriesIds: ['Serie Madre'] })
		).toEqual({ ok: false, error: 'Elegí una de las series como madre (o ninguna).' });
		expect(seriesCreateOps({ name: 'Otra', icon: '🪢'.repeat(9) })).toMatchObject({ ok: false });
	});
});

describe('seriesPromptFor', () => {
	it('sin serie: sugiere el nombre del título y lista las series', () => {
		expect(
			seriesPromptFor({ title: 'Fiesta Rara (3ª Edición)', tags: ['fiesta'] }, ['Serie A'])
		).toEqual({ suggested: 'Fiesta Rara', existing: ['Serie A'] });
	});
	it('si el original ya está en una serie, no pregunta', () => {
		expect(seriesPromptFor({ title: 'X', tags: ['Serie A'] }, ['Serie A'])).toBeNull();
	});
});

describe('readSeriesChoice', () => {
	const opts = { seriesIds: ['Serie A'], exists: (/** @type {string} */ n) => n === 'taller' };
	it('sin respuesta o «No»: nada', () => {
		expect(readSeriesChoice({}, opts)).toEqual({ ok: true, choice: { type: 'none' } });
		expect(readSeriesChoice({ choice: 'no', markSource: 'on' }, opts)).toEqual({
			ok: true,
			choice: { type: 'none' }
		});
	});
	it('crear: nombre válido y que no exista', () => {
		expect(readSeriesChoice({ choice: 'crear', name: ' Nueva ', markSource: 'on' }, opts)).toEqual({
			ok: true,
			choice: { type: 'create', name: 'Nueva', markSource: true }
		});
		expect(readSeriesChoice({ choice: 'crear', name: 'Nueva' }, opts)).toEqual({
			ok: true,
			choice: { type: 'create', name: 'Nueva', markSource: false }
		});
		expect(readSeriesChoice({ choice: 'crear', name: 'Serie A' }, opts)).toMatchObject({
			ok: false
		});
		expect(readSeriesChoice({ choice: 'crear', name: 'taller' }, opts)).toMatchObject({
			ok: false
		});
		expect(readSeriesChoice({ choice: 'crear', name: '' }, opts)).toMatchObject({ ok: false });
	});
	it('agregar: solo a una serie que existe', () => {
		expect(readSeriesChoice({ choice: 'agregar', existing: 'Serie A' }, opts)).toEqual({
			ok: true,
			choice: { type: 'add', name: 'Serie A', markSource: false }
		});
		expect(readSeriesChoice({ choice: 'agregar', existing: 'taller' }, opts)).toMatchObject({
			ok: false
		});
		expect(readSeriesChoice({ choice: 'otra' }, opts)).toMatchObject({ ok: false });
	});
});

describe('seriesEditOps', () => {
	const current = {
		id: 'Serie Inventada',
		visible_name: 'Serie Inventada',
		icon: '🎭',
		image: 'vieja.webp'
	};
	it('solo lo que cambió, en una operación «update» de la etiqueta', () => {
		expect(
			seriesEditOps(
				{
					visible_name: '  La Serie  Inventada ',
					icon: '🎭',
					image: 'nueva.webp',
					description: ' Una serie. '
				},
				current
			)
		).toEqual({
			ok: true,
			name: 'Serie Inventada',
			renamed: null,
			ops: [
				{
					type: 'update',
					id: 'Serie Inventada',
					set: {
						visible_name: 'La Serie Inventada',
						image: 'nueva.webp',
						description: 'Una serie.'
					}
				}
			]
		});
	});
	it('vaciar un campo lo saca; el nombre visible igual al de la etiqueta no cuenta', () => {
		const r = seriesEditOps(
			{ visible_name: 'Serie Inventada', icon: '', image: '', description: '' },
			current
		);
		expect(r).toMatchObject({ ok: true, ops: [{ set: { icon: '', image: '' } }] });
	});
	it('la imagen de un evento se conserva al editar otra cosa (no es de src/lib/assets)', () => {
		const withEvent = { ...current, image: 'calendario:colectiver-2026-08/1.webp' };
		const r = seriesEditOps(
			{ visible_name: '', icon: '🪩', image: withEvent.image, description: '' },
			withEvent
		);
		expect(r).toMatchObject({ ok: true, ops: [{ type: 'update', set: { icon: '🪩' } }] });
		expect(r.ok && r.ops[0].type === 'update' && 'image' in r.ops[0].set).toBe(false);
	});
	it('errores: sin cambios, imagen de afuera, corchetes, textos largos', () => {
		const same = { visible_name: '', icon: '🎭', image: 'vieja.webp', description: '' };
		expect(seriesEditOps(same, current)).toEqual({ ok: false, error: 'No cambiaste nada.' });
		// Solo la imagen del selector (va aparte, como edge): sin operaciones, pero vale.
		expect(seriesEditOps(same, current, { imageChanged: true })).toEqual({
			ok: true,
			name: current.id,
			renamed: null,
			ops: []
		});
		expect(seriesEditOps({ ...same, image: '../x.webp' }, current).ok).toBe(false);
		expect(seriesEditOps({ ...same, image: 'https://x.test/a.webp' }, current).ok).toBe(false);
		expect(seriesEditOps({ ...same, visible_name: 'Con [[link]]' }, current).ok).toBe(false);
		expect(seriesEditOps({ ...same, icon: '🎭🎭🎭🎭🎭🎭🎭🎭🎭' }, current).ok).toBe(false);
		expect(seriesEditOps({ ...same, description: 'x'.repeat(2001) }, current).ok).toBe(false);
	});
	it('renombrar la etiqueta: primero «rename» (sin alias por defecto), lo demás con el nombre nuevo', () => {
		const same = { visible_name: '', icon: '🎭', image: 'vieja.webp', description: '' };
		expect(seriesEditOps({ ...same, key: '  Serie  Nueva ' }, current)).toEqual({
			ok: true,
			name: 'Serie Nueva',
			renamed: 'Serie Inventada',
			ops: [{ type: 'rename', from: 'Serie Inventada', to: 'Serie Nueva', keepAlias: false }]
		});
		const withAlias = seriesEditOps({ ...same, key: 'Serie Nueva', icon: '🌶' }, current, {
			keepAlias: true
		});
		expect(withAlias).toMatchObject({
			ok: true,
			ops: [
				{ type: 'rename', from: 'Serie Inventada', to: 'Serie Nueva', keepAlias: true },
				{ type: 'update', id: 'Serie Nueva', set: { icon: '🌶' } }
			]
		});
		// El mismo nombre (o vacío) no renombra.
		expect(seriesEditOps({ ...same, key: 'Serie Inventada' }, current)).toEqual({
			ok: false,
			error: 'No cambiaste nada.'
		});
		expect(seriesEditOps({ ...same, key: '' }, current).ok).toBe(false);
	});
	it('renombrar: el nombre nuevo tiene que ser válido y libre', () => {
		const same = { visible_name: '', icon: '🎭', image: 'vieja.webp', description: '' };
		const exists = (/** @type {string} */ n) => n === 'Ocupada';
		expect(seriesEditOps({ ...same, key: 'Ocupada' }, current, { exists })).toMatchObject({
			ok: false,
			error: expect.stringContaining('Ya existe')
		});
		expect(seriesEditOps({ ...same, key: 'Con [corchete]' }, current).ok).toBe(false);
	});
});

describe('filterSeries', () => {
	const list = [
		{ id: 'Gancho Fácil', name: 'Gancho Fácil' },
		{ id: 'Taller de prueba', name: 'Prueba Única' },
		{ id: 'Otra serie', name: 'Otra serie' }
	];
	it('sin nada escrito, todas', () => {
		expect(filterSeries(list, '  ')).toBe(list);
	});
	it('por nombre de etiqueta o nombre visible, sin mayúsculas ni tildes', () => {
		expect(filterSeries(list, 'GANCHO facil').map((s) => s.id)).toEqual(['Gancho Fácil']);
		expect(filterSeries(list, 'unica').map((s) => s.id)).toEqual(['Taller de prueba']);
		expect(filterSeries(list, 'taller').map((s) => s.id)).toEqual(['Taller de prueba']);
		expect(filterSeries(list, 'nada que ver')).toEqual([]);
	});
});
