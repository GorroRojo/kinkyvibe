/**
 * Comunidad › Formularios › un formulario (docs/formularios.md): el editor (nombre, dirección,
 * quién responde, privacidad, quién ve las respuestas y las preguntas con el editor compartido),
 * abrirlo o cerrarlo y, en uno «quienes tenían entrada», mandar el link (la primera tanda sale en el
 * mismo pedido: gorrite, 28/11), su mail y los links por entrada (para copiar y pasar a mano, o
 * «Mandar ahora» el de una compra que todavía no lo tiene) y «Usar como la encuesta del evento»
 * (surveyReplacement.js). Lo mismo para la
 * encuesta de un evento y para las plantillas. Borrar (suave): vuelve desde Actividad. Solo admins
 * y con el interruptor `formularios`.
 */
import { fail, redirect } from '@sveltejs/kit';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { logDBError } from '$lib/server/db';
import {
	checkFormSave,
	formOr404,
	requireFormsAdmin,
	ticketedEventChoices
} from '$lib/server/formularios/admin.js';
import { delayText, getFormDefaults } from '$lib/server/formularios/defaults.js';
import { mailTexts } from '$lib/server/formularios/email.js';
import { mailAction, mailPreview } from '$lib/server/formularios/mailAdmin.js';
import { seriesNamesByEvent } from '$lib/server/formularios/serie.js';
import { inviteSigner, inviteUrl } from '$lib/server/formularios/invite.js';
import { siteOrigin } from '$lib/server/tickets/index.js';
import { isValidOrderId } from '$lib/server/tickets/orders.js';
import {
	MAILS_PAUSED_ADMIN_MESSAGE,
	PAUSED_REQUESTED_MESSAGE,
	logMailsPaused,
	mailsPaused
} from '$lib/server/emergencia.js';
import {
	formSendMessage,
	registerCopiedLink,
	sendFormNow,
	sendFormToOrder,
	surveyDueAt
} from '$lib/server/formularios/send.js';
import {
	canReplaceSurvey,
	clearSurveyReplacement,
	setSurveyReplacement,
	surveyReplacementState
} from '$lib/server/formularios/surveyReplacement.js';
import { getEventTickets } from '$lib/server/tickets/events.js';
import {
	cancelScheduledSend,
	deleteForm,
	getForm,
	requestFormSend,
	responseCount,
	saveForm,
	sendStats,
	setFormOpen,
	surveyOverlap,
	ticketLinkRows
} from '$lib/server/formularios/store.js';
import { PRIVACY_LABELS, formPath } from '$lib/utils/formularios.js';
import { orderReference } from '$lib/utils/tickets.js';
import { argDateLog } from '$lib/utils/dates.js';
import { parseLocalDate } from '$lib/server/tickets/discounts.js';

/**
 * Los links por entrada (los que ya salieron y los de las compras que todavía no tienen el mail),
 * armados con el origen de la página.
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {import('$lib/server/formularios/store.js').Form} form
 * @param {string} origin
 */
async function ticketLinks(db, form, origin) {
	const rows = await ticketLinkRows(db, form.id, { eventSlug: form.eventSlug });
	if (!rows.length) return [];
	const sign = await inviteSigner(db);
	return Promise.all(
		rows.map(async (r) => ({
			key: `${r.orderId}.${r.ticket}`,
			orderId: r.orderId,
			order: orderReference(r.orderId),
			state: r.state,
			ticket: r.ticket,
			holderName: r.holderName,
			used: r.used,
			url: inviteUrl(origin, form, await sign(form.id, r.orderId, r.ticket, r.version))
		}))
	);
}

/**
 * Cuándo toca la encuesta del evento de este formulario (ms), o `null`.
 *
 * @param {import('$lib/server/formularios/store.js').Form} form
 * @param {import('$lib/server/formularios/defaults.js').FormDefaults} defaults
 */
async function surveyDue(form, defaults) {
	const config = form.eventSlug ? await getEventTickets(form.eventSlug) : null;
	return config ? surveyDueAt(config, defaults) : null;
}

/** @type {import('./$types').PageServerLoad} */
export async function load(event) {
	const { db } = await requireFormsAdmin(event);
	event.setHeaders({ 'cache-control': 'private, no-store' });
	const form = await formOr404(db, event.params.id);
	const invites = form.access === 'ticket' && form.kind !== 'template';
	const [responses, events, stats, defaults, links] = await Promise.all([
		responseCount(db, form.id),
		ticketedEventChoices(),
		invites ? sendStats(db, form.id) : null,
		getFormDefaults(db),
		invites ? ticketLinks(db, form, event.url.origin) : null
	]);
	// El mail con el link personal: en la encuesta y en los «quienes tenían entrada».
	const mails = form.kind === 'survey' || (form.kind === 'form' && form.access === 'ticket');
	// A quienes tienen entrada les llegarían dos mails: este y la encuesta del evento.
	const overlap =
		form.kind === 'form' && form.access === 'ticket' && form.eventSlug
			? await surveyOverlap(db, form.eventSlug, defaults).catch(() => null)
			: null;
	const eventTitle = events.find((e) => e.slug === form.eventSlug)?.title ?? form.eventSlug ?? '';
	// «Avisar de la próxima edición»: las series de cada evento que se puede elegir (las
	// plantillas, no).
	const seriesByEvent =
		form.kind === 'template'
			? null
			: await seriesNamesByEvent([
					...events.map((e) => e.slug),
					...(form.eventSlug ? [form.eventSlug] : [])
				]);
	const asSurvey = canReplaceSurvey(form)
		? await surveyReplacementState(db, form, { due: await surveyDue(form, defaults) })
		: null;
	return {
		form,
		asSurvey,
		seriesByEvent,
		path: form.kind === 'template' ? null : formPath(form),
		responses,
		events,
		stats,
		ticketLinks: links,
		surveyOverlap: overlap?.surveyOn
			? `/admin/eventos/${encodeURIComponent(String(form.eventSlug))}/encuesta`
			: null,
		delayText: delayText(defaults.surveyDelayDays, defaults.surveyTime),
		mail: mails
			? {
					preview: mailPreview(
						{ ...form, questions: form.questions.length },
						{ eventTitle, origin: siteOrigin(event.url), defaults }
					),
					fallback: mailTexts({ kind: form.kind }, defaults)
				}
			: null
	};
}

/**
 * @param {import('./$types').RequestEvent} event
 * @param {boolean} save
 */
async function mailFor(event, save) {
	const { admin, db } = await requireFormsAdmin(event);
	const form = await formOr404(db, event.params.id);
	if (form.kind === 'template' || (form.kind === 'form' && form.access !== 'ticket'))
		return fail(400, { mail: { ok: false, message: 'Este formulario no se manda por mail.' } });
	const [events, defaults] = await Promise.all([ticketedEventChoices(), getFormDefaults(db)]);
	const eventTitle = events.find((e) => e.slug === form.eventSlug)?.title ?? form.eventSlug ?? '';
	return mailAction(form, event, { admin, db, eventTitle, defaults, save });
}

/** Hasta cuándo se puede programar un envío: 60 días. */
const SCHEDULE_MAX_MS = 60 * 24 * 60 * 60 * 1000;

/** @type {import('./$types').Actions} */
export const actions = {
	previewMail: (event) => mailFor(event, false),
	saveMail: (event) => mailFor(event, true),
	delete: async (event) => {
		const { admin, db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		if (form.kind === 'template')
			return fail(400, { remove: { ok: false, message: 'Las plantillas no se borran.' } });
		await deleteForm(db, form, { by: admin.login });
		await logAdminAction(db, event.locals, {
			action: 'form.delete',
			targetType: form.kind === 'survey' ? 'event' : 'form',
			targetId: form.kind === 'survey' ? String(form.eventSlug) : String(form.id),
			summary:
				form.kind === 'survey'
					? `Borró la encuesta de ${form.eventSlug} (se recupera desde Actividad)`
					: `Borró el formulario «${form.title}» (se recupera desde Actividad)`,
			detail: { id: form.id }
		});
		redirect(303, '/admin/comunidad/formularios?borrado=1');
	},
	save: async (event) => {
		const { admin, db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		const data = await event.request.formData();
		const raw = {
			title: String(data.get('title') ?? '').slice(0, 500),
			intro: String(data.get('intro') ?? '').slice(0, 5000),
			slug: String(data.get('slug') ?? '').slice(0, 200),
			access: data.get('access'),
			privacy: data.get('privacy'),
			audience: data.get('audience'),
			eventSlug: String(data.get('eventSlug') ?? '').slice(0, 200),
			seriesAsk: data.get('seriesAsk') === 'on'
		};
		const checked = await checkFormSave(
			form,
			raw,
			String(data.get('questions') ?? '[]').slice(0, 300_000)
		);
		if (!checked.ok) {
			return fail(400, {
				save: {
					ok: false,
					message: checked.message,
					errors: checked.errors,
					questionErrors: checked.questionErrors
				}
			});
		}
		const s = checked.settings;
		let result;
		try {
			result = await saveForm(
				db,
				form.id,
				{ ...s, questions: checked.questions },
				{ by: admin.login }
			);
		} catch (e) {
			logDBError('guardar formulario', e);
			return fail(500, { save: { ok: false, message: 'No se pudo guardar. Probá de nuevo.' } });
		}
		if (result === 'slug') {
			return fail(400, {
				save: {
					ok: false,
					message: 'Revisá lo marcado.',
					errors: { slug: 'Esa dirección ya la usa otro formulario: elegí otra.' }
				}
			});
		}
		if (result === 'missing')
			return fail(404, { save: { ok: false, message: 'Ese formulario ya no existe.' } });
		const privacyChanged = form.privacy !== s.privacy;
		await logAdminAction(db, event.locals, {
			action: 'form.save',
			targetType: 'form',
			targetId: String(form.id),
			summary: `Guardó el formulario «${s.title}»${privacyChanged ? ` (privacidad: ${PRIVACY_LABELS[form.privacy]} → ${PRIVACY_LABELS[s.privacy]})` : ''}`,
			detail: {
				slug: s.slug,
				access: s.access,
				privacy: s.privacy,
				audience: s.audience,
				eventSlug: s.eventSlug,
				questions: checked.questions.length
			}
		});
		return { save: { ok: true, message: 'Guardado.' } };
	},
	setOpen: async (event) => {
		const { admin, db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		const open = (await event.request.formData()).get('open') === 'on';
		if (form.kind === 'template')
			return fail(400, { open: { ok: false, message: 'Las plantillas no se abren.' } });
		if (open && !form.questions.length) {
			return fail(400, {
				open: { ok: false, message: 'Agregá al menos una pregunta (y guardá) antes de abrirlo.' }
			});
		}
		await setFormOpen(db, form.id, open, { by: admin.login });
		await logAdminAction(db, event.locals, {
			action: open ? 'form.open' : 'form.close',
			targetType: 'form',
			targetId: String(form.id),
			summary:
				form.kind === 'survey'
					? `${open ? 'Prendió' : 'Apagó'} la encuesta de ${form.eventSlug}`
					: `${open ? 'Abrió' : 'Cerró'} el formulario «${form.title}»`
		});
		return { open: { ok: true } };
	},
	send: async (event) => {
		const { admin, db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		if (form.kind !== 'form' || form.access !== 'ticket' || !form.eventSlug) {
			return fail(400, { send: { ok: false, message: 'Este formulario no se manda por mail.' } });
		}
		if (!form.questions.length) {
			return fail(400, { send: { ok: false, message: 'Agregá al menos una pregunta y guardá.' } });
		}
		await requestFormSend(db, form.id, { by: admin.login });
		const what = `«${form.title}» a quienes tienen entrada para ${form.eventSlug}`;
		// Pausa de emergencia (MAILS_PAUSED): queda pedido y lo manda el cron cuando se saque.
		if (mailsPaused()) {
			logMailsPaused('«Mandar el link a quienes tienen entrada»');
			await logAdminAction(db, event.locals, {
				action: 'form.send',
				targetType: 'form',
				targetId: String(form.id),
				summary: `Pidió mandar ${what} (mails en pausa)`
			});
			return fail(503, { send: { ok: false, message: PAUSED_REQUESTED_MESSAGE } });
		}
		// Lo que sale por un botón sale ya (gorrite, 28/11): la primera tanda, acá; el resto, el cron.
		const requested = (await getForm(db, form.id)) ?? form;
		const r = await sendFormNow({
			db,
			platform: event.platform,
			origin: siteOrigin(event.url),
			fetch: event.fetch,
			form: requested,
			eventTitle: await eventTitleOf(form)
		});
		await logAdminAction(db, event.locals, {
			action: 'form.send',
			targetType: 'form',
			targetId: String(form.id),
			summary: r
				? `Mandó ${what} a ${who(r.sent)}${r.remaining ? ` (faltan ${r.remaining}: siguen con el cron)` : ''}`
				: `Pidió mandar ${what}`,
			...(r ? { detail: { sent: r.sent, failed: r.failed, remaining: r.remaining } } : {})
		});
		if (!r) {
			return {
				send: {
					ok: true,
					message: 'Listo: sale en tandas en los próximos minutos (cada persona lo recibe una vez).'
				}
			};
		}
		const message = formSendMessage(r);
		return r.failed || r.stopped
			? fail(502, { send: { ok: false, message } })
			: { send: { ok: true, message } };
	},
	// «Usar como la encuesta del evento»: la reemplaza y sale solo a la hora de la encuesta.
	useAsSurvey: async (event) => {
		const { admin, db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		const r = await setSurveyReplacement(db, form, { by: admin.login });
		if (r !== 'ok')
			return fail(r === 'taken' || r === 'sent' ? 409 : 400, {
				asSurvey: { ok: false, message: AS_SURVEY_TEXT[r] }
			});
		await logAdminAction(db, event.locals, {
			action: 'form.as_survey',
			targetType: 'form',
			targetId: String(form.id),
			summary: `Usó «${form.title}» como la encuesta de ${form.eventSlug}`
		});
		return { asSurvey: { ok: true } };
	},
	stopAsSurvey: async (event) => {
		const { admin, db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		const due = await surveyDue(form, await getFormDefaults(db));
		const r = await clearSurveyReplacement(db, form, { due });
		if (r !== 'ok') return fail(409, { asSurvey: { ok: false, message: AS_SURVEY_TEXT[r] } });
		await logAdminAction(db, event.locals, {
			action: 'form.as_survey_undo',
			targetType: 'form',
			targetId: String(form.id),
			summary: `Dejó de usar «${form.title}» como la encuesta de ${form.eventSlug} (vuelve la de siempre)`,
			detail: { by: admin.login }
		});
		return { asSurvey: { ok: true } };
	},
	// «Programar»: el mismo envío, para un día y una hora (Buenos Aires). Lo manda el cron en su
	// vuelta de esa hora (cada 15 minutos). Gancho Fácil, 29/11: para no tener que estar despierte.
	schedule: async (event) => {
		const { admin, db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		if (form.kind !== 'form' || form.access !== 'ticket' || !form.eventSlug) {
			return fail(400, {
				schedule: { ok: false, message: 'Este formulario no se manda por mail.' }
			});
		}
		if (!form.questions.length) {
			return fail(400, {
				schedule: { ok: false, message: 'Agregá al menos una pregunta y guardá.' }
			});
		}
		const now = Date.now();
		const at = parseLocalDate((await event.request.formData()).get('at'));
		if (!at || !Number.isFinite(at)) {
			return fail(400, { schedule: { ok: false, message: 'Elegí el día y la hora.' } });
		}
		if (at <= now + 60_000) {
			return fail(400, {
				schedule: { ok: false, message: 'Elegí un momento que todavía no pasó (o mandalo ya).' }
			});
		}
		if (at > now + SCHEDULE_MAX_MS) {
			return fail(400, {
				schedule: { ok: false, message: 'Se puede programar hasta 60 días para adelante.' }
			});
		}
		await requestFormSend(db, form.id, { by: admin.login, now, at });
		const when = argDateLog(at);
		await logAdminAction(db, event.locals, {
			action: 'form.schedule',
			targetType: 'form',
			targetId: String(form.id),
			summary: `Programó «${form.title}» para quienes tienen entrada para ${form.eventSlug}: ${when}`
		});
		return {
			schedule: {
				ok: true,
				message: `Programado: sale el ${when} (hora de Buenos Aires), en los 15 minutos siguientes.`
			}
		};
	},
	unschedule: async (event) => {
		const { admin, db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		const done = await cancelScheduledSend(db, form.id, { by: admin.login });
		if (!done) {
			return fail(409, {
				schedule: { ok: false, message: 'No había un envío programado (o ya salió).' }
			});
		}
		await logAdminAction(db, event.locals, {
			action: 'form.unschedule',
			targetType: 'form',
			targetId: String(form.id),
			summary: `Canceló el envío programado de «${form.title}»`
		});
		return { schedule: { ok: true, message: 'Cancelado: no sale nada hasta que lo mandes.' } };
	},
	// «Mandar ahora» de una compra en «Links por entrada»: su mail, ya, con la misma reserva que el
	// cron (no sale dos veces).
	sendOrder: async (event) => {
		const { admin, db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		const orderId = String((await event.request.formData()).get('order') ?? '').slice(0, 100);
		const bad = linkActionError(form, orderId);
		if (bad) return fail(400, { sendOrder: { ok: false, order: orderId, message: bad } });
		if (!form.open) {
			return fail(400, {
				sendOrder: {
					ok: false,
					order: orderId,
					message: 'Abrí el formulario primero: cerrado, el link no sirve.'
				}
			});
		}
		if (mailsPaused()) {
			logMailsPaused('«Mandar ahora» de un formulario');
			return fail(503, {
				sendOrder: { ok: false, order: orderId, message: MAILS_PAUSED_ADMIN_MESSAGE }
			});
		}
		const r = await sendFormToOrder({
			db,
			platform: event.platform,
			origin: siteOrigin(event.url),
			fetch: event.fetch,
			form,
			eventTitle: await eventTitleOf(form),
			orderId
		});
		if (r === 'sent' || r === 'failed') {
			await logAdminAction(db, event.locals, {
				action: 'form.send_order',
				targetType: 'form',
				targetId: String(form.id),
				summary: `${r === 'sent' ? 'Mandó' : 'Intentó mandar'} el link de «${form.title}» a la compra ${orderReference(orderId)}`,
				detail: { order: orderId, result: r, by: admin.login }
			});
		}
		const message = SEND_ORDER_TEXT[r ?? 'invalid'];
		return r === 'sent'
			? { sendOrder: { ok: true, order: orderId, message } }
			: fail(r === 'invalid' ? 400 : r === 'already' ? 409 : 502, {
					sendOrder: { ok: false, order: orderId, message }
				});
	},
	// «Copiar link» de una compra que todavía no tiene el mail: el link sirve desde ya (el mail
	// sigue pendiente). Lo copia el navegador; acá solo se anota.
	copyLink: async (event) => {
		const { db } = await requireFormsAdmin(event);
		const form = await formOr404(db, event.params.id);
		const orderId = String((await event.request.formData()).get('order') ?? '').slice(0, 100);
		const bad = linkActionError(form, orderId);
		if (bad) return fail(400, { copyLink: { ok: false, order: orderId, message: bad } });
		if (!(await registerCopiedLink(db, form, orderId))) {
			return fail(400, {
				copyLink: { ok: false, order: orderId, message: SEND_ORDER_TEXT.invalid }
			});
		}
		await logAdminAction(db, event.locals, {
			action: 'form.link_copy',
			targetType: 'form',
			targetId: String(form.id),
			summary: `Copió el link de «${form.title}» de la compra ${orderReference(orderId)} (antes del mail)`,
			detail: { order: orderId }
		});
		return { copyLink: { ok: true, order: orderId } };
	}
};

/** @param {number} n */
const who = (n) => (n === 1 ? '1 persona' : `${n} personas`);

/** @param {import('$lib/server/formularios/store.js').Form} form */
async function eventTitleOf(form) {
	const events = await ticketedEventChoices();
	return events.find((e) => e.slug === form.eventSlug)?.title ?? form.eventSlug ?? '';
}

/**
 * Por qué no se puede «Mandar ahora» ni «Copiar link» de esta compra (o `null`).
 *
 * @param {import('$lib/server/formularios/store.js').Form} form
 * @param {string} orderId
 */
function linkActionError(form, orderId) {
	if (form.kind === 'template' || form.access !== 'ticket' || !form.eventSlug)
		return 'Este formulario no se manda por mail.';
	if (!form.questions.length) return 'Agregá al menos una pregunta y guardá.';
	if (!isValidOrderId(orderId)) return 'Recargá la página y probá de nuevo.';
	return null;
}

/** Por qué no se pudo «Usar como la encuesta del evento» o deshacerlo. */
const AS_SURVEY_TEXT = {
	invalid: 'Solo un formulario «quienes tenían entrada» de un evento.',
	empty: 'Agregá al menos una pregunta y guardá.',
	taken: 'Otro formulario ya es la encuesta de este evento.',
	sent: 'La encuesta de este evento ya salió.',
	missing: 'Este formulario no es la encuesta del evento.',
	locked: 'Ya salió como la encuesta: no se puede deshacer.'
};

/** Lo que ve le admin después de «Mandar ahora». */
const SEND_ORDER_TEXT = {
	sent: 'Listo: le mandamos el mail.',
	already: 'Esa compra ya tenía su mail: no se mandó de nuevo.',
	invalid: 'Esa compra no es una confirmada de este evento.',
	failed: 'No se pudo mandar. Probá de nuevo en un rato.',
	stopped: 'Resend pidió esperar: probá de nuevo en unos minutos.'
};
