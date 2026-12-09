/**
 * La zona horaria al lado de las horas (prototipo, interruptor `hora_con_zona`; docs/estilo.md,
 * «Hora con zona»). Las horas del sitio son siempre de Argentina (UTC−3 todo el año, sin horario
 * de verano); con el interruptor prendido se marcan con «ART» y, si el navegador está en otra
 * zona, la página del evento suma la hora en la zona de quien la mira.
 */
import { writable } from 'svelte/store';

/** ¿Está prendido el interruptor? Lo llena el layout público con lo que trae el servidor. */
export const horaConZona = writable(false);

export const ARG_ZONE = 'America/Argentina/Buenos_Aires';
export const ARG_ABBR = 'ART';
export const ARG_TITLE = 'Hora de Argentina (UTC−3)';

/** La zona del navegador, o `''` si no se sabe. */
export function browserZone() {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
	} catch {
		return '';
	}
}

/**
 * La misma hora en otra zona, si ahí es otra hora: `{ when: 'sáb 13, 02:00', place: 'Madrid' }`.
 * `null` si la zona da la misma hora que Argentina (o no se puede calcular).
 * @param {string | number | Date} d
 * @param {string} zone p. ej. `Europe/Madrid`
 */
export function zoneTime(d, zone) {
	const date = new Date(d);
	if (!zone || isNaN(date.getTime())) return null;
	try {
		const parts = (/** @type {string} */ tz) =>
			Object.fromEntries(
				new Intl.DateTimeFormat('es-AR', {
					timeZone: tz,
					weekday: 'short',
					day: 'numeric',
					hour: '2-digit',
					minute: '2-digit',
					hourCycle: 'h23'
				})
					.formatToParts(date)
					.map((p) => [p.type, p.value])
			);
		const there = parts(zone);
		const arg = parts(ARG_ZONE);
		if (there.hour === arg.hour && there.minute === arg.minute && there.day === arg.day)
			return null;
		const weekday = String(there.weekday).replace(/\.$/, '');
		const place = zone.split('/').pop()?.replace(/_/g, ' ') ?? zone;
		return { when: `${weekday} ${there.day}, ${there.hour}:${there.minute}`, place };
	} catch {
		return null;
	}
}
