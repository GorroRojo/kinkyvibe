/**
 * Pegamento entre las piezas de la venta de entradas y el entorno (variables, mocks de dev).
 *
 * Variables (ver docs/tickets.md): MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET, RESEND_API_KEY,
 * TICKETS_FROM_EMAIL, TICKETS_REPLY_TO, TICKETS_CONTACT_EMAIL, SITE_URL, TICKETS_TRANSFER_INFO,
 * TICKETS_MP_FEE_PERCENT, EMAIL_ALLOWLIST (obligatoria para mandar
 * mails desde un preview; ver emailGuard.js). Solo en dev: MP_MOCK, TICKETS_DEV_FIXTURE.
 */
import { orderExtras } from './extras.js';
import { dev } from '$app/environment';
import { env } from '$env/dynamic/private';
import { siteOriginFrom } from '$lib/utils/site.js';
import {
	DEFAULT_CONTACT_EMAIL,
	DEFAULT_MP_FEE_PERCENT,
	parseFeePercent
} from '$lib/utils/tickets.js';
import {
	buildDateChangeEmail,
	buildDifferenceChargeEmail,
	buildDifferenceRefundEmail,
	buildDonationEmail,
	buildRefundEmail,
	buildReminderEmail,
	buildStreamLinkEmail,
	buildTicketEmail,
	buildTransferEmail,
	autoSubmitted,
	maskEmail,
	resendBackoff,
	sendWithResend
} from './email.js';
import { noteResendQuota } from './resendQuota.js';
import { parseAllowlist, routeEmail, subjectForLog } from './emailGuard.js';
import { getEventMeta, getEventTickets, listTicketedEvents } from './events.js';
import { coveredPartsByWorkshop } from '../eventos/partes.js';
import { workshopPartsList } from './workshopParts.js';
import { isPreviewDeploy } from '../deploy.js';
import { sha256Hex } from '../hash.js';
import { trackFunnel } from '../analytics/track.js';
import { createPreference, findPaymentByOrder, getPayment, refundPayment } from './mercadopago.js';
import {
	applyPayment,
	buyerTickets,
	getOrderTickets,
	clearEmailSkipped,
	markEmailSent,
	markEmailUndeliverable
} from './orders.js';
import {
	DEFAULT_FROM_EMAIL,
	DEFAULT_REPLY_TO,
	getSalesSettings,
	isAllowedFrom,
	transferInfoFromSettings
} from './settings.js';
import { parseReminders, reminderId, sendDueReminders } from './reminders.js';
import { resolveTemplate } from './templates.js';
import { queueWaitlistAdvance } from './waitlistEngine.js';
import { buildBuyerMail, sendBuyerMailBatch } from './buyerMail.js';
import { buyerLocation, venueNotesForMail } from '../amigues/venues.js';
import {
	claimStreamLinkSend,
	getStreamLink,
	releaseStreamLinkSend,
	sendStreamLinkBatch
} from './stream.js';
import { mailBatchSize } from './batchSize.js';
import { withMailFooter } from '../email/layout.js';
import { domainAcceptsMail } from '../email/mx.js';
import { isFreeOrder, isSuppressed, optOutUrl } from '../email/suppressions.js';
import { runMailQueueWith } from './mailQueue.js';
import { calendarStamp } from './calendarFile.js';
import { getDateChange, sendDateChangeBatch } from './dateChange.js';
import { comboCodesForOrder } from './combos.js';
import { isFlagOn } from '../flags.js';
import { logMailsPaused, mailsPaused } from '../emergencia.js';
import { queueOrderNotice } from '$lib/server/telegram/adminNotify.js';
import {
	paymentReviewFailure,
	reportPurchaseFailure
} from '$lib/server/telegram/purchaseAlerts.js';

/** Secreto fijo del webhook para el checkout simulado en dev (no sirve para nada en producción). */
const DEV_MOCK_WEBHOOK_SECRET = 'dev-mock-webhook-secret';

/**
 * @typedef {{
 *   mock: boolean,
 *   createPreference: (preference: ReturnType<typeof import('./mercadopago.js').checkoutProPreference>, idempotencyKey: string) => Promise<{ id: string, init_point: string }>,
 *   getPayment: (id: string) => Promise<import('./orders.js').MPPayment>,
 *   findPaymentByOrder: (orderId: string) => Promise<import('./orders.js').MPPayment | null>,
 *   refundPayment: (paymentId: string, idempotencyKey: string, amount?: number) => Promise<{ id: number | string, status?: string }>
 * }} Gateway
 */

/**
 * `true` solo en `vite dev` con MP_MOCK=1 o sin MP_ACCESS_TOKEN. `dev` es la constante `false`
 * en el build, así que en producción esto es siempre `false` y el mock no se incluye.
 */
export function isMpMock() {
	return dev && (env.MP_MOCK === '1' || !env.MP_ACCESS_TOKEN);
}

/**
 * Cliente de pagos: Mercado Pago real, el simulado (solo dev) o `null` si no está configurado.
 *
 * @param {typeof fetch} fetchFn
 * @returns {Promise<Gateway | null>}
 */
export async function getGateway(fetchFn) {
	if (dev && isMpMock()) {
		const { mockGateway } = await import('./mock.js');
		return mockGateway;
	}
	const accessToken = env.MP_ACCESS_TOKEN;
	if (!accessToken) return null;
	const client = { fetch: fetchFn, accessToken };
	return {
		mock: false,
		createPreference: (pref, key) => createPreference(client, pref, key),
		getPayment: (id) => getPayment(client, id),
		findPaymentByOrder: (orderId) => findPaymentByOrder(client, orderId),
		refundPayment: (id, key, amount) => refundPayment(client, id, key, amount)
	};
}

/**
 * Datos de la cuenta para transferencias de TICKETS_TRANSFER_INFO (la variable de entorno, que
 * se usa si no hay nada cargado en /admin/ajustes/cobros). Se aceptan saltos de línea reales
 * o escritos como `\n`. `null` si no está configurada.
 */
export function envTransferInfo() {
	const raw = env.TICKETS_TRANSFER_INFO?.replaceAll('\\n', '\n').trim();
	return raw ? raw : null;
}

/**
 * Datos para transferir (alias, CBU/CVU, titular, banco): los de /admin/ajustes/cobros o, si
 * no hay ninguno cargado, TICKETS_TRANSFER_INFO. `null` si no hay ninguno: en ese caso la opción
 * "Transferencia" no se ofrece aunque el evento la habilite.
 *
 * @param {import('@cloudflare/workers-types').D1Database | null | undefined} db
 * @param {import('./settings.js').SalesSettings} [settings] los ajustes, si ya se leyeron
 */
export async function transferInfo(db, settings) {
	try {
		const fromSettings = transferInfoFromSettings(settings ?? (await getSalesSettings(db)));
		if (fromSettings) return fromSettings;
	} catch (error) {
		console.error('[tickets] no se pudieron leer los ajustes de venta:', error);
	}
	return envTransferInfo();
}

/**
 * ¿Hay datos para transferir? Solo sí/no, para los avisos del panel (el editor de eventos y el
 * Inicio): nunca los datos en sí, que solo ve quien compra por transferencia.
 *
 * @param {import('@cloudflare/workers-types').D1Database | null | undefined} db
 */
export async function transferReady(db) {
	return Boolean(await transferInfo(db));
}

/**
 * Lo mismo que {@link transferReady} con los ajustes ya leídos (el Inicio los lee en su tanda).
 * `null` (no se pudieron leer): como {@link transferInfo}, cuenta solo TICKETS_TRANSFER_INFO.
 *
 * @param {import('./settings.js').SalesSettings | null} settings
 */
export function transferReadyFromSettings(settings) {
	return Boolean((settings && transferInfoFromSettings(settings)) || envTransferInfo());
}

/** Contacto público de la organización (política de devoluciones, cambios de titular…). */
export function contactEmail() {
	return env.TICKETS_CONTACT_EMAIL?.trim() || DEFAULT_CONTACT_EMAIL;
}

/**
 * El remitente guardado, si es de un dominio verificado (`isAllowedFrom` en settings.js); si no
 * (un valor viejo guardado en D1 o una variable mal cargada), el de siempre: con otro dominio
 * Resend rechazaría todos los mails. Lo registra en la consola sin el valor.
 *
 * @param {string} from
 */
function allowedFrom(from) {
	if (!from) return DEFAULT_FROM_EMAIL;
	if (isAllowedFrom(from)) return from;
	console.error('[mails] el remitente configurado no es @kinkyvibe.ar: se usa el de siempre');
	return DEFAULT_FROM_EMAIL;
}

/**
 * Remitente y dirección de respuesta de los mails (y adonde se mandan los comprobantes): los de
 * /admin/mensajes/configuracion o, vacíos, TICKETS_FROM_EMAIL / TICKETS_REPLY_TO, o los de por defecto
 * ("KinkyVibe <entradas@kinkyvibe.ar>" y entradas@kinkyvibe.ar).
 *
 * @param {import('@cloudflare/workers-types').D1Database | null | undefined} db
 */
export async function emailSettings(db) {
	/** @type {{ from_email?: string, reply_to_email?: string, mail_footer_contact?: string, mail_footer_signoff?: string }} */
	let s = {};
	try {
		s = await getSalesSettings(db);
	} catch (error) {
		console.error('[tickets] no se pudieron leer los ajustes de venta:', error);
	}
	return {
		from: allowedFrom(s.from_email || env.TICKETS_FROM_EMAIL?.trim() || ''),
		replyTo: s.reply_to_email || env.TICKETS_REPLY_TO?.trim() || DEFAULT_REPLY_TO,
		// Pie de los mails (vacío = el de siempre): lo aplica `deliver()` con `withMailFooter`.
		footer: { contact: s.mail_footer_contact || '', signoff: s.mail_footer_signoff || '' }
	};
}

/**
 * El pie de los mails de los ajustes (para la vista previa de las plantillas; ver `emailSettings`).
 *
 * @param {import('@cloudflare/workers-types').D1Database | null | undefined} db
 */
export async function mailFooter(db) {
	return (await emailSettings(db)).footer;
}

/**
 * Dirección para responder los mails y mandar comprobantes (ver `emailSettings`).
 *
 * @param {import('@cloudflare/workers-types').D1Database | null | undefined} db
 */
export async function replyToAddress(db) {
	return (await emailSettings(db)).replyTo;
}

let warnedFee = false;

/**
 * Comisión de Mercado Pago que se suma como recargo, en centésimos de punto (773 = 7,73 %). En
 * orden: la del evento (`mp_fee_percent`), la de /admin/ajustes/cobros, TICKETS_MP_FEE_PERCENT
 * o, si no hay ninguna, DEFAULT_MP_FEE_PERCENT (2 %). Con `0` en cualquiera, sin recargo.
 *
 * @param {import('@cloudflare/workers-types').D1Database | null | undefined} db
 * @param {{ mpFeeBasisPoints: number | null } | null | undefined} config
 * @param {import('./settings.js').SalesSettings} [settings] los ajustes, si ya se leyeron
 */
export async function mpFeeBasisPoints(db, config, settings) {
	if (config?.mpFeeBasisPoints !== null && config?.mpFeeBasisPoints !== undefined) {
		return config.mpFeeBasisPoints;
	}
	try {
		const fromSettings = parseFeePercent((settings ?? (await getSalesSettings(db))).mp_fee_percent);
		if (fromSettings !== null) return fromSettings;
	} catch (error) {
		console.error('[tickets] no se pudieron leer los ajustes de venta:', error);
	}
	return envMpFeeBasisPoints();
}

/**
 * TICKETS_MP_FEE_PERCENT en centésimos de punto; si no está (o es inválida), la comisión por
 * defecto (DEFAULT_MP_FEE_PERCENT).
 */
export function envMpFeeBasisPoints() {
	const raw = env.TICKETS_MP_FEE_PERCENT;
	const parsed = parseFeePercent(raw);
	if (parsed === null && raw && !warnedFee) {
		warnedFee = true;
		console.error(
			`[tickets] TICKETS_MP_FEE_PERCENT inválido ("${raw}"): se usa ${DEFAULT_MP_FEE_PERCENT} %`
		);
	}
	return parsed ?? Math.round(DEFAULT_MP_FEE_PERCENT * 100);
}

/** Secreto para verificar webhooks, o `null` si no está configurado. */
export function webhookSecret() {
	if (env.MP_WEBHOOK_SECRET) return env.MP_WEBHOOK_SECRET;
	if (dev && isMpMock()) return DEV_MOCK_WEBHOOK_SECRET;
	return null;
}

/**
 * Origen público del sitio para links en emails y URLs de MP.
 *
 * @param {URL} url
 */
export function siteOrigin(url) {
	return siteOriginFrom(env.SITE_URL, url.origin);
}

/**
 * Aplica un pago y, si recién se aprobó, manda el email con las entradas (en segundo plano si la
 * plataforma lo permite, para contestarle rápido a MP).
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   payment: import('./orders.js').MPPayment,
 *   origin: string,
 *   fetch: typeof fetch,
 *   platform?: App.Platform
 * }} input
 */
export async function processPayment({ db, payment, origin, fetch: fetchFn, platform }) {
	const result = await applyPayment(db, payment, {
		// Para marcar una aprobación tardía que pasa el cupo (ver applyPayment). Tipo sin cupo:
		// Infinity (nunca se pasa); tipo que ya no existe: null (se revisa).
		capacityOf: async (order) => {
			const type = (await getEventTickets(order.event_slug))?.types.find(
				(t) => t.id === order.ticket_type
			);
			if (!type) return null;
			return type.capacity ?? Number.POSITIVE_INFINITY;
		}
	});
	if (result.outcome === 'unknown-order') {
		console.warn(`[tickets] pago ${payment.id} sin orden conocida`);
	}
	if (result.outcome === 'mismatch') {
		// El monto, la moneda o el medio no coinciden (ya quedó en el log): «Fallas en compras».
		await reportPurchaseFailure({
			db,
			platform,
			code: 'pago_no_coincide',
			order: result.order,
			origin,
			fetch: fetchFn
		});
	}
	// Cupo pasado o posible cobro doble (quedó en «Para revisar»): «Fallas en compras» por Telegram.
	const review = paymentReviewFailure(result);
	if (review) {
		await reportPurchaseFailure({
			db,
			platform,
			code: review,
			order: result.order,
			origin,
			fetch: fetchFn
		});
	}
	// (Una donación recuperada por un contracargo a favor también queda `refunded`: sin avisos.)
	if (
		result.outcome === 'updated' &&
		result.order?.status === 'refunded' &&
		!result.donationRestored
	) {
		if (payment.status === 'charged_back') {
			// Contracargo: el banco de quien compró revirtió el cobro, no se lo devolvimos nosotres.
			// La orden queda reembolsada igual, pero el mail «Reembolsamos tu compra» sería falso:
			// no se manda nada y queda el aviso en el log (sin datos personales) para revisarlo. Les
			// admins que prendieron «Cada venta» en Telegram reciben un aviso (nunca tira).
			console.warn(
				`[tickets] contracargo del pago ${payment.id} en la orden ${result.order.id}: queda reembolsada, sin mail de reembolso`
			);
			await queueOrderNotice({
				db,
				platform,
				kind: 'contracargo',
				order: result.order,
				origin,
				fetch: fetchFn
			});
		} else {
			// Reembolso hecho desde el panel de MP: avisar una vez (solo quien cambió el estado
			// llega acá; un reembolso hecho desde nuestro admin ya lo avisó).
			await inBackground(sendRefundEmail({ db, order: result.order, fetch: fetchFn }), platform);
		}
	}
	if (result.reinstated && result.order) {
		// Contracargo resuelto a favor: la compra volvió a estar pagada y quedó «para revisar»
		// (applyPayment). Sin mail a quien compró; a les admins con «Cada venta», un aviso.
		await queueOrderNotice({
			db,
			platform,
			kind: 'contracargo_a_favor',
			order: result.order,
			origin,
			fetch: fetchFn
		});
	}
	// Reembolso, contracargo o pago cancelado: se liberó el lugar y la lista de espera pasa a la
	// próxima persona (en segundo plano; el cron lo garantiza igual).
	if (
		result.outcome === 'updated' &&
		!result.order?.donated_at &&
		(result.order?.status === 'refunded' || result.order?.status === 'cancelled')
	) {
		queueWaitlistAdvance({
			platform,
			db,
			eventSlug: result.order.event_slug,
			fetch: fetchFn,
			origin
		});
	}
	if (result.newlyApproved && result.order) {
		const order = result.order;
		// Embudo anónimo (docs/analiticas.md): solo el evento y el medio.
		trackFunnel(platform?.env, {
			slug: order.event_slug,
			step: 'aprobada',
			method: order.payment_method
		});
		const sending = sendOrderEmail({ db, order, tickets: result.tickets, origin, fetch: fetchFn });
		const ctx = platform?.ctx;
		if (ctx?.waitUntil) ctx.waitUntil(sending);
		else await sending;
		// «Cada venta» por Telegram a les admins que lo prendieron (decisión 0041; nunca tira).
		await queueOrderNotice({ db, platform, kind: 'cada_venta', order, origin, fetch: fetchFn });
	}
	return result;
}

/**
 * Manda un mail con Resend. Sin RESEND_API_KEY: en dev lo resume en la consola (`simulated`),
 * en producción loguea un error (`failed`). En un preview, solo a EMAIL_ALLOWLIST (emailGuard.js).
 * `from`: remitente fijo de un mail que no es de entradas (el del Fondo, `AVISOS_FROM_EMAIL` de los
 * avisos); sin él, el de los ajustes, como siempre.
 * `optOut`: un mail que no es de una compra pagada (entradas gratis, reservas por transferencia,
 * lista de espera, avisos de series…): si la dirección dijo «No fui yo» (email/suppressions.js), no
 * sale y vuelve `simulated` (como enviado: no se reintenta). Si no se puede leer la base, no sale
 * (`failed`). Los de una compra pagada no lo llevan y salen siempre.
 * `kind`: el tipo de mail, que va como tag `tipo` de Resend (ver `sendWithResend`).
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database | null | undefined,
 *   fetch: typeof fetch,
 *   to: string,
 *   message: { subject: string, html: string, text: string,
 *     attachments?: import('./email.js').MailAttachment[], headers?: Record<string, string> },
 *   idempotencyKey?: string,
 *   log?: string,
 *   from?: string,
 *   optOut?: boolean,
 *   kind?: string
 * }} input
 * @param {(emailId: string | null) => void} [onSent] recibe el id que devolvió Resend, si salió (el
 *   mail de las entradas lo guarda en la orden: docs/mails.md, «Rebotes y quejas»)
 * @returns {Promise<'sent' | 'simulated' | 'failed'>}
 */
async function deliver(
	{
		db,
		fetch: fetchFn,
		to,
		message: built,
		idempotencyKey,
		log = '',
		from: fixedFrom,
		optOut = false,
		kind
	},
	onSent
) {
	if (optOut) {
		try {
			if (!db) throw new Error('sin base');
			if (await isSuppressed(db, to)) {
				console.log(`[mails] «No fui yo»: no se manda "${subjectForLog(built.subject)}"`);
				return 'simulated';
			}
		} catch (error) {
			console.error('[mails] no se pudo revisar «No fui yo»: no se manda', error);
			return 'failed';
		}
	}
	// Todo mail pasa por acá: el pie de Mensajes → Configuración se pone una sola vez, para todos.
	const settings = await emailSettings(db);
	const message = { ...built, html: withMailFooter(built.html, settings.footer) };
	const apiKey = env.RESEND_API_KEY;
	if (!apiKey) {
		if (dev) {
			console.log(
				`[tickets:email simulado] para ${maskEmail(to)} · "${message.subject}"${message.attachments?.length ? ` · adjuntos: ${message.attachments.map((a) => a.filename).join(', ')}` : ''}${log ? `\n${log}` : ''}`
			);
			return 'simulated';
		}
		console.error(
			`[tickets] falta RESEND_API_KEY: no se mandó "${subjectForLog(message.subject)}"`
		);
		return 'failed';
	}
	const route = routeEmail({
		to,
		subject: message.subject,
		preview: isPreviewDeploy(),
		allowlist: parseAllowlist(env.EMAIL_ALLOWLIST)
	});
	if (!route) {
		console.warn(
			`[tickets] preview sin EMAIL_ALLOWLIST: no se mandó "${subjectForLog(message.subject)}"`
		);
		return 'simulated';
	}
	const { replyTo } = settings;
	const from = fixedFrom || settings.from;
	/** @type {{ id?: string }} */
	let sent;
	try {
		sent = await sendWithResend({
			fetch: fetchFn,
			apiKey,
			from,
			to: route.to,
			replyTo,
			message: { ...message, subject: route.subject },
			idempotencyKey,
			kind
		});
	} catch (error) {
		// Cupo terminado: queda el aviso en «Para revisar» (resendQuota.js). El error sigue: quien
		// llama decide (las tandas no gastan el intento, ver `resendBackoff`).
		if (resendBackoff(error) === 'quota') {
			await noteResendQuota(db, {
				code: /** @type {import('./email.js').ResendError} */ (error).code
			});
		}
		throw error;
	}
	onSent?.(typeof sent?.id === 'string' && sent.id ? sent.id : null);
	return 'sent';
}

/**
 * El mismo envío (Resend, filtro de los previews, remitente de los ajustes) para mails que no
 * son de entradas, como el código para ingresar de las cuentas (src/lib/server/cuentas/).
 *
 * @param {Parameters<typeof deliver>[0]} input
 */
export function deliverEmail(input) {
	return deliver(input);
}

/**
 * Link de la transmisión de un evento online (o `null`), sin romper si falta la tabla.
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} slug
 */
export async function streamLinkFor(db, slug) {
	return (await streamLinkInfoFor(db, slug))?.link ?? null;
}

/**
 * El link de la transmisión y cuándo se cargó (o `null`), sin romper si falta la tabla. El
 * `updatedAt` da la versión del .ics de los mails (`calendarStamp` en calendarFile.js).
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} slug
 * @returns {Promise<{ link: string, updatedAt: number | null } | null>}
 */
async function streamLinkInfoFor(db, slug) {
	try {
		const row = await getStreamLink(db, slug);
		return row ? { link: row.link, updatedAt: row.updatedAt } : null;
	} catch (error) {
		console.error(`[tickets] no se pudo leer el link de ${slug}:`, error);
		return null;
	}
}

/**
 * La versión del último cambio de fecha del evento (dateChange.js), o `null`, sin romper si falta
 * la tabla. Entra en la versión del .ics de los mails (`calendarStamp`): un mail que sale después
 * de un cambio de fecha no tiene un SEQUENCE más bajo que el del aviso.
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} slug
 */
async function dateChangeVersionFor(db, slug) {
	try {
		return (await getDateChange(db, slug))?.version ?? null;
	} catch (error) {
		console.error(`[tickets] no se pudo leer el cambio de fecha de ${slug}:`, error);
		return null;
	}
}

/**
 * Manda (o, sin RESEND_API_KEY, loguea) el email con las entradas de una orden aprobada. En los
 * eventos online, si ya hay link de la transmisión, va en el mail y queda registrado (así
 * "Enviar el link a todes" no se lo vuelve a mandar).
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   order: import('./orders.js').Order,
 *   tickets?: import('./orders.js').Ticket[],
 *   origin: string,
 *   fetch: typeof fetch,
 *   idempotent?: boolean,
 *   idempotencyKey?: string
 * }} input `idempotencyKey`: otra clave para Resend en vez de `tickets-<orden>` (la corrección
 *   del mail manda con una propia: la de siempre ya se usó con otra dirección)
 * @returns {Promise<boolean>} si se envió
 */
export async function sendOrderEmail(input) {
	return (await sendOrderEmailResult(input)) === 'sent';
}

/**
 * {@link sendOrderEmail} con el resultado de `deliver()`: `sent` (salió y quedó marcado),
 * `simulated` (no salió a propósito: «No fui yo», preview sin EMAIL_ALLOWLIST o dev sin clave) o
 * `failed`. Lo usa el reintento del cron (unsentOrders.js) para no volver a tomar una orden
 * cortada a propósito. Si Resend dijo «ahora no» (cupo, tasa o un 5xx: `resendBackoff` en
 * email.js), devuelve eso en vez de `failed`, así el reintento no gasta el intento.
 * `undeliverable`: el dominio de la dirección no recibe correo (email/mx.js); no se mandó y la
 * orden ya quedó marcada como enviada y rebotada (`markEmailUndeliverable`).
 *
 * @param {Parameters<typeof sendOrderEmail>[0]} input
 * @returns {Promise<'sent' | 'simulated' | 'failed' | 'quota' | 'rate' | 'server' | 'undeliverable'>}
 */
export async function sendOrderEmailResult({
	db,
	order: plainOrder,
	tickets,
	origin,
	fetch: fetchFn,
	idempotent = true,
	idempotencyKey = idempotent ? `tickets-${plainOrder.id}` : undefined
}) {
	/** @type {string | null} */
	let claimedLink = null;
	// Con extras (decisión 0056), el mail los lista: se leen una vez acá.
	const order = await withOrderExtras(db, plainOrder);
	try {
		// La venta se cargó sin pedir el mail y ahora sí lo piden («Reenviar mail»): deja de ser «no
		// pedido» antes de mandar, así un envío que falla se reintenta como cualquier otro.
		if (order.email_skipped_at) await clearEmailSkipped(db, order.id);
		// Un dominio que seguro no recibe correo (un tipeo como gmail.con): no se le pide a Resend
		// un envío que rebota seguro, y la orden queda marcada como rebotada, como si hubiera
		// avisado el webhook (Órdenes y «Para revisar»: docs/mails.md, «Rebotes y quejas»). Sin
		// RESEND_API_KEY (dev, E2E) no sale nada igual: no se consulta.
		if (
			env.RESEND_API_KEY &&
			!(await domainAcceptsMail(order.buyer_email, { salt: env.RESEND_API_KEY }))
		) {
			console.warn(
				`[mails] el dominio del mail de la orden ${order.id} no recibe correo: no se manda y queda como rebotado`
			);
			await markEmailUndeliverable(db, order.id, Date.now());
			// Ni `simulated`: el reintento del cron marcaría la orden como enviada y borraría el rebote.
			return 'undeliverable';
		}
		// Las entradas que se pasaron a otra persona no van (pass.js): su QR es de quien la tiene.
		// Si se pasaron todas, no sale (no queda nada de quien compró).
		const all = tickets?.length ? tickets : await getOrderTickets(db, order.id);
		const list = buyerTickets(all);
		if (all.length && !list.length) return 'simulated';
		const config = await getEventTickets(order.event_slug);
		const typeName =
			config?.types.find((t) => t.id === order.ticket_type)?.name ?? order.ticket_type;
		const online = Boolean(config?.online);
		const linkInfo = online ? await streamLinkInfoFor(db, order.event_slug) : null;
		const streamLink = linkInfo?.link ?? null;
		if (streamLink && (await claimStreamLinkSend(db, { orderId: order.id, link: streamLink }))) {
			claimedLink = streamLink;
		}
		const event = await ticketMailEvent(db, order, config, {
			linkInfo,
			// Versión del .ics: la misma en los reintentos; «Reenviar» (sin clave), ahora.
			now: idempotent ? null : Date.now()
		});
		const message = buildTicketEmail({
			order,
			tickets: list,
			// Entradas gratis: el pie lleva «¿No pediste vos estas entradas?» (email/suppressions.js).
			optOutUrl: isFreeOrder(order) ? await optOutUrl(db, origin, order.buyer_email) : null,
			event,
			typeName,
			origin,
			contactEmail: contactEmail(),
			template: await resolveTemplate(db, order.event_slug, 'tickets'),
			combos: await orderCombos(db, order, origin)
		});
		/** @type {string | null} */
		let emailId = null;
		const result = await deliver(
			{
				db,
				fetch: fetchFn,
				to: order.buyer_email,
				message,
				idempotencyKey,
				kind: 'entradas',
				optOut: isFreeOrder(order),
				// Nunca logueamos el token completo: con él se entra al evento.
				log: list
					.map((t) => `  ${origin}/entradas/t/${t.token.slice(0, 6)}… (${t.code ?? 'sin código'})`)
					.join('\n')
			},
			(id) => {
				emailId = id;
			}
		);
		if (result === 'failed' && claimedLink) {
			await releaseStreamLinkSend(db, { orderId: order.id, link: claimedLink });
		}
		if (result === 'failed') {
			// «Fallas en compras» por Telegram (nunca tira); el cron lo reintenta igual.
			await reportPurchaseFailure({ db, code: 'mail_entradas', order, origin, fetch: fetchFn });
		}
		if (result !== 'sent') return result;
		await markEmailSent(db, order.id, Date.now(), emailId);
		return 'sent';
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el email de la orden ${order.id}:`, error);
		if (claimedLink) {
			await releaseStreamLinkSend(db, { orderId: order.id, link: claimedLink }).catch(() => {});
		}
		const backoff = resendBackoff(error);
		if (!backoff) {
			await reportPurchaseFailure({ db, code: 'mail_entradas', order, origin, fetch: fetchFn });
		}
		return backoff ?? 'failed';
	}
}

/**
 * El evento como lo lleva el mail de una entrada (`buildTicketEmail`): fecha, lugar completo (quien
 * tiene entrada recibe la dirección aunque en el sitio no se muestre, docs/amigues.md), «Cómo
 * llegar» y «Accesibilidad» si la página se los muestra a cualquiera, el link de la transmisión,
 * las partes de un taller y la versión del .ics (`calendarStamp`; `now: null`, la de la compra).
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {import('./orders.js').Order} order
 * @param {Awaited<ReturnType<typeof getEventTickets>>} config
 * @param {{ linkInfo: { link: string, updatedAt: number | null } | null, now: number | null }} opts
 */
async function ticketMailEvent(db, order, config, { linkInfo, now }) {
	const online = Boolean(config?.online);
	const venue = await buyerLocation(db, order.event_slug);
	const notes = await venueNotesForMail(db, order.event_slug);
	return {
		// Con el slug, el mail lleva adjunto el .ics del evento (calendarFile.js).
		slug: order.event_slug,
		title: config?.title || order.event_slug,
		start: config?.start,
		end: config?.end,
		status: config?.status,
		stamp: calendarStamp({
			orderCreatedAt: order.created_at,
			linkUpdatedAt: linkInfo?.updatedAt,
			dateChangedAt: await dateChangeVersionFor(db, order.event_slug),
			now
		}),
		location: venue ? venue.location : config?.location,
		location_name: venue ? venue.location_name : config?.location_name,
		howTo: notes?.howTo,
		accessibility: notes?.accessibility,
		online,
		streamLink: linkInfo?.link ?? null,
		// Taller en varias partes con una sola entrada: la fecha y el lugar de cada parte.
		parts: await workshopPartsList(db, order.event_slug, { online })
	};
}

/**
 * ¿Recibe correo el dominio de este mail? Sin RESEND_API_KEY (dev, pruebas) no se consulta: sí.
 * Lo usa «Pasar la entrada» antes de cambiar nada (un tipeo como gmail.con no deja la entrada sin
 * QR que llegue).
 *
 * @param {string} email
 */
export async function mailDomainOk(email) {
	if (!env.RESEND_API_KEY) return true;
	return domainAcceptsMail(email, { salt: env.RESEND_API_KEY });
}

/**
 * «Pasar la entrada» (pass.js): le manda a la persona nueva (`ticket.holder_email`) su entrada, ya
 * con el QR y el código nuevos, con la plantilla `pass` y, en «Antes del evento», `links` (las
 * preguntas de inscripción y los formularios). Sale en el momento: lo pide un botón. Va por
 * `deliver()` (en un preview, solo a EMAIL_ALLOWLIST) con una clave por entrada y versión, así un
 * reintento no la manda dos veces y otra pasada sí sale.
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   order: import('./orders.js').Order,
 *   ticket: import('./orders.js').Ticket,
 *   links: { label: string, href: string }[],
 *   origin: string,
 *   fetch: typeof fetch
 * }} input
 * @returns {Promise<'sent' | 'simulated' | 'failed' | 'quota' | 'rate' | 'server'>}
 */
export async function sendPassEmail({ db, order, ticket, links, origin, fetch: fetchFn }) {
	try {
		if (!ticket.holder_email) return 'failed';
		const config = await getEventTickets(order.event_slug);
		const typeName =
			config?.types.find((t) => t.id === ticket.ticket_type)?.name ?? ticket.ticket_type;
		const linkInfo = config?.online ? await streamLinkInfoFor(db, order.event_slug) : null;
		const message = buildTicketEmail({
			order: { ...order, buyer_name: ticket.holder_name },
			tickets: [ticket],
			event: await ticketMailEvent(db, order, config, { linkInfo, now: Date.now() }),
			typeName,
			origin,
			contactEmail: contactEmail(),
			template: await resolveTemplate(db, order.event_slug, 'pass'),
			pass: { links }
		});
		return await deliver({
			db,
			fetch: fetchFn,
			to: ticket.holder_email,
			message,
			idempotencyKey: `pass-${ticket.id}-${ticket.link_version ?? 0}`,
			kind: 'entrada_pasada',
			// Nunca el token completo: con él se entra al evento.
			log: `  ${origin}/entradas/t/${ticket.token.slice(0, 6)}… (${ticket.code ?? 'sin código'})\n${links.map((l) => `  ${l.label}`).join('\n')}`
		});
	} catch (error) {
		console.error(`[tickets] no se pudo mandar la entrada pasada ${ticket.id}:`, error);
		return resendBackoff(error) ?? 'failed';
	}
}

/**
 * Los códigos combo de la orden para el mail de las entradas (combos.js), solo con el interruptor
 * `combo_codigos` prendido. Si algo falla, el mail sale igual, sin el bloque.
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {import('./orders.js').Order} order
 * @param {string} origin
 */
async function orderCombos(db, order, origin) {
	try {
		if (!(await isFlagOn(db, 'combo_codigos'))) return [];
		return await comboCodesForOrder(db, order, { origin });
	} catch (error) {
		console.error(`[tickets] códigos combo de la orden ${order.id}:`, error);
		return [];
	}
}

/**
 * "Enviar el link a todes": manda una tanda del link de la transmisión (como mucho `limit`
 * mails, por defecto el "de a cuántos" de los ajustes) a las órdenes aprobadas del evento que
 * todavía no lo recibieron (idempotente por valor del link; ver stream.js). Lo que quede lo
 * sigue el cron ({@link runMailQueue}) si el envío está pedido con `requestStreamLinkSend`.
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   eventSlug: string,
 *   link: string,
 *   origin: string,
 *   fetch: typeof fetch,
 *   limit?: number,
 *   now?: number
 * }} input
 */
export async function sendStreamLinkEmails({
	db,
	eventSlug,
	link,
	origin,
	fetch: fetchFn,
	limit,
	now = Date.now()
}) {
	const config = await getEventTickets(eventSlug);
	// Cuándo se cargó ESTE link (versión del .ics adjunto; si ya cambió, el de la compra).
	const info = await streamLinkInfoFor(db, eventSlug);
	const linkUpdatedAt = info?.link === link ? info.updatedAt : null;
	const dateChangedAt = await dateChangeVersionFor(db, eventSlug);
	const event = {
		slug: eventSlug,
		title: config?.title || eventSlug,
		start: config?.start,
		end: config?.end,
		status: config?.status
	};
	// Los primeros 8 bytes del hash del link (cambia si cambia el link).
	const key = (await sha256Hex(link)).slice(0, 16);
	const template = await resolveTemplate(db, eventSlug, 'stream');
	return sendStreamLinkBatch(db, {
		eventSlug,
		link,
		now,
		limit: limit ?? mailBatchSize((await getSalesSettings(db)).mail_batch_size),
		send: async (order) => {
			// Las entradas que se pasaron a otra persona no van en los mails de quien compró (pass.js);
			// si se pasaron todas, a quien compró no le sale.
			const all = await getOrderTickets(db, order.id);
			const tickets = buyerTickets(all);
			if (all.length && !tickets.length) return true;
			const message = buildStreamLinkEmail({
				order,
				tickets,
				event: {
					...event,
					stamp: calendarStamp({ orderCreatedAt: order.created_at, linkUpdatedAt, dateChangedAt })
				},
				link,
				origin,
				contactEmail: contactEmail(),
				template
			});
			const result = await deliver({
				db,
				fetch: fetchFn,
				to: order.buyer_email,
				message: autoSubmitted(message),
				idempotencyKey: `stream-${order.id}-${key}`,
				kind: 'transmision',
				optOut: isFreeOrder(order)
			});
			return result !== 'failed';
		}
	});
}

/**
 * «Avisar a les compradores»: manda una tanda del aviso de cambio de fecha (como mucho `limit`
 * mails, por defecto el "de a cuántos" de los ajustes) a las órdenes aprobadas de antes del
 * cambio que todavía no lo recibieron (una vez por orden y versión; ver dateChange.js). Lo que
 * quede lo sigue el cron ({@link runMailQueue}) si el envío está pedido con
 * `requestDateChangeSend`. La fecha y el lugar son los de ahora; el .ics, con la versión del
 * cambio (mismo UID, SEQUENCE más alto).
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   change: import('./dateChange.js').DateChange,
 *   origin: string,
 *   fetch: typeof fetch,
 *   limit?: number,
 *   now?: number
 * }} input
 */
export async function sendDateChangeEmails({
	db,
	change,
	origin,
	fetch: fetchFn,
	limit,
	now = Date.now()
}) {
	const eventSlug = change.event_slug;
	const config = await getEventTickets(eventSlug);
	const online = Boolean(config?.online);
	const linkInfo = online ? await streamLinkInfoFor(db, eventSlug) : null;
	const venue = await buyerLocation(db, eventSlug);
	const template = await resolveTemplate(db, eventSlug, 'date_change');
	const event = {
		slug: eventSlug,
		title: config?.title || eventSlug,
		start: config?.start ?? change.new_start,
		end: config ? config.end : change.new_end,
		status: config?.status,
		location: venue ? venue.location : config?.location,
		location_name: venue ? venue.location_name : config?.location_name,
		online,
		streamLink: linkInfo?.link ?? null
	};
	const previous = change.old_start ? { start: change.old_start, end: change.old_end } : null;
	return sendDateChangeBatch(db, {
		change,
		now,
		limit: limit ?? mailBatchSize((await getSalesSettings(db)).mail_batch_size),
		send: async (order) => {
			// Las entradas que se pasaron a otra persona no van en los mails de quien compró (pass.js);
			// si se pasaron todas, a quien compró no le sale.
			const all = await getOrderTickets(db, order.id);
			const tickets = buyerTickets(all);
			if (all.length && !tickets.length) return true;
			const message = buildDateChangeEmail({
				order,
				tickets,
				event: {
					...event,
					stamp: calendarStamp({
						orderCreatedAt: order.created_at,
						linkUpdatedAt: linkInfo?.updatedAt,
						dateChangedAt: change.version
					})
				},
				previous,
				typeName: config?.types.find((t) => t.id === order.ticket_type)?.name ?? order.ticket_type,
				origin,
				contactEmail: contactEmail(),
				template
			});
			const result = await deliver({
				db,
				fetch: fetchFn,
				to: order.buyer_email,
				message: autoSubmitted(message),
				idempotencyKey: `datechange-${order.id}-${change.version}`,
				kind: 'cambio-fecha',
				optOut: isFreeOrder(order)
			});
			return result !== 'failed';
		}
	});
}

/** Cuánto se espera antes de reintentar el mail con los datos para transferir. */
export const TRANSFER_RETRY_DELAY_MS = 2000;

/**
 * Manda (o, sin RESEND_API_KEY, loguea) el email con los datos para transferir. Si falla, lo
 * reintenta una vez a los {@link TRANSFER_RETRY_DELAY_MS} con la misma clave de idempotencia.
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   order: import('./orders.js').Order,
 *   origin: string,
 *   fetch: typeof fetch
 * }} input
 * @returns {Promise<boolean>} si se envió
 */
export async function sendTransferEmail({ db, order: plainOrder, origin, fetch: fetchFn }) {
	const order = await withOrderExtras(db, plainOrder);
	try {
		const info = await transferInfo(db);
		if (!info) throw new Error('no hay datos para transferir configurados');
		const config = await getEventTickets(order.event_slug);
		const message = buildTransferEmail({
			order,
			event: {
				title: config?.title || order.event_slug,
				start: config?.start,
				end: config?.end,
				// La compra todavía no está pagada: el lugar como se ve en el sitio.
				parts: await workshopPartsList(db, order.event_slug, {
					online: Boolean(config?.online),
					buyer: false
				})
			},
			typeName: config?.types.find((t) => t.id === order.ticket_type)?.name ?? order.ticket_type,
			transferInfo: info,
			replyTo: await replyToAddress(db),
			contactEmail: contactEmail(),
			origin,
			template: await resolveTemplate(db, order.event_slug, 'transfer'),
			// Todavía no está pagada: el pie lleva «¿No reservaste vos?» (email/suppressions.js).
			optOutUrl: await optOutUrl(db, origin, order.buyer_email)
		});
		/** @returns {Promise<'sent' | 'simulated' | 'failed'>} */
		const send = async () => {
			try {
				return await deliver({
					db,
					fetch: fetchFn,
					to: order.buyer_email,
					message,
					idempotencyKey: `transfer-${order.id}`,
					kind: 'transferencia',
					optOut: true
				});
			} catch (error) {
				// Cupo terminado: reintentar enseguida no sirve (queda el aviso en «Para revisar»).
				if (resendBackoff(error) === 'quota') throw error;
				console.error(`[tickets] el mail de transferencia ${order.id} falló:`, error);
				return 'failed';
			}
		};
		let result = await send();
		if (result === 'failed') {
			// Un reintento, como el mail de las entradas (auditoría de confiabilidad, O29): sin los
			// datos, la reserva vence sin que la persona sepa adónde transferir. La misma clave de
			// idempotencia: si el primero sí salió, Resend no lo duplica.
			console.warn(`[tickets] el mail de transferencia ${order.id} falló: se reintenta una vez`);
			await new Promise((resolve) => setTimeout(resolve, TRANSFER_RETRY_DELAY_MS));
			result = await send();
			if (result === 'failed') {
				console.error(`[tickets] el mail de transferencia ${order.id} no salió`);
			}
		}
		return result === 'sent';
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el email de transferencia ${order.id}:`, error);
		return false;
	}
}

/**
 * Avisa por mail que la compra se reembolsó (idempotente del lado de Resend por orden).
 *
 * @param {{ db: import('@cloudflare/workers-types').D1Database, order: import('./orders.js').Order, fetch: typeof fetch }} input
 */
export async function sendRefundEmail({ db, order: plainOrder, fetch: fetchFn }) {
	const order = await withOrderExtras(db, plainOrder);
	// Una venta en la puerta puede no tener email.
	if (!order.buyer_email) return false;
	try {
		const config = await getEventTickets(order.event_slug);
		const message = buildRefundEmail({
			order,
			event: { title: config?.title || order.event_slug, start: config?.start },
			typeName: config?.types.find((t) => t.id === order.ticket_type)?.name ?? order.ticket_type,
			contactEmail: contactEmail(),
			template: await resolveTemplate(db, order.event_slug, 'refund')
		});
		const result = await deliver({
			db,
			fetch: fetchFn,
			to: order.buyer_email,
			message,
			idempotencyKey: `refund-${order.id}`,
			kind: 'reembolso',
			optOut: isFreeOrder(order)
		});
		return result !== 'failed';
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el aviso de reembolso de ${order.id}:`, error);
		return false;
	}
}

/**
 * Avisa por mail que la compra se donó al Fondo («Donar al Fondo», decisión 0071). Idempotente del
 * lado de Resend por orden (`donation-<orden>`).
 *
 * @param {{ db: import('@cloudflare/workers-types').D1Database, order: import('./orders.js').Order,
 *   fetch: typeof fetch }} input `order`: ya donada
 */
export async function sendDonationEmail({ db, order, fetch: fetchFn }) {
	if (!order.buyer_email) return false;
	try {
		const config = await getEventTickets(order.event_slug);
		const message = buildDonationEmail({
			order,
			event: { title: config?.title || order.event_slug },
			contactEmail: contactEmail()
		});
		const result = await deliver({
			db,
			fetch: fetchFn,
			to: order.buyer_email,
			message,
			idempotencyKey: `donation-${order.id}`,
			kind: 'donacion',
			optOut: false
		});
		return result !== 'failed';
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el aviso de la donación de ${order.id}:`, error);
		return false;
	}
}

/**
 * Avisa por mail que le devolvimos la diferencia al pasar su compra a otro evento (decisión 0062).
 * Idempotente del lado de Resend por reembolso (`key`, la misma clave que el reembolso de MP).
 *
 * @param {{ db: import('@cloudflare/workers-types').D1Database, order: import('./orders.js').Order,
 *   amount: number, key: string, fetch: typeof fetch }} input `order`: ya en el evento nuevo
 */
export async function sendDifferenceRefundEmail({ db, order, amount, key, fetch: fetchFn }) {
	if (!order.buyer_email) return false;
	try {
		const config = await getEventTickets(order.event_slug);
		const message = buildDifferenceRefundEmail({
			order,
			event: { title: config?.title || order.event_slug },
			amount,
			contactEmail: contactEmail()
		});
		const result = await deliver({
			db,
			fetch: fetchFn,
			to: order.buyer_email,
			message,
			idempotencyKey: `refund-${key}`,
			kind: 'reembolso',
			optOut: false
		});
		return result !== 'failed';
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el aviso de la diferencia de ${order.id}:`, error);
		return false;
	}
}

/**
 * Le manda a quien compró el link para pagar la diferencia de un pase (decisión 0062).
 * `resend`: reenviarlo desde el panel (otra clave de idempotencia de Resend, así sale de nuevo).
 *
 * @param {{ db: import('@cloudflare/workers-types').D1Database, order: import('./orders.js').Order,
 *   charge: import('./charges.js').Charge, fetch: typeof fetch, resend?: number }} input
 * @returns {Promise<boolean>} si salió
 */
export async function sendDifferenceChargeEmail({ db, order, charge, fetch: fetchFn, resend }) {
	if (!order.buyer_email || !charge.pay_url) return false;
	try {
		const config = await getEventTickets(order.event_slug);
		const message = buildDifferenceChargeEmail({
			order,
			event: { title: config?.title || order.event_slug },
			amount: charge.amount,
			payUrl: charge.pay_url,
			expiresAt: charge.expires_at,
			contactEmail: contactEmail()
		});
		const result = await deliver({
			db,
			fetch: fetchFn,
			to: order.buyer_email,
			message,
			idempotencyKey: resend ? `charge-${charge.id}-${resend}` : `charge-${charge.id}`,
			kind: 'diferencia',
			optOut: false
		});
		return result !== 'failed';
	} catch (error) {
		console.error(`[tickets] no se pudo mandar el link de la diferencia de ${order.id}:`, error);
		return false;
	}
}

/**
 * Manda una tanda de los recordatorios que tocan ahora (como mucho `limit` mails; por defecto,
 * el "de a cuántos" de los ajustes). Ver reminders.js: idempotente, solo órdenes aprobadas de
 * eventos que no empezaron.
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   origin: string,
 *   fetch: typeof fetch,
 *   now?: number,
 *   limit?: number
 * }} input
 */
export async function sendReminderEmails({ db, origin, fetch: fetchFn, now = Date.now(), limit }) {
	const settings = await getSalesSettings(db);
	const reminders = parseReminders(settings.reminders);
	const ticketed = await listTicketedEvents();
	const events = ticketed
		.map(({ slug, config }) => ({
			slug,
			config,
			start: config.start ? Date.parse(config.start) : NaN,
			reminders: config.reminders,
			cancelled: config.status === 'cancelado'
		}))
		.filter((e) => Number.isFinite(e.start));
	const bySlug = new Map(events.map((e) => [e.slug, e]));
	// Talleres en varias partes con una sola entrada (docs/talleres-partes.md): cada otra parte es un
	// evento más para los recordatorios, con su fecha y las órdenes del taller.
	/** @type {Map<string, { title: string, start: string }>} */
	const partInfo = new Map();
	/** @type {import('./reminders.js').ReminderEvent[]} */
	const partEvents = [];
	const covered = await coveredPartsByWorkshop(db).catch((e) => {
		console.error('[recordatorios] partes de los talleres:', e);
		return new Map();
	});
	for (const [workshop, { parts }] of covered) {
		const e = bySlug.get(workshop);
		if (!e) continue;
		for (const p of parts) {
			const start = p.start ? Date.parse(p.start) : NaN;
			if (!Number.isFinite(start)) continue;
			partInfo.set(p.slug, { title: p.title, start: String(p.start) });
			partEvents.push({
				slug: workshop,
				start,
				reminders: e.reminders,
				cancelled: e.cancelled || p.status === 'cancelado',
				part: p.slug
			});
		}
	}
	/** @type {Map<string, { link: string, updatedAt: number | null } | null>} */
	const links = new Map();
	/** @type {Map<string, number | null>} */
	const dateChanges = new Map();
	/** @type {Map<string, Awaited<ReturnType<typeof buyerLocation>>>} */
	const venues = new Map();
	/** @type {Map<string, Awaited<ReturnType<typeof venueNotesForMail>>>} */
	const venueNotes = new Map();
	/** @type {Map<string, Record<string, any> | null>} */
	const partMetas = new Map();
	// La lista de partes de cada taller con una sola entrada, leída una vez por taller.
	/** @type {Map<string, Awaited<ReturnType<typeof workshopPartsList>>>} */
	const partLists = new Map();
	// Plantilla de cada evento (la del evento sobre la general), leída una vez por evento.
	/** @type {Map<string, Awaited<ReturnType<typeof resolveTemplate>>>} */
	const templates = new Map();
	return sendDueReminders(db, {
		events: [...events, ...partEvents],
		reminders,
		now,
		limit: limit ?? mailBatchSize(settings.mail_batch_size),
		send: async (order, reminder, part) => {
			const e = bySlug.get(order.event_slug);
			if (!e) return false;
			const config = e.config;
			// Una parte: su título, su fecha y su lugar; las entradas y la plantilla, las del taller.
			const where = part ?? e.slug;
			const info = part ? partInfo.get(part) : null;
			if (part && !info) return false;
			if (part && !partMetas.has(part)) partMetas.set(part, await getEventMeta(part));
			const meta = part ? partMetas.get(part) : null;
			if (config.online && !links.has(e.slug)) {
				links.set(e.slug, await streamLinkInfoFor(db, e.slug));
			}
			const linkInfo = config.online ? (links.get(e.slug) ?? null) : null;
			if (!dateChanges.has(e.slug)) dateChanges.set(e.slug, await dateChangeVersionFor(db, e.slug));
			// Las entradas que se pasaron a otra persona no van en los mails de quien compró (pass.js);
			// si se pasaron todas, a quien compró no le sale.
			const all = await getOrderTickets(db, order.id);
			const tickets = buyerTickets(all);
			if (all.length && !tickets.length) return true;
			if (!venues.has(where)) venues.set(where, await buyerLocation(db, where));
			const venue = venues.get(where);
			if (!venueNotes.has(where)) venueNotes.set(where, await venueNotesForMail(db, where));
			const notes = venueNotes.get(where);
			if (!templates.has(e.slug))
				templates.set(e.slug, await resolveTemplate(db, e.slug, 'reminder'));
			if (!partLists.has(e.slug)) {
				partLists.set(
					e.slug,
					await workshopPartsList(db, e.slug, { online: Boolean(config.online) })
				);
			}
			const message = buildReminderEmail({
				order,
				tickets,
				reminder,
				event: {
					// Con el slug (el de la parte, si es una), el .ics y el link a Google Calendar.
					slug: where,
					title: info ? info.title : config.title || e.slug,
					start: info ? info.start : config.start,
					end: part ? (typeof meta?.end === 'string' ? meta.end : undefined) : config.end,
					status: part ? meta?.status : config.status,
					location: venue ? venue.location : meta ? meta.location : config.location,
					location_name: venue
						? venue.location_name
						: meta
							? meta.location_name
							: config.location_name,
					howTo: notes?.howTo,
					accessibility: notes?.accessibility,
					online: config.online,
					streamLink: linkInfo?.link ?? null,
					stamp: calendarStamp({
						orderCreatedAt: order.created_at,
						linkUpdatedAt: linkInfo?.updatedAt,
						// Una parte de un taller tiene su propia fecha: el cambio del taller no cuenta.
						dateChangedAt: part ? null : dateChanges.get(e.slug)
					}),
					parts: partLists.get(e.slug) ?? null
				},
				typeName: config.types.find((t) => t.id === order.ticket_type)?.name ?? order.ticket_type,
				origin,
				contactEmail: contactEmail(),
				template: templates.get(e.slug),
				// La devolución se cuenta desde el evento comprado (en una parte, el taller).
				purchaseStart: config.start,
				now
			});
			// El mismo recordatorio puede volver a salir para otra fecha (reopenRemindersForNewStart) o
			// para otro evento (una compra que se pasó), con otro contenido: Resend rechaza (409) una
			// clave reusada, así que lleva el evento (o la parte), su comienzo y el cambio de fecha.
			const start = Date.parse(String(info ? info.start : config.start));
			const version = (!part && dateChanges.get(e.slug)) || 0;
			const result = await deliver({
				db,
				fetch: fetchFn,
				to: order.buyer_email,
				message: autoSubmitted(message),
				// Hasta 256 caracteres (el máximo de Resend).
				idempotencyKey:
					`reminder-${order.id}-${reminderId(reminder)}-${start}-${version}-${where}`.slice(0, 256),
				kind: 'recordatorio',
				optOut: isFreeOrder(order)
			});
			return result !== 'failed';
		}
	});
}

/**
 * Una corrida del cron de mails (POST /api/cron/recordatorios, cada 15 minutos): una tanda de
 * recordatorios y, con lo que sobre, de lo que quede de cada "Enviar el link a todes" y de cada
 * «Avisar a les compradores» de un cambio de fecha (ver mailQueue.js). Se puede llamar dos veces a la vez sin duplicar nada (ver sendState.js).
 * Con `sendWaitlist` (interruptor `lista_espera` prendido; `waitlistMailBatch` de
 * waitlistEngine.js), los mails de la lista de espera van primero.
 *
 * Con la pausa de emergencia de los mails (`MAILS_PAUSED`, $lib/server/emergencia.js) no manda
 * nada ni gasta intentos: devuelve `{ paused: true }` y todo queda pendiente para las corridas de
 * después de la pausa.
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   origin: string,
 *   fetch: typeof fetch,
 *   now?: number,
 *   limit?: number,
 *   sendWaitlist?: (limit: number) => Promise<{ sent: number, failed: number, remaining: number }>
 * }} input
 */
export async function runMailQueue({
	db,
	origin,
	fetch: fetchFn,
	now = Date.now(),
	limit,
	sendWaitlist
}) {
	if (mailsPaused()) {
		logMailsPaused('la tanda del cron (recordatorios, links, cambios de fecha, lista de espera)');
		return { paused: /** @type {const} */ (true) };
	}
	return runMailQueueWith(db, {
		limit,
		...(sendWaitlist ? { sendWaitlist } : {}),
		sendReminders: (limit) => sendReminderEmails({ db, origin, fetch: fetchFn, now, limit }),
		sendStreamLink: ({ eventSlug, link, limit }) =>
			sendStreamLinkEmails({ db, eventSlug, link, origin, fetch: fetchFn, now, limit }),
		sendDateChange: ({ change, limit }) =>
			sendDateChangeEmails({ db, change, origin, fetch: fetchFn, now, limit })
	});
}

/**
 * "Mail a compradores": manda una tanda de un envío (ver buyerMail.js) por `deliver()`, así que
 * en un preview solo llega a EMAIL_ALLOWLIST. Idempotente por envío y por persona (también del
 * lado de Resend, con una clave por envío y email).
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database,
 *   send: import('./buyerMail.js').BuyerMailSend,
 *   fetch: typeof fetch,
 *   limit?: number
 * }} input
 */
export async function deliverBuyerMailBatch({ db, send, fetch: fetchFn, limit }) {
	const config = await getEventTickets(send.event_slug);
	const event = {
		title: config?.title || send.event_slug,
		start: config?.start,
		end: config?.end
	};
	return sendBuyerMailBatch(db, {
		send,
		limit,
		deliver: async (recipient) => {
			const message = buildBuyerMail({
				subject: send.subject,
				body: send.body,
				buyerName: recipient.name,
				event,
				contactEmail: contactEmail()
			});
			const digest = await crypto.subtle.digest(
				'SHA-256',
				new TextEncoder().encode(recipient.email)
			);
			const who = Array.from(new Uint8Array(digest).slice(0, 8), (b) =>
				b.toString(16).padStart(2, '0')
			).join('');
			const result = await deliver({
				db,
				fetch: fetchFn,
				to: recipient.email,
				message,
				idempotencyKey: `buyer-mail-${send.id}-${who}`,
				kind: 'mail-compradores',
				optOut: !recipient.paid
			});
			return result !== 'failed';
		}
	});
}

/**
 * "Mandarme una prueba" (editor de plantillas): manda un mail armado con datos de ejemplo por el
 * mismo camino que los de verdad (`deliver`: en un preview, solo a EMAIL_ALLOWLIST).
 *
 * @param {{
 *   db: import('@cloudflare/workers-types').D1Database | null | undefined,
 *   fetch: typeof fetch,
 *   to: string,
 *   message: { subject: string, html: string, text: string }
 * }} input
 * @returns {Promise<'sent' | 'simulated' | 'failed'>}
 */
export async function sendTestEmail({ db, fetch: fetchFn, to, message }) {
	try {
		return await deliver({
			db,
			fetch: fetchFn,
			to,
			message: { ...message, subject: `[Prueba] ${message.subject}` },
			kind: 'prueba'
		});
	} catch (error) {
		console.error('[tickets] no se pudo mandar el mail de prueba:', error);
		return 'failed';
	}
}

/**
 * Manda el email de las entradas en segundo plano si la plataforma lo permite.
 *
 * @param {Promise<unknown>} task
 * @param {App.Platform | undefined} platform
 */
export async function inBackground(task, platform) {
	const ctx = platform?.ctx;
	if (ctx?.waitUntil) ctx.waitUntil(task);
	else await task;
}

/**
 * La orden con sus extras (`extras`, para el desglose de los mails: `priceLines` en email.js), si
 * tiene (decisión 0056). Sin extras, la misma orden, sin leer nada.
 *
 * @template {{ id: string, extras_amount?: number | null }} T
 * @param {import('@cloudflare/workers-types').D1Database | null | undefined} db
 * @param {T} order
 * @returns {Promise<T & { extras?: { name: string, quantity: number, price: number }[] }>}
 */
export async function withOrderExtras(db, order) {
	if (!db || !(Number(order.extras_amount ?? 0) > 0)) return order;
	return { ...order, extras: await orderExtras(db, order.id) };
}
