/**
 * Las actions del panel de «Invitar a manejarlo» (cada fila de Comunidad › Perfiles) y de
 * «Invitar en tanda» (/admin/comunidad/perfiles/invitar). Las reglas están en
 * src/lib/server/cuentas/invitarManejar.js; acá solo el formulario, la pausa de los mails y
 * Actividad (sin mails: el perfil y cuántas).
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { getDB } from '$lib/server/db';
import { logAdminAction } from './audit.js';
import { MAILS_PAUSED_ADMIN_MESSAGE, logMailsPaused, mailsPaused } from '$lib/server/emergencia.js';
import { siteOrigin } from '$lib/server/tickets/index.js';
import { getSalesSettings } from '$lib/server/tickets/settings.js';
import { mailBatchSize } from '$lib/server/tickets/batchSize.js';
import { manageInviteSender } from '$lib/server/cuentas/perfilesWeb.js';
import { inviteToManage, sendBatchInvites } from '$lib/server/cuentas/invitarManejar.js';
import { argDateLong } from '$lib/utils/dates.js';

/**
 * Lo que ve le admin después de mandar una.
 *
 * @param {{ status: 'sent' | 'simulated', title: string, expiresAt: number }} r
 */
export function inviteResultMessage(r) {
	return r.status === 'sent'
		? `Listo: le mandamos la invitación para «${r.title}». Vence el ${argDateLong(r.expiresAt)}.`
		: `La invitación para «${r.title}» quedó, pero el mail no salió: esa dirección pidió no recibir mails de Kinky Vibe («No fui yo») o es un preview sin EMAIL_ALLOWLIST.`;
}

/**
 * `?/invitar`: «Invitar a manejarlo» de un perfil, al mail del formulario (el del perfil, o el que
 * escribió le admin). El mail sale ya.
 *
 * @type {import('@sveltejs/kit').Action}
 */
export async function inviteAction(event) {
	requireAdmin(event.locals, event.url);
	const db = getDB(event.platform);
	if (!db) return fail(503, { invite: { ok: false, message: 'Sin base de datos.' } });
	const form = await event.request.formData();
	const profileId = Number(form.get('perfil'));
	if (mailsPaused()) {
		logMailsPaused('«Invitar a manejarlo»');
		return fail(503, { invite: { ok: false, profileId, message: MAILS_PAUSED_ADMIN_MESSAGE } });
	}
	const r = await inviteToManage(db, {
		profileId,
		email: form.get('email'),
		send: manageInviteSender(event, db),
		origin: siteOrigin(event.url)
	});
	if (!r.ok) return fail(r.status, { invite: { ok: false, profileId, message: r.message } });
	await logAdminAction(db, event.locals, {
		action: 'profile.manage_invite',
		targetType: 'profile',
		targetId: profileId,
		// Sin el mail (el registro no lleva mails).
		summary: `Invitó a manejar «${r.title}»${r.status === 'sent' ? '' : ' (el mail no salió)'}`
	});
	return { invite: { ok: true, profileId, message: inviteResultMessage(r) } };
}

/**
 * Lo que ve le admin después de «Mandar» en «Invitar en tanda».
 *
 * @param {{ sent: number[], simulated: number[], failed: number, skipped: number, left: number }} r
 */
export function batchResultMessage(r) {
	/** @param {number} n @param {string} one @param {string} many */
	const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
	const parts = [`Listo: ${count(r.sent.length, 'invitación mandada', 'invitaciones mandadas')}.`];
	if (r.simulated.length) {
		parts.push(
			`${count(r.simulated.length, 'quedó', 'quedaron')} sin mail («No fui yo» o un preview sin EMAIL_ALLOWLIST).`
		);
	}
	if (r.failed) parts.push(`${count(r.failed, 'no salió', 'no salieron')}: probá de nuevo.`);
	if (r.left) parts.push(`${count(r.left, 'quedó', 'quedaron')} para el próximo «Mandar».`);
	if (r.skipped) {
		parts.push(
			`${count(r.skipped, 'ya no estaba', 'ya no estaban')} para invitar (alguien lo maneja, ya tiene invitación o el mail no es válido).`
		);
	}
	return parts.join(' ');
}

/**
 * `?/mandar` de «Invitar en tanda»: los perfiles marcados, cada uno a su mail, ya (hasta el «de a
 * cuántos» de los mails por toque).
 *
 * @type {import('@sveltejs/kit').Action}
 */
export async function batchInviteAction(event) {
	requireAdmin(event.locals, event.url);
	const db = getDB(event.platform);
	if (!db) return fail(503, { batch: { ok: false, message: 'Sin base de datos.' } });
	const form = await event.request.formData();
	const ids = form.getAll('perfil');
	if (!ids.length) {
		return fail(400, { batch: { ok: false, message: 'No marcaste ningún perfil.' } });
	}
	if (mailsPaused()) {
		logMailsPaused('«Invitar en tanda»');
		return fail(503, { batch: { ok: false, message: MAILS_PAUSED_ADMIN_MESSAGE } });
	}
	const limit = mailBatchSize((await getSalesSettings(db)).mail_batch_size);
	const r = await sendBatchInvites(db, {
		ids,
		send: manageInviteSender(event, db),
		origin: siteOrigin(event.url),
		limit
	});
	const invited = r.sent.length + r.simulated.length;
	if (invited) {
		await logAdminAction(db, event.locals, {
			action: 'profile.manage_invite_batch',
			targetType: 'profile',
			// Sin mails: cuántas y los ids de los perfiles.
			summary: `Invitó a manejar ${invited === 1 ? '1 perfil' : `${invited} perfiles`} (en tanda)`,
			detail: { profiles: [...r.sent, ...r.simulated], withoutMail: r.simulated.length }
		});
	}
	return { batch: { ok: r.failed === 0, message: batchResultMessage(r) } };
}
