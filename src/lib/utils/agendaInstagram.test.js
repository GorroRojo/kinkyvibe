import { describe, expect, it } from 'vitest';
import { buildSlides } from './agendaInstagram.js';

/** Filas inventadas: `n` de KinkyVibe y `f` amigas. */
const rows = (/** @type {number} */ n, /** @type {number} */ f) =>
	/** @type {any[]} */ ([
		...Array.from({ length: n }, (_, i) => ({
			title: `Evento ${i + 1}`,
			start: `2026-12-${String(i + 1).padStart(2, '0')}T22:00:00Z`,
			kinkyvibe: true
		})),
		...Array.from({ length: f }, (_, i) => ({
			title: `Amigo ${i + 1}`,
			start: `2026-12-${String(i + 20).padStart(2, '0')}T22:00:00Z`,
			kinkyvibe: false
		}))
	]);

const opts = {
	month: 'diciembre',
	monthKey: '2026-12',
	perSlide: 3,
	coverText: '',
	footer: '',
	fondo: null,
	list: false
};

/** Cuántos eventos de KinkyVibe hay en cada placa de eventos, y cuántos arriba de los amigos. */
function shape(/** @type {number} */ n, /** @type {number} */ f, perSlide = 3) {
	const slides = /** @type {any[]} */ (buildSlides(rows(n, f), { ...opts, perSlide }));
	return {
		events: slides.filter((s) => s.kind === 'events').map((s) => s.rows.length),
		withFriends: slides.filter((s) => s.kind === 'friends').map((s) => s.rows.length)
	};
}

describe('buildSlides: cómo se reparten los eventos', () => {
	it('si sobran dos y los amigos entran abajo, van juntos (8 de a 3: 3, 3 + 2)', () => {
		expect(shape(8, 2)).toEqual({ events: [3, 3], withFriends: [2] });
	});

	it('si sobran dos y los amigos no entran, cada uno en su placa (8 de a 3: 3, 3, 2)', () => {
		expect(shape(8, 3)).toEqual({ events: [3, 3, 2], withFriends: [0] });
	});

	it('si sobra uno, va arriba de los amigos (7 de a 3: 3, 3 + 1)', () => {
		expect(shape(7, 3)).toEqual({ events: [3, 3], withFriends: [1] });
	});

	it('si se llenan justo, los amigos van solos (6 de a 3)', () => {
		expect(shape(6, 3)).toEqual({ events: [3, 3], withFriends: [0] });
	});

	it('un solo evento con amigos va arriba de ellos', () => {
		expect(shape(1, 2)).toEqual({ events: [], withFriends: [1] });
	});

	it('de a 2: si sobra uno, va con los amigos', () => {
		expect(shape(5, 2, 2)).toEqual({ events: [2, 2], withFriends: [1] });
		expect(shape(4, 2, 2)).toEqual({ events: [2, 2], withFriends: [0] });
	});

	it('sin amigos, nunca queda una placa con uno solo (7 de a 3: 3, 2, 2)', () => {
		expect(shape(7, 0)).toEqual({ events: [3, 2, 2], withFriends: [] });
	});

	it('los amigos que no entran van en placas propias', () => {
		const slides = /** @type {any[]} */ (buildSlides(rows(7, 6), opts));
		const friends = slides.filter((s) => s.kind === 'friends');
		expect(friends.map((s) => s.friends.length)).toEqual([4, 2]);
		expect(friends.map((s) => s.rows.length)).toEqual([1, 0]);
	});

	it('con dos arriba, la imagen sigue alternando (son el 7.º y el 8.º)', () => {
		const slides = /** @type {any[]} */ (buildSlides(rows(8, 2), opts));
		const friends = slides.filter((s) => s.kind === 'friends');
		expect(friends.map((s) => [s.rows.length, s.friends.length])).toEqual([[2, 2]]);
		expect(friends[0].index).toBe(6);
	});
});

describe('buildSlides: el orden de los posts', () => {
	it('portada, Fondo, eventos, amigos e inscripciones', () => {
		const slides = buildSlides(rows(6, 2), { ...opts, fondo: 20, inscripciones: 'Anotate.' });
		expect(slides.map((s) => s.kind)).toEqual([
			'cover',
			'fondo',
			'events',
			'events',
			'friends',
			'inscripciones'
		]);
	});

	it('sin texto de inscripciones, no va esa placa', () => {
		const slides = buildSlides(rows(3, 0), { ...opts, inscripciones: '  ' });
		expect(slides.map((s) => s.kind)).toEqual(['cover', 'events']);
	});
});
