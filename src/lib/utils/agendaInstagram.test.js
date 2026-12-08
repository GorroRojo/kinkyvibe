import { describe, expect, it } from 'vitest';
import {
	DEFAULT_PROMO,
	ONLINE_LINE,
	blockMoves,
	buildSlides,
	closedDays,
	flowShape,
	friendPlace,
	hideSlide,
	instagramCaption,
	moveBlock,
	orderBlocks,
	placeLines,
	resetSlide,
	slideFileName,
	slideSvg,
	vacationDates
} from './agendaInstagram.js';

/** Filas inventadas: `n` de KinkyVibe (`e1`, `e2`…) y `f` amigas (`a1`, `a2`…). */
const rows = (/** @type {number} */ n, /** @type {number} */ f) =>
	/** @type {any[]} */ ([
		...Array.from({ length: n }, (_, i) => ({
			slug: `e${i + 1}`,
			title: `Evento ${i + 1}`,
			start: `2026-12-${String(i + 1).padStart(2, '0')}T22:00:00Z`,
			kinkyvibe: true
		})),
		...Array.from({ length: f }, (_, i) => ({
			slug: `a${i + 1}`,
			title: `Amigo ${i + 1}`,
			start: `2026-12-${String(i + 20).padStart(2, '0')}T22:00:00Z`,
			kinkyvibe: false
		}))
	]);

const opts = {
	month: 'diciembre',
	monthKey: '2026-12',
	coverText: '',
	footer: '',
	fondo: null,
	list: false
};
const note = { id: 1, small: 'hasta nuevo aviso', big: 'Cierra el showroom', text: '' };
const vacation = { small: 'y luego', dates: 'del 24 al 31 de diciembre', title: 'Vacaciones' };

/** Las placas del medio. @param {any[]} slides */
const flow = (slides) => slides.filter((s) => s.kind === 'flow');
/**
 * Cada placa del medio en corto: `e` evento, `v` banda, `n` anuncio, `f2` dos amigos.
 * @param {any[]} slides
 */
const sig = (slides) =>
	flow(slides).map((s) =>
		s.blocks
			.map((/** @type {any} */ b) => (b.type === 'friends' ? `f${b.rows.length}` : b.type[0]))
			.join(' ')
	);

describe('buildSlides: cómo se acomodan los bloques', () => {
	it('las placas de eventos van de a 3 y lo que sobra va arriba de los amigos si entra', () => {
		expect(sig(buildSlides(rows(8, 2), opts))).toEqual(['e e e', 'e e e', 'e e f2']);
		expect(sig(buildSlides(rows(7, 3), opts))).toEqual(['e e e', 'e e e', 'e f3']);
		expect(sig(buildSlides(rows(1, 2), opts))).toEqual(['e f2']);
	});

	it('si los amigos no entran enteros abajo pero sí en una placa, van solos', () => {
		expect(sig(buildSlides(rows(8, 3), opts))).toEqual(['e e e', 'e e e', 'e e', 'f3']);
		expect(sig(buildSlides(rows(6, 3), opts))).toEqual(['e e e', 'e e e', 'f3']);
	});

	it('los amigos que no entran en una placa se parten de a 4', () => {
		expect(sig(buildSlides(rows(7, 6), opts))).toEqual(['e e e', 'e e e', 'e f4', 'f2']);
	});

	it('sin nada más, nunca queda una placa con un evento solo (7: 3, 2, 2)', () => {
		expect(sig(buildSlides(rows(7, 0), opts))).toEqual(['e e e', 'e e', 'e e']);
	});

	it('la imagen sigue alternando de lado entre placas', () => {
		const slides = flow(buildSlides(rows(8, 2), opts));
		expect(slides[2].blocks.map((/** @type {any} */ b) => b.index)).toEqual([6, 7, undefined]);
		expect(flowShape(slides[2])).toMatchObject({ kind: 'friends', index: 6 });
	});

	it('la banda va abajo de los últimos eventos si entra; si no, en su placa', () => {
		expect(sig(buildSlides(rows(4, 0), { ...opts, vacation }))).toEqual(['e e e', 'e v']);
		expect(sig(buildSlides(rows(3, 0), { ...opts, vacation }))).toEqual(['e e e', 'v']);
	});

	it('los anuncios van abajo de los eventos si entran, y los vacíos no cuentan', () => {
		const notices = { items: [note, { small: ' ', big: '', text: '' }] };
		expect(sig(buildSlides(rows(5, 0), { ...opts, notices }))).toEqual(['e e e', 'e e n']);
		expect(sig(buildSlides(rows(6, 0), { ...opts, notices }))).toEqual(['e e e', 'e e e', 'n']);
	});

	it('8 eventos, banda, un anuncio y 2 amigos: la banda con eventos, el anuncio con los amigos', () => {
		const slides = buildSlides(rows(8, 2), { ...opts, vacation, notices: { items: [note] } });
		expect(sig(slides)).toEqual(['e e e', 'e e e', 'e e v', 'n f2']);
		const last = flow(slides).at(-1);
		expect(last.over).toBe(false);
		expect(flowShape(last).kind).toBe('mixed');
		expect(flowShape(flow(slides)[2])).toMatchObject({ kind: 'events', vacation });
	});

	it('portada, Fondo, las del medio e inscripciones, en ese orden', () => {
		const slides = buildSlides(rows(6, 2), { ...opts, fondo: 20, inscripciones: 'Anotate.' });
		expect(slides.map((s) => s.kind)).toEqual([
			'cover',
			'fondo',
			'flow',
			'flow',
			'flow',
			'inscripciones'
		]);
		expect(buildSlides(rows(3, 0), { ...opts, inscripciones: '  ' }).map((s) => s.kind)).toEqual([
			'cover',
			'flow'
		]);
	});

	it('los PNG se llaman por mes, número y placa', () => {
		const slides = buildSlides(rows(3, 0), { ...opts, fondo: 20 });
		expect(slides.map((s, i) => slideFileName('2026-12', i, s))).toEqual([
			'2026-12-agenda-01-portada.png',
			'2026-12-agenda-02-fondo.png',
			'2026-12-agenda-03-eventos.png'
		]);
	});
});

describe('lo cambiado a mano', () => {
	const base = { ...opts, vacation, notices: { items: [note] } };
	/** Las placas del medio. */
	const layout = (/** @type {any[]} */ list, /** @type {any} */ placements = {}) =>
		flow(buildSlides(list, { ...base, placements }));

	it('pasar un bloque a la placa anterior: se queda aunque no entre, con el aviso', () => {
		const moved = moveBlock({}, layout(rows(8, 2)), 'notice:1', 'prev');
		expect(moved?.events).toBeUndefined();
		const slides = layout(rows(8, 2), moved?.placements);
		expect(sig(slides)).toEqual(['e e e', 'e e e', 'e e v n', 'f2']);
		expect(slides.map((/** @type {any} */ s) => s.over)).toEqual([false, false, true, false]);
	});

	it('pasar un evento a la placa anterior cambia el orden de la lista', () => {
		const moved = moveBlock({}, layout(rows(8, 2)), 'ev:e8', 'prev');
		expect(moved?.events).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e8', 'e7']);
		const list = rows(8, 2);
		[list[6], list[7]] = [list[7], list[6]];
		const slides = layout(list, moved?.placements);
		expect(sig(slides)).toEqual(['e e e', 'e e e e', 'e v n', 'f2']);
		expect(slides[1].over).toBe(true);
		expect(slides[1].blocks.at(-1).row.slug).toBe('e8');
	});

	it('pasar un bloque a la placa siguiente', () => {
		const moved = moveBlock({}, layout(rows(8, 2)), 'vac', 'next');
		expect(sig(layout(rows(8, 2), moved?.placements))).toEqual(['e e e', 'e e e', 'e e', 'v n f2']);
	});

	it('subir y bajar dentro de la placa', () => {
		const up = moveBlock({}, layout(rows(8, 2)), 'vac', 'up');
		expect(sig(layout(rows(8, 2), up?.placements))).toEqual(['e e e', 'e e e', 'e v e', 'n f2']);
		expect(up?.events).toBeUndefined();
		const down = moveBlock({}, layout(rows(8, 2)), 'notice:1', 'down');
		expect(sig(layout(rows(8, 2), down?.placements))).toEqual(['e e e', 'e e e', 'e e v', 'f2 n']);
	});

	it('«placa nueva desde acá» corta la placa en ese bloque', () => {
		const slides = layout(rows(8, 2));
		expect(blockMoves(slides, 'ev:e1').break).toBe(false);
		const moved = moveBlock({}, slides, 'ev:e2', 'break');
		const after = layout(rows(8, 2), moved?.placements);
		expect(sig(after)).toEqual(['e', 'e e e', 'e e e', 'e v n', 'f2']);
		// Y se vuelve a juntar.
		const joined = moveBlock(/** @type {any} */ (moved?.placements), after, 'ev:e2', 'join');
		expect(sig(layout(rows(8, 2), joined?.placements))).toEqual(sig(slides));
	});

	it('sacar una placa saca sus bloques (de los amigos, solo esas filas) y la portada se entera', () => {
		const slides = layout(rows(8, 2));
		const hidden = hideSlide({}, slides[3]);
		expect(hidden.hidden).toEqual(['notice:1', 'fr:a1', 'fr:a2']);
		const all = buildSlides(rows(8, 2), { ...base, placements: hidden });
		expect(sig(all)).toEqual(['e e e', 'e e e', 'e e v']);
		expect(all[0]).toMatchObject({ kind: 'cover', friends: [] });
	});

	it('lo movido sigue cuando se suma un evento', () => {
		const moved = moveBlock({}, layout(rows(8, 2)), 'notice:1', 'prev');
		// Con un evento más, la banda ya no entra con los eventos: el anuncio la sigue igual, y los
		// amigos siguen empezando su placa.
		const slides = layout(rows(9, 2), moved?.placements);
		expect(sig(slides)).toEqual(['e e e', 'e e e', 'e e e', 'v n', 'f2']);
		expect(moved?.placements.breaks?.['notice:1']).toBe('keep');
		// Y vuelve a lo automático.
		const reset = resetSlide(
			resetSlide(/** @type {any} */ (moved?.placements), slides[3]),
			slides[4]
		);
		expect(reset.breaks).toEqual({});
		expect(sig(layout(rows(9, 2), reset))).toEqual(['e e e', 'e e e', 'e e e', 'v n f2']);
	});

	it('un pedazo de los amigos que sigue de la placa anterior no se mueve', () => {
		const slides = layout(rows(7, 6));
		const cont = slides.find((/** @type {any} */ s) => s.blocks[0].part === 1);
		expect(cont).toBeTruthy();
		expect(Object.values(blockMoves([cont], 'friends')).some(Boolean)).toBe(false);
		expect(Object.values(blockMoves(slides, 'friends')).some(Boolean)).toBe(true);
		expect(moveBlock({}, slides, 'nada', 'up')).toBeNull();
	});

	it('los bloques nuevos van atrás del que tienen antes; los eventos, en el orden de la lista', () => {
		const blocks = /** @type {any[]} */ ([
			{ id: 'ev:a', type: 'event' },
			{ id: 'ev:b', type: 'event' },
			{ id: 'vac', type: 'vacation' },
			{ id: 'notice:2', type: 'notice' }
		]);
		expect(orderBlocks(blocks, ['vac', 'ev:b', 'ev:a']).map((b) => b.id)).toEqual([
			'vac',
			'notice:2',
			'ev:a',
			'ev:b'
		]);
	});
});

describe('buildSlides: vacaciones en la grilla', () => {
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

describe('el lugar en dos líneas', () => {
	it('online: «Actividad online sincrónica» y la segunda línea (si queda grabado)', () => {
		expect(ONLINE_LINE).toBe('Actividad online sincrónica');
		expect(placeLines('Online', 'Queda grabado')).toEqual([ONLINE_LINE, 'Queda grabado']);
		expect(placeLines('Online', 'No queda grabado')).toEqual([ONLINE_LINE, 'No queda grabado']);
		expect(placeLines('Online')).toEqual([ONLINE_LINE, '']);
	});

	it('presencial: la dirección y el nombre del lugar; privado, con la nota', () => {
		expect(placeLines('Calle Falsa 123, Almagro', 'Sala Inventada')).toEqual([
			'Calle Falsa 123, Almagro',
			'Sala Inventada'
		]);
		expect(placeLines('Sala Inventada', 'Sala Inventada')).toEqual(['Sala Inventada', '']);
		expect(placeLines('')).toEqual(['', '']);
	});

	it('los eventos amigos siguen diciendo «Online» (y el barrio si es presencial)', () => {
		expect(friendPlace('Online')).toBe('Online');
		expect(friendPlace('Calle Falsa 123, Almagro, CABA')).toBe('Almagro');
	});

	it('el texto del posteo lleva las dos líneas', () => {
		const [ev, friend] = rows(1, 1);
		const caption = instagramCaption(
			[
				{ ...ev, place: 'Online', place2: 'Queda grabado' },
				{ ...friend, place: 'Online', place2: '' }
			],
			{ month: 'diciembre' }
		);
		expect(caption).toContain('📍 Actividad online sincrónica · Queda grabado');
		expect(caption).toMatch(/💜 Amigo 1: .* \| Online$/m);
	});
});
