/**
 * Las preguntas de inscripción de una entrada que se pasó a otra persona («Pasar la entrada»,
 * src/lib/server/tickets/pass.js; docs/tickets.md, «Pasar una entrada»): el link le llega a la
 * persona nueva en el mail de su entrada. Solo las preguntas de esa entrada (`passAnswerSlots`),
 * con el mismo componente y la misma validación que la compra; se guardan en `order_answers` como
 * las de la compra, así las ven Órdenes, el CSV, la puerta y les organizadores.
 *
 * Solo para una entrada pasada de una compra aprobada (las de quien compró se contestan al
 * comprar): si no, 404. La protege su token, como la página de la entrada (quien tiene el QR).
 * Sin caché ni Referer (../../../+layout.server.js); el formulario va con `use:enhance` (con
 * no-referrer, un POST común sale con `Origin: null`).
 */
import { error, fail } from '@sveltejs/kit';
import { getDB } from '$lib/server/db';
import { getEventTickets } from '$lib/server/tickets/events.js';
import { getOrder, getTicketByToken, isValidToken } from '$lib/server/tickets/orders.js';
import {
	passAnswerSlots,
	passFormValues,
	passedTicket,
	saveTicketAnswers
} from '$lib/server/tickets/pass.js';
import { eventSignupFields, orderAnswers } from '$lib/server/tickets/signupFields.js';

/**
 * La entrada pasada del token, su compra, el evento y sus preguntas (404 si no es una).
 * @param {App.Platform | undefined} platform
 * @param {string} token
 */
async function readPassed(platform, token) {
	if (!isValidToken(token)) error(404, 'Entrada no encontrada.');
	const db = getDB(platform);
	if (!db) error(503, 'No disponible en este momento.');
	const ticket = await getTicketByToken(db, token);
	const passed = await passedTicket(
		db,
		ticket,
		ticket ? await getOrder(db, ticket.order_id) : null
	);
	if (!passed) error(404, 'Entrada no encontrada.');
	const [config, fields, answers] = await Promise.all([
		getEventTickets(passed.order.event_slug),
		eventSignupFields(db, passed.order.event_slug),
		orderAnswers(db, passed.order.id)
	]);
	return { db, ...passed, config, fields, answers };
}

/** @type {import('./$types').PageServerLoad} */
export async function load({ params, platform }) {
	const { ticket, order, index, config, fields, answers } = await readPassed(
		platform,
		params.token
	);
	const slots = passAnswerSlots(fields, order, index);
	return {
		event: { title: config?.title ?? order.event_slug },
		holder: ticket.holder_name,
		// Las de una vez por compra (solo en una compra de una entrada) y las de esta entrada.
		orderFields: slots.filter((s) => s.slot === null).map((s) => s.field),
		ticketFields: slots.filter((s) => s.slot !== null).map((s) => s.field),
		index,
		values: passFormValues(fields, order, index, answers)
	};
}

/** @type {import('./$types').Actions} */
export const actions = {
	default: async ({ params, platform, request }) => {
		const { db, order, index, fields, answers } = await readPassed(platform, params.token);
		const r = await saveTicketAnswers(db, {
			order,
			index,
			fields,
			form: await request.formData(),
			answers
		});
		if (!r.ok) {
			return fail(400, { ok: false, errors: r.errors, values: r.values });
		}
		return { ok: true };
	}
};
