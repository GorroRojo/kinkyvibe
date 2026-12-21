/**
 * Exporta las entradas de un evento en CSV (para planillas), una fila por entrada, con el DNI
 * de quien compró (tratar el archivo como dato personal). Solo
 * admins: los layouts no protegen los endpoints `+server.js`, así que se chequea acá.
 */
import { error } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { getDB } from '$lib/server/db';
import { getEventTickets } from '$lib/server/tickets/events.js';
import { listEventTickets, listOrders, orderHolders } from '$lib/server/tickets/orders.js';
import { orderReference } from '$lib/utils/tickets.js';
import { answersByOrder, fieldsForEvent } from '$lib/server/tickets/signupFields.js';
import { answerColumns, answerFor } from '$lib/utils/signupFields.js';
import { csvFilename, csvResponse, toCsv } from '$lib/admin/csv.js';
import { SALE_CHANNEL_SINGULAR, saleChannel } from '$lib/utils/saleChannel.js';
import { extrasByOrder } from '$lib/server/tickets/extras.js';
import { extrasCsvCells } from '$lib/utils/extras.js';

/** @type {import('./$types').RequestHandler} */
export const GET = (event) => entriesCsv(event, null);

/**
 * «CSV» de la barra de varias compras de Órdenes: el mismo archivo, solo con las elegidas
 * (`order`, una vez por compra). Va por POST porque la lista de ids puede ser larga para una URL.
 * @type {import('./$types').RequestHandler}
 */
export async function POST(event) {
	requireAdmin(event.locals, event.url);
	const form = await event.request.formData();
	const ids = new Set(form.getAll('order').map(String).slice(0, 2000));
	return entriesCsv(event, ids);
}

/**
 * @param {Parameters<import('./$types').RequestHandler>[0]} event
 * @param {Set<string> | null} only con una lista, solo esas órdenes
 */
async function entriesCsv({ locals, url, params, platform }, only) {
	requireAdmin(locals, url);
	const config = await getEventTickets(params.slug);
	if (!config) error(404, 'Ese evento no vende entradas.');
	const db = getDB(platform);
	if (!db) error(503, 'No hay base de datos disponible.');
	const [allOrders, tickets, answers, fields, extras] = await Promise.all([
		listOrders(db, params.slug),
		listEventTickets(db, params.slug),
		answersByOrder(db, params.slug),
		eventFieldsForCsv(db, params.slug),
		// Extras de la compra (decisión 0056): dos columnas después de `total`.
		extrasByOrder(db, params.slug)
	]);
	const orders = only ? allOrders.filter((o) => only.has(o.id)) : allOrders;
	// Una columna por pregunta de inscripción (las de hoy y las que solo tienen respuestas viejas).
	// Sin preguntas ni respuestas, el CSV queda como siempre.
	const extra = answerColumns([...answers.values()], fields);
	const names = Object.fromEntries(config.types.map((t) => [t.id, t.name]));
	/** @type {Map<string, import('$lib/server/tickets/orders.js').Ticket[]>} */
	const byOrder = new Map();
	for (const t of tickets) byOrder.set(t.order_id, [...(byOrder.get(t.order_id) ?? []), t]);

	// Una fila por entrada (persona). Los montos de la orden van solo en la fila de la entrada 1,
	// así se pueden sumar en la planilla sin contar dos veces.
	const header = [
		'orden',
		'referencia',
		'fecha',
		'estado',
		'medio_pago',
		'tipo',
		'comprador',
		'pronombres_comprador',
		'email',
		'dni_comprador',
		'entrada',
		'codigo',
		'nombre',
		'pronombres',
		'ingreso',
		'cantidad',
		'precio_lista',
		'opcion_fondo',
		'porcentaje_fondo',
		'fondo',
		'aporte_fondo',
		'subtotal',
		'codigo_descuento',
		'descuento',
		'recargo_mp',
		'total',
		// Extras: «2 × Trago» y lo que sumaron (aparte de `total`, que es lo de
		// las entradas; lo pagado es `total` + `monto_extras`).
		'extras',
		'monto_extras',
		// Antes de `pago_mp` y `confirmo`: `confirmo` sigue siendo la última columna fija (las
		// preguntas de inscripción van después).
		'canal',
		'nota',
		'reembolsada_el',
		'reembolsada_por',
		// «Donar al Fondo» (decisión 0071): el estado es `refunded`, pero no se devolvió nada.
		'donada_el',
		'donado_al_fondo',
		// Lo devuelto de una compra que sigue en pie (`refunded_amount`: reembolso parcial de MP o la
		// diferencia de un pase a otro evento); lo cobrado es `total` + `monto_extras` − esto.
		'reembolso_parcial',
		// Lo cobrado aparte con «Cobrar la diferencia» al pasarla a un evento más caro (los cobros
		// aprobados menos lo devuelto de ellos, `charged_amount`; decisión 0062) y la comisión de MP
		// de esos pagos: lo cobrado en total es `total` + `monto_extras` − `reembolso_parcial` + esto.
		'diferencia_cobrada',
		'comision_mp_diferencia',
		// Cuándo se marcó «Facturada» (vacío = sin facturar).
		'facturada',
		'pago_mp',
		'confirmo',
		...extra.map((c) => c.label)
	];
	// Cada fila es una lista de valores en el orden del encabezado. `toCsv` las escribe seguras
	// (comillas escapadas, sin fórmulas: los nombres los escribe quien compra) y las fechas en hora
	// de Argentina (`2026-10-02 22:30`).
	/** @type {unknown[][]} */
	const rows = [];
	const now = Date.now();
	for (const o of orders) {
		// El estado que muestra el panel (eventOrders.js): una reserva vencida que todavía no se
		// marcó como tal sale como vencida.
		const status =
			(o.status === 'pending' || o.status === 'awaiting_transfer' || o.status === 'rejected') &&
			o.expires_at <= now
				? 'expired'
				: o.status;
		const issued = byOrder.get(o.id) ?? [];
		const people = issued.length
			? issued.map((t) => ({
					name: t.holder_name,
					pronouns: t.holder_pronouns ?? '',
					checkedIn: t.checked_in_at ? new Date(t.checked_in_at) : '',
					code: t.code ?? ''
				}))
			: orderHolders(o).map((h) => ({ ...h, checkedIn: '', code: '' }));
		people.forEach((p, i) => {
			const first = i === 0;
			rows.push([
				o.id,
				orderReference(o.id),
				new Date(o.created_at),
				status,
				o.payment_method,
				names[o.ticket_type] ?? o.ticket_type,
				o.buyer_name,
				o.buyer_pronouns ?? '',
				o.buyer_email,
				o.buyer_dni ?? '',
				`${i + 1}/${people.length}`,
				p.code,
				p.name,
				p.pronouns,
				p.checkedIn,
				first ? o.quantity : '',
				first ? o.unit_price * o.quantity : '',
				o.fondo_option,
				o.fondo_percent ?? '',
				first ? o.fondo_amount : '',
				first ? o.fondo_contribution : '',
				first ? o.subtotal : '',
				o.discount_code ?? '',
				first ? o.discount_amount : '',
				first ? o.surcharge_amount : '',
				first ? o.total : '',
				...extrasCsvCells(extras.get(o.id) ?? [], { first }),
				// La regla única de los canales (saleChannel.js): online, puerta, cortesía o cargada a mano.
				SALE_CHANNEL_SINGULAR[saleChannel(o)],
				o.admin_note ?? '',
				o.refunded_at ? new Date(o.refunded_at) : '',
				o.refunded_at ? (o.refunded_by ?? 'Mercado Pago') : '',
				o.donated_at ? new Date(o.donated_at) : '',
				first && o.donated_at ? Number(o.donated_amount ?? 0) : '',
				first && o.status === 'approved' && Number(o.refunded_amount ?? 0) > 0
					? Number(o.refunded_amount)
					: '',
				first && o.status === 'approved' && Number(o.charged_amount ?? 0) > 0
					? Number(o.charged_amount)
					: '',
				first && o.status === 'approved' && Number(o.charged_amount ?? 0) > 0
					? Number(o.charged_fee_amount ?? 0)
					: '',
				o.invoiced_at ? new Date(o.invoiced_at) : '',
				o.mp_payment_id,
				o.confirmed_by,
				...extra.map((c) => answerFor(answers.get(o.id), c.id))
			]);
		});
	}
	const csv = toCsv(
		rows,
		header.map((label, i) => ({ label, value: (/** @type {unknown[]} */ row) => row[i] }))
	);
	return csvResponse(csv, csvFilename(only ? 'entradas-elegidas' : 'entradas', params.slug));
}

/**
 * Las preguntas de hoy del evento (para que tengan columna aunque nadie las haya respondido),
 * Con un error, ninguna.
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} slug
 */
async function eventFieldsForCsv(db, slug) {
	try {
		return await fieldsForEvent(db, slug);
	} catch (e) {
		return [];
	}
}
