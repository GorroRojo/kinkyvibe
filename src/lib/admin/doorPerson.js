/**
 * Reglas puras de «¿Es esta persona?» en «Vender en puerta» (la pantalla está en DoorScreen.svelte;
 * el servidor en $lib/server/tickets/doorPerson.js).
 */
import { foldText } from '$lib/utils/text.js';

/** Desde cuántas letras se piden sugerencias (las mismas que el servidor). */
export const PERSON_MIN_LETTERS = 3;
/** Pausa entre que se deja de escribir y se piden sugerencias (ms). */
export const PERSON_DEBOUNCE_MS = 250;

/**
 * Si con lo escrito se piden sugerencias: con conexión, con el permiso y desde 3 letras (sin
 * contar espacios ni tildes).
 *
 * @param {string} name
 * @param {{ online: boolean, enabled: boolean }} opts
 */
export function shouldSuggestPerson(name, { online, enabled }) {
	return enabled && online && foldText(name).replace(/\s/g, '').length >= PERSON_MIN_LETTERS;
}

/**
 * Qué hace una tecla en el nombre con la lista abierta: mover la marcada, elegir o cerrar.
 *
 * @param {string} key
 * @param {number} active la marcada (-1: ninguna)
 * @param {number} count cuántas sugerencias hay
 * @returns {{ kind: 'move', active: number } | { kind: 'pick', index: number }
 *   | { kind: 'close' } | null} `null`: la tecla sigue de largo (Enter sin marcada vende)
 */
export function personKey(key, active, count) {
	if (!count) return null;
	if (key === 'ArrowDown') return { kind: 'move', active: (active + 1) % count };
	if (key === 'ArrowUp') return { kind: 'move', active: active <= 0 ? count - 1 : active - 1 };
	if (key === 'Enter' && active >= 0 && active < count) return { kind: 'pick', index: active };
	if (key === 'Escape') return { kind: 'close' };
	return null;
}

/**
 * La línea de cada sugerencia debajo del nombre: «Último evento: X · tiene cuenta».
 *
 * @param {{ lastEvent: string | null, hasAccount: boolean }} s
 */
export function personDetail(s) {
	const parts = [];
	if (s.lastEvent) parts.push(`Último evento: ${s.lastEvent}`);
	if (s.hasAccount) parts.push('tiene cuenta');
	return parts.join(' · ');
}

/**
 * El aviso debajo del DNI con una persona elegida que ya tiene DNI guardado (en una compra): al
 * vender con el campo vacío, el servidor pone ese. Si quien vende escribe otro, manda el escrito y
 * el aviso se va. '' si no hay nada que decir.
 *
 * @param {{ dniTail?: string } | null} person
 * @param {string} typedDni
 */
export function personDniHint(person, typedDni) {
	if (!person?.dniTail || String(typedDni ?? '').trim()) return '';
	return `DNI: el que ya tenemos (termina en ${person.dniTail})`;
}
