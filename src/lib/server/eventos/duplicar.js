/**
 * Al duplicar un evento (`/admin/eventos/nuevo?desde=…`): lo atado al original que vive en la
 * base y no en su archivo, y que se puede copiar al evento nuevo («También copiar»; gorrite, Mesa
 * 29/11). Lo del archivo (entradas, extras, meta de venta, recordatorios, personas) va siempre,
 * porque se edita en el mismo formulario.
 *
 * Cada cosa es una casilla, solo si el original la tiene:
 *
 * - `preguntas`: las preguntas de inscripción (propias, en su orden, y la elección de generales).
 *   Tildada (se copiaba siempre).
 * - `encuesta`: la encuesta de después del evento como estaba. Tildada (se copiaba siempre).
 * - `formularios`: los formularios propios del evento, cerrados y sin respuestas. Sin tildar.
 * - `mails`: los textos propios de sus mails. Sin tildar.
 *
 * Si un formulario del original es la encuesta (surveyReplacement.js), su copia es la encuesta del
 * nuevo solo si se copian la encuesta y los formularios: es la manera en que sale la encuesta de
 * ese evento, así que va con la casilla «Encuesta», y sin el formulario no hay a qué apuntar.
 *
 * Nunca se copian respuestas, envíos, compras, entradas, códigos de descuento, la cuenta de Gastos
 * y reparto ni nada de una persona (docs/formularios.md, «Duplicar un evento»).
 */
import { logAdminAction } from '$lib/server/admin/audit.js';
import { logDBError } from '$lib/server/db';
import {
	copyEventSurvey,
	copyForm,
	getEventSurvey,
	getForm,
	setFormOpen
} from '$lib/server/formularios/store.js';
import {
	getSurveyReplacement,
	setSurveyReplacement
} from '$lib/server/formularios/surveyReplacement.js';
import {
	chosenGeneralIds,
	copyEventSignupFields,
	listOwnFields
} from '$lib/server/tickets/signupFields.js';
import {
	copyEventTemplateOverrides,
	listEventTemplateOverrides
} from '$lib/server/tickets/templates.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {'preguntas' | 'encuesta' | 'formularios' | 'mails'} CopyKind */

/** @type {CopyKind[]} */
export const COPY_KINDS = ['preguntas', 'encuesta', 'formularios', 'mails'];

/** Lo que se copia si el pedido no dice qué (lo de antes de «También copiar»). */
export const COPY_DEFAULT = /** @type {CopyKind[]} */ (['preguntas', 'encuesta']);

/** El campo escondido que dice que el formulario trae la elección (aunque no tilde nada). */
export const COPY_CHOSEN_FIELD = 'copiarElegido';

/**
 * @typedef {{ kind: CopyKind, label: string, checked: boolean, hint?: string }} CopyOption
 */

/** @param {number} n @param {string} one @param {string} many */
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Lo que tiene el original para copiar, en el orden de las casillas.
 *
 * @param {D1Database | null} db
 * @param {string} slug el evento original
 * @returns {Promise<CopyOption[]>}
 */
export async function copyOptions(db, slug) {
	if (!db) return [];
	const [own, general, survey, replacement, forms, mails] = await Promise.all([
		listOwnFields(db, slug),
		chosenGeneralIds(db, slug),
		getEventSurvey(db, slug),
		getSurveyReplacement(db, slug),
		eventForms(db, slug),
		listEventTemplateOverrides(db, slug)
	]);
	/** @type {CopyOption[]} */
	const out = [];
	const questions = own.length + general.length;
	if (questions)
		out.push({
			kind: 'preguntas',
			label: `Preguntas de inscripción (${questions})`,
			checked: true
		});
	if (survey || replacement)
		out.push({
			kind: 'encuesta',
			label: replacement
				? `Encuesta (el formulario «${replacement.title}»)`
				: `Encuesta (${survey?.open ? 'prendida' : 'apagada'})`,
			checked: true,
			...(replacement ? { hint: 'Para que la copia lo use, tildá también «Formularios».' } : {})
		});
	if (forms.length)
		out.push({
			kind: 'formularios',
			label: `Formularios (${forms.length})`,
			checked: false,
			hint: 'Se copian cerrados y sin respuestas.'
		});
	if (mails.size)
		out.push({
			kind: 'mails',
			label: `Mails con texto propio (${mails.size})`,
			checked: false
		});
	return out;
}

/**
 * Los formularios propios del evento (no la encuesta ni los borrados), del más viejo al más nuevo.
 *
 * @param {D1Database} db
 * @param {string} slug
 * @returns {Promise<{ id: number, title: string, open: boolean }[]>}
 */
async function eventForms(db, slug) {
	const { results } = await db
		.prepare(
			`SELECT id, title, open FROM forms
			WHERE kind = 'form' AND event_slug = ?1 AND deleted_at IS NULL ORDER BY id`
		)
		.bind(slug)
		.all();
	return results.map((r) => ({
		id: Number(r.id),
		title: String(r.title),
		open: Number(r.open) === 1
	}));
}

/**
 * Qué copiar, de lo que mandó el formulario: las casillas `copiar` tildadas. Sin el campo
 * {@link COPY_CHOSEN_FIELD} (un pedido de antes, otra página), lo de siempre.
 *
 * @param {FormData} data
 * @returns {Set<CopyKind>}
 */
export function readCopyChoice(data) {
	if (!data.has(COPY_CHOSEN_FIELD)) return new Set(COPY_DEFAULT);
	const picked = data.getAll('copiar').map(String);
	return new Set(COPY_KINDS.filter((k) => picked.includes(k)));
}

/**
 * @typedef {{ preguntas: number, encuesta: boolean, formularios: number, mails: number,
 *   replacement: boolean }} Copied
 */

/**
 * El resumen para Actividad: «Copió de <original> 2 preguntas, la encuesta y 1 formulario».
 *
 * @param {string} source
 * @param {Copied} c
 */
export function copySummary(source, c) {
	const parts = [
		c.preguntas ? count(c.preguntas, 'pregunta', 'preguntas') : '',
		c.encuesta || c.replacement ? 'la encuesta' : '',
		c.formularios ? count(c.formularios, 'formulario', 'formularios') : '',
		c.mails ? count(c.mails, 'mail con texto propio', 'mails con texto propio') : ''
	].filter(Boolean);
	if (!parts.length) return '';
	const list =
		parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`;
	return `Copió de ${source} ${list}`;
}

/**
 * Copia al evento nuevo lo elegido. Cada cosa por separado: si una falla, las otras igual, y
 * vuelve un aviso para el panel.
 *
 * @param {D1Database | null} db
 * @param {App.Locals | null} locals para Actividad (`null`: no se anota)
 * @param {{ source: string, slug: string, by: string, kinds: Set<CopyKind>, now?: number }} input
 * @returns {Promise<{ copied: Copied, warnings: string[] }>}
 */
export async function copyFromSource(db, locals, { source, slug, by, kinds, now = Date.now() }) {
	/** @type {Copied} */
	const copied = { preguntas: 0, encuesta: false, formularios: 0, mails: 0, replacement: false };
	/** @type {string[]} */
	const warnings = [];
	if (!db) return { copied, warnings };
	const meta = { by, now };

	if (kinds.has('preguntas')) {
		try {
			copied.preguntas = await copyEventSignupFields(db, source, slug, meta);
		} catch (e) {
			logDBError('copiar preguntas al duplicar', e);
			warnings.push(
				'El evento se guardó, pero no se pudieron copiar sus preguntas de inscripción: cargalas en su pestaña Preguntas.'
			);
		}
	}
	if (kinds.has('encuesta')) {
		try {
			copied.encuesta = (await copyEventSurvey(db, source, slug, meta)) != null;
		} catch (e) {
			logDBError('copiar encuesta al duplicar', e);
			warnings.push(
				'El evento se guardó, pero no se pudo copiar su encuesta: revisala en Mails › Encuesta.'
			);
		}
	}
	if (kinds.has('formularios')) {
		try {
			const replacement = kinds.has('encuesta') ? await getSurveyReplacement(db, source) : null;
			for (const form of await eventForms(db, source)) {
				// Mismo título (lo ven quienes responden), sin respuestas, sin envíos y cerrado.
				const id = await copyForm(db, form.id, {
					...meta,
					kind: 'form',
					eventSlug: slug,
					open: false,
					title: form.title
				});
				if (id == null) continue;
				copied.formularios++;
				if (replacement?.id !== form.id) continue;
				const copy = await getForm(db, id);
				if (copy && (await setSurveyReplacement(db, copy, meta)) === 'ok') {
					copied.replacement = true;
					// Sale como la encuesta si el del original estaba abierto (como la encuesta copiada).
					if (!replacement.open) await setFormOpen(db, id, false, meta);
				} else
					warnings.push(
						`El evento se guardó, pero «${form.title}» no quedó como su encuesta: elegilo desde el formulario.`
					);
			}
		} catch (e) {
			logDBError('copiar formularios al duplicar', e);
			warnings.push(
				'El evento se guardó, pero no se pudieron copiar todos sus formularios: revisalos en Comunidad › Formularios.'
			);
		}
	}
	if (kinds.has('mails')) {
		try {
			copied.mails = await copyEventTemplateOverrides(db, source, slug, meta);
		} catch (e) {
			logDBError('copiar mails al duplicar', e);
			warnings.push(
				'El evento se guardó, pero no se pudieron copiar los textos de sus mails: revisalos en su pestaña Mails.'
			);
		}
	}
	const summary = copySummary(source, copied);
	if (summary && locals) {
		await logAdminAction(db, locals, {
			action: 'event.duplicate_extras',
			targetType: 'event',
			targetId: slug,
			summary,
			detail: { source, ...copied }
		});
	}
	return { copied, warnings };
}
