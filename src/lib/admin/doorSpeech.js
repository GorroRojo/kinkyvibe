/**
 * Lo que se lee en voz alta (lector de pantalla) cuando la puerta muestra un resultado: el título
 * y lo principal de la tarjeta, en una línea. Lo usa DoorResult con `announceNow()` (announce.js):
 * la tarjeta se arma de nuevo en cada escaneo y una región viva que nace con su texto no siempre
 * se lee; tampoco se repetía un resultado igual al anterior (WCAG 4.1.3, auditoría de
 * accesibilidad de diciembre, B3).
 *
 * Sin DNI ni mail: lo que se oye es lo que está grande en la pantalla.
 */
import { DOOR_NOTICE_TEXT } from '$lib/utils/doorNotices.js';

/**
 * @param {import('./doorOffline.js').DoorScan} scan
 * @param {string} title el título que muestra la tarjeta («Adelante», «Ya ingresó»…)
 * @param {(ms: number | null | undefined) => string} time hora `HH:MM` de un ingreso
 * @returns {string}
 */
export function doorResultSpeech(scan, title, time) {
	const parts = [title];
	const card = scan.card;
	if (card) {
		// El aviso de puerta va primero: es lo que no puede esperar (decisión 0053).
		if (card.notice) parts.unshift(DOOR_NOTICE_TEXT);
		parts.push(`${card.holder}${card.pronouns ? ` (${card.pronouns})` : ''}, ${card.type}`);
		if (scan.result === 'already' && card.at)
			parts.push(`Entró a las ${time(card.at)}${card.by ? `, marcó ${card.by}` : ''}`);
		else if (scan.result === 'void') parts.push('La compra fue reembolsada o cancelada');
		if (scan.offline)
			parts.push(scan.result === 'sold' ? 'Pendiente de sincronizar' : 'Sin conexión');
	} else if (scan.result === 'wrong-event') {
		parts.push(`Esta entrada es para: ${scan.otherEvent ?? 'otro evento'}`);
	} else if (scan.result === 'invalid') {
		parts.push(
			scan.offline
				? `No está en la lista de este evento (${scan.typed ? 'código mal escrito' : 'QR inválido'} o de otro evento)`
				: 'No existe ninguna entrada con ese código'
		);
	} else if (scan.message) {
		parts.push(scan.message);
	}
	return parts.filter(Boolean).join('. ') + '.';
}
