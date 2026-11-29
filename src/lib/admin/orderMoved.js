/**
 * El aviso de «Pasar a otro evento…» (OrderMove.svelte) o de deshacer un pase (OrderHistory):
 * después de pasar la compra, la página va a Órdenes del evento nuevo y ese aviso (qué pasó y si
 * salió el mail) se muestra arriba. Solo en el navegador (el servidor nunca lo escribe).
 */
import { writable } from 'svelte/store';

/** @type {import('svelte/store').Writable<{ slug: string, message: string } | null>} */
export const orderMoved = writable(null);
