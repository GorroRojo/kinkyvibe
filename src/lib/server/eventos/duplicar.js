/**
 * Un evento nuevo copiado de otro (el «original»): lo que viene del original y vive en la base, no
 * en su archivo. Es el ÚNICO camino para eso, y lo usan todos los que arman un evento desde otro:
 * Duplicar (`/admin/eventos/nuevo?desde=…`), la carga rápida de la agenda (también la que pide el
 * conector de Claude, por la misma action) y la importación de la planilla. Así no se separan
 * (gorrite: «make sure they're either the same feature or they have feature-parity»). Lo del
 * archivo (entradas, extras, meta de venta, recordatorios, personas) va siempre, por
 * `formFromSource` y `buildEventMarkdown` en todos.
 *
 * Dos pasos:
 *
 * - antes de guardar, {@link sourceLinks}: la imagen (edge `portada`) y el lugar (edge `lugar`)
 *   del original, que van en el mismo guardado del evento nuevo ({@link linkEdges});
 * - después de guardar, {@link copyFromSource}: lo elegido en «También copiar» (gorrite, Mesa
 *   29/11), con {@link copyOptions} para las casillas y {@link readCopyChoice} para leerlas.
 *
 * Todo evento nuevo (copiado o no) termina en {@link setUpNewEvent}: lo de «También copiar» si hay
 * original y después las preguntas generales «Usar en los eventos nuevos» que le falten.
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
import { libraryCoverOf } from '$lib/server/contenido/posts.js';
import { EVENT_CATEGORY } from '$lib/server/contenido/eventos.js';
import { checkVenueChoice, eventVenueChoice } from '$lib/server/amigues/eventFormVenue.js';
import { isNumericFeatured } from '$lib/utils/eventDraft.js';
import { legacyNumberedURL } from '$lib/utils/legacyMedia.js';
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
	addDefaultGeneral,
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
 * {@link copyOptions} sin tirar: sin base o si falla, nada que elegir (y se copia lo de siempre).
 *
 * @param {D1Database | null} db
 * @param {string} slug
 * @returns {Promise<CopyOption[]>}
 */
export async function copyOptionsOrNone(db, slug) {
	try {
		return await copyOptions(db, slug);
	} catch (e) {
		logDBError('qué copiar del original', e);
		return [];
	}
}

/** El aviso cuando la imagen del original no se encuentra. */
export const NO_SOURCE_IMAGE =
	'No encontramos la imagen del evento original, así que el evento quedó sin imagen.';

/**
 * @typedef {object} SourceLinks
 * @prop {number | null} image el objeto `imagen` de la biblioteca que es la portada del nuevo
 * @prop {import('$lib/utils/venueChoice.js').VenueChoice | null} venue el lugar del original
 *   (vivo), con lo que se muestra de su dirección; `null` si no tiene
 * @prop {boolean} dropFeatured el `featured` del archivo sobra (la imagen es el edge, o la vieja
 *   numerada del original no sirve para otra dirección)
 * @prop {string[]} notes avisos para revisar
 */

/** Viewer de admin para leer la imagen del original (ve también las ocultas). */
const PANEL = /** @type {import('$lib/server/objects/visibility.js').Viewer} */ ({
	role: 'admin',
	id: 'panel'
});

/**
 * Antes de guardar el evento nuevo: la imagen y el lugar del original.
 *
 * - Imagen: la de la biblioteca del original (edge `portada`); si no tiene y su `featured` es un
 *   número (la imagen vieja de su carpeta del repo, que ya no existe), la copia de esa imagen en la
 *   biblioteca ($lib/utils/legacyMedia.js); si tampoco está, sin imagen y un aviso. Una imagen
 *   compartida (`featured` con nombre, de src/lib/assets) sirve tal cual.
 * - Lugar: el mismo que arranca elegido en el «Lugar» de Duplicar (`eventVenueChoice`), si el
 *   lugar todavía existe (`checkVenueChoice`, lo mismo que valida Duplicar al guardar).
 *
 * @param {D1Database | null} db
 * @param {string} source
 * @param {{ featured?: string | number | null, viewer?: import('$lib/server/objects/visibility.js').Viewer }} [opts]
 *   `featured`: el del archivo del original
 * @returns {Promise<SourceLinks>}
 */
export async function sourceLinks(db, source, { featured, viewer = PANEL } = {}) {
	/** @type {SourceLinks} */
	const out = { image: null, venue: null, dropFeatured: false, notes: [] };
	if (!db || !source) return out;
	const [cover, venue] = await Promise.all([
		libraryCoverOf(db, EVENT_CATEGORY, source, viewer),
		eventVenueChoice(db, source).catch((e) => {
			logDBError('leer el lugar del original', e);
			return null;
		})
	]);
	if (cover) {
		out.image = cover.id;
		out.dropFeatured = true;
	} else if (isNumericFeatured(featured)) {
		out.image = await legacyLibraryImage(
			db,
			legacyNumberedURL(EVENT_CATEGORY, source, String(featured).trim())
		);
		out.dropFeatured = true;
		if (!out.image) out.notes.push(NO_SOURCE_IMAGE);
	}
	if (venue?.venueId != null && (await checkVenueChoice(db, venue)).ok) out.venue = venue;
	return out;
}

/**
 * Los edges del evento nuevo que salen de {@link sourceLinks}, para su guardado (`saveObject` o
 * `commitFiles`). `venue: false`: sin el lugar (la planilla dice otro).
 *
 * @param {SourceLinks} links
 * @param {{ venue?: boolean }} [opts]
 * @returns {Record<string, import('$lib/server/objects/edges.js').EdgeInput[]>}
 */
export function linkEdges(links, { venue = true } = {}) {
	/** @type {Record<string, any[]>} */
	const edges = {};
	if (links.image) edges.portada = [links.image];
	if (venue && links.venue?.venueId != null)
		edges.lugar = [
			{
				to: links.venue.venueId,
				data: links.venue.privacy ? { privacy: links.venue.privacy } : null
			}
		];
	return edges;
}

/**
 * El id del objeto `imagen` (vivo) de una dirección de la biblioteca (`…/media/img/<sha>.<ext>`), o
 * null.
 * @param {D1Database} db
 * @param {string | undefined} url
 * @returns {Promise<number | null>}
 */
async function legacyLibraryImage(db, url) {
	const sha = url ? /\/media\/img\/([0-9a-f]{64})\.[a-z]+$/.exec(url)?.[1] : undefined;
	if (!sha) return null;
	const row = await db
		.prepare("SELECT id FROM objects WHERE type = 'imagen' AND slug = ?1 AND deleted_at IS NULL")
		.bind(sha)
		.first();
	return row ? Number(row.id) : null;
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

/**
 * Lo de la base de un evento recién creado, en todos los caminos (el alta del panel, Duplicar, la
 * carga rápida de la agenda y el conector, la importación de la planilla): con original, lo elegido
 * en «También copiar» ({@link copyFromSource}); después, siempre, las preguntas generales marcadas
 * «Usar en los eventos nuevos» que todavía no elige, para todas las entradas (`addDefaultGeneral`;
 * va después para no tapar la elección copiada). Si eso falla, el evento queda y vuelve un aviso.
 *
 * @param {D1Database | null} db
 * @param {App.Locals | null} locals
 * @param {{ source: string | null, slug: string, by: string, kinds: Set<CopyKind>, now?: number }} input
 * @returns {Promise<{ copied: Copied | null, warnings: string[] }>}
 */
export async function setUpNewEvent(db, locals, { source, ...input }) {
	const r = source ? await copyFromSource(db, locals, { source, ...input }) : null;
	const warnings = r ? [...r.warnings] : [];
	if (db) {
		try {
			await addDefaultGeneral(db, input.slug);
		} catch (e) {
			logDBError('preguntas generales de los eventos nuevos', e);
			warnings.push(
				'El evento se guardó, pero no se pudieron sumar las preguntas generales de los eventos nuevos: elegilas en su pestaña Preguntas.'
			);
		}
	}
	return { copied: r?.copied ?? null, warnings };
}
