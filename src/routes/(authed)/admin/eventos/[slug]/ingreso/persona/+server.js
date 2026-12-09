/**
 * «¿Es esta persona?» de «Vender en puerta» (sugerencias mientras se escribe el nombre). Solo
 * admins (los `+server.js` no pasan por el layout: se chequea acá). Ver `doorPeople` en
 * $lib/server/tickets/doorScreen.js y $lib/server/tickets/doorPerson.js.
 */
import { adminActor, doorPeople } from '$lib/server/tickets/doorScreen.js';

/** @type {import('./$types').RequestHandler} */
export async function GET(event) {
	return doorPeople(event, adminActor(event));
}
