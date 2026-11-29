/**
 * Ventas › Órdenes, «Pasar a otro evento…» (orderMove.js): los eventos con entradas a los que se
 * puede pasar una compra, con sus tipos y tramos, para elegir. Lo pide la tarjeta al abrir el
 * paso (no en cada carga de la página). Nada de personas. Solo admins: los layouts no protegen
 * los endpoints `+server.js`.
 */
import { json } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { moveTargets } from '$lib/server/admin/orderMove.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ locals, url, params }) {
	requireAdmin(locals, url);
	return json(
		{ events: await moveTargets({ except: params.slug }) },
		{ headers: { 'cache-control': 'private, no-store' } }
	);
}
