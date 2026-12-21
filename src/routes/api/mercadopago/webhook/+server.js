/**
 * Notificaciones (webhooks) de Mercado Pago.
 *
 * 1. Verifica `x-signature` (HMAC con MP_WEBHOOK_SECRET). Sin firma válida: 401.
 * 2. NUNCA confía en el body: con el id del pago pide el pago a la API de MP y lo aplica a la
 *    orden de su `external_reference` (chequeando monto y moneda), de forma idempotente. Si el
 *    `external_reference` es `propina:<id>`, lo aplica a esa propina (docs/propinas.md); si es
 *    `diferencia:<id>`, a ese cobro de la diferencia de un pase (charges.js, decisión 0062).
 * 3. Contesta 200 rápido; el email se manda en segundo plano (`waitUntil`).
 *
 * Errores transitorios (base, API de MP) devuelven 5xx para que MP reintente.
 */
import { json, text } from '@sveltejs/kit';
import { getDB, logDBError } from '$lib/server/db';
import { readJsonCapped } from '$lib/server/http/body.js';
import {
	getGateway,
	processPayment,
	siteOrigin,
	webhookSecret
} from '$lib/server/tickets/index.js';
import { verifyWebhookSignature } from '$lib/server/tickets/mercadopago.js';
import { getOrder } from '$lib/server/tickets/orders.js';
import { applyTipPayment, isTipReference } from '$lib/server/propinas/index.js';
import { applyChargePayment, isChargeReference } from '$lib/server/tickets/charges.js';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { formatARS } from '$lib/utils/money.js';
import { orderReference } from '$lib/utils/tickets.js';
import { reportPurchaseFailure } from '$lib/server/telegram/purchaseAlerts.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ request, url, platform, fetch }) {
	// El aviso es chico: tope de 64 KB, también sin content-length (se corta al leer).
	const read = await readJsonCapped(request, 64 * 1024);
	if (!read.ok && read.reason === 'too-large') return text('too large', { status: 413 });
	// Algunas notificaciones viejas (IPN) vienen sin body.
	/** @type {any} */
	const body = read.ok ? read.value : null;
	const type = url.searchParams.get('type') ?? body?.type ?? null;
	const topic = url.searchParams.get('topic');
	const dataId = url.searchParams.get('data.id');

	// Formato IPN viejo (`?topic=payment&id=…`): no viene firmado. No lo procesamos; alcanza con
	// el webhook firmado y el re-chequeo de la página de estado.
	if (topic && !type) return text('ignored', { status: 200 });
	if (type !== 'payment') return text('ignored', { status: 200 });
	if (!dataId || !/^\d{1,30}$/.test(dataId)) return text('bad request', { status: 400 });

	const secret = webhookSecret();
	if (!secret) {
		console.error('[tickets] falta MP_WEBHOOK_SECRET: no se pueden verificar webhooks');
		return text('not configured', { status: 503 });
	}
	const check = await verifyWebhookSignature({
		signature: request.headers.get('x-signature'),
		requestId: request.headers.get('x-request-id'),
		dataId,
		secret
	});
	if (!check.ok) {
		console.warn(`[tickets] webhook rechazado (${check.reason}) para el pago ${dataId}`);
		return text('invalid signature', { status: 401 });
	}

	const db = getDB(platform);
	const gateway = await getGateway(fetch);
	if (!db || !gateway) return text('not configured', { status: 503 });

	/** @type {import('$lib/server/tickets/orders.js').MPPayment} */
	let payment;
	try {
		payment = await gateway.getPayment(dataId);
	} catch (error) {
		console.error(`[tickets] no se pudo obtener el pago ${dataId}:`, error);
		// «Fallas en compras» por Telegram (nunca tira). Todavía no se sabe de qué orden es.
		await reportPurchaseFailure({ db, platform, code: 'mp_pago', origin: siteOrigin(url), fetch });
		return text('upstream error', { status: 502 });
	}

	// Propinas (docs/propinas.md): misma cuenta, misma firma, se reconocen por `propina:<id>`.
	if (isTipReference(payment.external_reference)) {
		try {
			const result = await applyTipPayment(db, payment);
			if (result.outcome === 'unknown-tip') {
				console.warn(`[propinas] pago ${payment.id} sin propina conocida`);
			}
			return json({ ok: true, outcome: result.outcome });
		} catch (error) {
			logDBError('webhook apply tip payment', error);
			return text('error', { status: 500 });
		}
	}

	// La diferencia de un pase a otro evento: nunca cambia el estado de la orden.
	if (isChargeReference(payment.external_reference)) {
		try {
			const result = await applyChargePayment(db, payment);
			if (result.outcome === 'unknown-charge') {
				console.warn(`[tickets] pago ${payment.id} sin diferencia conocida`);
			}
			if (result.extra && result.charge) {
				// Un pago de más: no se devuelve solo, quedó «para revisar» y se avisa («Fallas en compras»).
				await reportPurchaseFailure({
					db,
					platform,
					code: 'diferencia_de_mas',
					order: await paymentOrder(db, { external_reference: result.charge.order_id }),
					origin: siteOrigin(url),
					fetch
				});
			}
			if (result.newlyApproved && result.charge) {
				await logAdminAction(
					db,
					{ user: { login: 'Mercado Pago' } },
					{
						action: 'order.charge_paid',
						targetType: 'order',
						targetId: result.charge.order_id,
						summary: `Se pagó la diferencia de ${orderReference(result.charge.order_id)} (${formatARS(result.charge.amount)})`,
						detail: { amount: result.charge.amount, payment: String(payment.id) }
					}
				);
			}
			return json({ ok: true, outcome: result.outcome });
		} catch (error) {
			logDBError('webhook apply charge payment', error);
			return text('error', { status: 500 });
		}
	}

	try {
		const result = await processPayment({ db, payment, origin: siteOrigin(url), fetch, platform });
		return json({ ok: true, outcome: result.outcome });
	} catch (error) {
		logDBError('webhook apply payment', error);
		await reportPurchaseFailure({
			db,
			platform,
			code: 'pago',
			order: await paymentOrder(db, payment),
			origin: siteOrigin(url),
			fetch
		});
		return text('error', { status: 500 });
	}
}

/**
 * La orden del pago (su `external_reference`) para el link del aviso, solo si se puede leer; si
 * la base es la que falló, `null`.
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {{ external_reference?: string | null }} payment
 */
async function paymentOrder(db, payment) {
	try {
		return await getOrder(db, String(payment.external_reference ?? ''));
	} catch {
		return null;
	}
}
