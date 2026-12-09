import { describe, expect, it } from 'vitest';
import { doorResultSpeech } from './doorSpeech.js';
import { DOOR_NOTICE_TEXT } from '$lib/utils/doorNotices.js';

const card = {
	ticketId: 't1',
	orderId: 'o1',
	orderRef: 'R1',
	holder: 'Persona Prueba',
	pronouns: 'elle',
	type: 'General',
	buyer: 'Otra Persona',
	email: 'prueba@example.com',
	dniTail: '456',
	code: 'ABC123',
	at: null,
	by: null,
	firstTime: null
};
const time = () => '21:30';
/** @param {Partial<import('./doorOffline.js').DoorScan>} s */
const scan = (s) =>
	/** @type {import('./doorOffline.js').DoorScan} */ ({ stamp: 1, card: null, ...s });

describe('doorResultSpeech', () => {
	it('adelante: título, nombre, pronombres y tipo', () => {
		expect(doorResultSpeech(scan({ result: 'ok', card }), 'Adelante', time)).toBe(
			'Adelante. Persona Prueba (elle), General.'
		);
	});

	it('ya ingresó: a qué hora y quién lo marcó', () => {
		const s = scan({ result: 'already', card: { ...card, at: 1, by: 'GorroRojo' } });
		expect(doorResultSpeech(s, 'Ya ingresó', time)).toBe(
			'Ya ingresó. Persona Prueba (elle), General. Entró a las 21:30, marcó GorroRojo.'
		);
	});

	it('el aviso de puerta va primero, sin detalles', () => {
		const s = scan({ result: 'ok', card: { ...card, notice: true } });
		expect(doorResultSpeech(s, 'Adelante', time)).toBe(
			`${DOOR_NOTICE_TEXT}. Adelante. Persona Prueba (elle), General.`
		);
	});

	it('nunca lee el DNI, el mail ni el código', () => {
		const text = doorResultSpeech(scan({ result: 'ok', card }), 'Adelante', time);
		for (const secret of ['456', 'prueba@example.com', 'ABC', 'Otra Persona'])
			expect(text).not.toContain(secret);
	});

	it('sin tarjeta: otro evento, código inválido y error', () => {
		expect(
			doorResultSpeech(
				scan({ result: 'wrong-event', otherEvent: 'Fiesta' }),
				'De otro evento',
				time
			)
		).toBe('De otro evento. Esta entrada es para: Fiesta.');
		expect(doorResultSpeech(scan({ result: 'invalid' }), 'QR inválido', time)).toBe(
			'QR inválido. No existe ninguna entrada con ese código.'
		);
		expect(
			doorResultSpeech(
				scan({ result: 'invalid', offline: true, typed: true }),
				'Código no encontrado',
				time
			)
		).toBe(
			'Código no encontrado. No está en la lista de este evento (código mal escrito o de otro evento).'
		);
		expect(
			doorResultSpeech(
				scan({ result: 'error', message: 'Probá de nuevo' }),
				'No se pudo validar',
				time
			)
		).toBe('No se pudo validar. Probá de nuevo.');
	});

	it('anulada y sin conexión', () => {
		expect(doorResultSpeech(scan({ result: 'void', card, offline: true }), 'Anulada', time)).toBe(
			'Anulada. Persona Prueba (elle), General. La compra fue reembolsada o cancelada. Sin conexión.'
		);
	});
});
