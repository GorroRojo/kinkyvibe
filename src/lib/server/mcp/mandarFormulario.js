/**
 * `mandar_formulario` y `cancelar_envio_formulario`: la segunda excepción de mails del conector de
 * Claude (Gancho Fácil, 29/11, con el sí de gorrite en la Mesa; docs/conector-claude.md, «Mandar un
 * formulario»). Mandar ya, programar o cancelar el envío del link de un formulario «quienes tenían
 * entrada», como los botones de su página en el panel. Nada más: ni la encuesta de un evento, ni
 * otros mails, ni a una compra suelta.
 *
 * - Va en los dos pasos de siempre (./edicion.js): `vista_previa` no manda nada y muestra el
 *   formulario, el evento, a cuántas compras les llegaría ahora (o el día y la hora del envío
 *   programado, en Buenos Aires), a cuántas ya les llegó (cada compra lo recibe una vez:
 *   `form_sends`), si se abre, y el aviso de los dos mails si el evento tiene la encuesta prendida.
 * - `aplicar` corre las acciones del panel (`send`, `schedule`, `unschedule` de
 *   src/routes/(authed)/admin/comunidad/formularios/[id]/+page.server.js): las mismas reglas,
 *   `requestFormSend`, `sendFormNow` (la primera tanda sale en el mismo pedido: lo pidió una
 *   persona), `cancelScheduledSend`, la pausa de emergencia y su fila de Actividad a nombre de le
 *   admin. Después, cuántos salieron: solo cantidades, nunca a quién.
 * - La versión es la del formulario (`updated_at`): pedir, programar o cancelar la cambian, así que
 *   un `aplicar` repetido no vuelve a mandar (y las reservas de `form_sends` no dejan que una
 *   compra lo reciba dos veces).
 */
import { ticketedEventChoices } from '$lib/server/formularios/admin.js';
import { pendingFormCount } from '$lib/server/formularios/send.js';
import {
	FORM_SCHEDULE_MAX_MS,
	SURVEY_OVERLAP_WARNING,
	getForm,
	sendStats
} from '$lib/server/formularios/store.js';
import { parseLocalDate } from '$lib/server/tickets/discounts.js';
import { mailsPaused } from '$lib/server/emergencia.js';
import { argDeadline } from '$lib/utils/dates.js';
import { oneLine } from '$lib/utils/formularios.js';
import { FORM_TYPE, findForm, overlapsSurvey, requireForms } from './formularios.js';
import { failMessage, isFail, runPanelAction } from './objetos.js';
import { ToolInputError } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */
/** @typedef {import('$lib/server/formularios/store.js').Form} Form */

/** Mandar ya (sin `cuando`) o programar (con `cuando`). */
export const FORM_SEND_OPERATION = 'mandar_formulario';
/** Cancelar un envío programado. */
export const FORM_UNSCHEDULE_OPERATION = 'cancelar_envio_formulario';
/** Las dos. */
export const FORM_SEND_OPERATIONS = Object.freeze([FORM_SEND_OPERATION, FORM_UNSCHEDULE_OPERATION]);

/** Lo que dice cada una en las descripciones de `vista_previa` y `aplicar`. */
export const FORM_SEND_TEXT = /** @type {Record<string, string>} */ ({
	[FORM_SEND_OPERATION]:
		'mandar el link de un formulario «quienes tenían entrada» a las compras confirmadas de su evento, como «Mandar el link a quienes tienen entrada» del panel (`objeto`: el formulario); sin `cuando` sale ya, con `cuando` («AAAA-MM-DDTHH:MM», hora de Buenos Aires, hasta 60 días) queda programado. Cada compra lo recibe una vez',
	[FORM_UNSCHEDULE_OPERATION]:
		'cancelar el envío programado del link de un formulario (`objeto`), mientras no llegó la hora'
});

/** El `motivo` de `aplicar` cuando el panel no lo hizo. */
export const PANEL_REFUSED = 'el panel no lo hizo';

/** @param {number} n */
const people = (n) => (n === 1 ? '1 compra' : `${n} compras`);

/**
 * @typedef {{
 *   action: 'send' | 'schedule' | 'unschedule',
 *   form: Form,
 *   eventTitle: string,
 *   at: number | null,
 *   atText: string,
 *   what: string,
 *   preview: Record<string, unknown>
 * }} FormSendPlan
 */

/**
 * `cuando` → ms (hora de Buenos Aires), con las reglas de «Programar» del panel.
 * @param {unknown} raw
 * @param {number} now
 */
function readWhen(raw, now) {
	if (raw === undefined || raw === null || raw === '') return { at: null, text: '' };
	const text = oneLine(raw).slice(0, 40);
	const at = parseLocalDate(text);
	if (!at || !Number.isFinite(at))
		throw new ToolInputError(
			'`cuando` va como «AAAA-MM-DDTHH:MM», hora de Buenos Aires (por ejemplo «2026-12-05T20:00»). Sin `cuando`, sale ya.'
		);
	if (at <= now + 60_000)
		throw new ToolInputError('Elegí un momento que todavía no pasó (o mandalo ya: sin `cuando`).');
	if (at > now + FORM_SCHEDULE_MAX_MS)
		throw new ToolInputError('Se puede programar hasta 60 días para adelante.');
	return { at, text };
}

/** El título del evento de un formulario, como lo muestra el panel. @param {Form} form */
async function eventTitleOf(form) {
	const events = await ticketedEventChoices().catch(() => []);
	return events.find((e) => e.slug === form.eventSlug)?.title ?? form.eventSlug ?? '';
}

/**
 * Lo que harían `mandar_formulario` o `cancelar_envio_formulario`, sin mandar nada: el plan para
 * ./edicion.js y, en `formSend`, lo propio de esta operación.
 *
 * @param {ToolContext} ctx
 * @param {string} operation
 * @param {Record<string, unknown>} args
 */
export async function planFormSend(ctx, operation, args) {
	await requireForms(ctx);
	const query = typeof args.objeto === 'string' ? args.objeto : '';
	if (!query.trim())
		throw new ToolInputError('Falta `objeto`: el formulario (su dirección o su nombre).');
	const form = await findForm(ctx, query);
	const panel = `/admin/comunidad/formularios/${form.id}`;
	const now = ctx.now;
	const scheduled = form.sendAt != null && form.sendAt > now ? form.sendAt : null;
	const common = {
		operation,
		tipo: FORM_TYPE,
		target: `${FORM_TYPE}:${form.id}`,
		targetTitle: form.title,
		targetLog: { targetType: 'form', targetId: String(form.id) },
		// La fecha del último guardado: pedir, programar o cancelar la cambian.
		base: String(form.updatedAt),
		links: { panel },
		/** @returns {Promise<import('./edicion.js').ApplyResult>} */
		apply: async () => ({
			ok: false,
			stale: false,
			message: 'Esta operación se aplica con `applyFormSend`.'
		})
	};

	if (operation === FORM_UNSCHEDULE_OPERATION) {
		if (args.cuando !== undefined)
			throw new ToolInputError('`cancelar_envio_formulario` no lleva `cuando`.');
		if (!scheduled)
			throw new ToolInputError(
				`«${form.title}» no tiene un envío programado (o ya salió): no hay nada para cancelar.`
			);
		const atText = argDeadline(scheduled);
		const eventTitle = await eventTitleOf(form);
		/** @type {FormSendPlan} */
		const formSend = {
			action: 'unschedule',
			form,
			eventTitle,
			at: scheduled,
			atText,
			what: `cancelar el envío programado del formulario «${form.title}»`,
			preview: {
				formulario: { slug: form.slug, titulo: form.title },
				evento: form.eventSlug ? { slug: form.eventSlug, titulo: eventTitle } : null,
				accion: 'cancelar el envío programado',
				programado_para: new Date(scheduled).toISOString(),
				programado_para_texto: `${atText} (hora de Buenos Aires)`
			}
		};
		return {
			...common,
			head: `Cancelar el envío programado del formulario «${form.title}»:`,
			inputs: { formulario: form.id },
			changes: [
				{
					campo: 'Envío programado',
					antes: `${atText} (hora de Buenos Aires)`,
					despues: 'cancelado: no sale nada hasta que lo mandes'
				}
			],
			warnings: [],
			formSend
		};
	}

	// mandar_formulario: las reglas de «Mandar el link» y «Programar» del panel.
	if (form.kind !== 'form' || form.access !== 'ticket' || !form.eventSlug)
		throw new ToolInputError(
			form.kind === 'survey'
				? 'La encuesta de un evento sale sola (a la hora de «Cómo salen por defecto»): no se manda desde acá.'
				: 'Este formulario no se manda por mail: solo uno de «quienes tenían entrada» con su evento (`quien_responde: entrada` y `evento`).'
		);
	if (!form.questions.length)
		throw new ToolInputError(
			'El formulario no tiene preguntas: agregá al menos una (con `editar_objeto`) antes de mandarlo.'
		);
	const when = readWhen(args.cuando, now);
	const eventTitle = await eventTitleOf(form);
	const [stats, reach] = await Promise.all([
		sendStats(ctx.db, form.id),
		// A quiénes les llegaría si saliera ahora (programado: las compras de hasta esa hora, así que
		// pueden ser más).
		pendingFormCount(ctx.db, form, { due: now, now })
	]);
	if (when.at === null && !reach)
		throw new ToolInputError(
			`No hay a quién mandarle ahora: ${stats.sent ? `las compras confirmadas de «${eventTitle}» ya lo tienen` : `«${eventTitle}» todavía no tiene compras confirmadas`}${stats.pending ? ` (a ${people(stats.pending)} les está saliendo ahora)` : ''}. Para las que lleguen, programalo con \`cuando\` o mandalo más adelante.`
		);

	const changes = [];
	/** @type {string[]} */
	const warnings = [];
	const atText = when.at === null ? '' : argDeadline(when.at);
	if (when.at === null) {
		changes.push({
			campo: 'Mandar el link',
			antes: '',
			despues: `ya, a ${people(reach)} con entrada para «${eventTitle}» (un mail por compra, a quien compró, con su link personal)`
		});
	} else {
		changes.push({
			campo: 'Programar el link',
			antes: scheduled ? `programado para el ${argDeadline(scheduled)}` : '',
			despues: `el ${atText} (hora de Buenos Aires), a las compras confirmadas de «${eventTitle}» hechas hasta esa hora que todavía no lo tengan (hoy serían ${people(reach)})`
		});
	}
	if (stats.sent)
		changes.push({
			campo: 'Ya lo tienen',
			antes: '',
			despues: `${people(stats.sent)}: no se les manda de nuevo`
		});
	if (!form.open)
		changes.push({
			campo: 'Recibe respuestas',
			antes: 'no (cerrado)',
			despues: `sí: ${when.at === null ? 'mandarlo' : 'programarlo'} lo abre ya, como en el panel`
		});
	if (scheduled && when.at === null)
		changes.push({
			campo: 'Envío programado',
			antes: `${argDeadline(scheduled)} (hora de Buenos Aires)`,
			despues: 'se reemplaza: sale ya'
		});
	if (when.at === null)
		warnings.push(
			'Sale ahora, apenas se aplique: la primera tanda en el mismo pedido y lo que quede, solo, en las próximas vueltas (cada 15 minutos). Las compras que lleguen después no lo reciben.'
		);
	if (form.sendAt != null && !scheduled)
		warnings.push(
			`Ya se pidió mandarlo el ${argDeadline(form.sendAt)}: ahora les llega solo a las compras que todavía no lo tienen.`
		);
	if (stats.failed)
		warnings.push(
			`A ${people(stats.failed)} no le salió (agotó los intentos): esto no lo reintenta. Se reintenta desde el panel.`
		);
	if (await overlapsSurvey(ctx, form)) warnings.push(SURVEY_OVERLAP_WARNING);
	if (mailsPaused())
		warnings.push(
			'Los mails en tanda están en pausa (emergencia): queda pedido y no sale nada hasta que se saque la pausa.'
		);

	/** @type {FormSendPlan} */
	const formSend = {
		action: when.at === null ? 'send' : 'schedule',
		form,
		eventTitle,
		at: when.at,
		atText,
		what:
			when.at === null
				? `mandar el link del formulario «${form.title}» a quienes tienen entrada para «${eventTitle}»`
				: `programar el link del formulario «${form.title}» para el ${atText}`,
		preview: {
			formulario: { slug: form.slug, titulo: form.title },
			evento: { slug: form.eventSlug, titulo: eventTitle },
			accion: when.at === null ? 'mandar ya' : 'programar',
			le_llegaria_ahora: reach,
			ya_lo_tienen: stats.sent,
			fallaron: stats.failed,
			saliendo: stats.pending,
			abierto: form.open,
			...(when.at !== null
				? {
						programado_para: new Date(when.at).toISOString(),
						programado_para_texto: `${atText} (hora de Buenos Aires)`
					}
				: {}),
			...(scheduled ? { ya_programado_para: new Date(scheduled).toISOString() } : {})
		}
	};
	return {
		...common,
		head:
			when.at === null
				? `Mandar ya el link del formulario «${form.title}» a quienes tienen entrada para «${eventTitle}»:`
				: `Programar el link del formulario «${form.title}» para quienes tienen entrada para «${eventTitle}»:`,
		inputs: { formulario: form.id, cuando: when.at },
		changes,
		warnings,
		formSend
	};
}

/**
 * @typedef {(why: string, message: string, extra?: Record<string, unknown>) => ToolOutput} Refuse
 */

/**
 * `aplicar`, con la huella y la versión ya controladas: la acción del panel (`send`, `schedule` o
 * `unschedule`) y, después, cuántos salieron.
 *
 * @param {ToolContext} ctx
 * @param {import('./edicion.js').Plan & { formSend: FormSendPlan }} p
 * @param {{ confirmedBy: string | null, request: string | null, who: string, refused: Refuse,
 *   summary: string }} input
 * @returns {Promise<ToolOutput>}
 */
export async function applyFormSend(ctx, p, { confirmedBy, request, who, refused, summary }) {
	const f = p.formSend;
	const id = f.form.id;
	const { actions } =
		await import('../../../routes/(authed)/admin/comunidad/formularios/[id]/+page.server.js');
	const body = new FormData();
	if (f.action === 'schedule' && f.at !== null) body.set('at', localInput(f.at));
	const key = f.action === 'send' ? 'send' : 'schedule';
	const r = /** @type {any} */ (
		await runPanelAction(ctx, actions[f.action], {
			path: `/admin/comunidad/formularios/${id}?/${f.action}`,
			params: { id: String(id) },
			form: body
		})
	);
	const panelMessage = String((isFail(r) ? r.data?.[key]?.message : r?.[key]?.message) ?? '');
	// Mandar: con la pausa (503) o si Resend falló o pidió esperar (502), igual quedó pedido.
	const requested = f.action === 'send' && isFail(r) && (r.status === 503 || r.status === 502);
	if (isFail(r) && !requested)
		return refused(PANEL_REFUSED, `No se hizo: ${failMessage(r, key)}`, { enlaces: p.links });

	const after = (await getForm(ctx.db, id)) ?? f.form;
	const stats = await sendStats(ctx.db, id);
	const left =
		f.action === 'send' && after.sendAt != null
			? await pendingFormCount(ctx.db, after, { due: after.sendAt, now: Date.now() })
			: 0;
	const sentNow = Math.max(0, stats.sent - Number(f.preview.ya_lo_tienen ?? 0));
	const envio = {
		...(f.action === 'send' ? { enviados_ahora: sentNow } : {}),
		enviados: stats.sent,
		fallaron: stats.failed,
		saliendo: stats.pending,
		...(f.action === 'send' ? { faltan: left } : {}),
		...(f.action === 'schedule' && f.at !== null
			? { programado_para: new Date(f.at).toISOString() }
			: {})
	};
	const done =
		f.action === 'send'
			? `mandó el link del formulario «${f.form.title}» a quienes tienen entrada para «${f.eventTitle}»`
			: f.action === 'schedule'
				? `programó el link del formulario «${f.form.title}» para el ${f.atText}`
				: `canceló el envío programado del formulario «${f.form.title}»`;
	return {
		result: {
			aplicado: true,
			operacion: p.operation,
			objetivo: p.target,
			titulo: p.targetTitle,
			resumen: summary,
			mensaje: panelMessage,
			envio,
			avisos: [],
			confirmado_por: confirmedBy,
			enlaces: p.links
		},
		log: {
			summary: `${who}: ${done}${f.action === 'send' ? ` (salió a ${people(sentNow)}${requested ? '; quedó pedido' : ''})` : ''}`,
			...p.targetLog,
			// Solo cantidades: nunca a quién (ni el texto del pedido, como los demás cambios).
			detail: {
				operacion: p.operation,
				aplicado: true,
				accion: f.action,
				...envio,
				confirmado_por: confirmedBy,
				pedido_largo: request ? request.length : 0
			}
		}
	};
}

/**
 * Un momento como lo manda el `datetime-local` del panel («AAAA-MM-DDTHH:MM», Buenos Aires, UTC−3
 * todo el año).
 * @param {number} at
 */
function localInput(at) {
	return new Date(at - 3 * 60 * 60 * 1000).toISOString().slice(0, 16);
}
