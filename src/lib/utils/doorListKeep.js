/**
 * Cuánto queda en el celu la lista sin conexión de la puerta (auditoría de comunidad, T21;
 * decisión 0035, docs/tickets.md «Sin conexión»): lo comparten el servidor, que manda la fecha con
 * la lista, y el celu, que la borra pasada esa fecha (`pruneOldDoorLists` en
 * $lib/admin/doorOffline.js), nunca con ventas o ingresos sin sincronizar.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Días después del evento que la lista puede quedar guardada en el celu. */
export const DOOR_LIST_KEEP_DAYS = 2;

/**
 * Una lista guardada antes de que existiera `keepUntil` (sin fecha del evento) se borra a los
 * tantos días de bajada.
 */
export const DOOR_LIST_LEGACY_KEEP_DAYS = 14;

/**
 * Hasta cuándo puede quedar la lista en el celu: {@link DOOR_LIST_KEEP_DAYS} días después del final
 * del evento (o de su comienzo, si no tiene final), contados desde ahora si el evento ya pasó o no
 * tiene fecha (así una puerta abierta tarde no se borra apenas se baja).
 *
 * @param {{ start?: string | null, end?: string | null, now: number }} input
 */
export function doorListKeepUntil({ start, end, now }) {
	const at = Date.parse(end ?? '') || Date.parse(start ?? '') || now;
	return Math.max(at, now) + DOOR_LIST_KEEP_DAYS * DAY_MS;
}

/**
 * Si la lista guardada ya venció: pasó `keepUntil` o, sin esa fecha (guardada por una versión
 * anterior), pasaron {@link DOOR_LIST_LEGACY_KEEP_DAYS} días desde `savedAt`. Sin ninguna de las
 * dos, nunca.
 *
 * @param {{ keepUntil?: number | null, savedAt?: number | null }} state
 * @param {number} now
 */
export function doorListExpired({ keepUntil, savedAt }, now) {
	if (keepUntil) return now > keepUntil;
	if (savedAt) return now > savedAt + DOOR_LIST_LEGACY_KEEP_DAYS * DAY_MS;
	return false;
}
