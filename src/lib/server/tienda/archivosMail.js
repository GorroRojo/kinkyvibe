/**
 * El mail con los archivos digitales de una compra en la tienda (docs/tienda.md «Archivos
 * digitales», decisión 0068). Sale con la plantilla común (../email/layout.js) por `deliver()`,
 * como los demás mails de una compra. Los textos son fijos acá (no hay plantilla editable).
 *
 * Nunca promete días ni horarios de atención: el mail sale solo, en cualquier momento.
 */
import { escapeHtml } from '$lib/utils/escape.js';
import { MAIL_COLORS, MAIL_STYLES, mailLayout } from '$lib/server/email/layout.js';

/** El texto de un link sin nombre. */
export const DEFAULT_FILE_LABEL = 'Descargar';

const WHY = 'Te llega porque compraste en tienda.kinkyvibe.ar.';
const KEEP =
	'Guardá este mail: con estos links podés volver a bajar los archivos cuando quieras. Si alguno no abre, respondé este mail y lo resolvemos.';

/**
 * @typedef {{
 *   product_id: number,
 *   variant_id: number | null,
 *   name: string,
 *   quantity: number,
 *   physical: boolean,
 *   note: string,
 *   files: { label: string, url: string }[]
 * }} DeliveryItem
 */

/**
 * @param {{ orderNumber: string, name: string, items: DeliveryItem[], origin?: string }} input
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildTiendaArchivosEmail({ orderNumber, name, items, origin }) {
	const withFiles = items.filter((i) => i.files.length);
	const several = withFiles.reduce((n, i) => n + i.files.length, 0) > 1;
	const subject = `${several ? 'Tus archivos' : 'Tu archivo'} de Kinky Vibe · orden #${orderNumber}`;
	const first = name.trim().split(/\s+/)[0] ?? '';
	const hello = first ? `Hola, ${first}:` : 'Hola:';
	const intro = several
		? '¡Gracias por tu compra en la tienda! Acá tenés los links para bajar lo que compraste.'
		: '¡Gracias por tu compra en la tienda! Acá tenés el link para bajar lo que compraste.';
	const title = several ? 'Acá están tus archivos' : 'Acá está tu archivo';
	const after = `Orden #${orderNumber} de tienda.kinkyvibe.ar`;

	const product = (/** @type {DeliveryItem} */ i) =>
		`${i.name}${i.quantity > 1 ? ` (× ${i.quantity})` : ''}`;
	const htmlItems = withFiles
		.map((i) => {
			const links = i.files
				.map(
					(f) =>
						`<li style="margin:0 0 6px;"><a href="${escapeHtml(f.url)}" style="${MAIL_STYLES.link};font-weight:700;">${escapeHtml(f.label || DEFAULT_FILE_LABEL)}</a></li>`
				)
				.join('');
			const note = i.note
				? `<p style="margin:6px 0 0;font-size:15px;line-height:1.5;color:${MAIL_COLORS.muted};">${escapeHtml(i.note)}</p>`
				: '';
			return `<div style="${MAIL_STYLES.box}"><p style="margin:0 0 8px;font-size:16px;font-weight:700;color:${MAIL_COLORS.text};">${escapeHtml(product(i))}</p><ul style="margin:0;padding-left:20px;">${links}</ul>${note}</div>`;
		})
		.join('\n');
	const html = mailLayout({
		origin,
		preheader: intro,
		label: 'Tu compra en la tienda',
		titleHtml: escapeHtml(title),
		contentHtml: `<p style="${MAIL_STYLES.p}">${escapeHtml(hello)}</p>
<p style="${MAIL_STYLES.p}">${escapeHtml(intro)}</p>
${htmlItems}`,
		helpHtml: escapeHtml(KEEP),
		afterHtml: `<p style="${MAIL_STYLES.small};margin-top:16px;">${escapeHtml(after)}</p>`,
		whyHtml: escapeHtml(WHY)
	});
	const text = [
		hello,
		'',
		intro,
		'',
		...withFiles.flatMap((i) => [
			product(i),
			...i.files.map((f) => `${f.label || DEFAULT_FILE_LABEL}: ${f.url}`),
			...(i.note ? [i.note] : []),
			''
		]),
		KEEP,
		'',
		after
	].join('\n');
	return { subject, html, text };
}
