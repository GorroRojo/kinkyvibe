/**
 * Email con las entradas, enviado con la API REST de Resend (POST https://api.resend.com/emails).
 */
import {
	argDateList,
	argDateTimeLong,
	argDeadline,
	argTime,
	eventEnd,
	parseSiteDate
} from '$lib/utils/dates.js';
import { ARGENTINA_TIME_NOTE } from '$lib/utils/expiry.js';
import { TRANSFER_HOLD_AFTER, transferHoldText } from '$lib/utils/transferDeadline.js';
import { formatARS } from '$lib/utils/money.js';
import { formatUSD } from '$lib/utils/paypal.js';
import {
	adultsOnlyText,
	fondoOptionLabel,
	holdHours,
	orderReference,
	refundPolicy
} from '$lib/utils/tickets.js';
import { orderPaid } from '$lib/utils/extras.js';
import { orderLeftToRefund } from '$lib/utils/salesGoal.js';
import { refundInfo, refundLine } from '$lib/utils/refundDeadline.js';
import { salePlaceText } from '$lib/utils/eventPlace.js';
import {
	WHY_BOUGHT,
	WHY_FREE,
	WHY_PASSED,
	WHY_RESERVED,
	renderBlockHtml,
	renderInlineHtml,
	renderPlain,
	templateDef
} from '$lib/utils/emailTemplates.js';
import { MAIL_COLORS, MAIL_STYLES, mailLayout, mailOptOut } from '$lib/server/email/layout.js';
import { escapeHtml } from '$lib/utils/escape.js';
import {
	eventReservationScript,
	googleCalendarUrl,
	resendAttachment,
	ticketCalendarFile
} from './calendarFile.js';

/** Texto del link a Google Calendar del mail con las entradas. */
const GOOGLE_LABEL = 'Agregar a Google Calendar';

/**
 * «Agregalo a tu calendario» para los mails que salen con el pago ya acreditado (entradas y
 * recordatorios): el `.ics` adjunto, la línea con el link a Google Calendar y, si se pide, el
 * marcado `EventReservation` para Gmail (calendarFile.js). Sin `event.slug` (vistas previas,
 * golden) o con el evento cancelado, nada: el mail sale como siempre.
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   event: { title: string, start?: string, end?: string | null, status?: string,
 *     slug?: string, location?: string, location_name?: string, streamLink?: string | null,
 *     stamp?: number },
 *   online: boolean,
 *   origin: string,
 *   markup?: boolean
 * }} input
 */
function calendarExtras({ order, event, online, origin, markup = false }) {
	const calEvent =
		event.slug && event.status !== 'cancelado'
			? { ...event, slug: event.slug, online, origin }
			: null;
	const calendar = calEvent ? ticketCalendarFile(calEvent) : null;
	if (!calendar || !calEvent) {
		return {
			html: '',
			text: /** @type {string[]} */ ([]),
			/** @param {{ subject: string, html: string, text: string }} m */
			finish: (m) => m
		};
	}
	const googleUrl = googleCalendarUrl(calEvent);
	const reservation = markup
		? eventReservationScript({
				orderId: orderReference(order.id),
				buyerName: order.buyer_name,
				event: calEvent
			})
		: null;
	const line = `Agregalo a tu calendario: abrí el archivo ${calendar.filename} que va adjunto.`;
	return {
		html: `
		<p style="${SMALL};margin-top:0" data-kv-mail="calendario">${escapeHtml(line)}${googleUrl ? `<br><a href="${escapeHtml(googleUrl)}" style="${MAIL_STYLES.link}">${GOOGLE_LABEL}</a>` : ''}</p>`,
		text: ['', line, ...(googleUrl ? [`${GOOGLE_LABEL}: ${googleUrl}`] : [])],
		/** @param {{ subject: string, html: string, text: string }} m */
		finish: (m) => ({
			...m,
			// El marcado para Gmail va en el <head> (función: un `$` del JSON no es un patrón).
			html: reservation ? m.html.replace('</head>', () => `${reservation}</head>`) : m.html,
			attachments: [resendAttachment(calendar)]
		})
	};
}

/**
 * «Por qué te llega» de los mails de una orden: una orden gratis no se compró.
 * @param {{ payment_method: string }} order
 */
function whyFor(order) {
	return order.payment_method === 'gratis' ? WHY_FREE : WHY_BOUGHT;
}

/** Línea chica del final de la tarjeta (número de compra, ayuda). */
const SMALL = `margin:16px 0 0;font-size:13px;line-height:1.5;color:${MAIL_COLORS.muted}`;

/**
 * «Número de compra: KV-…»: la referencia corta, la misma que muestran la página de la compra, el
 * mail de la transferencia y el panel (y que el buscador del panel encuentra), en vez del id entero.
 *
 * @param {{ id: string }} order
 */
const purchaseNumber = (order) => `Número de compra: ${orderReference(order.id)}`;

/**
 * El botón de los mails de una compra ya pagada (entradas, recordatorio, cambio de fecha), cuando
 * no lleva a la transmisión. Con una sola entrada, a esa entrada con su QR: su link se abre en
 * cualquier navegador y ya está en el cuerpo del mail. Con varias, a la página de la compra (que
 * muestra las entradas solo en el navegador donde se compró; cada una tiene además su link en el
 * mail).
 *
 * @param {{ id: string }} order
 * @param {{ token: string }[]} tickets
 * @param {string} origin
 */
function ticketsButton(order, tickets, origin) {
	return tickets.length === 1
		? { href: `${origin}/entradas/t/${tickets[0].token}`, label: 'Ver mi entrada' }
		: { href: `${origin}/entradas/${order.id}/estado`, label: 'Ver mis entradas' };
}

/**
 * Plantilla guardada en el panel (ver emailTemplates.js): la general y, encima, la del evento,
 * ya juntas (`mergeTemplates`). Cada parte que falta o está vacía sale como siempre; con `null`,
 * el mail sale exactamente como siempre.
 * @typedef {import('$lib/utils/emailTemplates.js').TemplateParts | null | undefined} Template
 */

/**
 * Las partes de un taller con una sola entrada (workshopParts.js): título y una línea por parte.
 * @typedef {import('./workshopParts.js').PartsList} PartsList
 */

/**
 * Las partes editables ya armadas con las variables. Cada una es `null` si la plantilla no la
 * cambia (entonces el builder pone su texto de siempre).
 *
 * @param {Template} template
 * @param {Record<string, string | number>} vars
 */
export function applyTemplate(template, vars) {
	/** @param {'subject' | 'heading' | 'body' | 'label' | 'button' | 'help' | 'why'} k */
	const get = (k) => {
		const v = template?.[k];
		return typeof v === 'string' && v.trim() ? v : null;
	};
	/** @param {string | null} t @param {boolean} [links] */
	const plainLine = (t, links = true) =>
		t === null ? null : renderPlain(t, vars, { links }).replace(/\s+/g, ' ').trim();
	/** @param {string} t */
	const plain = (t) => renderPlain(t, vars, { links: true });
	const heading = get('heading');
	const body = get('body');
	const help = get('help');
	const why = get('why');
	return {
		// En el asunto, un link se ve tal cual (no se interpreta).
		subject: plainLine(get('subject'), false),
		headingHtml: heading === null ? null : renderInlineHtml(heading, vars),
		headingText: heading === null ? null : plain(heading),
		bodyHtml: body === null ? null : renderBlockHtml(body, vars),
		bodyText: body === null ? null : plain(body),
		// Texto solo: el layout lo escapa.
		label: plainLine(get('label')),
		button: plainLine(get('button')),
		helpHtml: help === null ? null : renderInlineHtml(help, vars),
		helpText: help === null ? null : plain(help),
		whyHtml: why === null ? null : renderInlineHtml(why, vars)
	};
}

/**
 * El preencabezado de los mails de una compra (lo que la bandeja muestra al lado del asunto):
 * `lead`, el día y la hora cortos y el nombre del lugar. Nunca el título del evento (puede ser
 * sensible y ya está en el asunto), datos personales, links ni códigos.
 *
 * @param {string} lead
 * @param {{ start?: string, online?: boolean, location_name?: string }} event
 */
function eventPreheader(lead, event) {
	const d = event.start ? parseSiteDate(event.start) : null;
	// `now` = la misma fecha: sin el año («sáb 10 oct · 22:00»), igual en todos los mails.
	const day = d && !Number.isNaN(d.getTime()) ? argDateList(d, { now: d }) : '';
	const place = event.online ? '' : (event.location_name?.trim() ?? '');
	return [lead, day, place].filter(Boolean).join(' · ');
}

/**
 * La plantilla con los textos de siempre de `id` (los de emailTemplates.js) debajo: cada parte
 * vacía o que falta sale de la definición. Para los mails que arman su texto solo desde ahí.
 *
 * @param {import('$lib/utils/emailTemplates.js').TemplateId} id
 * @param {Template} template
 * @returns {Template}
 */
function withTemplateDefaults(id, template) {
	const def = templateDef(id);
	if (!def) return template;
	/** @type {Record<string, string | null | undefined>} */
	const out = { ...def.defaults };
	for (const [k, v] of Object.entries(def.extras)) out[k] = v?.default ?? null;
	for (const [k, v] of Object.entries(template ?? {})) {
		if (typeof v === 'string' && v.trim()) out[k] = v;
	}
	return out;
}

/**
 * El botón con el texto de la plantilla (a dónde lleva lo decide siempre el código).
 * @param {{ href: string, label: string }} button
 * @param {string | null} label
 */
const withLabel = (button, label) => (label ? { ...button, label } : button);

/**
 * Variables comunes de las plantillas.
 *
 * @param {import('./orders.js').Order} order
 * @param {{ title: string, start?: string, location?: string, location_name?: string, online?: boolean }} event
 * @param {string} typeName
 */
export function templateVars(order, event, typeName) {
	return {
		nombre: order.buyer_name,
		evento: event.title,
		fecha: formatEventDate(event.start),
		lugar: salePlaceText(Boolean(event.online), event),
		tipo: typeName,
		cantidad: order.quantity,
		entradas: order.quantity === 1 ? 'una entrada' : `${order.quantity} entradas`,
		total: formatARS(orderPaid(order)),
		referencia: orderReference(order.id)
	};
}

/**
 * Política de devoluciones al pie de los mails.
 *
 * @param {string} contactEmail
 */
function policyBlocks(contactEmail) {
	const p = refundPolicy(contactEmail);
	return {
		html: `<div style="font-size:13px;line-height:1.5;color:${MAIL_COLORS.muted};border-top:1px solid #e6dfe9;margin-top:20px;padding-top:12px">
			<p style="margin:0 0 8px;font-weight:bold">${escapeHtml(p.title)}</p>
			${p.paragraphs.map((t) => `<p style="margin:0 0 8px">${escapeHtml(t)}</p>`).join('')}
		</div>`,
		text: ['', p.title, ...p.paragraphs].join('\n\n')
	};
}

/**
 * La línea «Podés pedir la devolución hasta el sábado 28 de noviembre.» de los mails de las
 * entradas y de los recordatorios (refundDeadline.js), con el texto normal y no al pie. Solo en
 * una compra paga (a la gorra también) y mientras todavía se puede pedir cuando sale el mail: un
 * mail nunca dice «ya no tiene devolución».
 *
 * @param {import('./orders.js').Order} order
 * @param {string | null | undefined} start el comienzo del evento comprado (en un taller en
 *   varias partes, la parte 1)
 * @param {number} now
 */
function refundBlocks(order, start, now) {
	const info = orderPaid(order) > 0 ? refundInfo(start) : null;
	const line = info ? refundLine(info, now) : null;
	if (!line?.open) return { html: '', text: [] };
	return { html: `<p>${escapeHtml(line.text)}</p>`, text: ['', line.text] };
}

/**
 * Líneas del desglose de precio de una orden (fondo, descuento, extras, recargo, total).
 *
 * Extras (decisión 0056): si quien manda el mail los leyó (`order.extras`, `withOrderExtras` en
 * index.js), una línea por extra («2 × Trago: $ 6.000»); el total es lo que se pagó (`orderPaid`).
 *
 * @param {import('./orders.js').Order & { extras?: { name: string, quantity: number, price: number }[] }} order
 * @param {string} typeName
 */
export function priceLines(order, typeName) {
	const lines = [
		order.fondo_option === 'gorra'
			? `${order.quantity} × ${typeName} (a la gorra, ${formatARS(order.unit_price)} c/u): ${formatARS(order.unit_price * order.quantity)}`
			: `${order.quantity} × ${typeName}: ${formatARS(order.unit_price * order.quantity)}`
	];
	if (order.fondo_amount) lines.push(`Fondo Kinky Vibe: −${formatARS(order.fondo_amount)}`);
	if (order.fondo_contribution) {
		lines.push(
			`${fondoOptionLabel(order.fondo_option)}, aporte al Fondo Kinky Vibe: +${formatARS(order.fondo_contribution)}`
		);
	}
	if (order.discount_amount) {
		lines.push(`Código ${order.discount_code}: −${formatARS(order.discount_amount)}`);
	}
	for (const e of order.extras ?? []) {
		lines.push(`${e.quantity} × ${e.name}: ${formatARS(e.price * e.quantity)}`);
	}
	if (order.surcharge_amount) {
		const by = order.payment_method === 'paypal' ? 'PayPal' : 'Mercado Pago';
		lines.push(`Recargo ${by}: +${formatARS(order.surcharge_amount)}`);
	}
	// Con PayPal se pagó en dólares: el total también en dólares, como en el recibo de PayPal.
	const usd =
		order.payment_method === 'paypal' && order.usd_amount_cents
			? ` (${formatUSD(order.usd_amount_cents)} con PayPal)`
			: '';
	lines.push(`Total: ${formatARS(orderPaid(order))}${usd}`);
	return lines;
}

// El escape de siempre ($lib/utils/escape.js); se reexporta para los mails que lo importan de acá.
export { escapeHtml };

/**
 * Fecha y hora del evento en horario de Argentina.
 *
 * @param {string | undefined} start
 */
export function formatEventDate(start) {
	if (!start) return '';
	const d = parseSiteDate(start);
	if (Number.isNaN(d.getTime())) return String(start);
	return argDateTimeLong(d);
}

/** @param {string} email */
export function maskEmail(email) {
	const [user, domain] = email.split('@');
	if (!domain) return '***';
	return `${user.slice(0, 1)}***@${domain}`;
}

/**
 * Código corto para mostrar grande (con un espacio en el medio para leerlo mejor: "7HQ 4XM").
 *
 * @param {string | null | undefined} code
 */
export function displayCode(code) {
	return code ? `${code.slice(0, 3)} ${code.slice(3)}` : '';
}

/**
 * Bloque con el link de la transmisión (eventos online).
 *
 * @param {string} link
 */
function streamLinkBlock(link) {
	return `<div style="${MAIL_STYLES.box};text-align:center">
		<p style="margin:0 0 8px;font-weight:bold">Link de la transmisión</p>
		<p style="margin:0;font-size:18px;word-break:break-all"><a href="${escapeHtml(link)}" style="${MAIL_STYLES.link}">${escapeHtml(link)}</a></p>
	</div>`;
}

/**
 * Lo que la página del evento le muestra a cualquiera del lugar, además de la dirección: «Cómo
 * llegar» y «Accesibilidad» (`venueNotesForMail`, amigues/venues.js: solo en el nivel en que la
 * página los muestra), en un recuadro después de la fecha y el lugar, y el link a la página del
 * evento. Solo en eventos presenciales; sin nada de eso (o sin `event.slug`, como en las vistas
 * previas y la golden), nada: el mail sale como siempre. Los textos vienen del CMS: van escapados.
 *
 * @param {{ slug?: string, howTo?: string | null, accessibility?: string | null }} event
 * @param {boolean} online
 * @param {string} origin
 * @returns {{ linkHtml: string, boxHtml: string, text: string[] }}
 */
function venueBlocks(event, online, origin) {
	const url = event.slug ? `${origin}/calendario/${event.slug}` : null;
	const notes = online
		? []
		: /** @type {[string, string][]} */ (
				[
					['Cómo llegar', event.howTo],
					['Accesibilidad', event.accessibility]
				].filter(([, v]) => typeof v === 'string' && v.trim())
			);
	return {
		linkHtml: url
			? `<br><a href="${escapeHtml(url)}" style="${MAIL_STYLES.link}" data-kv-mail="evento">Ver la página del evento</a>`
			: '',
		boxHtml: notes.length
			? `
		<div style="${MAIL_STYLES.box}" data-kv-mail="lugar">${notes.map(([t, v], i) => `<p style="margin:${i ? '10px' : '0'} 0 4px;font-weight:bold">${t}</p><p style="margin:0;white-space:pre-line">${escapeHtml(v.trim())}</p>`).join('')}</div>`
			: '',
		text: [
			...(url ? [`Página del evento: ${url}`] : []),
			...notes.flatMap(([t, v]) => ['', `${t}:`, v.trim()])
		]
	};
}

/**
 * La lista «Las N partes del taller» de un taller con una sola entrada para todas sus partes
 * (docs/talleres-partes.md), dentro de la tarjeta, después de los datos del evento. Sin lista,
 * nada: el mail sale igual que siempre, byte a byte.
 *
 * @param {PartsList | null | undefined} parts
 * @returns {{ html: string, text: string[] }}
 */
function partsBlocks(parts) {
	if (!parts?.lines.length) return { html: '', text: [] };
	return {
		html: `
		<div style="${MAIL_STYLES.box}" data-kv-mail="partes"><p style="margin:0 0 6px;font-weight:bold">${escapeHtml(parts.title)}</p><p style="margin:0">${parts.lines.map(escapeHtml).join('<br>')}</p></div>`,
		text: ['', parts.title, ...parts.lines]
	};
}

/**
 * Bloque «Un descuento para otro evento» con los códigos combo de la compra (combos.js), al
 * final de las entradas. Sin códigos, nada: el mail sale igual que siempre, byte a byte.
 *
 * @param {string} title el evento de esta compra (A)
 * @param {import('./combos.js').ComboMailItem[] | null | undefined} combos
 * @returns {{ html: string, text: string[] }}
 */
export function comboBlocks(title, combos) {
	if (!combos?.length) return { html: '', text: [] };
	const until = (/** @type {import('./combos.js').ComboMailItem} */ c) =>
		c.until ? `, hasta el ${c.until}` : '';
	const html = combos
		.map(
			(c) => `
		<div style="${MAIL_STYLES.box}" data-kv-mail="combo"><p style="margin:0 0 6px;font-weight:bold">Un descuento para otro evento</p><p style="margin:0">Con tu entrada a <strong>${escapeHtml(title)}</strong> tenés ${escapeHtml(c.discount)} en <a href="${escapeHtml(c.targetUrl)}" style="${MAIL_STYLES.link}">${escapeHtml(c.targetTitle)}</a>: usá el código</p><p style="margin:8px 0;font-family:'Courier New',monospace;font-size:22px;font-weight:bold;letter-spacing:2px">${escapeHtml(c.code)}</p><p style="margin:0;font-size:13px;color:${MAIL_COLORS.muted}">Es personal: vale para una compra con este mismo email${escapeHtml(until(c))}. Completá tus datos con este email antes de aplicarlo.</p></div>`
		)
		.join('');
	const text = combos.flatMap((c) => [
		'',
		`Un descuento para otro evento: con tu entrada a ${title} tenés ${c.discount} en ${c.targetTitle}. Usá el código ${c.code} (${c.targetUrl}).`,
		`Es personal: vale para una compra con este mismo email${until(c)}. Completá tus datos con este email antes de aplicarlo.`
	]);
	return { html, text };
}

/**
 * Mail con las entradas. En los eventos presenciales, un QR por entrada con su código corto en
 * grande (para tipearlo en la puerta si el QR no se puede escanear). En los online, el link de
 * la transmisión (si ya está cargado; si no, avisa que llega antes del evento).
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   tickets: import('./orders.js').Ticket[],
 *   event: { title: string, start?: string, location?: string, location_name?: string,
 *     online?: boolean, streamLink?: string | null, parts?: PartsList | null,
 *     slug?: string, end?: string | null, status?: string, stamp?: number,
 *     howTo?: string | null, accessibility?: string | null },
 *   typeName: string,
 *   origin: string,
 *   contactEmail: string,
 *   template?: Template,
 *   combos?: import('./combos.js').ComboMailItem[] | null,
 *   optOutUrl?: string | null,
 *   pass?: { links: { label: string, href: string }[] } | null,
 *   now?: number
 * }} input
 * `event.parts`: la lista de partes si es un taller con una sola entrada.
 * `event.howTo`/`event.accessibility`: «Cómo llegar» y «Accesibilidad» del lugar, solo si la página
 * del evento se los muestra a cualquiera (`venueNotesForMail`).
 * `optOutUrl`: el link «No fui yo» (entradas gratis; email/suppressions.js), en el pie.
 * `combos`: los códigos combo de la compra (combos.js), en un bloque después de las entradas.
 * `pass`: el mail de «Pasar la entrada» (pass.js) a la persona nueva: `order.buyer_name` es su
 * nombre, `tickets` es solo esa entrada, `template` es la plantilla `pass` (con sus textos de
 * siempre debajo), sin el precio, la línea de la devolución ni los códigos combo (son de quien
 * compró) y, después de la entrada, «Antes del evento» con `pass.links` (las preguntas de la
 * compra y los formularios).
 * `now`: cuándo sale el mail (para la línea de la devolución, `refundBlocks`).
 * `event.slug`: con él, el mail lleva adjunto `<slug>.ics` (calendarFile.js), una línea
 * «Agregalo a tu calendario» con el link a Google Calendar y el marcado `EventReservation` para
 * Gmail; sin él (vistas previas, golden), sale como siempre. Un evento
 * cancelado no lleva el adjunto.
 * @returns {{ subject: string, html: string, text: string, attachments?: MailAttachment[] }}
 */
export function buildTicketEmail({
	order,
	tickets,
	event,
	typeName,
	origin,
	contactEmail,
	template,
	combos,
	optOutUrl = null,
	pass = null,
	now = Date.now()
}) {
	const title = event.title;
	const optOut = mailOptOut(optOutUrl, '¿No pediste vos estas entradas?');
	const when = formatEventWhen(event.start, event.end);
	const online = Boolean(event.online);
	const where = salePlaceText(online, event);
	const custom = applyTemplate(
		pass ? withTemplateDefaults('pass', template) : template,
		templateVars(order, event, typeName)
	);
	const subject = custom.subject ?? `Tus entradas para ${title}`;
	const combo = comboBlocks(title, pass ? null : combos);
	const before = passLinkBlocks(pass?.links ?? []);
	const why = pass ? WHY_PASSED : whyFor(order);
	const links = tickets.map((t) => `${origin}/entradas/t/${t.token}`);

	// Nombre y pronombres de cada entrada (nunca el DNI: los mails se reenvían y quedan guardados).
	/** @param {import('./orders.js').Ticket} t */
	const holder = (t) =>
		t.holder_pronouns ? `${t.holder_name} (${t.holder_pronouns})` : t.holder_name;
	// El precio es de quien compró: a quien le pasaron la entrada no se le muestra.
	const prices = pass ? [] : priceLines(order, typeName);
	const policy = policyBlocks(contactEmail);
	const refund = pass ? { html: '', text: [] } : refundBlocks(order, event.start, now);
	const parts = partsBlocks(event.parts);
	const cal = calendarExtras({ order, event, online, origin, markup: true });
	const venue = venueBlocks(event, online, origin);

	const ticketBlocks = tickets
		.map((t, i) => {
			const head = `<p style="margin:0 0 8px;font-weight:bold">Entrada ${i + 1} de ${tickets.length} · ${escapeHtml(typeName)}<br>${escapeHtml(holder(t))}</p>`;
			if (online) {
				return `<div style="border:2px dashed ${MAIL_COLORS.pink};border-radius:12px;padding:16px;margin:16px 0;text-align:center">
				${head}
				<p style="margin:8px 0 0"><a href="${links[i]}" style="${MAIL_STYLES.link}">Ver la entrada</a></p>
			</div>`;
			}
			// El QR y el código van en dos bloques inline-block (no en una fila de tabla): si no
			// entran uno al lado del otro (un celu de 390 px), el código baja abajo del QR en lugar
			// de desbordar el recuadro. Sin media queries, que muchos clientes de mail ignoran.
			const code = t.code
				? `<div style="display:inline-block;vertical-align:middle;padding:8px 12px;text-align:center">
					<div style="font-size:12px;color:#555">Código</div>
					<div style="font-family:'Courier New',monospace;font-size:30px;font-weight:bold;letter-spacing:3px;white-space:nowrap">${escapeHtml(displayCode(t.code))}</div>
				</div>`
				: '';
			return `
			<div style="border:2px dashed ${MAIL_COLORS.pink};border-radius:12px;padding:16px;margin:16px 0;text-align:center">
				${head}
				<div style="text-align:center;font-size:0">
					<div style="display:inline-block;vertical-align:middle;font-size:16px"><img src="${origin}/entradas/t/${t.token}/qr.gif" width="200" height="200" alt="Código QR de la entrada ${i + 1}" style="display:block;max-width:100%;height:auto"></div>${code}
				</div>
				<p style="margin:8px 0 0"><a href="${links[i]}" style="${MAIL_STYLES.link}">Ver la entrada en el navegador</a></p>
			</div>`;
		})
		.join('');

	const intro = online
		? event.streamLink
			? '' // el recuadro «Link de la transmisión» y el botón ya lo dicen
			: 'Es un evento online: <strong>te mandamos el link de la transmisión por mail antes del evento</strong>. También va a aparecer en la página de cada entrada.'
		: 'Mostrá el QR de cada entrada en la puerta (desde el celu o impreso). Si el QR no se puede escanear, dictá el código que está junto al QR. Cada entrada sirve para una sola persona y una sola vez: no la compartas en redes.';

	const html = mailLayout({
		origin,
		preheader: eventPreheader(
			online ? 'Tu entrada para el evento online' : 'Tu QR para la puerta',
			event
		),
		label: custom.label ?? 'Tus entradas',
		titleHtml: custom.headingHtml ?? '¡Ya tenés tus entradas!',
		contentHtml: `${custom.bodyHtml ?? `<p>Hola ${escapeHtml(order.buyer_name)}, gracias por ${order.payment_method === 'gratis' ? 'anotarte' : 'tu compra'}.</p>`}
		<p><strong>${escapeHtml(title)}</strong><br>${escapeHtml(when)}${where ? `<br>${escapeHtml(where)}` : ''}${venue.linkHtml}</p>${venue.boxHtml}${parts.html}${cal.html}
		${prices.length ? `<p>${prices.map(escapeHtml).join('<br>')}</p>` : ''}${refund.html}
		${online && event.streamLink ? streamLinkBlock(event.streamLink) : ''}`,
		button: withLabel(
			online && event.streamLink
				? { href: event.streamLink, label: 'Entrar a la transmisión' }
				: ticketsButton(order, tickets, origin),
			custom.button
		),
		helpHtml: custom.helpHtml ?? intro,
		afterHtml: `${ticketBlocks}${before.html}${combo.html}
		<p><strong>${escapeHtml(adultsOnlyText(online))}</strong></p>
		<p style="${SMALL}">${purchaseNumber(order)}<br>Si tenés algún problema, respondé este mail.</p>
		${policy.html}`,
		whyHtml: custom.whyHtml ?? why,
		contactEmail,
		optOutHtml: optOut.html
	});

	const text = [
		custom.headingText ?? '¡Ya tenés tus entradas!',
		...(custom.bodyText !== null ? ['', custom.bodyText] : []),
		'',
		`${title}`,
		when,
		where,
		...venue.text,
		...parts.text,
		...cal.text,
		...(prices.length ? ['', ...prices] : []),
		...refund.text,
		'',
		online && event.streamLink
			? `Link de la transmisión: ${event.streamLink}`
			: (custom.helpText ??
				(online
					? 'Es un evento online: te mandamos el link de la transmisión por mail antes del evento.'
					: 'Mostrá el QR de cada entrada en la puerta; si no se puede escanear, dictá su código. Cada entrada sirve una sola vez.')),
		...(online && event.streamLink && custom.helpText !== null ? [custom.helpText] : []),
		...links.map(
			(l, i) =>
				`Entrada ${i + 1} · ${holder(tickets[i])}${!online && tickets[i].code ? ` · código ${displayCode(tickets[i].code)}` : ''}: ${l}`
		),
		...before.text,
		...combo.text,
		'',
		adultsOnlyText(online),
		'',
		purchaseNumber(order),
		'Si tenés algún problema, respondé este mail.',
		policy.text,
		...optOut.text,
		'',
		// Como en los demás mails, lo que se cambia en la plantilla (etiqueta, botón, pie) es solo
		// del HTML: el texto plano dice siempre el «por qué te llega» de siempre.
		why,
		`¿Dudas? Escribinos a ${contactEmail}`
	]
		.filter((l) => l !== undefined)
		.join('\n');

	return cal.finish({ subject, html, text });
}

/** El link a las preguntas de inscripción en el mail de una entrada que se pasó (pass.js). */
export const PASS_QUESTIONS_LABEL = 'Respondé las preguntas de inscripción';

/**
 * «Antes del evento» en el mail de una entrada que se pasó (pass.js): un link por cosa para
 * completar (las preguntas de la compra, cada formulario). Sin links, nada.
 *
 * @param {readonly { label: string, href: string }[]} links
 */
function passLinkBlocks(links) {
	if (!links.length) return { html: '', text: /** @type {string[]} */ ([]) };
	return {
		html: `<p style="margin:16px 0 4px"><strong>Antes del evento</strong></p>
		<ul style="margin:0 0 16px;padding-left:20px">${links
			.map(
				(l) =>
					`<li style="margin:4px 0"><a href="${escapeHtml(l.href)}" style="${MAIL_STYLES.link}">${escapeHtml(l.label)}</a></li>`
			)
			.join('')}</ul>`,
		text: ['', 'Antes del evento:', ...links.map((l) => `${l.label}: ${l.href}`)]
	};
}

/**
 * Mail con el link de la transmisión de un evento online ("Enviar el link a todes").
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   tickets: import('./orders.js').Ticket[],
 *   event: { title: string, start?: string, slug?: string, end?: string | null,
 *     status?: string, stamp?: number },
 *   link: string,
 *   origin: string,
 *   contactEmail: string,
 *   template?: Template
 * }} input
 * `event.slug`: con él, el mail lleva el `.ics` actualizado (con el link como lugar) y el link a
 * Google Calendar, como el de las entradas.
 * @returns {{ subject: string, html: string, text: string, attachments?: MailAttachment[] }}
 */
export function buildStreamLinkEmail({
	order,
	tickets,
	event,
	link,
	origin,
	contactEmail,
	template
}) {
	const when = formatEventDate(event.start);
	const custom = applyTemplate(template, {
		nombre: order.buyer_name,
		evento: event.title,
		fecha: when
	});
	const subject = custom.subject ?? `Link de la transmisión: ${event.title}`;
	const policy = policyBlocks(contactEmail);
	const cal = calendarExtras({
		order,
		event: { ...event, streamLink: link },
		online: true,
		origin
	});
	const ticketLinks = tickets.map((t) => `${origin}/entradas/t/${t.token}`);
	const ticketLinksHtml = ticketLinks.length
		? `También está en la página de ${ticketLinks.length === 1 ? 'tu entrada' : 'cada entrada'}: ${ticketLinks.map((l, i) => `<a href="${l}" style="${MAIL_STYLES.link}">entrada ${i + 1}</a>`).join(', ')}.`
		: '';
	const html = mailLayout({
		origin,
		label: custom.label ?? 'Transmisión',
		titleHtml: custom.headingHtml ?? 'Ya está el link de la transmisión',
		contentHtml: `${custom.bodyHtml ?? `<p>Hola ${escapeHtml(order.buyer_name)}, este es el link para <strong>${escapeHtml(event.title)}</strong>${when ? ` (${escapeHtml(when)})` : ''}.</p>`}
		${streamLinkBlock(link)}${cal.html}`,
		button: withLabel({ href: link, label: 'Entrar a la transmisión' }, custom.button),
		// Con una línea de ayuda propia, los links a cada entrada pasan al final de la tarjeta.
		helpHtml: custom.helpHtml ?? ticketLinksHtml,
		afterHtml: `${custom.helpHtml !== null && ticketLinksHtml ? `<p style="${SMALL}">${ticketLinksHtml}</p>` : ''}<p style="${SMALL}">${purchaseNumber(order)}<br>Si tenés algún problema, respondé este mail.</p>
		${policy.html}`,
		whyHtml: custom.whyHtml ?? whyFor(order),
		contactEmail
	});
	const text = [
		custom.headingText ?? 'Ya está el link de la transmisión',
		'',
		custom.bodyText ?? `${event.title}${when ? ` (${when})` : ''}`,
		'',
		`Link de la transmisión: ${link}`,
		...cal.text,
		...(custom.helpText !== null ? ['', custom.helpText] : []),
		'',
		...ticketLinks.map((l, i) => `Entrada ${i + 1}: ${l}`),
		'',
		purchaseNumber(order),
		policy.text
	].join('\n');
	return cal.finish({ subject, html, text });
}

/**
 * Recordatorio antes del evento: cuándo y dónde, y el link a cada entrada (con su código) o, en
 * los eventos online, el link de la transmisión si ya está.
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   tickets: import('./orders.js').Ticket[],
 *   reminder: import('./reminders.js').Reminder,
 *   event: { title: string, start?: string, location?: string, location_name?: string,
 *     online?: boolean, streamLink?: string | null, parts?: PartsList | null,
 *     slug?: string, end?: string | null, status?: string, stamp?: number,
 *     howTo?: string | null, accessibility?: string | null },
 *   typeName: string,
 *   origin: string,
 *   contactEmail: string,
 *   template?: Template,
 *   purchaseStart?: string | null,
 *   now?: number
 * }} input
 * `purchaseStart`: el comienzo del evento comprado, para la línea de la devolución
 * (`refundBlocks`): en el recordatorio de una parte de un taller, el del taller (la parte 1); sin
 * él, `event.start`. `now`: cuándo sale el recordatorio.
 * `event.slug`: con él, el recordatorio lleva el `.ics` adjunto y el link a Google Calendar (como
 * el mail de las entradas, sin el marcado para Gmail) y el link a la página del evento.
 * `event.howTo`/`event.accessibility`: como en el mail de las entradas.
 * @returns {{ subject: string, html: string, text: string, attachments?: MailAttachment[] }}
 */
export function buildReminderEmail({
	order,
	tickets,
	reminder,
	event,
	typeName,
	origin,
	contactEmail,
	template,
	purchaseStart,
	now = Date.now()
}) {
	const when = formatEventWhen(event.start, event.end);
	const online = Boolean(event.online);
	const where = salePlaceText(online, event);
	const refund = refundBlocks(order, purchaseStart ?? event.start, now);
	const soon =
		reminder.kind === 'day_at' && reminder.days === 0
			? reminder.eve
				? 'es mañana'
				: 'es hoy'
			: reminder.kind === 'hours_before' && reminder.hours < 24
				? 'es en unas horas'
				: 'se acerca';
	const custom = applyTemplate(template, {
		...templateVars({ ...order, quantity: tickets.length }, event, typeName),
		cuando: soon
	});
	const subject = custom.subject ?? `Recordatorio: ${event.title} ${soon}`;
	const policy = policyBlocks(contactEmail);
	const parts = partsBlocks(event.parts);
	// Con `event.slug`: el .ics adjunto y el link a Google Calendar, como en el mail de las entradas.
	const cal = calendarExtras({ order, event, online, origin });
	const venue = venueBlocks(event, online, origin);
	const links = tickets.map((t) => `${origin}/entradas/t/${t.token}`);
	/** @param {import('./orders.js').Ticket} t */
	const holder = (t) =>
		t.holder_pronouns ? `${t.holder_name} (${t.holder_pronouns})` : t.holder_name;
	const list = tickets
		.map(
			(t, i) =>
				`<li><a href="${links[i]}" style="${MAIL_STYLES.link}">Entrada ${i + 1} · ${escapeHtml(holder(t))}</a>${!online && t.code ? ` · código <strong style="font-family:'Courier New',monospace">${escapeHtml(displayCode(t.code))}</strong>` : ''}</li>`
		)
		.join('');
	const intro = online
		? event.streamLink
			? streamLinkBlock(event.streamLink)
			: '<p>Es un evento online: te vamos a mandar el link de la transmisión por mail antes de que empiece.</p>'
		: '<p>Llevá el QR de cada entrada (en el celu o impreso). Si no se puede escanear, alcanza con el código.</p>';
	const html = mailLayout({
		origin,
		// Distinto del de «Tus entradas»: según cuándo sale.
		preheader: eventPreheader(
			`${soon[0].toUpperCase()}${soon.slice(1)}${online ? '' : ': tené a mano tu QR'}`,
			event
		),
		label: custom.label ?? 'Recordatorio',
		titleHtml: custom.headingHtml ?? `¡${escapeHtml(event.title)} ${soon}!`,
		contentHtml: `${custom.bodyHtml ?? `<p>Hola ${escapeHtml(order.buyer_name)}, te recordamos que tenés ${tickets.length === 1 ? 'una entrada' : `${tickets.length} entradas`} (${escapeHtml(typeName)}).</p>`}
		<p><strong>${escapeHtml(event.title)}</strong><br>${escapeHtml(when)}${where ? `<br>${escapeHtml(where)}` : ''}${venue.linkHtml}</p>${venue.boxHtml}${parts.html}${cal.html}${refund.html}
		${intro}
		<ul style="margin:0 0 16px;padding-left:20px">${list}</ul>`,
		button: withLabel(
			online && event.streamLink
				? { href: event.streamLink, label: 'Entrar a la transmisión' }
				: ticketsButton(order, tickets, origin),
			custom.button
		),
		helpHtml: custom.helpHtml ?? '',
		afterHtml: `<p style="${SMALL}">${purchaseNumber(order)}<br>Si tenés algún problema, respondé este mail.</p>
		${policy.html}`,
		whyHtml: custom.whyHtml ?? whyFor(order),
		contactEmail
	});
	const text = [
		custom.headingText ?? `${event.title} ${soon}`,
		...(custom.bodyText !== null ? ['', custom.bodyText] : []),
		'',
		`${event.title}`,
		when,
		where,
		...venue.text,
		...parts.text,
		...cal.text,
		...refund.text,
		'',
		online
			? event.streamLink
				? `Link de la transmisión: ${event.streamLink}`
				: 'Te vamos a mandar el link de la transmisión antes de que empiece.'
			: 'Llevá el QR de cada entrada; si no se puede escanear, alcanza con el código.',
		...links.map(
			(l, i) =>
				`Entrada ${i + 1} (${holder(tickets[i])})${!online && tickets[i].code ? ` · código ${displayCode(tickets[i].code)}` : ''}: ${l}`
		),
		...(custom.helpText !== null ? ['', custom.helpText] : []),
		'',
		purchaseNumber(order),
		policy.text
	].join('\n');
	return cal.finish({ subject, html, text });
}

/**
 * Fecha y hora de un evento con su fin, en hora argentina: «sábado 14 de noviembre de 2026, 22:00
 * a 03:00» (el fin dentro de las 24 h) o «… al domingo 15 de noviembre de 2026, 18:00». Sin fin,
 * como {@link formatEventDate}.
 *
 * @param {string | undefined | null} start
 * @param {string | undefined | null} [end]
 */
export function formatEventSchedule(start, end) {
	const when = formatEventDate(start ?? undefined);
	if (!start || !end) return when;
	const s = parseSiteDate(start);
	const e = eventEnd(start, end);
	if (Number.isNaN(s.getTime()) || e.getTime() <= s.getTime()) return when;
	return e.getTime() - s.getTime() < 24 * 60 * 60 * 1000
		? `${when} a ${argTime(e)}`
		: `${when} al ${argDateTimeLong(e)}`;
}

/**
 * La fecha del evento para el cuerpo de los mails: inicio, fin (si se sabe) y el huso, «sábado 14
 * de noviembre de 2026, 22:00 a 03:00 (hora de Argentina y Uruguay)». Vacía sin inicio. No va en
 * los asuntos ni en la variable `{{fecha}}` de las plantillas, que sigue siendo solo el inicio (hay
 * textos propios escritos alrededor).
 *
 * @param {string | undefined | null} start
 * @param {string | undefined | null} [end]
 */
export function formatEventWhen(start, end) {
	const when = formatEventSchedule(start, end);
	return when ? `${when} (${ARGENTINA_TIME_NOTE})` : '';
}

/**
 * Aviso de cambio de fecha («Avisar a les compradores», dateChange.js): la fecha nueva en un
 * recuadro, la de antes si se sabe, el calendario actualizado y, en un evento online con el link
 * ya cargado, el link de la transmisión (como los demás mails).
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   tickets: import('./orders.js').Ticket[],
 *   event: { title: string, start?: string, end?: string | null, location?: string,
 *     location_name?: string, online?: boolean, streamLink?: string | null, slug?: string,
 *     status?: string, stamp?: number },
 *   previous?: { start?: string | null, end?: string | null } | null,
 *   typeName: string,
 *   origin: string,
 *   contactEmail: string,
 *   template?: Template
 * }} input
 * `event.stamp`: la versión del cambio (más nueva que la de los mails anteriores), así el `.ics`
 * adjunto tiene el mismo UID y un SEQUENCE más alto y reemplaza la entrada del calendario.
 * `previous`: la fecha de antes («Antes era…»); sin ella, no se muestra.
 * @returns {{ subject: string, html: string, text: string, attachments?: MailAttachment[] }}
 */
export function buildDateChangeEmail({
	order,
	tickets,
	event,
	previous,
	typeName,
	origin,
	contactEmail,
	template
}) {
	const online = Boolean(event.online);
	const where = salePlaceText(online, event);
	const when = formatEventWhen(event.start, event.end);
	const before = previous?.start ? formatEventWhen(previous.start, previous.end) : '';
	const custom = applyTemplate(template, {
		...templateVars({ ...order, quantity: tickets.length || order.quantity }, event, typeName),
		fecha_anterior: previous?.start ? formatEventDate(previous.start) : ''
	});
	const def = templateDef('date_change');
	const subject = custom.subject ?? `Cambió la fecha: ${event.title}`;
	const policy = policyBlocks(contactEmail);
	const cal = calendarExtras({ order, event, online, origin });
	const stream = online && event.streamLink ? event.streamLink : null;
	const links = tickets.map((t) => `${origin}/entradas/t/${t.token}`);
	const help = def?.extras.help?.default ?? '';
	const html = mailLayout({
		origin,
		preheader: eventPreheader('Fecha nueva', event),
		label: custom.label ?? 'Cambio de fecha',
		titleHtml: custom.headingHtml ?? 'Cambió la fecha',
		contentHtml: `${custom.bodyHtml ?? `<p>Hola ${escapeHtml(order.buyer_name)}, cambió la fecha de <strong>${escapeHtml(event.title)}</strong>. Lo que compraste sigue valiendo para la fecha nueva: no tenés que hacer nada.</p>`}
		<div style="${MAIL_STYLES.box}" data-kv-mail="fecha-nueva"><p style="margin:0 0 6px;font-weight:bold">Fecha nueva</p><p style="margin:0;font-size:18px">${escapeHtml(when)}</p>${where ? `<p style="margin:6px 0 0">${escapeHtml(where)}</p>` : ''}</div>${
			before
				? `
		<p style="${SMALL};margin-top:0" data-kv-mail="fecha-anterior">Antes era: ${escapeHtml(before)}</p>`
				: ''
		}${cal.html}
		${stream ? streamLinkBlock(stream) : ''}`,
		button: withLabel(
			stream
				? { href: stream, label: 'Entrar a la transmisión' }
				: ticketsButton(order, tickets, origin),
			custom.button
		),
		helpHtml: custom.helpHtml ?? escapeHtml(help),
		afterHtml: `<p style="${SMALL}">${purchaseNumber(order)}<br>Si tenés algún problema, respondé este mail.</p>
		${policy.html}`,
		whyHtml: custom.whyHtml ?? whyFor(order),
		contactEmail
	});
	const text = [
		custom.headingText ?? 'Cambió la fecha',
		'',
		custom.bodyText ??
			`Hola ${order.buyer_name}, cambió la fecha de ${event.title}. Lo que compraste sigue valiendo para la fecha nueva: no tenés que hacer nada.`,
		'',
		`Fecha nueva: ${when}`,
		...(where ? [where] : []),
		...(before ? [`Antes era: ${before}`] : []),
		...cal.text,
		...(stream ? ['', `Link de la transmisión: ${stream}`] : []),
		'',
		custom.helpText ?? help,
		...(links.length ? ['', ...links.map((l, i) => `Entrada ${i + 1}: ${l}`)] : []),
		'',
		purchaseNumber(order),
		policy.text
	].join('\n');
	return cal.finish({ subject, html, text });
}

/**
 * Aviso de reembolso: la compra se reembolsó y las entradas ya no valen.
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   event: { title: string, start?: string },
 *   typeName: string,
 *   contactEmail: string,
 *   origin?: string,
 *   template?: Template
 * }} input
 * `origin`: del sitio, para el logo (sin él, SITE_URL o el de producción).
 */
export function buildRefundEmail({ order, event, typeName, contactEmail, origin, template }) {
	const custom = applyTemplate(template, templateVars(order, event, typeName));
	const subject = custom.subject ?? `Reembolso de tu compra · ${event.title}`;
	// «Sin cargo» solo si no se cobró nada: una carga a mano con medio «otro» y monto sí se cobró.
	const how = !orderPaid(order)
		? 'Era una compra sin cargo: no hay dinero para devolver.'
		: order.payment_method === 'mercadopago'
			? 'Mercado Pago te devuelve el dinero al mismo medio con el que pagaste (con tarjeta, puede tardar en verse en el resumen).'
			: order.payment_method === 'paypal'
				? 'PayPal te devuelve los dólares a la misma cuenta o tarjeta con la que pagaste (puede tardar unos días en verse).'
				: order.payment_method === 'transferencia'
					? 'Te devolvimos el dinero por transferencia.'
					: order.payment_method === 'efectivo'
						? 'Te devolvimos el dinero en efectivo.'
						: 'Te devolvimos el dinero.';
	// Lo que devuelve este reembolso: lo pagado (entradas y extras) menos un reembolso parcial que
	// ya se había hecho en Mercado Pago (`orderLeftToRefund`).
	const back = orderLeftToRefund(order);
	const amount = back ? ` de ${formatARS(back)}` : '';
	const html = mailLayout({
		origin,
		label: custom.label ?? 'Reembolso',
		titleHtml: custom.headingHtml ?? 'Reembolsamos tu compra',
		contentHtml: `${custom.bodyHtml ?? `<p>Hola ${escapeHtml(order.buyer_name)}, hicimos el reembolso${escapeHtml(amount)} de tu compra de ${order.quantity} × ${escapeHtml(typeName)} para <strong>${escapeHtml(event.title)}</strong>${event.start ? ` (${escapeHtml(formatEventDate(event.start))})` : ''}.</p>`}
		<p>${escapeHtml(how)}</p>
		<p>${order.quantity === 1 ? 'La entrada ya no es válida' : 'Las entradas ya no son válidas'} para ingresar.</p>`,
		afterHtml: `<p style="${SMALL}">${purchaseNumber(order)}<br>Si tenés alguna duda, respondé este mail o escribinos a ${escapeHtml(contactEmail)}.</p>`,
		whyHtml: custom.whyHtml ?? WHY_BOUGHT,
		contactEmail
	});
	const text = [
		custom.headingText ?? 'Reembolsamos tu compra',
		'',
		custom.bodyText ??
			`Hicimos el reembolso${amount} de tu compra de ${order.quantity} × ${typeName} para ${event.title}.`,
		how,
		order.quantity === 1 ? 'La entrada ya no es válida.' : 'Las entradas ya no son válidas.',
		'',
		purchaseNumber(order),
		`Dudas: respondé este mail o escribinos a ${contactEmail}.`
	].join('\n');
	return { subject, html, text };
}

/**
 * Aviso de que le devolvimos la diferencia al pasar su compra a un evento más barato (solo
 * Mercado Pago, que la devuelve por la API; decisión 0062). La compra sigue valiendo: las entradas
 * del evento nuevo le llegan en su propio mail. Sin texto propio (no hay plantilla editable).
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   event: { title: string },
 *   amount: number,
 *   contactEmail: string,
 *   origin?: string
 * }} input `event`: el evento nuevo; `amount`: lo devuelto, en pesos
 */
export function buildDifferenceRefundEmail({ order, event, amount, contactEmail, origin }) {
	const subject = `Te devolvimos ${formatARS(amount)} · ${event.title}`;
	const how =
		'Mercado Pago te devuelve el dinero al mismo medio con el que pagaste (con tarjeta, puede tardar en verse en el resumen).';
	const html = mailLayout({
		origin,
		label: 'Devolución',
		titleHtml: 'Te devolvimos la diferencia',
		contentHtml: `<p>Hola ${escapeHtml(order.buyer_name)}, tu compra ahora es para <strong>${escapeHtml(event.title)}</strong>, que sale menos. Te devolvimos la diferencia: <strong>${escapeHtml(formatARS(amount))}</strong>.</p>
		<p>${escapeHtml(how)}</p>
		<p>Tus entradas siguen valiendo: te las mandamos en otro mail.</p>`,
		afterHtml: `<p style="${SMALL}">${purchaseNumber(order)}<br>Si tenés alguna duda, respondé este mail o escribinos a ${escapeHtml(contactEmail)}.</p>`,
		whyHtml: WHY_BOUGHT,
		contactEmail
	});
	const text = [
		'Te devolvimos la diferencia',
		'',
		`Hola ${order.buyer_name}, tu compra ahora es para ${event.title}, que sale menos. Te devolvimos la diferencia: ${formatARS(amount)}.`,
		how,
		'Tus entradas siguen valiendo: te las mandamos en otro mail.',
		'',
		purchaseNumber(order),
		`Dudas: respondé este mail o escribinos a ${contactEmail}.`
	].join('\n');
	return { subject, html, text };
}

/**
 * El link para pagar la diferencia al pasar su compra a un evento más caro (decisión 0062): un
 * botón al checkout de Mercado Pago por exactamente la diferencia y hasta cuándo vale. Las entradas
 * del evento nuevo le llegan en su propio mail. Sin texto propio (no hay plantilla editable).
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   event: { title: string },
 *   amount: number,
 *   payUrl: string,
 *   expiresAt: number,
 *   contactEmail: string,
 *   origin?: string
 * }} input `event`: el evento nuevo
 */
export function buildDifferenceChargeEmail({
	order,
	event,
	amount,
	payUrl,
	expiresAt,
	contactEmail,
	origin
}) {
	const subject = `Falta pagar la diferencia · ${event.title}`;
	const until = argDateTimeLong(new Date(expiresAt));
	const html = mailLayout({
		origin,
		label: 'Diferencia',
		titleHtml: 'Falta pagar la diferencia',
		contentHtml: `<p>Hola ${escapeHtml(order.buyer_name)}, tu compra ahora es para <strong>${escapeHtml(event.title)}</strong>, que sale más. La diferencia es <strong>${escapeHtml(formatARS(amount))}</strong> y la podés pagar con Mercado Pago.</p>
		<p>El link vale hasta el ${escapeHtml(until)}.</p>`,
		button: { href: payUrl, label: `Pagar ${formatARS(amount)}` },
		afterHtml: `<p style="${SMALL}">Las entradas del evento nuevo te llegan en otro mail.<br>${purchaseNumber(order)}<br>Si tenés alguna duda, respondé este mail o escribinos a ${escapeHtml(contactEmail)}.</p>`,
		whyHtml: WHY_BOUGHT,
		contactEmail
	});
	const text = [
		'Falta pagar la diferencia',
		'',
		`Hola ${order.buyer_name}, tu compra ahora es para ${event.title}, que sale más. La diferencia es ${formatARS(amount)} y la podés pagar con Mercado Pago:`,
		payUrl,
		`El link vale hasta el ${until}.`,
		'',
		'Las entradas del evento nuevo te llegan en otro mail.',
		purchaseNumber(order),
		`Dudas: respondé este mail o escribinos a ${contactEmail}.`
	].join('\n');
	return { subject, html, text };
}

/**
 * Aviso de que la compra se donó al Fondo Kinky Vibe («Donar al Fondo», decisión 0071): las
 * entradas ya no valen y no se devuelve nada. Corto y sin texto propio (no hay plantilla editable).
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   event: { title: string },
 *   contactEmail: string,
 *   origin?: string
 * }} input `order`: ya donada (`donated_amount`)
 */
export function buildDonationEmail({ order, event, contactEmail, origin }) {
	const amount = formatARS(Number(order.donated_amount) || 0);
	const subject = `Donaste tu compra al Fondo · ${event.title}`;
	const thanks = `Hola ${order.buyer_name}, tu compra para ${event.title} quedó donada al Fondo Kinky Vibe: ${amount} van al Fondo. ¡Gracias!`;
	const voided = `${order.quantity === 1 ? 'La entrada ya no es válida' : 'Las entradas ya no son válidas'} y el lugar queda libre para otra persona.`;
	const html = mailLayout({
		origin,
		label: 'Fondo Kinky Vibe',
		titleHtml: 'Gracias por donar tu compra',
		contentHtml: `<p>Hola ${escapeHtml(order.buyer_name)}, tu compra para <strong>${escapeHtml(event.title)}</strong> quedó donada al Fondo Kinky Vibe: <strong>${escapeHtml(amount)}</strong> van al Fondo. ¡Gracias!</p>
		<p>${escapeHtml(voided)}</p>`,
		afterHtml: `<p style="${SMALL}">${purchaseNumber(order)}<br>Si tenés alguna duda, respondé este mail o escribinos a ${escapeHtml(contactEmail)}.</p>`,
		whyHtml: WHY_BOUGHT,
		contactEmail
	});
	const text = [
		'Gracias por donar tu compra',
		'',
		thanks,
		voided,
		'',
		purchaseNumber(order),
		`Dudas: respondé este mail o escribinos a ${contactEmail}.`
	].join('\n');
	return { subject, html, text };
}

/**
 * Email con los datos para transferir (orden `awaiting_transfer`). Sin DNI ni datos de otras
 * entradas: solo lo necesario para pagar.
 *
 * Hasta cuándo se guarda el lugar (`expires_at`, la regla de los días hábiles de la decisión 0031)
 * va siempre en un recuadro fijo, con la fecha y la hora exactas: aunque el texto del mail sea
 * propio, ese dato no se pierde.
 *
 * @param {{
 *   order: import('./orders.js').Order,
 *   event: { title: string, start?: string, end?: string | null, parts?: PartsList | null },
 *   typeName: string,
 *   transferInfo: string,
 *   replyTo?: string,
 *   contactEmail: string,
 *   origin: string,
 *   template?: Template,
 *   optOutUrl?: string | null
 * }} input
 * `optOutUrl`: el link «No fui yo» (email/suppressions.js), en el pie.
 */
export function buildTransferEmail({
	order,
	event,
	typeName,
	transferInfo,
	replyTo,
	contactEmail,
	origin,
	template,
	optOutUrl = null
}) {
	const policy = policyBlocks(contactEmail);
	const prices = priceLines(order, typeName);
	const parts = partsBlocks(event.parts);
	const ref = orderReference(order.id);
	const optOut = mailOptOut(optOutUrl, '¿No reservaste vos?');
	const deadline = argDeadline(order.expires_at);
	const statusUrl = `${origin}/entradas/${order.id}/estado`;
	const custom = applyTemplate(template, {
		...templateVars(order, event, typeName),
		// {{horas}} queda por los textos propios viejos; el dato claro es {{vence}}.
		horas: holdHours(order),
		vence: deadline,
		link_estado: statusUrl
	});
	const subject = custom.subject ?? `Datos para transferir · ${event.title} (${ref})`;
	const where = replyTo ? `respondé este mail o escribinos a ${replyTo}` : 'respondé este mail';
	const holdText = transferHoldText(order.expires_at, { note: ARGENTINA_TIME_NOTE });
	const holdHtml = `<p style="background:#fff3c4;border-radius:12px;padding:12px 16px;margin:0 0 16px">Te guardamos el lugar hasta el <strong>${escapeHtml(deadline)}</strong> (${ARGENTINA_TIME_NOTE}). ${escapeHtml(TRANSFER_HOLD_AFTER)}</p>`;
	const intro =
		custom.bodyHtml ??
		`<p>Hola ${escapeHtml(order.buyer_name)}, para confirmar tus entradas transferí <strong>${formatARS(orderPaid(order))}</strong>.</p>`;
	const details = `<p><strong>${escapeHtml(event.title)}</strong><br>${escapeHtml(formatEventWhen(event.start, event.end))}</p>${parts.html}
		<p>${prices.map(escapeHtml).join('<br>')}</p>
		<div style="${MAIL_STYLES.box};white-space:pre-line">${escapeHtml(transferInfo)}</div>
		<p>En el concepto o la descripción de la transferencia poné: <strong style="font-size:18px">${ref}</strong></p>
		<p>Después, <strong>mandanos el comprobante</strong>: ${escapeHtml(where)}, con la referencia ${ref}. Cuando lo confirmemos te llegan las entradas con su QR por mail.</p>`;
	const html = mailLayout({
		origin,
		label: custom.label ?? 'Tu reserva',
		titleHtml: custom.headingHtml ?? 'Reservamos tus entradas',
		contentHtml: `${intro}
		${holdHtml}
		${details}`,
		button: withLabel({ href: statusUrl, label: 'Ver el estado de tu compra' }, custom.button),
		helpHtml: custom.helpHtml ?? '',
		afterHtml: `<p style="${SMALL}">${purchaseNumber(order)}</p>
		${policy.html}`,
		whyHtml: custom.whyHtml ?? WHY_RESERVED,
		contactEmail,
		optOutHtml: optOut.html
	});
	const text = [
		custom.headingText ?? 'Reservamos tus entradas',
		'',
		custom.bodyText ?? `Para confirmar tus entradas transferí ${formatARS(orderPaid(order))}.`,
		'',
		holdText,
		...(custom.helpText !== null ? ['', custom.helpText] : []),
		'',
		`${event.title}`,
		formatEventWhen(event.start, event.end),
		...parts.text,
		...(parts.text.length ? [''] : []),
		...prices,
		'',
		transferInfo,
		'',
		`En el concepto de la transferencia poné: ${ref}`,
		`Después mandanos el comprobante: ${where}, con la referencia ${ref}.`,
		'',
		`Estado de tu compra: ${statusUrl}`,
		purchaseNumber(order),
		policy.text,
		...optOut.text
	].join('\n');
	return { subject, html, text };
}

/**
 * Un adjunto para Resend (`content` en base64), como el .ics de las entradas (calendarFile.js).
 * @typedef {{ filename: string, content: string, content_type: string }} MailAttachment
 */

/**
 * Encabezados de todos los mails: están en castellano. Gmail a veces los toma por inglés (mails
 * cortos, con «Kinky Vibe» varias veces) y ofrece traducirlos; el `lang="es"` del HTML ya está.
 */
export const MAIL_HEADERS = Object.freeze({ 'Content-Language': 'es' });

/**
 * Cabecera de los mails que manda el sitio solo, en tanda (recordatorios, cambio de fecha, link de
 * la transmisión, lista de espera, series, «Lo que sigo»): las respuestas automáticas («estoy de
 * vacaciones») no vuelven a la casilla de respuesta, donde llegan los comprobantes. RFC 3834. No va
 * en «Tus entradas» ni en la transferencia, donde se espera que respondan.
 */
export const AUTO_SUBMITTED_HEADERS = Object.freeze({ 'Auto-Submitted': 'auto-generated' });

/**
 * El mismo mensaje con {@link AUTO_SUBMITTED_HEADERS}.
 * @template {{ subject: string, html: string, text: string, headers?: Record<string, string> }} M
 * @param {M} message
 * @returns {M & { headers: Record<string, string> }}
 */
export function autoSubmitted(message) {
	return { ...message, headers: { ...message.headers, ...AUTO_SUBMITTED_HEADERS } };
}

/** Cuánto se espera la respuesta de Resend (un envío colgado no puede trabar la request). */
export const RESEND_TIMEOUT_MS = 10_000;

/** Los `name` del 429 de Resend cuando se terminó el cupo (y no el límite por segundo). */
export const RESEND_QUOTA_ERRORS = Object.freeze([
	'daily_quota_exceeded',
	'monthly_quota_exceeded'
]);
/** Tope de la espera del reintento corto después de un 429 por tasa (`retry-after`). */
export const RESEND_RETRY_MAX_WAIT_MS = 2_000;

/**
 * Una respuesta de error de Resend: `status` HTTP, `code` (el `name` del cuerpo, como
 * `rate_limit_exceeded` o `daily_quota_exceeded`) y `retryAfter` en segundos (o `null`).
 */
export class ResendError extends Error {
	/**
	 * @param {{ status: number, code: string, retryAfter: number | null, body: string }} input
	 */
	constructor({ status, code, retryAfter, body }) {
		super(`Resend → ${status}: ${body}`);
		this.name = 'ResendError';
		this.status = status;
		this.code = code;
		this.retryAfter = retryAfter;
	}
}

/**
 * Si un error de envío es un «ahora no» de Resend, que no tiene que gastar intentos: `'quota'`
 * (se terminó el cupo diario o mensual), `'rate'` (demasiados por segundo) o `'server'` (un 5xx).
 * `null` para cualquier otro error (dirección rechazada, clave mala, timeout…).
 *
 * @param {unknown} error
 * @returns {'quota' | 'rate' | 'server' | null}
 */
export function resendBackoff(error) {
	if (!(error instanceof ResendError)) return null;
	if (error.status === 429) return RESEND_QUOTA_ERRORS.includes(error.code) ? 'quota' : 'rate';
	return error.status >= 500 ? 'server' : null;
}

/** Lo que Resend acepta como valor de un tag. */
const RESEND_TAG_VALUE = /^[A-Za-z0-9_-]{1,256}$/;

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * El error de una respuesta de Resend que no es 2xx.
 * @param {Response} res
 */
async function resendError(res) {
	const body = (await res.text().catch(() => '')).slice(0, 300);
	let code = '';
	try {
		code = String(JSON.parse(body)?.name ?? '');
	} catch {
		// Sin JSON: queda solo el status.
	}
	const seconds = Number(res.headers.get('retry-after'));
	return new ResendError({
		status: res.status,
		code,
		retryAfter: Number.isFinite(seconds) && seconds >= 0 ? seconds : null,
		body
	});
}

/**
 * @param {{
 *   fetch: typeof fetch,
 *   apiKey: string,
 *   from: string,
 *   to: string,
 *   replyTo?: string,
 *   message: { subject: string, html: string, text: string, attachments?: MailAttachment[],
 *     headers?: Record<string, string> },
 *   idempotencyKey?: string,
 *   kind?: string,
 *   timeoutMs?: number,
 *   wait?: (ms: number) => Promise<unknown>
 * }} input `message.headers`: cabeceras de este mail, sobre {@link MAIL_HEADERS}. `wait`: la
 *   espera del reintento corto (para los tests). `kind`: el tipo de mail (`entradas`, `codigo`,
 *   `serie`…), que va como tag `tipo` de Resend para filtrar por tipo en Resend → Emails y en los
 *   eventos del webhook. Solo letras ASCII, números, `_` y `-` (lo que acepta Resend).
 * @throws {ResendError} si Resend responde con un error (ver {@link resendBackoff}).
 *   Un 429 por tasa se reintenta una sola vez antes, esperando lo que diga `retry-after` (como
 *   mucho {@link RESEND_RETRY_MAX_WAIT_MS}): Resend no lo aceptó, así que no se duplica.
 */
export async function sendWithResend({
	fetch,
	apiKey,
	from,
	to,
	replyTo,
	message,
	idempotencyKey,
	kind,
	timeoutMs = RESEND_TIMEOUT_MS,
	wait = sleep
}) {
	/** @type {Record<string, string>} */
	const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
	if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
	const body = JSON.stringify({
		from,
		to: [to],
		subject: message.subject,
		html: message.html,
		text: message.text,
		...(message.attachments?.length ? { attachments: message.attachments } : {}),
		...(replyTo ? { reply_to: replyTo } : {}),
		headers: { ...MAIL_HEADERS, ...message.headers },
		...(kind && RESEND_TAG_VALUE.test(kind) ? { tags: [{ name: 'tipo', value: kind }] } : {})
	});
	const post = () =>
		fetch('https://api.resend.com/emails', {
			method: 'POST',
			signal: AbortSignal.timeout(timeoutMs),
			headers,
			body
		});
	let res = await post();
	if (!res.ok) {
		const error = await resendError(res);
		if (resendBackoff(error) !== 'rate') throw error;
		await wait(Math.min((error.retryAfter ?? 1) * 1000, RESEND_RETRY_MAX_WAIT_MS));
		res = await post();
		if (!res.ok) throw await resendError(res);
	}
	return /** @type {{ id?: string }} */ (await res.json().catch(() => ({})));
}
