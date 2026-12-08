/**
 * DEV ONLY: checkout de Mercado Pago simulado. En producción (`dev === false`) responde 404 y el
 * módulo del mock no se incluye en el build.
 *
 * Simula lo que hace MP (`completeMockCheckout` de tickets/mock.js): crea un pago, manda la
 * notificación firmada al webhook y redirige a la back_url con los parámetros que agrega MP.
 */
import { dev } from '$app/environment';
import { error, redirect } from '@sveltejs/kit';
import { getDB } from '$lib/server/db';
import { isMpMock, webhookSecret } from '$lib/server/tickets/index.js';
import { itemDetail } from '$lib/server/tickets/mercadopago.js';
import { getOrder } from '$lib/server/tickets/orders.js';
import { orderPaid } from '$lib/utils/extras.js';
import { chargeIdFromReference, chargeReference, getCharge } from '$lib/server/tickets/charges.js';

async function loadMock() {
	// Con `dev` constante `false` en el build, el import desaparece del bundle de producción.
	if (dev && isMpMock()) return await import('$lib/server/tickets/mock.js');
	error(404, 'Not found');
}

/**
 * La referencia de MP de la página: el id de una orden o, para la diferencia de un pase
 * (charges.js), `diferencia-<id>` → `diferencia:<id>`.
 * @param {string} param
 */
const referenceOf = (param) =>
	param.startsWith('diferencia-') ? chargeReference(param.slice('diferencia-'.length)) : param;

/** @type {import('./$types').PageServerLoad} */
export async function load({ params, platform }) {
	const { getMockPreference } = await loadMock();
	const db = getDB(platform);
	const chargeId = chargeIdFromReference(referenceOf(params.order));
	if (chargeId) {
		const charge = db ? await getCharge(db, chargeId) : null;
		const order = charge && db ? await getOrder(db, charge.order_id) : null;
		const preference = getMockPreference(referenceOf(params.order));
		if (!charge || !order || !preference)
			error(404, 'No hay un pago simulado para esa diferencia.');
		return {
			order: {
				id: order.id,
				status: charge.status,
				total: charge.amount,
				email: order.buyer_email,
				expiresAt: charge.expires_at
			},
			detail: itemDetail(preference.items[0])
		};
	}
	const order = db ? await getOrder(db, params.order) : null;
	const preference = getMockPreference(params.order);
	if (!order || !preference) error(404, 'No hay un pago simulado para esa orden.');
	return {
		order: {
			id: order.id,
			status: order.status,
			// Lo que se paga en total (entradas y extras).
			total: orderPaid(order),
			email: order.buyer_email,
			expiresAt: order.expires_at
		},
		// La cantidad una sola vez (en las órdenes de un solo ítem ya viene en el título).
		detail: itemDetail(preference.items[0])
	};
}

/** @type {import('./$types').Actions} */
export const actions = {
	default: async ({ params, request, fetch }) => {
		const { completeMockCheckout, getMockPreference } = await loadMock();
		const reference = referenceOf(params.order);
		if (!getMockPreference(reference)) error(404, 'No hay un pago simulado para esa orden.');
		const form = await request.formData();
		const location = await completeMockCheckout({
			reference,
			outcome: String(form.get('outcome')),
			fetch,
			secret: /** @type {string} */ (webhookSecret())
		});
		redirect(303, location);
	}
};
