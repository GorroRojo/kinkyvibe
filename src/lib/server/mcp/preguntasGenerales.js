/**
 * Las preguntas generales desde el conector de Claude (docs/conector-claude.md, «Preguntas
 * generales»): las que se definen en Eventos › Roles y preguntas y cada evento elige si usa
 * (`editar_evento` con `preguntas_de_compra.generales`, ./preguntasCompra.js).
 *
 * - `vista_previa` / `aplicar` con `operacion: editar_preguntas_generales` y
 *   `cambios: { crear?, editar?, borrar? }`: crear una, cambiar lo que se diga de otra (también
 *   «Usar en los eventos nuevos», `en_eventos_nuevos`) o sacarla. Se arma la lista entera como
 *   quedaría (en el orden de ahora, las nuevas al final), se valida con lo del panel
 *   (`validateFieldList`, el tope de generales) y `aplicar` la guarda por la misma acción
 *   («Guardar preguntas» de Roles y preguntas, `saveFieldsAction`), con su anotación en Actividad.
 *   Sacar es el borrado suave de siempre: se recupera desde Actividad.
 * - `leer` con `tipo: pregunta_general` (por id o texto) y `buscar` con el mismo tipo: la pregunta,
 *   con `en_eventos_nuevos` y cuántos eventos la usan.
 *
 * Como las de los eventos, no guardan versiones: no se deshacen con `deshacer`.
 */
import { listGeneralFields } from '$lib/server/tickets/signupFields.js';
import { validateFieldList } from '$lib/server/personas/admin.js';
import { questionSettings } from '$lib/utils/questions.js';
import { MAX_GENERAL_FIELDS, isFieldKind } from '$lib/utils/signupFields.js';
import { foldText } from '$lib/utils/text.js';
import { canonicalJson } from './cambios.js';
import { KIND_IN, questionChanges, questionText } from './formularios.js';
import { failMessage, isFail, runPanelAction } from './objetos.js';
import { findGeneral } from './preguntasCompra.js';
import { ToolInputError } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('$lib/server/tickets/signupFields.js').StoredField} StoredField */

/** La operación de `vista_previa` / `aplicar`. */
export const GENERAL_OPERATION = 'editar_preguntas_generales';

/** El `tipo` de `leer` y `buscar`. */
export const GENERAL_TYPE = 'pregunta_general';

/** Dónde se ven en el panel. */
const PANEL = '/admin/eventos/roles';

/** Las claves de `cambios`. */
const KEYS = Object.freeze(['crear', 'editar', 'borrar']);

/** Lo que se puede decir de una pregunta general (en `editar`, además `general`). */
const FIELDS = Object.freeze([
	'pregunta',
	'tipo',
	'obligatoria',
	'opciones',
	'ayuda',
	'bajo',
	'alto',
	'minimo',
	'maximo',
	'etiqueta_corta',
	'una_por_entrada',
	'en_eventos_nuevos'
]);

/** Los tipos de una pregunta de compra (los de los formularios menos `foto`). */
const KINDS = Object.keys(KIND_IN).filter((k) => isFieldKind(KIND_IN[k]));

/** Cómo se explica en `vista_previa` / `aplicar`. */
export const GENERAL_OPERATION_TEXT =
	'crear, cambiar o sacar preguntas generales (Eventos › Roles y preguntas), también «Usar en los eventos nuevos»: `cambios: { crear?, editar?, borrar? }`';

/** Cómo se explica en la descripción de `cambios`. */
export const GENERAL_CAMBIOS_TEXT =
	' Preguntas generales (`editar_preguntas_generales`, sin `tipo` ni `objeto`): `{ crear?, editar?, borrar? }`. ' +
	'`crear`: `[{ pregunta, tipo, obligatoria?, opciones?, ayuda?, bajo?, alto?, minimo?, maximo?, ' +
	'etiqueta_corta?, una_por_entrada?, en_eventos_nuevos? }]`, `tipo`: ' +
	KINDS.join(', ') +
	'. `editar`: `[{ general, …lo que cambia }]` (`general`: el id que dan `leer` y `buscar`, o el ' +
	'texto de ahora; lo que no se manda queda igual; `minimo`/`maximo` en `null` se sacan). ' +
	'`borrar`: `[general]` (borrado suave: se recupera desde Actividad; los eventos que la usaban ' +
	'dejan de preguntarla). `en_eventos_nuevos: true` la suma sola a cada evento que se cree (para ' +
	'todas las entradas); los que ya existen no cambian. No se deshacen con `deshacer`.';

/**
 * Una general como la manda el editor del panel.
 * @param {StoredField} f
 */
const asPanelItem = (f) => ({
	id: f.id,
	label: f.label,
	shortLabel: f.shortLabel ?? '',
	kind: f.kind,
	required: f.required,
	options: f.options,
	help: f.help ?? '',
	low: f.low ?? '',
	high: f.high ?? '',
	min: f.min ?? '',
	max: f.max ?? '',
	perTicket: Boolean(f.perTicket),
	scope: 'all',
	ticketTypes: [],
	onNewEvents: Boolean(f.onNewEvents)
});

/**
 * Una general para comparar (y decir en el resumen), con las mismas claves antes y después.
 * @param {number} id
 * @param {Omit<import('$lib/utils/signupFields.js').SignupField, 'id'>} f
 */
const comparable = (id, f) => ({
	id,
	label: f.label,
	shortLabel: f.shortLabel ?? '',
	kind: f.kind,
	required: f.required,
	options: f.options,
	...questionSettings(f),
	perTicket: Boolean(f.perTicket),
	onNewEvents: Boolean(f.onNewEvents)
});

/** Cómo se dice una en el resumen. @param {ReturnType<typeof comparable>} q */
const describe = (q) =>
	`${questionText(/** @type {any} */ (q))}${q.shortLabel ? ` [${q.shortLabel}]` : ''}` +
	`${q.perTicket ? '; una por entrada' : ''}${q.onNewEvents ? '; se usa en los eventos nuevos' : ''}`;

/**
 * Lo que dice Claude de una general → lo que cambia en el ítem del editor. Tira
 * {@link ToolInputError} si algo no va.
 * @param {Record<string, unknown>} q
 * @param {string} what para los mensajes
 * @param {string[]} allowed las claves que puede traer
 */
function panelProps(q, what, allowed) {
	const unknown = Object.keys(q).filter((k) => !allowed.includes(k));
	if (unknown.length)
		throw new ToolInputError(
			`La ${what} no lleva ${unknown.map((k) => `«${k.slice(0, 30)}»`).join(', ')}. Lo que sí: ${allowed.join(', ')}.`
		);
	/** @type {Record<string, unknown>} */
	const out = {};
	if (q.tipo !== undefined) {
		const tipo = typeof q.tipo === 'string' ? q.tipo.trim() : '';
		// El nombre del conector (texto, opciones…) o el del panel (text, choice…), que muestra `leer`.
		const kind = KINDS.includes(tipo) ? KIND_IN[tipo] : isFieldKind(tipo) ? tipo : null;
		if (!kind)
			throw new ToolInputError(`El \`tipo\` de la ${what} es uno de: ${KINDS.join(', ')}.`);
		out.kind = kind;
	}
	for (const [k, key] of /** @type {const} */ ([
		['pregunta', 'label'],
		['etiqueta_corta', 'shortLabel'],
		['ayuda', 'help'],
		['bajo', 'low'],
		['alto', 'high']
	])) {
		if (q[k] === undefined) continue;
		if (typeof q[k] !== 'string') throw new ToolInputError(`\`${k}\` (${what}) va como texto.`);
		out[key] = q[k];
	}
	for (const [k, key] of /** @type {const} */ ([
		['obligatoria', 'required'],
		['una_por_entrada', 'perTicket'],
		['en_eventos_nuevos', 'onNewEvents']
	])) {
		if (q[k] === undefined) continue;
		if (typeof q[k] !== 'boolean')
			throw new ToolInputError(`\`${k}\` (${what}) va como \`true\` o \`false\`.`);
		out[key] = q[k];
	}
	if (q.opciones !== undefined) {
		if (!Array.isArray(q.opciones))
			throw new ToolInputError(`\`opciones\` (${what}) es una lista de textos.`);
		out.options = q.opciones.map((o) => String(o ?? ''));
	}
	for (const [k, key] of /** @type {const} */ ([
		['minimo', 'min'],
		['maximo', 'max']
	])) {
		if (q[k] === undefined) continue;
		if (q[k] !== null && typeof q[k] !== 'number')
			throw new ToolInputError(`\`${k}\` (${what}) va como número (o \`null\` para sacarlo).`);
		out[key] = q[k] === null ? '' : q[k];
	}
	return out;
}

/**
 * Una lista de `cambios` (o vacía si no vino).
 * @param {Record<string, unknown>} input
 * @param {'crear' | 'editar' | 'borrar'} key
 */
function listOf(input, key) {
	const raw = input[key];
	if (raw === undefined) return [];
	if (!Array.isArray(raw) || raw.length > MAX_GENERAL_FIELDS)
		throw new ToolInputError(`\`${key}\` es una lista (hasta ${MAX_GENERAL_FIELDS}).`);
	return raw;
}

/**
 * Cuántos eventos usan cada general.
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {readonly number[]} ids
 * @returns {Promise<Map<number, number>>}
 */
async function eventsUsing(db, ids) {
	if (!ids.length) return new Map();
	const { results } = await db
		.prepare(
			`SELECT field_id, COUNT(*) AS n FROM event_signup_general
			WHERE field_id IN (SELECT value FROM json_each(?1)) GROUP BY field_id`
		)
		.bind(JSON.stringify(ids))
		.all();
	return new Map(results.map((r) => [Number(r.field_id), Number(r.n)]));
}

/** «1 evento» / «3 eventos». @param {number} n */
const eventsText = (n) => (n === 1 ? '1 evento la usa' : `${n} eventos la usan`);

/**
 * La huella de las generales de ahora (la `version`).
 * @param {readonly StoredField[]} general
 */
async function signature(general) {
	const text = canonicalJson(
		general.map((f) => [f.id, f.updatedAt, f.position, Boolean(f.onNewEvents)])
	);
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return [...new Uint8Array(digest)]
		.slice(0, 8)
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

/**
 * Lo que haría `editar_preguntas_generales`, ya validado. Tira {@link ToolInputError}.
 *
 * @param {ToolContext} ctx
 * @param {Record<string, unknown>} args
 * @returns {Promise<import('./edicion.js').Plan>}
 */
export async function planGeneralQuestions(ctx, args) {
	for (const k of ['tipo', 'objeto', 'evento'])
		if (args[k] !== undefined && args[k] !== '')
			throw new ToolInputError(
				`\`${GENERAL_OPERATION}\` no lleva \`${k}\`: las preguntas van en \`cambios\`.`
			);
	const raw = args.cambios;
	if (!raw || typeof raw !== 'object' || Array.isArray(raw))
		throw new ToolInputError(`\`cambios\` es un objeto con ${KEYS.join(', ')}.`);
	const input = /** @type {Record<string, unknown>} */ (raw);
	const unknown = Object.keys(input).filter((k) => !KEYS.includes(k));
	if (unknown.length)
		throw new ToolInputError(
			`\`cambios\` no lleva ${unknown.map((k) => `«${k.slice(0, 30)}»`).join(', ')}. Lo que sí: ${KEYS.join(', ')}.`
		);
	const [crear, editar, borrar] = [
		listOf(input, 'crear'),
		listOf(input, 'editar'),
		listOf(input, 'borrar')
	];
	if (!crear.length && !editar.length && !borrar.length)
		throw new ToolInputError('`cambios` lleva `crear`, `editar` o `borrar` (con algo adentro).');

	const general = await listGeneralFields(ctx.db);
	/** @type {Map<number, Record<string, unknown>>} lo que cambia de cada una */
	const edits = new Map();
	editar.forEach((item, i) => {
		const what = `general que se edita ${i + 1}`;
		if (!item || typeof item !== 'object' || Array.isArray(item))
			throw new ToolInputError(`La ${what} es un objeto \`{ general, …lo que cambia }\`.`);
		const { general: which, ...rest } = /** @type {Record<string, unknown>} */ (item);
		const g = findGeneral(which, general);
		if (edits.has(g.id))
			throw new ToolInputError(`La general «${g.label}» está dos veces en \`editar\`.`);
		const props = panelProps(rest, what, [...FIELDS]);
		if (!Object.keys(props).length)
			throw new ToolInputError(`Falta qué cambia de «${g.label}» (${FIELDS.join(', ')}).`);
		edits.set(g.id, props);
	});
	/** @type {Set<number>} */
	const removed = new Set();
	for (const which of borrar) {
		const g = findGeneral(which, general);
		if (edits.has(g.id))
			throw new ToolInputError(`«${g.label}» está en \`editar\` y en \`borrar\`: elegí una.`);
		removed.add(g.id);
	}
	const created = crear.map((item, i) => {
		const what = `general nueva ${i + 1}`;
		if (!item || typeof item !== 'object' || Array.isArray(item))
			throw new ToolInputError(`La ${what} es un objeto \`{ pregunta, tipo, … }\`.`);
		const q = /** @type {Record<string, unknown>} */ (item);
		if (q.pregunta === undefined || q.tipo === undefined)
			throw new ToolInputError(`La ${what} lleva \`pregunta\` y \`tipo\`.`);
		return {
			label: '',
			shortLabel: '',
			required: false,
			options: [],
			help: '',
			low: '',
			high: '',
			min: '',
			max: '',
			perTicket: false,
			scope: 'all',
			ticketTypes: [],
			onNewEvents: false,
			...panelProps(q, what, [...FIELDS])
		};
	});

	// La lista entera como quedaría, como la manda «Guardar preguntas».
	const next = [
		...general
			.filter((f) => !removed.has(f.id))
			.map((f) => ({ ...asPanelItem(f), ...(edits.get(f.id) ?? {}) })),
		...created
	];
	if (next.length > MAX_GENERAL_FIELDS)
		throw new ToolInputError(`Hasta ${MAX_GENERAL_FIELDS} preguntas generales.`);
	const checked = validateFieldList(next, []);
	if (!checked.ok)
		throw new ToolInputError(
			`${checked.message} ${Object.entries(checked.errors)
				.map(
					([i, e]) =>
						`«${String(next[Number(i)].label).slice(0, 80)}»: ${Object.values(e).join(' ')}`
				)
				.join(' ')}`
		);

	const before = general.map((f) => comparable(f.id, f));
	const after = checked.wanted.map((w, i) => comparable(w.id ?? -1 - i, w.field));
	const changes = questionChanges(before, after, describe).map((c) => ({
		...c,
		campo: c.campo.replace(/^pregunta/, 'pregunta general')
	}));
	if (!changes.length) throw new ToolInputError('Eso ya está así: no hay nada para cambiar.');

	/** @type {string[]} */
	const warnings = [];
	const old = new Map(before.map((q) => [q.id, q]));
	const changedIds = after
		.filter((q) => old.has(q.id) && canonicalJson(old.get(q.id)) !== canonicalJson(q))
		.map((q) => q.id);
	const using = await eventsUsing(ctx.db, [...changedIds, ...removed]);
	for (const id of changedIds) {
		const n = using.get(id) ?? 0;
		const label = old.get(id)?.label;
		if (n)
			warnings.push(
				`«${label}»: ${eventsText(n)}; el cambio vale para todos. Las respuestas ya guardadas no cambian.`
			);
	}
	for (const id of removed) {
		const n = using.get(id) ?? 0;
		const label = old.get(id)?.label;
		warnings.push(
			n
				? `«${label}»: ${eventsText(n)} y deja de preguntarse. Sus respuestas quedan en las órdenes; se recupera desde Actividad.`
				: `«${label}» se recupera desde Actividad.`
		);
	}
	for (const q of after)
		if (q.onNewEvents && !old.get(q.id)?.onNewEvents)
			warnings.push(
				`«${q.label}» se va a sumar sola a cada evento nuevo (para todas las entradas). Los eventos que ya existen no cambian: se eligen con \`editar_evento\`.`
			);

	const questions = JSON.stringify(next);
	return {
		operation: GENERAL_OPERATION,
		head: 'Cambiar las preguntas generales (Eventos › Roles y preguntas):',
		target: 'preguntas_generales',
		targetTitle: 'Preguntas generales',
		targetLog: { targetType: 'settings', targetId: 'signup_fields' },
		// La huella: las generales como van a quedar (con los ids que se mantienen).
		inputs: { preguntas_generales: after },
		base: `generales:${await signature(general)}`,
		changes,
		warnings,
		links: { panel: PANEL },
		apply: async (c) => {
			const { actions } =
				await import('../../../routes/(authed)/admin/eventos/roles/+page.server.js');
			const form = new FormData();
			form.set('questions', questions);
			const r = await runPanelAction(c, actions.saveFields, {
				path: `${PANEL}?/saveFields`,
				params: {},
				form
			});
			if (isFail(r)) return { ok: false, stale: false, message: failMessage(r, 'fields') };
			return { ok: true, warnings: [] };
		}
	};
}

/**
 * Una general como la ven `leer` y `buscar`.
 * @param {StoredField} f
 * @param {number} events cuántos eventos la usan
 */
export function generalForClaude(f, events) {
	return {
		id: f.id,
		pregunta: f.label,
		tipo: f.kind,
		obligatoria: f.required,
		...(f.shortLabel ? { etiqueta_corta: f.shortLabel } : {}),
		...(f.options?.length ? { opciones: f.options } : {}),
		...(f.help ? { ayuda: f.help } : {}),
		...(f.kind === 'rating' && f.low ? { bajo: f.low } : {}),
		...(f.kind === 'rating' && f.high ? { alto: f.high } : {}),
		...(f.kind === 'number' && f.min !== undefined ? { minimo: f.min } : {}),
		...(f.kind === 'number' && f.max !== undefined ? { maximo: f.max } : {}),
		...(f.perTicket ? { una_por_entrada: true } : {}),
		en_eventos_nuevos: Boolean(f.onNewEvents),
		eventos_que_la_usan: events,
		enlaces: { panel: PANEL }
	};
}

/**
 * `buscar` con `tipo: pregunta_general` (o sin tipo): las generales cuyo texto tiene cada palabra.
 * @param {ToolContext} ctx
 * @param {string} texto
 */
export async function searchGeneralForClaude(ctx, texto) {
	const words = foldText(texto).split(/\s+/).filter(Boolean);
	const found = (await listGeneralFields(ctx.db)).filter((f) => {
		const hay = foldText(`${f.label} ${f.shortLabel ?? ''}`);
		return words.every((w) => hay.includes(w));
	});
	const using = await eventsUsing(
		ctx.db,
		found.map((f) => f.id)
	);
	return found.map((f) => generalForClaude(f, using.get(f.id) ?? 0));
}

/**
 * `leer` con `tipo: pregunta_general`: una por su id o su texto.
 * @param {ToolContext} ctx
 * @param {string} nombre
 */
export async function readGeneralForClaude(ctx, nombre) {
	const g = findGeneral(nombre, await listGeneralFields(ctx.db));
	const using = await eventsUsing(ctx.db, [g.id]);
	return {
		result: { encontrado: true, ...generalForClaude(g, using.get(g.id) ?? 0) },
		log: {
			summary: `Claude: leyó la pregunta general «${g.label}»`,
			targetType: 'settings',
			targetId: 'signup_fields'
		}
	};
}
