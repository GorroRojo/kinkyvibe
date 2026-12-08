/**
 * `respuestas`: las respuestas de un formulario en el conector de Claude (docs/conector-claude.md,
 * «Formularios»), lo mismo que muestra su página Respuestas del panel (gorrite, 8/12: «el conector
 * tiene que ver todo lo que ve el panel»). Solo con el interruptor `formularios` prendido.
 *
 * - Sale de {@link responsesView}, la misma función que la página y el CSV: el resumen por pregunta y
 *   cada respuesta, con nombre, pronombres y mail solo si la privacidad de hoy lo deja ver
 *   (`con_nombre`, o `que_elija` cuando la persona eligió con nombre; nunca en `anonimo`).
 * - **Solo el día, nunca la hora ni un número de orden**, como el panel: si hay anónimas van
 *   mezcladas dentro del día, así el orden no ayuda a adivinar quién mandó cuál. Para ver las nuevas
 *   se pide `desde` un día.
 * - Una foto no viaja: va la dirección del panel donde se ve (solo para admins).
 * - Mirarlas queda en Actividad (`conector.respuestas`), sin las respuestas.
 */
import { responsesView } from '$lib/server/formularios/responses.js';
import { isPhotoKey, photoFile, summarize } from '$lib/utils/formularios.js';
import { ToolInputError } from './tools.js';
import {
	AUDIENCE_IN,
	CLASS_OF,
	KIND_IN,
	PRIVACY_IN,
	eventTitle,
	findForm,
	keyOf,
	requireForms
} from './formularios.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Un día «AAAA-MM-DD» o `null`; otra cosa es un error. @param {unknown} v @param {string} name */
function dayInput(v, name) {
	if (v == null || v === '') return null;
	if (typeof v !== 'string' || !DAY.test(v) || Number.isNaN(Date.parse(`${v}T12:00:00Z`)))
		throw new ToolInputError(`\`${name}\` va como AAAA-MM-DD (día de Buenos Aires).`);
	return v;
}

/** Un entero entre `min` y `max`, o `fallback`. @param {unknown} v @param {number} min @param {number} max @param {number} fallback */
function intIn(v, min, max, fallback) {
	const n = typeof v === 'number' ? Math.floor(v) : NaN;
	return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/** La página del panel donde se ve una foto. @param {number} formId @param {string} key */
const photoHref = (formId, key) =>
	`/admin/comunidad/formularios/${formId}/respuestas/fotos/${photoFile(key)}`;

/**
 * Una pregunta del resumen, con los nombres del conector.
 * @param {import('$lib/utils/formularios.js').SummaryItem} s
 */
function summaryOut(s) {
	return {
		id: s.id,
		pregunta: s.label,
		tipo: keyOf(KIND_IN, s.kind),
		respondieron: s.answered,
		...(s.average !== undefined ? { promedio: s.average } : {}),
		...(s.distribution ? { cuantas_con_1_a_5: s.distribution, bajo: s.low, alto: s.high } : {}),
		...(s.counts ? { opciones: s.counts.map((c) => ({ opcion: c.option, veces: c.count })) } : {}),
		...(s.texts ? { textos: s.texts } : {}),
		...(s.kind === 'photo' ? { fotos: 'cada una, en su respuesta' } : {})
	};
}

export const RESPONSES_TOOL = {
	definition: {
		name: 'respuestas',
		title: 'Respuestas de un formulario',
		description:
			'Las respuestas de un formulario, como su página Respuestas del panel: el resumen por ' +
			'pregunta (promedios de los puntajes, cuántas veces se eligió cada opción, los textos) y ' +
			'cada respuesta con su día. Quién respondió (nombre, pronombres y mail) solo si la ' +
			'privacidad del formulario lo deja ver: `con_nombre`, o `que_elija` cuando la persona ' +
			'eligió con nombre; nunca en `anonimo`. Solo el día, nunca la hora; si hay anónimas van ' +
			'mezcladas dentro del día. Para las nuevas, `desde` un día. Las fotos, por su dirección del ' +
			'panel. Son datos privados de la comunidad: usalos solo para lo que pidió le admin.',
		inputSchema: {
			type: 'object',
			properties: {
				formulario: {
					type: 'string',
					description: 'La dirección (slug) o el nombre del formulario o la encuesta.'
				},
				desde: {
					type: 'string',
					description: 'Solo las de este día en adelante (AAAA-MM-DD, día de Buenos Aires).'
				},
				hasta: {
					type: 'string',
					description: 'Solo las de hasta este día (AAAA-MM-DD, día de Buenos Aires).'
				},
				limite: { type: 'integer', minimum: 1, maximum: 500, default: 100 }
			},
			required: ['formulario'],
			additionalProperties: false
		}
	},
	/**
	 * @param {ToolContext} ctx
	 * @param {Record<string, unknown>} args
	 */
	async run(ctx, args) {
		await requireForms(ctx);
		const query = typeof args.formulario === 'string' ? args.formulario : '';
		const desde = dayInput(args.desde, 'desde');
		const hasta = dayInput(args.hasta, 'hasta');
		if (desde && hasta && desde > hasta) throw new ToolInputError('`desde` es después de `hasta`.');
		const limite = intIn(args.limite, 1, 500, 100);
		const form = await findForm(ctx, query);
		if (form.kind === 'template')
			throw new ToolInputError(`«${form.title}» es una plantilla: no tiene respuestas.`);

		const view = await responsesView(ctx.db, form);
		const inRange = view.responses
			.filter((r) => (!desde || r.day >= desde) && (!hasta || r.day <= hasta))
			// Los días, de los más nuevos a los más viejos; dentro del día, el orden del panel.
			.map((r, i) => ({ r, i }))
			.sort((a, b) => b.r.day.localeCompare(a.r.day) || a.i - b.i)
			.map(({ r }) => r);
		const shown = inRange.slice(0, limite);
		const filtered = Boolean(desde || hasta);
		const resumen = filtered
			? summarize(form.questions, inRange).map(summaryOut)
			: view.summary.map(summaryOut);

		const respuestas = shown.map((r) => ({
			dia: r.day,
			...(r.hidden
				? { quien: r.anonymous ? 'anónima' : 'sin nombre (la privacidad de hoy no lo muestra)' }
				: {
						nombre: r.name,
						...(r.pronouns ? { pronombres: r.pronouns } : {}),
						...(r.email ? { mail: r.email } : {})
					}),
			respuestas: r.answers
				.filter((a) => a.value !== '')
				.map((a) =>
					isPhotoKey(a.value)
						? { id: a.id, pregunta: a.label, foto: photoHref(form.id, a.value) }
						: { id: a.id, pregunta: a.label, valor: a.value }
				)
		}));

		return {
			result: {
				formulario: {
					slug: form.slug,
					titulo: form.title,
					clase: CLASS_OF[form.kind],
					evento: form.eventSlug
						? { slug: form.eventSlug, titulo: await eventTitle(form.eventSlug) }
						: null,
					privacidad: keyOf(PRIVACY_IN, form.privacy),
					quien_ve: keyOf(AUDIENCE_IN, form.audience),
					abierto: form.open
				},
				total: view.total,
				...(filtered ? { en_el_rango: inRange.length, desde, hasta } : {}),
				mostradas: respuestas.length,
				...(inRange.length > respuestas.length
					? { faltan: inRange.length - respuestas.length }
					: {}),
				mezcladas: view.shuffled,
				resumen,
				respuestas,
				enlaces: { panel: `/admin/comunidad/formularios/${form.id}/respuestas` }
			},
			log: {
				summary: `Claude: miró las respuestas de «${form.title}» (${respuestas.length} de ${view.total})`,
				targetType: 'form',
				targetId: String(form.id)
			}
		};
	}
};
