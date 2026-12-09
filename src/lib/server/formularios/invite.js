/**
 * El link personal de un formulario para quienes tenían entrada (docs/formularios.md): la
 * dirección del formulario (o de la encuesta del evento) más una clave en el fragmento
 * (`…/encuesta#<orden>.<firma>`). El fragmento no viaja en el pedido de la página (no queda en
 * los registros del servidor ni en el Referer); la página lo lee en el navegador y lo manda con la
 * respuesta.
 *
 * Un link por entrada: la entrada 1 usa la clave de siempre (`<orden>.<firma>`, mensaje
 * `formulario:<form>:<orden>`), así los links que ya salieron siguen andando y cuentan como la
 * entrada 1; la entrada n ≥ 2 usa `<orden>.<n>.<firma>` (mensaje `formulario:<form>:<orden>:<n>`).
 *
 * Una entrada que se pasó a otra persona («Pasar la entrada», src/lib/server/tickets/pass.js)
 * tiene `tickets.link_version` ≥ 1 (migración 0088): su link lleva ese número,
 * `<orden>.<n>.<versión>.<firma>` (mensaje `formulario:<form>:<orden>:<n>:v<versión>`, también para
 * la entrada 1). El de antes (con otra versión, o sin versión) ya no sirve: `checkInvite`
 * (public.js) compara con la versión de hoy de la entrada.
 *
 * La firma es HMAC con una clave al azar en D1 (signedLinks.js), así no se guarda ningún token.
 * Que sirva una vez lo marca `form_sends.used` (entrada 1) o una fila de `form_ticket_uses`
 * (entrada n ≥ 2) (store.js, `saveResponse`); al pasar una entrada esa marca se borra, así la
 * persona nueva puede responder con el suyo.
 */
import { linkSigner, verifyLink } from '$lib/server/signedLinks.js';
import { isValidOrderId } from '$lib/server/tickets/orders.js';
import { formPath } from '$lib/utils/formularios.js';

export { formPath };

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

/** Clave de `ticket_settings` que firma los links de los formularios (se crea sola). */
const FORM_LINK_KEY = 'form_link_key';

/** El número de entrada (o de versión) de una clave: entero ≥ 1, sin ceros adelante. */
const TICKET_NUMBER_RE = /^[1-9]\d{0,4}$/;

/**
 * @param {number} formId
 * @param {string} orderId
 * @param {number} ticket
 * @param {number} version la de `tickets.link_version` (0: nunca se pasó)
 */
const message = (formId, orderId, ticket, version) =>
	version > 0
		? `formulario:${formId}:${orderId}:${ticket}:v${version}`
		: ticket === 1
			? `formulario:${formId}:${orderId}`
			: `formulario:${formId}:${orderId}:${ticket}`;

/**
 * Un firmador de claves que lee la clave de D1 una sola vez (para el mail de una orden con varias
 * entradas o la lista del panel): `(formId, orderId, ticket = 1, version = 0) => clave`.
 * `version`: la de la entrada (`tickets.link_version`).
 *
 * @param {D1Database} db
 * @returns {Promise<(formId: number, orderId: string, ticket?: number, version?: number) =>
 *   Promise<string>>}
 */
export async function inviteSigner(db) {
	const sign = await linkSigner(db, FORM_LINK_KEY);
	return async (formId, orderId, ticket = 1, version = 0) => {
		if (!Number.isSafeInteger(ticket) || ticket < 1) throw new Error('entrada inválida');
		const v = Number.isSafeInteger(version) && version > 0 ? version : 0;
		const sig = await sign(message(formId, orderId, ticket, v));
		if (v > 0) return `${orderId}.${ticket}.${v}.${sig}`;
		return ticket === 1 ? `${orderId}.${sig}` : `${orderId}.${ticket}.${sig}`;
	};
}

/**
 * La clave del link de esta entrada de esta orden para este formulario: `<orden>.<firma>` (entrada
 * 1), `<orden>.<n>.<firma>` o, si la entrada se pasó, `<orden>.<n>.<versión>.<firma>`.
 *
 * @param {D1Database} db
 * @param {number} formId
 * @param {string} orderId
 * @param {number} [ticket]
 * @param {number} [version]
 */
export async function inviteToken(db, formId, orderId, ticket = 1, version = 0) {
	return (await inviteSigner(db))(formId, orderId, ticket, version);
}

/**
 * La orden, el número de entrada y, si la clave la lleva, la versión (`version`: solo en una entrada
 * que se pasó), o `null` si no es de este formulario. Que la versión sea la de hoy de la entrada lo
 * mira `checkInvite`.
 *
 * @param {D1Database} db
 * @param {number} formId
 * @param {unknown} token
 * @returns {Promise<{ orderId: string, ticket: number, version?: number } | null>}
 */
export async function checkInviteToken(db, formId, token) {
	if (typeof token !== 'string' || token.length > 200) return null;
	const parts = token.split('.');
	let ticket = 1;
	let version = 0;
	if (parts.length === 3) {
		if (!TICKET_NUMBER_RE.test(parts[1])) return null;
		ticket = Number(parts[1]);
		if (ticket < 2) return null;
	} else if (parts.length === 4) {
		if (!TICKET_NUMBER_RE.test(parts[1]) || !TICKET_NUMBER_RE.test(parts[2])) return null;
		ticket = Number(parts[1]);
		version = Number(parts[2]);
	} else if (parts.length !== 2) return null;
	const orderId = parts[0];
	if (!isValidOrderId(orderId)) return null;
	return (await verifyLink(
		db,
		FORM_LINK_KEY,
		message(formId, orderId, ticket, version),
		parts.at(-1)
	))
		? { orderId, ticket, ...(version ? { version } : {}) }
		: null;
}

/**
 * El link del mail: la dirección del formulario con la clave en el fragmento.
 *
 * @param {string} origin
 * @param {{ kind: string, slug: string, eventSlug: string | null }} form
 * @param {string} token
 */
export function inviteUrl(origin, form, token) {
	return `${origin}${formPath(form)}#${token}`;
}
