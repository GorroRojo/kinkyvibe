import { describe, expect, it } from 'vitest';
import {
	DEFAULT_PROMO,
	buildSlides,
	closedDays,
	slideSvg,
	vacationDates
} from './agendaInstagram.js';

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

describe('buildSlides: anuncios y vacaciones', () => {
	const note = { small: 'hasta nuevo aviso', big: 'Cierra el showroom', text: '' };
	const kinds = (/** @type {any[]} */ slides) =>
		slides.map((s) => (s.notes?.length ? `events+${s.notes.length}` : s.kind));

	it('abajo de los últimos eventos, si hay lugar', () => {
		const slides = buildSlides(rows(5, 0), { ...opts, notices: { items: [note], where: 'abajo' } });
		expect(kinds(slides)).toEqual(['cover', 'events', 'events+1']);
	});

	it('si no entran abajo, van en su placa después de los eventos', () => {
		const slides = buildSlides(rows(6, 0), { ...opts, notices: { items: [note], where: 'abajo' } });
		expect(kinds(slides)).toEqual(['cover', 'events', 'events', 'notices']);
	});

	it('antes de los eventos, con el título según cuántos son', () => {
		const slides = /** @type {any[]} */ (
			buildSlides(rows(3, 0), { ...opts, notices: { items: [note, note], where: 'antes' } })
		);
		expect(kinds(slides)).toEqual(['cover', 'notices', 'events']);
		expect(slides[1].title).toBe('Un par de anuncios');
	});

	it('los anuncios vacíos no cuentan', () => {
		const empty = { small: ' ', big: '', text: '' };
		const slides = buildSlides(rows(3, 0), {
			...opts,
			notices: { items: [empty], where: 'despues' }
		});
		expect(kinds(slides)).toEqual(['cover', 'events']);
	});

	it('las vacaciones se marcan en la grilla del mes', () => {
		expect(closedDays('2026-12', { from: '2026-12-24', to: '2027-01-05' })).toEqual([
			24, 25, 26, 27, 28, 29, 30, 31
		]);
		expect(closedDays('2026-12', { from: '2026-12-10', to: '2026-12-01' })).toEqual([]);
		const slides = /** @type {any[]} */ (
			buildSlides(rows(1, 0), { ...opts, closed: { from: '2026-12-30', to: '2027-01-02' } })
		);
		expect(slides[0].closed).toEqual([30, 31]);
	});

	it('las fechas de las vacaciones, como en los posts', () => {
		expect(vacationDates('2027-03-28', '2027-04-03')).toBe('del 28 de marzo al 3 de abril');
		expect(vacationDates('2026-12-24', '2026-12-31')).toBe('del 24 al 31 de diciembre');
	});

	it('la banda de vacaciones va abajo de los últimos eventos si hay lugar', () => {
		const vacation = {
			small: 'y luego',
			dates: 'del 28 de marzo al 3 de abril',
			title: 'Vacaciones'
		};
		const with4 = /** @type {any[]} */ (buildSlides(rows(4, 0), { ...opts, vacation }));
		expect(with4.map((s) => (s.vacation ? `${s.kind}+vac` : s.kind))).toEqual([
			'cover',
			'events',
			'events+vac'
		]);
		const with3 = /** @type {any[]} */ (buildSlides(rows(3, 0), { ...opts, vacation }));
		expect(with3.map((s) => s.kind)).toEqual(['cover', 'events', 'vacation']);
	});
});

describe('slideSvg: lo opcional de los anuncios', () => {
	const assets = /** @type {any} */ ({ images: {}, ticket: 'data:image/png;base64,AA==' });
	const promo = {
		...DEFAULT_PROMO,
		code: 'Verano',
		discount: '-10%',
		note: 'Envíos desde el lunes.'
	};
	const item = { small: 'Y aprovechá el', big: 'Pase completo', text: '', tickets: true, promo };

	it('los dibujos de entradas y el código de descuento van si se piden', () => {
		const svg = slideSvg({ kind: 'notices', title: 'Un anuncio', items: [item] }, assets);
		expect(svg.match(/class="tk/g)).toHaveLength(2);
		expect(svg).toContain('class="promo"');
		expect(svg).toContain('class="pnote"');
	});

	it('sin pedirlos, no van', () => {
		const plain = { ...item, tickets: false, promo: null };
		const svg = slideSvg({ kind: 'notices', title: 'Un anuncio', items: [plain] }, assets);
		expect(svg).not.toContain('class="tk');
		expect(svg).not.toContain('class="promo"');
	});

	it('la grilla marca las vacaciones como se elija', () => {
		const slides = /** @type {any[]} */ (
			buildSlides(rows(1, 0), {
				...opts,
				closed: { from: '2026-12-24', to: '2026-12-31' },
				closedStyle: 'tachado'
			})
		);
		expect(slideSvg(slides[0], assets)).toContain('closed-tachado');
	});
});
