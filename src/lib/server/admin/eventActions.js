import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { getDB } from '$lib/server/db';
import { getEventTickets } from '$lib/server/tickets/events.js';
import {
	getGateway,
	inBackground,
	mailDomainOk,
	sendOrderEmailResult,
	sendPassEmail,
	sendDateChangeEmails,
	sendDifferenceChargeEmail,
	sendDifferenceRefundEmail,
	sendRefundEmail,
	sendStreamLinkEmails,
	siteOrigin
} from '$lib/server/tickets/index.js';
import { getPaypalGateway } from '$lib/server/paypal/gateway.js';
import { confirmTransferPayment, reopenTransferFromPanel } from '$lib/server/admin/transfers.js';
import { queueWaitlistAdvance } from '$lib/server/tickets/waitlistEngine.js';
import { orderIdsByDni, revealOrderDni } from '$lib/server/admin/eventOrders.js';
import { invoicedFromPanel } from '$lib/server/admin/invoiced.js';
import {
	readBulkSelection,
	resendOrderFromPanel,
	reviewOrderFromPanel,
	runBulkOrders
} from '$lib/server/admin/orderActions.js';
import { bulkMessage } from '$lib/admin/orderBulk.js';
import { readEditInput, saveOrderEdit, undoOrderEdit } from '$lib/server/admin/orderEdits.js';
import {
	movePlan,
	movePreview,
	moveOrder,
	readMoveDifference,
	readMoveTarget,
	undoMove
} from '$lib/server/admin/orderMove.js';
import { eventHref } from '$lib/admin/nav.js';
import { fieldsForEvent } from '$lib/server/tickets/signupFields.js';
import {
	passLinks,
	passTicket,
	readPassInput,
	validatePassInput
} from '$lib/server/tickets/pass.js';
import { dniQueryDigits } from '$lib/admin/orderFormat.js';
import {
	cancelTransfer,
	donateOrder,
	getOrder,
	updateBuyerEmail
} from '$lib/server/tickets/orders.js';
import { afterDonation } from '$lib/server/tickets/donation.js';
import { isSuppressed } from '$lib/server/email/suppressions.js';
import { normalizeBuyerEmail } from '$lib/utils/ticketBuyer.js';
import {
	REFUND_ALL_WORD,
	REFUND_REASON,
	refundAllBatch,
	refundAllCursor,
	refundAllPreview,
	refundFromPanel,
	chargesRefundText
} from '$lib/server/admin/refunds.js';
import { formatARS } from '$lib/utils/money.js';
import { logOverride, readOverride } from '$lib/server/tickets/overrides.js';
import {
	getStreamLink,
	normalizeStreamLink,
	requestStreamLinkSend,
	setStreamLink
} from '$lib/server/tickets/stream.js';
import {
	dateChangeOffer,
	dismissDateChange,
	getDateChange,
	requestDateChangeSend
} from '$lib/server/tickets/dateChange.js';
import { orderReference } from '$lib/utils/tickets.js';
import { ensureChargeLink, getCharge } from '$lib/server/tickets/charges.js';
import { PAUSED_REQUESTED_MESSAGE, logMailsPaused, mailsPaused } from '$lib/server/emergencia.js';

/**
 * Lo que sigue a un reembolso hecho desde el panel (el de una orden y cada uno de «Reembolsar
 * todas»): queda en Actividad (`order.refund`), le sale el mail «Reembolsamos tu compra» a quien
 * compró y, con `waitlist` (por defecto), la lista de espera pasa a la próxima persona.
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   locals: App.Locals,
 *   platform: Readonly<App.Platform> | undefined,
 *   url: URL,
 *   fetch: typeof fetch,
 *   before: import('$lib/server/tickets/orders.js').Order,
 *   fresh: import('$lib/server/tickets/orders.js').Order,
 *   waitlist?: boolean
 * }} input
 */
export async function afterRefund({
	db,
	locals,
	platform,
	url,
	fetch,
	before,
	fresh,
	waitlist = true
}) {
	// Cada paso por su lado: si falla la Actividad, el mail sale igual (y al revés).
	try {
		await logAdminAction(db, locals, {
			action: 'order.refund',
			targetType: 'order',
			targetId: before.id,
			summary: `Reembolsó ${orderReference(before.id)}`,
			detail: {
				event: before.event_slug,
				method: before.payment_method,
				total: before.total
			}
		});
	} catch (error) {
		console.error(`[tickets] no se pudo anotar el reembolso de ${before.id}:`, error);
	}
	try {
		await inBackground(sendRefundEmail({ db, order: fresh, fetch }), platform);
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el aviso de reembolso de ${before.id}:`, error);
	}
	// Se liberó un lugar: la lista de espera pasa a la próxima persona.
	if (waitlist) {
		queueWaitlistAdvance({
			platform,
			db,
			eventSlug: before.event_slug,
			fetch,
			origin: siteOrigin(url)
		});
	}
}

/**
 * Lo que sigue a pasar una compra a otro evento (`move`) o a deshacer un pase (`undoEdit`): queda
 * en Actividad (`order.move`, y `tickets.override` si se pasó un límite), le sale enseguida el mail
 * de las entradas del evento nuevo (con su .ics) y la lista de espera del evento de antes pasa a
 * la próxima persona (se liberó un lugar).
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   locals: App.Locals,
 *   platform: Readonly<App.Platform> | undefined,
 *   url: URL,
 *   fetch: typeof fetch,
 *   before: import('$lib/server/tickets/orders.js').Order,
 *   moved: Extract<Awaited<ReturnType<typeof moveOrder>>, { ok: true }>,
 *   undoes?: number | null
 * }} input
 * Con «Cobrar la diferencia», además crea el link de pago (`ensureChargeLink`) y se lo manda.
 *
 * @returns {Promise<{ sent: boolean, chargeSent: boolean | null }>} si salió el mail de las
 *   entradas y, si se cobra la diferencia, el del link (`null` si no se cobra nada)
 */
export async function afterMove({
	db,
	locals,
	platform,
	url,
	fetch,
	before,
	moved,
	undoes = null
}) {
	const ref = orderReference(before.id);
	const { plan } = moved;
	try {
		await logAdminAction(db, locals, {
			action: 'order.move',
			targetType: 'order',
			targetId: before.id,
			summary: `${undoes ? 'Deshizo el pase de' : 'Pasó'} ${ref} de «${plan.from.title}» a «${plan.to.title}»`,
			detail: {
				event: plan.from.slug,
				to: plan.to.slug,
				type: plan.to.typeId,
				tier: plan.to.tierId || null,
				edit: moved.editId,
				...(undoes ? { undoes } : {}),
				...(moved.cleared ? { checkinsCleared: moved.cleared } : {}),
				...(moved.limits.length ? { overrides: moved.limits } : {}),
				...(moved.refunded ? { refundedDifference: moneyDetail(moved.refunded) } : {}),
				...(moved.charge ? { chargedDifference: { amount: moved.charge.amount } } : {}),
				...(moved.plan.extras.length
					? {
							extras: moved.plan.extras.map((e) => ({
								id: e.id,
								quantity: e.quantity,
								delivered: e.delivered,
								travels: e.travels
							}))
						}
					: {})
			}
		});
		await logOverride(db, locals, {
			event: plan.to.slug,
			what: 'pase de una compra a otro evento',
			orderId: before.id,
			limits: moved.limits
		});
	} catch (error) {
		console.error(`[tickets] no se pudo anotar el pase de ${before.id}:`, error);
	}
	let sent = false;
	try {
		sent =
			(await sendOrderEmailResult({
				db,
				order: moved.order,
				origin: siteOrigin(url),
				fetch,
				idempotent: false
			})) === 'sent';
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el mail del pase de ${before.id}:`, error);
	}
	// La diferencia devuelta por Mercado Pago: su propio mail (a mano, lo avisa le admin).
	if (moved.refunded?.via === 'mercadopago') {
		try {
			await inBackground(
				sendDifferenceRefundEmail({
					db,
					order: moved.order,
					amount: moved.refunded.amount,
					key: moved.refunded.key,
					fetch
				}),
				platform
			);
		} catch (error) {
			console.error(
				`[tickets] no se pudo mandar el aviso de la diferencia de ${before.id}:`,
				error
			);
		}
	}
	queueWaitlistAdvance({
		platform,
		db,
		eventSlug: plan.from.slug,
		fetch,
		origin: siteOrigin(url)
	});
	/** @type {boolean | null} */
	let chargeSent = null;
	if (moved.charge) {
		chargeSent = await sendChargeLink({
			db,
			url,
			fetch,
			order: moved.order,
			chargeId: moved.charge.id
		});
	}
	return { sent, chargeSent };
}

/**
 * Crea (si falta) el link de pago de la diferencia y se lo manda a quien compró. Nunca tira.
 * @param {{ db: import('@cloudflare/workers-types').D1Database, url: URL, fetch: typeof fetch,
 *   order: import('$lib/server/tickets/orders.js').Order, chargeId: string, resend?: number }} input
 */
export async function sendChargeLink({ db, url, fetch, order, chargeId, resend }) {
	try {
		const charge = await getCharge(db, chargeId);
		if (!charge || charge.order_id !== order.id || charge.status !== 'pending') return false;
		const config = await getEventTickets(order.event_slug);
		const linked = await ensureChargeLink({
			db,
			charge,
			order,
			eventTitle: config?.title || order.event_slug,
			origin: siteOrigin(url),
			gateway: await getGateway(fetch)
		});
		if (!linked) return false;
		return await sendDifferenceChargeEmail({ db, order, charge: linked, fetch, resend });
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el link de la diferencia de ${order.id}:`, error);
		return false;
	}
}

/**
 * Acciones de la venta de entradas de un evento (antes, una página por evento bajo Entradas). Cada pestaña de
 * la ficha exporta las suyas: `export const actions = pickActions('confirm', 'cancel')`. Todas
 * llaman a `requireAdmin` (las form actions no pasan por el layout) y dejan registro con
 * `logAdminAction`.
 * @type {Record<string, import('@sveltejs/kit').Action<{ slug: string }>>}
 */
export const eventTicketActions = {
	/** Une admin ya revisó una orden marcada: se saca la marca. */
	/**
	 * La casilla «Facturada» (invoiced.js): marcar o desmarcar una orden de este evento. Queda en
	 * Actividad (`order.invoiced` / `order.uninvoiced`).
	 */
	invoiced: async ({ locals, url, params, platform, request }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { invoiced: { ok: false, message: 'Sin base de datos.' } });
		const form = await request.formData();
		const r = await invoicedFromPanel(db, locals, {
			orderId: String(form.get('order') ?? ''),
			invoiced: form.get('invoiced') === '1',
			by: admin.login,
			eventSlug: params.slug
		});
		return r.ok ? r.body : fail(r.status, r.body);
	},
	reviewed: async ({ locals, url, params, platform, request }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { review: { ok: false, message: 'Sin base de datos.' } });
		const orderId = String((await request.formData()).get('order') ?? '');
		const r = await reviewOrderFromPanel(db, locals, { orderId, slug: params.slug });
		if (r === 'not_found') {
			return fail(400, { review: { ok: false, message: 'No encontramos esa orden.' } });
		}
		const done = r === 'done';
		return {
			review: {
				ok: done,
				message: done ? 'Marcada como revisada.' : 'Esa orden ya estaba revisada.'
			}
		};
	},
	/**
	 * La barra de varias compras de Órdenes (orderActions.js): una acción segura sobre una tanda
	 * de compras, cada una con la misma función que su botón. La página manda las tandas y suma.
	 */
	bulk: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { bulk: { ok: false, message: 'Sin base de datos.' } });
		const sel = readBulkSelection(await request.formData());
		if (!sel.ok) return fail(400, { bulk: { ok: false, message: sel.message } });
		const r = await runBulkOrders(db, locals, {
			action: sel.action,
			ids: sel.ids,
			slug: params.slug,
			by: admin.login,
			origin: siteOrigin(url),
			fetch
		});
		return { bulk: { ok: true, ...r, message: bulkMessage(r) } };
	},
	// «Mostrar» el DNI completo de una orden de este evento (en la página solo van los últimos 3
	// dígitos). Como en la ficha de la persona: cada vez queda en Actividad, sin el DNI.
	dni: async ({ locals, url, params, platform, request }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		const orderId = String((await request.formData()).get('orden') ?? '').slice(0, 64);
		const key = `orden:${orderId}`;
		if (!db) return fail(503, { dni: { ok: false, key, message: 'Sin base de datos.' } });
		if (!orderId) {
			return fail(400, { dni: { ok: false, key: '', message: 'No sabemos qué DNI mostrar.' } });
		}
		const value = await revealOrderDni(db, locals, { slug: params.slug, orderId });
		if (!value) return fail(404, { dni: { ok: false, key, message: 'No hay DNI.' } });
		return { dni: { ok: true, key, value } };
	},

	// Buscador de Órdenes por DNI: el DNI completo no está en la página, así que se busca acá.
	// Devuelve solo los ids de las órdenes que coinciden (el DNI empieza con esos dígitos).
	dniSearch: async ({ locals, url, params, platform, request }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		const q = dniQueryDigits((await request.formData()).get('q'));
		if (!db) return fail(503, { dniSearch: { ids: [] } });
		return { dniSearch: { ids: await orderIdsByDni(db, params.slug, q) } };
	},
	resend: async ({ locals, url, params, platform, request, fetch }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { resend: { ok: false, message: 'Sin base de datos.' } });
		const orderId = String((await request.formData()).get('order') ?? '');
		const { result, order } = await resendOrderFromPanel(db, locals, {
			orderId,
			slug: params.slug,
			origin: siteOrigin(url),
			fetch
		});
		if (!order) {
			return fail(400, { resend: { ok: false, message: 'Esa orden no está aprobada.' } });
		}
		const sent = result === 'sent';
		return {
			resend: {
				ok: sent,
				message: sent
					? `Le pedimos a Resend que mande las entradas a ${order.buyer_email}. Si no le llegan, fijate en Resend → Suppressions si la dirección está bloqueada.`
					: 'No se pudo mandar el email (ver logs).'
			}
		};
	},

	// «Corregir el mail y reenviar»: quien compró escribió mal su dirección. Solo órdenes aprobadas
	// de este evento (pagas o gratis). Cambia `buyer_email` y manda las entradas a la dirección
	// nueva, con una clave de idempotencia propia (`tickets-<orden>` ya se usó con la otra); a la
	// vieja no le sale nada. Si la nueva dijo «No fui yo», no se cambia ni se manda: se avisa. El
	// registro de actividad no guarda ninguna de las dos direcciones.
	email: async ({ locals, url, params, platform, request, fetch }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { emailFix: { ok: false, message: 'Sin base de datos.' } });
		const form = await request.formData();
		const orderId = String(form.get('order') ?? '').slice(0, 64);
		const order = await getOrder(db, orderId);
		if (!order || order.event_slug !== params.slug || order.status !== 'approved') {
			return fail(400, {
				emailFix: { ok: false, order: orderId, message: 'Esa orden no está aprobada.' }
			});
		}
		const ref = orderReference(order.id);
		const email = normalizeBuyerEmail(form.get('email'));
		if (!email) {
			return fail(400, {
				emailFix: {
					ok: false,
					order: order.id,
					message: 'Revisá el mail nuevo: no parece un mail.'
				}
			});
		}
		if (email === order.buyer_email.trim().toLowerCase()) {
			return fail(400, {
				emailFix: {
					ok: false,
					order: order.id,
					message:
						'Es la misma dirección que ya tiene la orden. Para mandarla de nuevo, usá «Reenviar mail».'
				}
			});
		}
		if (await isSuppressed(db, email)) {
			return fail(409, {
				emailFix: {
					ok: false,
					order: order.id,
					message: `Esa dirección tocó «No fui yo» (pidió no recibir más mails de Kinky Vibe): no cambiamos ${ref} ni mandamos nada. Si es de quien compró, que te escriba desde ahí.`
				}
			});
		}
		if (!(await updateBuyerEmail(db, { orderId: order.id, eventSlug: params.slug, email }))) {
			return fail(409, {
				emailFix: { ok: false, order: order.id, message: `No se pudo corregir el mail de ${ref}.` }
			});
		}
		const now = Date.now();
		const result = await sendOrderEmailResult({
			db,
			order: { ...order, buyer_email: email, email_sent_at: null },
			origin: siteOrigin(url),
			fetch,
			idempotent: false,
			idempotencyKey: `tickets-${order.id}-mail-${now}`
		});
		await logAdminAction(db, locals, {
			action: 'order.email_change',
			targetType: 'order',
			targetId: order.id,
			summary:
				result === 'sent'
					? `Corrigió el mail de ${ref} y reenvió las entradas`
					: `Corrigió el mail de ${ref} (las entradas no salieron)`,
			detail: { event: params.slug, sent: result === 'sent' }
		});
		// Un «ahora no» de Resend (cupo, tasa o un 5xx: `resendBackoff`) acá también es que no salió.
		const outcome =
			result === 'sent' || result === 'simulated' || result === 'undeliverable' ? result : 'failed';
		const messages = {
			sent: `Listo, mandamos las entradas a la dirección nueva (${email}).`,
			undeliverable: `Corregimos el mail de ${ref}, pero el dominio de ${email} no recibe correos: las entradas no salieron. Revisá que la dirección esté bien escrita.`,
			simulated: `Corregimos el mail de ${ref}, pero el mail no salió (preview sin EMAIL_ALLOWLIST o dev sin clave).`,
			failed: `Corregimos el mail de ${ref}, pero no se pudo mandar (ver logs). Probá con «Reenviar mail».`
		};
		const body = {
			emailFix: { ok: outcome === 'sent', order: order.id, message: messages[outcome] }
		};
		return outcome === 'failed' ? fail(502, body) : body;
	},

	// "Confirmar pago" de una transferencia: aprueba, emite las entradas y manda el mail.
	// Idempotente: un segundo click no emite ni manda nada de nuevo. Si llegó tarde y los lugares
	// ya se ocuparon, pasa el cupo: contesta 409 con `needsConfirmation` y la página pregunta con
	// un diálogo; si le admin confirma, reenvía con `override` (ver tickets/overrides.js).
	// Todo pasa por `confirmTransferPayment` (admin/transfers.js), la misma función que la bandeja
	// de transferencias y el conector de Claude: límites, `confirmTransfer`, Actividad, el mail, el
	// embudo y el aviso por Telegram.
	confirm: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { transfer: { ok: false, message: 'Sin base de datos.' } });
		const form = await request.formData();
		const orderId = String(form.get('order') ?? '').slice(0, 60);
		const r = await confirmTransferPayment({
			db,
			locals,
			by: admin.login,
			orderId,
			eventSlug: params.slug,
			// Clave del diálogo «hay que pasar un límite» (solo si le admin confirmó; overrides.js).
			override: readOverride(form),
			platform,
			fetch,
			origin: siteOrigin(url)
		});
		if (r.ok) return { transfer: { ok: true, message: r.message } };
		if (r.needsConfirmation) {
			return fail(409, {
				transfer: {
					ok: false,
					message: r.message,
					order: orderId,
					needsConfirmation: r.needsConfirmation
				}
			});
		}
		return fail(r.status, { transfer: { ok: false, message: r.message } });
	},

	// "Link de la transmisión" (eventos online): guardar o borrar.
	setLink: async ({ locals, url, params, platform, request }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { stream: { ok: false, message: 'Sin base de datos.' } });
		const config = await getEventTickets(params.slug);
		if (!config?.online) {
			return fail(400, { stream: { ok: false, message: 'Este evento no es online.' } });
		}
		const raw = String((await request.formData()).get('link') ?? '').slice(0, 1000);
		const r = normalizeStreamLink(raw);
		if (!r.ok) return fail(400, { stream: { ok: false, message: r.message, value: raw } });
		await setStreamLink(db, { eventSlug: params.slug, link: r.link, by: admin.login });
		// El link no se guarda en el registro (da acceso a la transmisión).
		await logAdminAction(db, locals, {
			action: r.link ? 'stream.set' : 'stream.clear',
			targetType: 'event',
			targetId: params.slug,
			summary: r.link ? 'Guardó el link de la transmisión' : 'Borró el link de la transmisión'
		});
		return {
			stream: {
				ok: true,
				message: r.link
					? 'Link guardado. Las compras nuevas lo reciben en el mail de las entradas; para quienes ya compraron, tocá "Enviar el link a todes".'
					: 'Link borrado.'
			}
		};
	},

	// "Enviar el link a todes": solo a las órdenes aprobadas que todavía no recibieron ESTE link.
	// Manda una tanda ("de a cuántos" de Mensajes → Configuración) y deja el envío pedido: el resto lo
	// manda el cron en las próximas vueltas (o otro toque del botón). También reintenta a quienes
	// habían fallado todos sus intentos.
	sendLink: async ({ locals, url, params, platform, fetch }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { stream: { ok: false, message: 'Sin base de datos.' } });
		const config = await getEventTickets(params.slug);
		const current = config?.online ? await getStreamLink(db, params.slug) : null;
		if (!current) {
			return fail(400, { stream: { ok: false, message: 'Primero guardá el link.' } });
		}
		await requestStreamLinkSend(db, { eventSlug: params.slug, link: current.link });
		// Pausa de emergencia (MAILS_PAUSED): el envío queda pedido y lo manda el cron cuando se
		// saque la pausa.
		if (mailsPaused()) {
			logMailsPaused('«Enviar el link a todes»');
			return fail(503, { stream: { ok: false, message: PAUSED_REQUESTED_MESSAGE } });
		}
		const r = await sendStreamLinkEmails({
			db,
			eventSlug: params.slug,
			link: current.link,
			origin: siteOrigin(url),
			fetch
		});
		const who = (/** @type {number} */ n) => (n === 1 ? '1 persona' : `${n} personas`);
		if (r.sent || r.failed) {
			await logAdminAction(db, locals, {
				action: 'stream.send',
				targetType: 'event',
				targetId: params.slug,
				summary: `Mandó el link de la transmisión a ${who(r.sent)}`,
				detail: { sent: r.sent, failed: r.failed, remaining: r.remaining }
			});
		}
		const message = streamSendMessage(r, who);
		return r.failed || r.gaveUp
			? fail(502, { stream: { ok: false, message } })
			: { stream: { ok: true, message } };
	},

	// «Avisar a les compradores» (cambio de fecha, dateChange.js): solo a las órdenes aprobadas de
	// antes del cambio que todavía no recibieron ESTE aviso (`version` del formulario: si hubo
	// otro cambio después, no se manda y se pide mirar el nuevo). Como «Enviar el link a todes»:
	// manda una tanda y deja el envío pedido; el resto lo manda el cron. Nunca sale solo: lo pide
	// este botón, que confirma antes.
	dateChangeSend: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { dateChange: { ok: false, message: 'Sin base de datos.' } });
		const version = Number((await request.formData()).get('version'));
		const config = await getEventTickets(params.slug);
		const change = config ? await getDateChange(db, params.slug) : null;
		if (!config || !change) {
			return fail(404, {
				dateChange: { ok: false, message: 'No hay ningún cambio de fecha para avisar.' }
			});
		}
		if (config.status === 'cancelado') {
			return fail(409, {
				dateChange: { ok: false, message: 'El evento está cancelado: no se avisa la fecha.' }
			});
		}
		if (!Number.isSafeInteger(version) || version !== change.version) {
			return fail(409, {
				dateChange: {
					ok: false,
					message: 'La fecha volvió a cambiar. Revisá el aviso nuevo y volvé a tocar el botón.'
				}
			});
		}
		await requestDateChangeSend(db, { eventSlug: params.slug, version, by: admin.login });
		// Pausa de emergencia (MAILS_PAUSED): como el link, queda pedido para después de la pausa.
		if (mailsPaused()) {
			logMailsPaused('«Avisar a les compradores»');
			return fail(503, { dateChange: { ok: false, message: PAUSED_REQUESTED_MESSAGE } });
		}
		const r = await sendDateChangeEmails({
			db,
			change,
			origin: siteOrigin(url),
			fetch
		});
		const who = (/** @type {number} */ n) => (n === 1 ? '1 persona' : `${n} personas`);
		if (r.sent || r.failed) {
			// Sin mails de nadie: solo cuántos.
			await logAdminAction(db, locals, {
				action: 'event.date_change.send',
				targetType: 'event',
				targetId: params.slug,
				summary: `Avisó el cambio de fecha a ${who(r.sent)}`,
				detail: {
					version,
					sent: r.sent,
					failed: r.failed,
					remaining: r.remaining,
					from: change.old_start,
					to: change.new_start
				}
			});
		}
		const message = dateChangeSendMessage(r, who);
		return r.failed || r.gaveUp
			? fail(502, { dateChange: { ok: false, message } })
			: { dateChange: { ok: true, message } };
	},

	// «No hace falta avisar»: el aviso de arriba de la ficha deja de mostrarse para este cambio (la
	// pestaña «Mail a compradores» lo sigue ofreciendo). No manda nada.
	dateChangeDismiss: async ({ locals, url, params, platform, request }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { dateChange: { ok: false, message: 'Sin base de datos.' } });
		const version = Number((await request.formData()).get('version'));
		const offer = await dateChangeOffer(db, params.slug);
		if (!offer || offer.version !== version) {
			return fail(409, { dateChange: { ok: false, message: 'Ese cambio de fecha ya no está.' } });
		}
		if (await dismissDateChange(db, { eventSlug: params.slug, version })) {
			await logAdminAction(db, locals, {
				action: 'event.date_change.dismiss',
				targetType: 'event',
				targetId: params.slug,
				summary: 'Decidió no avisar el cambio de fecha',
				detail: { version }
			});
		}
		return {
			dateChange: {
				ok: true,
				message:
					'Listo, no avisamos. Si cambiás de idea, está en «Mails» → «Mandar un aviso» → «Avisar el cambio de fecha».'
			}
		};
	},

	// "Reembolsar": Mercado Pago → reembolso total por la API de MP y después se marca la orden;
	// transferencia o sin cargo → solo se marca (la plata se devuelve a mano). Idempotente: una
	// orden ya reembolsada no se vuelve a reembolsar (y MP recibe la misma X-Idempotency-Key).
	// El paso de cada orden es `refundFromPanel` (refunds.js), el mismo de «Reembolsar todas».
	refund: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { refund: { ok: false, message: 'Sin base de datos.' } });
		const orderId = String((await request.formData()).get('order') ?? '');
		const order = await getOrder(db, orderId);
		const ref = orderReference(orderId);
		if (!order || order.event_slug !== params.slug) {
			return fail(404, { refund: { ok: false, message: 'No encontramos esa orden.' } });
		}
		const r = await refundFromPanel({
			db,
			order,
			by: admin.login,
			gateway: () => getGateway(fetch),
			paypal: () => getPaypalGateway(fetch)
		});
		const extra = chargesRefundText(r.charges);
		if (r.result === 'refunded' && r.order) {
			await afterRefund({ db, locals, platform, url, fetch, before: order, fresh: r.order });
			return {
				refund: {
					ok: !r.charges?.failed,
					message: `${ref} reembolsada: se liberó el cupo, las entradas quedaron anuladas y le avisamos a ${r.order.buyer_email}.${extra}`
				}
			};
		}
		if (r.result === 'already') {
			return {
				refund: {
					ok: !r.charges?.failed,
					message: `${ref} ya estaba reembolsada (no se hizo nada de nuevo).${extra}`
				}
			};
		}
		if (r.result === 'donated') {
			return fail(409, {
				refund: { ok: false, message: `${ref} está donada al Fondo: no se devolvió nada.` }
			});
		}
		if (r.result === 'not-approved') {
			return fail(409, {
				refund: { ok: false, message: `${ref} no está aprobada: no hay nada que reembolsar.` }
			});
		}
		if (r.result === 'no-gateway') {
			return fail(503, {
				refund: {
					ok: false,
					message: 'Mercado Pago no está disponible (o la orden no tiene pago).'
				}
			});
		}
		if (r.result === 'mp-failed') {
			return fail(502, {
				refund: {
					ok: false,
					message: `Mercado Pago no aceptó el reembolso de ${ref} (¿saldo insuficiente o más de 180 días?). No se cambió nada. Detalle en los logs. Antes de reintentar o devolverla a mano, revisá el pago en Mercado Pago.`
				}
			});
		}
		return fail(409, {
			refund: { ok: false, message: `No se pudo marcar ${ref} como reembolsada.` }
		});
	},

	// «Donar al Fondo…» (decisión 0071): como un reembolso (las entradas quedan anuladas y se libera
	// el cupo), sin devolver nada: lo pagado, sin la comisión de MP, queda como aporte al Fondo.
	// Solo admins; queda en Actividad (`order.donate`) y le sale un mail a quien compró.
	donate: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { donate: { ok: false, message: 'Sin base de datos.' } });
		const orderId = String((await request.formData()).get('order') ?? '');
		const ref = orderReference(orderId);
		const r = await donateOrder(db, { orderId, eventSlug: params.slug, by: admin.login });
		if (r.result === 'not-found') {
			return fail(404, { donate: { ok: false, message: 'No encontramos esa orden.' } });
		}
		if (r.result === 'donated' && r.order) {
			await afterDonation({ db, locals, platform, url, fetch, order: r.order });
			return {
				donate: {
					ok: true,
					message: `${ref} donada al Fondo (${formatARS(Number(r.order.donated_amount) || 0)}): se liberó el cupo, las entradas quedaron anuladas y le avisamos a ${r.order.buyer_email}.`
				}
			};
		}
		if (r.result === 'already') {
			return { donate: { ok: true, message: `${ref} ya estaba donada al Fondo.` } };
		}
		return fail(409, {
			donate: { ok: false, message: `${ref} no está aprobada: no hay nada que donar.` }
		});
	},

	// «Reembolsar todas» (decisión 0051): solo un evento cancelado, solo admins, con la cantidad y
	// el total que vio le admin y la palabra escrita. De a REFUND_ALL_BATCH órdenes de Mercado Pago
	// por pedido, cada una con el mismo paso que «Reembolsar» (`refundFromPanel` + `afterRefund`:
	// Actividad, mail y lista de espera); las que faltan, con «Seguir» (`after`: la última vista).
	// Las de la puerta, la carga a mano o transferencia no se tocan: se devuelven a mano.
	refundAll: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { refundAll: { ok: false, message: 'Sin base de datos.' } });
		const config = await getEventTickets(params.slug);
		if (!config || config.status !== 'cancelado') {
			return fail(409, {
				refundAll: {
					ok: false,
					message: 'Solo se puede reembolsar todo de un evento cancelado.'
				}
			});
		}
		const form = await request.formData();
		const word = String(form.get('confirm') ?? '').trim();
		if (word.toUpperCase() !== REFUND_ALL_WORD) {
			return fail(400, {
				refundAll: { ok: false, message: `Para confirmar, escribí ${REFUND_ALL_WORD}.` }
			});
		}
		const after = String(form.get('after') ?? '').trim() || null;
		if (after && !(await refundAllCursor(db, params.slug, after))) {
			// «Seguir» con una orden que no es de este evento: no se vuelve a empezar sin el control
			// de cantidad y total.
			return fail(400, {
				refundAll: {
					ok: false,
					message: 'No sabemos desde dónde seguir: recargá la página y confirmá de nuevo.'
				}
			});
		}
		if (!after) {
			// La primera tanda: tiene que ser lo mismo que vio le admin al confirmar.
			const { mp } = await refundAllPreview(db, params.slug);
			if (Number(form.get('count')) !== mp.count || Number(form.get('total')) !== mp.total) {
				return fail(409, {
					refundAll: {
						ok: false,
						message: `Las órdenes cambiaron desde que abriste la página: ahora son ${mp.count} por ${formatARS(mp.total)}. Revisá y confirmá de nuevo.`
					}
				});
			}
			if (mp.count === 0) {
				return fail(409, {
					refundAll: {
						ok: false,
						message: 'No queda ninguna orden de Mercado Pago o PayPal para reembolsar.'
					}
				});
			}
		}
		const gateway = await getGateway(fetch);
		const paypalGateway = await getPaypalGateway(fetch);
		if (!gateway && !paypalGateway) {
			return fail(503, {
				refundAll: { ok: false, message: 'Mercado Pago no está disponible: no se hizo nada.' }
			});
		}
		let batch;
		try {
			batch = await refundAllBatch({
				db,
				eventSlug: params.slug,
				by: admin.login,
				gateway: async () => gateway,
				// Las de PayPal también se devuelven por la API (docs/paypal.md).
				paypal: async () => paypalGateway,
				after,
				onRefunded: (fresh, before) =>
					afterRefund({ db, locals, platform, url, fetch, before, fresh, waitlist: false })
			});
		} catch (error) {
			// Solo antes de empezar (leer la tanda): cada orden tiene su propio manejo de errores.
			console.error(`[tickets] reembolsar todas ${params.slug}:`, error);
			return fail(500, {
				refundAll: {
					ok: false,
					message: 'No se pudo leer la tanda: no se hizo nada. Probá de nuevo.'
				}
			});
		}
		const results = batch.results.map((r) => ({
			id: r.id,
			reference: orderReference(r.id),
			name: r.name,
			total: r.total,
			result: r.result,
			// Una diferencia cobrada que MP no devolvió queda para hacer a mano: no está todo hecho.
			ok: (r.result === 'refunded' || r.result === 'already') && !r.charges?.failed,
			reason: REFUND_REASON[r.result] + chargesRefundText(r.charges)
		}));
		const failed = results.filter((r) => !r.ok);
		console.log(
			`[tickets] reembolsar todas ${params.slug}: ${results.length - failed.length} ok, ${failed.length} sin reembolsar, faltan ${batch.remaining ?? '?'}`
		);
		await logAdminAction(db, locals, {
			action: 'event.refund_all',
			targetType: 'event',
			targetId: params.slug,
			summary: `Reembolsar todas: ${results.length - failed.length} reembolsadas${failed.length ? `, ${failed.length} sin reembolsar` : ''}${batch.remaining ? `, faltan ${batch.remaining}` : ''}`,
			detail: {
				event: params.slug,
				results: batch.results.map((r) => ({ order: r.id, total: r.total, result: r.result })),
				remaining: batch.remaining
			}
		}).catch((error) =>
			console.error(`[tickets] no se pudo anotar «Reembolsar todas» de ${params.slug}:`, error)
		);
		// Una sola vez por tanda (el evento está cancelado: la lista de espera se cierra sola).
		queueWaitlistAdvance({
			platform,
			db,
			eventSlug: params.slug,
			fetch,
			origin: siteOrigin(url)
		});
		return {
			refundAll: {
				ok: failed.length === 0,
				message: '',
				results,
				remaining: batch.remaining,
				after: batch.after
			}
		};
	},

	cancel: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { transfer: { ok: false, message: 'Sin base de datos.' } });
		const orderId = String((await request.formData()).get('order') ?? '');
		const ok = await cancelTransfer(db, { orderId, eventSlug: params.slug, by: admin.login });
		const ref = orderReference(orderId);
		if (ok) {
			await logAdminAction(db, locals, {
				action: 'transfer.cancel',
				targetType: 'order',
				targetId: orderId,
				summary: `Canceló la transferencia ${ref}`,
				detail: { event: params.slug }
			});
			queueWaitlistAdvance({
				platform,
				db,
				eventSlug: params.slug,
				fetch,
				origin: siteOrigin(url)
			});
		}
		return ok
			? { transfer: { ok: true, message: `${ref} cancelada: se liberó el cupo.` } }
			: fail(409, { transfer: { ok: false, message: `No se pudo cancelar ${ref}.` } });
	},

	// "Deshacer rechazo": la transferencia cancelada vuelve a esperar comprobante (misma función
	// que la bandeja general; solo órdenes de este evento). Sin lugar, pide `override`.
	reopen: async ({ locals, url, params, platform, request }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { transfer: { ok: false, message: 'Sin base de datos.' } });
		const form = await request.formData();
		const orderId = String(form.get('order') ?? '').slice(0, 60);
		const r = await reopenTransferFromPanel({
			db,
			locals,
			by: admin.login,
			orderId,
			eventSlug: params.slug,
			override: readOverride(form)
		});
		const body = {
			transfer: {
				ok: r.ok,
				message: r.message,
				order: orderId,
				action: 'reopen',
				needsConfirmation: r.needsConfirmation ?? null
			}
		};
		return r.ok ? body : fail(r.status, body);
	},

	// «Editar» una compra (orderEdits.js): quien compró, cada entrada y las respuestas. Cualquier
	// estado. Guarda el historial, no manda ningún mail y queda en Actividad sin los valores.
	edit: async ({ locals, url, params, platform, request }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { orderEdit: { ok: false, message: 'Sin base de datos.' } });
		const form = await request.formData();
		const orderId = String(form.get('order') ?? '').slice(0, 64);
		const order = await getOrder(db, orderId);
		if (!order || order.event_slug !== params.slug) {
			return fail(400, {
				orderEdit: { ok: false, order: orderId, message: 'No encontramos esa orden.' }
			});
		}
		const fields = await fieldsForEvent(db, params.slug);
		const r = await saveOrderEdit(db, {
			order,
			input: readEditInput(form, order.quantity, fields),
			fields,
			since: Number(form.get('since') ?? 0) || 0,
			by: admin.login
		});
		const ref = orderReference(order.id);
		if (!r.ok) {
			return fail(r.status, {
				orderEdit: { ok: false, order: order.id, message: r.message, errors: r.errors ?? {} }
			});
		}
		if (r.id) {
			await logAdminAction(db, locals, {
				action: 'order.edit',
				targetType: 'order',
				targetId: order.id,
				summary: `Editó ${ref}: ${r.changes.map((c) => c.label).join(', ')}`,
				detail: { event: params.slug, edit: r.id, keys: r.changes.map((c) => c.key) }
			});
		}
		return {
			orderEdit: {
				ok: true,
				order: order.id,
				message: r.id ? `Guardamos los cambios de ${ref}.` : 'No había nada para cambiar.'
			}
		};
	},

	// «Pasar la entrada» (pass.js): la entrada queda a nombre de otra persona, con QR y código
	// nuevos, y le sale el mail en el momento (lo pide un botón). Queda en el historial de la compra
	// y en Actividad sin el nombre ni el mail.
	pass: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { pass: { ok: false, message: 'Sin base de datos.' } });
		const input = readPassInput(await request.formData());
		const where = { order: input.orderId, ticket: input.index };
		const order = await getOrder(db, input.orderId);
		if (!order || order.event_slug !== params.slug || input.index < 0) {
			return fail(400, { pass: { ok: false, ...where, message: 'No encontramos esa entrada.' } });
		}
		const checked = validatePassInput(input);
		const errors = checked.ok ? {} : checked.errors;
		if (checked.ok) {
			// Antes de cambiar nada: el QR de antes deja de andar, así que el mail tiene que poder llegar.
			if (await isSuppressed(db, checked.values.email)) {
				errors.email = 'Esa dirección pidió no recibir mails de Kinky Vibe.';
			} else if (!(await mailDomainOk(checked.values.email))) {
				errors.email = 'Ese dominio no recibe mails: revisá el mail.';
			}
		}
		if (!checked.ok || Object.keys(errors).length) {
			return fail(400, {
				pass: { ok: false, ...where, message: 'Revisá los datos marcados.', errors }
			});
		}
		const fields = await fieldsForEvent(db, params.slug);
		const r = await passTicket(db, {
			order,
			index: input.index,
			values: checked.values,
			fields,
			by: admin.login
		});
		if (!r.ok) return fail(r.status, { pass: { ok: false, ...where, message: r.message } });
		const origin = siteOrigin(url);
		const links = await passLinks(db, {
			order,
			ticket: r.ticket,
			index: input.index,
			fields,
			origin,
			platform
		});
		const mail = await sendPassEmail({ db, order, ticket: r.ticket, links, origin, fetch });
		const n = input.index + 1;
		await logAdminAction(db, locals, {
			action: 'ticket.pass',
			targetType: 'order',
			targetId: order.id,
			// Sin el nombre ni el mail de nadie: quedan en el historial de la compra (Órdenes).
			summary: `Pasó la entrada ${n} de ${orderReference(order.id)} a otra persona`,
			detail: { event: params.slug, edit: r.editId, ticket: n, mail, links: links.length }
		});
		const sent = mail === 'sent' || mail === 'simulated';
		return {
			pass: {
				ok: true,
				...where,
				message: sent
					? `La entrada ${n} ya es de ${checked.values.name}: le mandamos su entrada a ${checked.values.email}.`
					: `La entrada ${n} ya es de ${checked.values.name}, pero el mail no salió. Para reintentar, volvé a pasársela.`
			}
		};
	},

	// «Pasar a otro evento…» (orderMove.js, decisión 0060): sin `confirm`, solo la confirmación
	// (precios, diferencia, cupo y límites); con `confirm`, pasa la compra (con `override`, la clave
	// de los límites que vio le admin).
	move: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { orderMove: { ok: false, message: 'Sin base de datos.' } });
		const form = await request.formData();
		const orderId = String(form.get('order') ?? '').slice(0, 64);
		const order = await getOrder(db, orderId);
		if (!order || order.event_slug !== params.slug) {
			return fail(400, {
				orderMove: { ok: false, order: orderId, message: 'No encontramos esa orden.' }
			});
		}
		const to = readMoveTarget(form);
		if (form.get('confirm') !== '1') {
			const r = await movePlan(db, { order, to });
			if (!r.ok)
				return fail(r.status, { orderMove: { ok: false, order: order.id, message: r.message } });
			return {
				orderMove: { ok: true, order: order.id, message: '', preview: movePreview(r.plan) }
			};
		}
		const r = await moveOrder(db, {
			order,
			to,
			by: admin.login,
			override: readOverride(form),
			difference: readMoveDifference(form),
			gateway: () => getGateway(fetch)
		});
		if (!r.ok && 'refundedOnly' in r && r.refundedOnly) {
			// La diferencia salió por MP pero el pase no: queda en Actividad.
			await logAdminAction(db, locals, {
				action: 'order.move_refund',
				targetType: 'order',
				targetId: order.id,
				summary: `Devolvió la diferencia de ${orderReference(order.id)} (${formatARS(r.refundedOnly.amount)}) pero no se pudo pasar`,
				detail: { event: order.event_slug, to: to.slug, ...moneyDetail(r.refundedOnly) }
			}).catch((error) => console.error(`[tickets] no se pudo anotar ${order.id}:`, error));
		}
		if (!r.ok) {
			return fail(r.status, {
				orderMove: {
					ok: false,
					order: order.id,
					message:
						'needsConfirmation' in r
							? 'El cupo cambió mientras tanto: revisalo y confirmá de nuevo.'
							: r.message,
					...('plan' in r ? { preview: movePreview(r.plan) } : {})
				}
			});
		}
		const sent = await afterMove({ db, locals, platform, url, fetch, before: order, moved: r });
		return {
			orderMove: {
				ok: true,
				order: order.id,
				message: moveMessage(r, sent),
				slug: r.plan.to.slug,
				href: `${eventHref(r.plan.to.slug, 'ordenes')}#orden-${order.id}`
			}
		};
	},

	// «Reenviar link» de una diferencia pendiente (orderMove.js, decisión 0062): crea el link de
	// pago si no se pudo al pasarla y se lo vuelve a mandar a quien compró.
	chargeLink: async ({ locals, url, params, platform, request, fetch }) => {
		requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { chargeLink: { ok: false, message: 'Sin base de datos.' } });
		const form = await request.formData();
		const orderId = String(form.get('order') ?? '').slice(0, 64);
		const order = await getOrder(db, orderId);
		const charge = await getCharge(db, String(form.get('charge') ?? '').slice(0, 64));
		if (!order || order.event_slug !== params.slug || !charge || charge.order_id !== order.id) {
			return fail(400, {
				chargeLink: { ok: false, order: orderId, message: 'No encontramos ese cobro.' }
			});
		}
		if (charge.status !== 'pending') {
			return fail(409, {
				chargeLink: { ok: false, order: order.id, message: 'Esa diferencia ya no está pendiente.' }
			});
		}
		const sent = await sendChargeLink({
			db,
			url,
			fetch,
			order,
			chargeId: charge.id,
			resend: Date.now()
		});
		const ref = orderReference(order.id);
		if (!sent) {
			return fail(502, {
				chargeLink: {
					ok: false,
					order: order.id,
					message: `No se pudo mandar el link de ${ref}: probá de nuevo en un rato.`
				}
			});
		}
		await logAdminAction(db, locals, {
			action: 'order.charge_link',
			targetType: 'order',
			targetId: order.id,
			summary: `Reenvió el link para pagar la diferencia de ${ref} (${formatARS(charge.amount)})`,
			detail: { event: order.event_slug, amount: charge.amount }
		}).catch((error) => console.error(`[tickets] no se pudo anotar ${order.id}:`, error));
		return {
			chargeLink: {
				ok: true,
				order: order.id,
				message: `Le mandamos de nuevo el link a ${order.buyer_email}.`
			}
		};
	},

	// «Deshacer» un cambio de «Editar»: vuelve a lo que había y queda como otro cambio.
	undoEdit: async ({ locals, url, params, platform, request, fetch }) => {
		const admin = requireAdmin(locals, url);
		const db = getDB(platform);
		if (!db) return fail(503, { orderEdit: { ok: false, message: 'Sin base de datos.' } });
		const form = await request.formData();
		const orderId = String(form.get('order') ?? '').slice(0, 64);
		const order = await getOrder(db, orderId);
		if (!order || order.event_slug !== params.slug) {
			return fail(400, {
				orderEdit: { ok: false, order: orderId, message: 'No encontramos esa orden.' }
			});
		}
		const editId = Number(form.get('edit'));
		// Deshacer un pase a otro evento: volver con los mismos controles (orderMove.js).
		const back = await undoMove(db, {
			order,
			editId,
			by: admin.login,
			override: readOverride(form)
		});
		if (back && !back.ok) {
			return fail(back.status, {
				orderEdit: {
					ok: false,
					order: order.id,
					message: back.message,
					...('needsConfirmation' in back ? { needsConfirmation: back.needsConfirmation } : {})
				}
			});
		}
		if (back) {
			const sent = await afterMove({
				db,
				locals,
				platform,
				url,
				fetch,
				before: order,
				moved: back,
				undoes: editId
			});
			return {
				orderEdit: {
					ok: true,
					order: order.id,
					message: moveMessage(back, sent),
					slug: back.plan.to.slug,
					href: `${eventHref(back.plan.to.slug, 'ordenes')}#orden-${order.id}`
				}
			};
		}
		const r = await undoOrderEdit(db, { order, editId, by: admin.login });
		if (!r.ok) {
			return fail(r.status, { orderEdit: { ok: false, order: order.id, message: r.message } });
		}
		const ref = orderReference(order.id);
		await logAdminAction(db, locals, {
			action: 'order.edit_undo',
			targetType: 'order',
			targetId: order.id,
			summary: `Deshizo un cambio de ${ref}: ${r.changes.map((c) => c.label).join(', ')}`,
			detail: { event: params.slug, edit: r.id, undoes: editId, keys: r.changes.map((c) => c.key) }
		});
		return { orderEdit: { ok: true, order: order.id, message: `Deshicimos el cambio de ${ref}.` } };
	}
};

/**
 * Las acciones de una pestaña.
 * @param {...string} names
 */
export function pickActions(...names) {
	return Object.fromEntries(names.map((n) => [n, eventTicketActions[n]]));
}

/**
 * Qué pasó con una tanda de "Enviar el link a todes", para le admin.
 *
 * @param {{ sent: number, failed: number, remaining: number, gaveUp: number }} r
 * @param {(n: number) => string} who
 */
export function streamSendMessage(r, who) {
	if (!r.sent && !r.failed && !r.remaining && !r.gaveUp) {
		return 'Todes ya tenían este link: no se mandó nada.';
	}
	const parts = [];
	if (r.sent || r.failed) parts.push(`Link enviado a ${who(r.sent)}.`);
	if (r.failed) parts.push(`No se pudo mandar a ${who(r.failed)}: se reintenta solo.`);
	if (r.remaining) {
		parts.push(
			`Faltan ${who(r.remaining)}: siguen solas en las próximas vueltas del cron (cada 15 minutos), o tocá el botón de nuevo para mandar otra tanda.`
		);
	}
	if (r.gaveUp) {
		parts.push(
			`A ${who(r.gaveUp)} no le llegó después de varios intentos (ver logs; tocá el botón para reintentar).`
		);
	}
	return parts.join(' ');
}

// Vive en emergencia.js (también lo usa el botón de los formularios); acá se re-exporta.
export { PAUSED_REQUESTED_MESSAGE };

/**
 * Qué pasó con una tanda de «Avisar a les compradores», para le admin.
 *
 * @param {{ sent: number, failed: number, remaining: number, gaveUp: number }} r
 * @param {(n: number) => string} who
 */
export function dateChangeSendMessage(r, who) {
	if (!r.sent && !r.failed && !r.remaining && !r.gaveUp) {
		return 'Todes ya tenían este aviso: no se mandó nada.';
	}
	const parts = [];
	if (r.sent || r.failed) parts.push(`Aviso enviado a ${who(r.sent)}.`);
	if (r.failed) parts.push(`No se pudo mandar a ${who(r.failed)}: se reintenta solo.`);
	if (r.remaining) {
		parts.push(
			`Faltan ${who(r.remaining)}: siguen solas en las próximas vueltas del cron (cada 15 minutos), o tocá el botón de nuevo para mandar otra tanda.`
		);
	}
	if (r.gaveUp) {
		parts.push(
			`A ${who(r.gaveUp)} no le llegó después de varios intentos (ver logs; tocá el botón para reintentar).`
		);
	}
	return parts.join(' ');
}

/**
 * La diferencia devuelta, para Actividad (sin la clave de idempotencia).
 * @param {import('$lib/server/admin/orderMove.js').MoveRefund} r
 */
const moneyDetail = (r) => ({ amount: r.amount, via: r.via, method: r.method });

/**
 * Qué pasó al pasar una compra (o deshacer el pase), para le admin.
 *
 * @param {Extract<Awaited<ReturnType<typeof moveOrder>>, { ok: true }>} r
 * @param {{ sent: boolean, chargeSent: boolean | null }} mails si salió el mail de las entradas y
 *   el del link de la diferencia (`null` si no se cobra)
 */
export function moveMessage(r, { sent, chargeSent }) {
	const ref = orderReference(r.order.id);
	const parts = [`${ref} ahora es de «${r.plan.to.title}».`];
	if (r.refunded) {
		parts.push(
			r.refunded.via === 'mercadopago'
				? `Mercado Pago le devuelve ${formatARS(r.refunded.amount)}; le avisamos por mail.`
				: `Devolvele ${formatARS(r.refunded.amount)} a mano: ya quedó anotado en la compra.`
		);
	}
	if (r.charge) {
		parts.push(
			chargeSent
				? `Le mandamos el link para pagar la diferencia (${formatARS(r.charge.amount)}); la compra la muestra pendiente hasta que la pague.`
				: `La diferencia (${formatARS(r.charge.amount)}) quedó pendiente en la compra, pero el link de pago no salió: usá «Reenviar link» en la compra.`
		);
	}
	const stay = r.plan.extras.filter((e) => !e.travels);
	if (stay.length) {
		parts.push(
			`${stay.length === 1 ? 'Un extra no pasó' : `${stay.length} extras no pasaron`} (el evento nuevo no lo${stay.length === 1 ? '' : 's'} tiene o no le alcanza el tope): quedó en el historial.`
		);
	}
	if (r.cleared) {
		parts.push(
			r.cleared === 1
				? 'Se borró 1 ingreso (quedó en el historial).'
				: `Se borraron ${r.cleared} ingresos (quedaron en el historial).`
		);
	}
	parts.push(
		sent
			? `Le mandamos las entradas a ${r.order.buyer_email}.`
			: 'El mail con las entradas no salió: usá «Reenviar mail».'
	);
	return parts.join(' ');
}
