/**
 * Mails con códigos de un solo uso: para ingresar y para confirmar una acción delicada. Sin
 * links: el código se escribe en la página donde se pidió.
 *
 * Armados para que Gmail («Copiar código») y Mail de Apple (autocompletar el código) lo detecten
 * (ver «Códigos copiables» en docs/mails.md): el asunto dice «código» pero no lleva el código (se
 * ve en las notificaciones del celu; con el código en el asunto, dos pruebas con mails reales no
 * mostraron ninguna mejora), y en el HTML y en el texto plano el código es lo primero, solo en su
 * renglón, justo después de una frase con «código». El preencabezado (lo que se lee en la lista de
 * mails) va en castellano y sin números.
 */
import { escapeHtml } from '$lib/server/tickets/email.js';
import { MAIL_STYLES, mailLayout } from '$lib/server/email/layout.js';
import { expiresInText } from '$lib/utils/expiry.js';
import { CODE_TTL_MS } from './codes.js';

/**
 * «Vence en 10 minutos (a las 14:35, hora de Argentina y Uruguay)»: en el mail no sabemos la zona
 * horaria de quien lo lee (src/lib/utils/expiry.js).
 * @param {{ now?: number, expiresAt?: number }} input
 */
const expires = ({ now = Date.now(), expiresAt = now + CODE_TTL_MS }) =>
	expiresInText(expiresAt, now);

/**
 * Pedir otro código anula el anterior (docs/cuentas.md): si el primer mail llega tarde, el que se ve
 * primero puede no servir.
 */
const LAST_CODE = 'Si pediste más de un código, usá el último: los anteriores ya no sirven.';

/** Por qué llegan los mails de códigos (pie de la plantilla común). */
const WHY_CODE = 'Te llega porque alguien pidió un código con este mail en kinkyvibe.ar.';

/**
 * El código grande, solo en su recuadro (se copia fácil desde el celu y los clientes de mail lo
 * reconocen como código).
 * @param {string} code
 */
const codeBlock = (code) =>
	`<p style="${MAIL_STYLES.box};margin:16px 0;text-align:center;font-family:'Courier New',monospace;font-size:32px;font-weight:bold;letter-spacing:0.2em">${escapeHtml(code)}</p>`;

/**
 * @param {{ code: string, now?: number, expiresAt?: number, origin?: string }} input `expiresAt`:
 *   cuándo vence el código (por defecto, `now` + CODE_TTL_MS); `origin`: del sitio, para el logo
 *   (sin él, SITE_URL o el de producción)
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildLoginCodeEmail({ code, now, expiresAt, origin }) {
	const vence = expires({ now, expiresAt });
	const subject = 'Tu código para entrar a Kinky Vibe';
	const text = [
		'Tu código para entrar a Kinky Vibe es:',
		'',
		code,
		'',
		`Escribilo en la página donde lo pediste. ${vence}. Sirve una sola vez.`,
		LAST_CODE,
		'',
		'Si no lo pediste vos, ignorá este mail: sin el código nadie puede entrar a tu rincón.'
	].join('\n');
	const html = mailLayout({
		origin,
		preheader: 'Escribilo en la página donde lo pediste. Sirve una sola vez.',
		label: 'Tu código',
		titleHtml: 'Tu código para entrar',
		contentHtml: `<p>Tu código para entrar a Kinky Vibe es:</p>
		${codeBlock(code)}
		<p>Escribilo en la página donde lo pediste. ${escapeHtml(vence)}. Sirve una sola vez.<br>${LAST_CODE}</p>`,
		helpHtml:
			'Si no lo pediste vos, ignorá este mail: sin el código nadie puede entrar a tu rincón.',
		whyHtml: WHY_CODE
	});
	return { subject, html, text };
}

/** Qué se confirma, para el texto del mail. */
const CONFIRM_WHAT = {
	password: 'un cambio en la contraseña de tu cuenta',
	delete: 'que querés borrar tu cuenta',
	grupo: 'un cambio de dueñes o el borrado de un proyecto que gestionás'
};

/**
 * Mail con el código para confirmar una acción delicada en Mi rincón.
 *
 * @param {{ code: string, purpose: 'password' | 'delete' | 'grupo', now?: number, expiresAt?: number,
 *   origin?: string }} input
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildConfirmCodeEmail({ code, purpose, now, expiresAt, origin }) {
	const vence = expires({ now, expiresAt });
	const what = CONFIRM_WHAT[purpose];
	const subject = 'Tu código para confirmar en Kinky Vibe';
	const text = [
		`Para confirmar ${what}, escribí este código en Mi rincón:`,
		'',
		code,
		'',
		`${vence}. Sirve una sola vez.`,
		LAST_CODE,
		'',
		'Si no fuiste vos, ignorá este mail y no le pases el código a nadie: sin él no se puede hacer el cambio.'
	].join('\n');
	const html = mailLayout({
		origin,
		preheader: 'Escribilo en Mi rincón para confirmar. Sirve una sola vez.',
		label: 'Tu código',
		titleHtml: 'Tu código para confirmar',
		contentHtml: `<p>Para confirmar ${escapeHtml(what)}, escribí este código en Mi rincón:</p>
		${codeBlock(code)}
		<p>${escapeHtml(vence)}. Sirve una sola vez.<br>${LAST_CODE}</p>`,
		helpHtml:
			'Si no fuiste vos, ignorá este mail y no le pases el código a nadie: sin él no se puede hacer el cambio.',
		whyHtml: WHY_CODE
	});
	return { subject, html, text };
}

/**
 * Aviso de que te invitaron a gestionar un proyecto. Solo le llega a una cuenta verificada con ese
 * mail (src/lib/server/cuentas/perfiles.js, `sendInviteNotice`). Nombra al proyecto, nunca a quien
 * invitó, y lleva a Mi rincón → Perfiles, donde se acepta o se rechaza.
 *
 * @param {{ groupTitle: string, url: string, origin?: string }} input
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildProfileInviteEmail({ groupTitle, url, origin }) {
	const subject = 'Te invitaron a gestionar un perfil en Kinky Vibe';
	const text = [
		'Hola:',
		'',
		`Te invitaron a gestionar el perfil del proyecto «${groupTitle}» en Kinky Vibe.`,
		'',
		`Para aceptar o rechazar la invitación, entrá a Mi rincón → Perfiles: ${url}`,
		'',
		'Si no te interesa, ignorá este mail: la invitación vence sola.'
	].join('\n');
	const html = mailLayout({
		origin,
		label: 'Invitación',
		titleHtml: 'Te invitaron a gestionar un perfil',
		contentHtml: `<p>Hola:</p>
		<p>Te invitaron a gestionar el perfil del proyecto <strong>«${escapeHtml(groupTitle)}»</strong> en Kinky Vibe.</p>
		<p>Para aceptar o rechazar la invitación, entrá a <a href="${escapeHtml(url)}" style="${MAIL_STYLES.link}">Mi rincón → Perfiles</a>.</p>`,
		button: { href: url, label: 'Ver la invitación' },
		helpHtml: 'Si no te interesa, ignorá este mail: la invitación vence sola.',
		whyHtml: 'Te llega porque te invitaron a gestionar un perfil en kinkyvibe.ar.'
	});
	return { subject, html, text };
}

/**
 * La invitación de les admins a manejar un perfil (Comunidad › Perfiles, «Invitar a manejarlo» e
 * «Invitar en tanda»; src/lib/server/cuentas/invitarManejar.js). El asunto y el texto los aprobó
 * gorrite tal cual (Mesa, 29/11); no son plantilla editable, como el aviso de los proyectos. Le
 * llega a cualquier mail (tenga o no cuenta): con ese mail entra a Mi rincón y acepta ahí.
 *
 * @param {{ profileTitle: string, url: string, origin?: string }} input `url`: Mi rincón
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildManageInviteEmail({ profileTitle, url, origin }) {
	const subject = 'Tu perfil en Kinky Vibe: ¿lo querés manejar vos?';
	const middle =
		'Si querés, ahora lo podés editar y manejar vos: entrá con este mail y aceptá la invitación en';
	const end = 'El link vence en 30 días. Si no te interesa, ignorá este mail.';
	const text = [
		`Hola: en kinkyvibe.ar está el perfil de ${profileTitle} en Amigues. ${middle} Mi rincón. ${end}`,
		'',
		url
	].join('\n');
	const html = mailLayout({
		origin,
		label: 'Invitación',
		titleHtml: 'Tu perfil en Kinky Vibe',
		contentHtml: `<p>Hola: en kinkyvibe.ar está el perfil de <strong>${escapeHtml(profileTitle)}</strong> en Amigues. ${middle} <a href="${escapeHtml(url)}" style="${MAIL_STYLES.link}">Mi rincón</a>. ${end}</p>`,
		button: { href: url, label: 'Ir a Mi rincón' },
		whyHtml: 'Te llega porque te invitaron a manejar un perfil en kinkyvibe.ar.'
	});
	return { subject, html, text };
}
