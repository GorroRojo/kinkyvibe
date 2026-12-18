/**
 * Las preguntas de compra de un evento desde el conector de Claude (docs/conector-claude.md,
 * «Cambios»): `editar_evento` con `cambios.preguntas_de_compra`, solas (sin otros cambios del
 * evento). Lo mismo que la pestaña Preguntas de la ficha del evento:
 *
 * - `generales`: qué preguntas generales usa el evento (Eventos › Roles y preguntas), cada una con
 *   los tipos de entrada a los que aplica. La lista entera: la que no está, se deja de usar. Como
 *   «Guardar elección».
 * - `propias`: las preguntas propias del evento, la lista entera en orden. Como «Guardar
 *   preguntas» (la que no está se borra, suave: se recupera desde Actividad).
 * - `copiar_de`: las dos cosas como las tiene otro evento. Los tipos de entrada se buscan por id y,
 *   si no, por nombre; la vista previa dice cuáles no están en este evento.
 *
 * La validación es la del panel (`validateFieldList` y `validateFieldScope`) y `aplicar` guarda
 * por las mismas acciones de la pestaña (`setGeneral` y `saveFields`), con su anotación en
 * Actividad. Las respuestas ya guardadas no cambian (cada compra tiene la pregunta como estaba): el
 * panel no frena por eso y esto tampoco; la vista previa avisa si ya hay respuestas.
 *
 * Las preguntas no guardan versiones (no están en el historial del evento): no se deshacen con
 * `deshacer`. Para volver atrás, otra vista previa con lo de antes (lo muestra el resumen).
 */
import { eventHref } from '$lib/admin/nav.js';
import { eventTicketTypes, validateFieldList } from '$lib/server/personas/admin.js';
import { getEventTickets } from '$lib/server/tickets/events.js';
import {
	chosenGeneral,
	listGeneralFields,
	listOwnFields
} from '$lib/server/tickets/signupFields.js';
import { questionSettings } from '$lib/utils/questions.js';
import {
	MAX_EVENT_FIELDS,
	MAX_GENERAL_FIELDS,
	isFieldKind,
	validateFieldScope
} from '$lib/utils/signupFields.js';
import { foldText } from '$lib/utils/text.js';
import { canonicalJson } from './cambios.js';
import { KIND_IN, keepIds, questionChanges, questionText } from './formularios.js';
import { failMessage, findTarget, isFail, oneLine, runPanelAction } from './objetos.js';
import { ToolInputError } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('$lib/utils/signupFields.js').SignupField} SignupField */
/** @typedef {{ id: string, name: string }} TicketType */
/** @typedef {{ id: number, ticketTypes: string[] }} Chosen */

/** La clave de `cambios`. */
export const QUESTIONS_KEY = 'preguntas_de_compra';

/** Las claves de `preguntas_de_compra`. */
const KEYS = Object.freeze(['generales', 'propias', 'copiar_de']);

/** Las claves de cada pregunta propia. */
const OWN_FIELDS = Object.freeze([
	'id',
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
	'solo_para_tipos'
]);

/** Los tipos de una pregunta de compra (los de los formularios menos `foto`). */
const KINDS = Object.keys(KIND_IN).filter((k) => isFieldKind(KIND_IN[k]));

/** Cómo se explica en las herramientas (la descripción de `cambios`). */
export const QUESTIONS_TEXT =
	' Preguntas de compra de un evento (`editar_evento`, solas, sin otros cambios): ' +
	'`preguntas_de_compra: { generales?, propias? } | { copiar_de }`. `generales`: las preguntas ' +
	'generales que usa (la lista entera: la que falta se deja de usar), cada una `{ pregunta, ' +
	'solo_para_tipos? }` (el texto o el id de la general; `solo_para_tipos`: nombres de tipos de ' +
	'entrada, sin él aplica a todas) o solo el texto. `propias`: las del evento, la lista entera en ' +
	'orden (la que falta se borra), `[{ id?, pregunta, tipo, obligatoria?, opciones?, ayuda?, bajo?, ' +
	'alto?, minimo?, maximo?, etiqueta_corta?, una_por_entrada?, solo_para_tipos? }]`, `tipo`: ' +
	KINDS.join(', ') +
	' (`id`: el que da `leer`, para mantenerla). `copiar_de`: otro evento (slug o nombre): copia sus ' +
	'generales y sus propias, con los tipos de entrada por nombre. `leer` muestra las de ahora ' +
	'(`general: true` las generales). No se deshacen con `deshacer`.';

/**
 * ¿`cambios` trae preguntas de compra?
 * @param {unknown} cambios
 */
export const hasQuestions = (cambios) =>
	Boolean(cambios && typeof cambios === 'object' && Object.hasOwn(cambios, QUESTIONS_KEY));

/** Los nombres de unos tipos de entrada. @param {readonly string[]} ids @param {readonly TicketType[]} types */
const typeNames = (ids, types) => ids.map((id) => types.find((t) => t.id === id)?.name ?? id);

/** A qué entradas aplica. @param {readonly string[] | undefined} ids @param {readonly TicketType[]} types */
const scopeWords = (ids, types) =>
	ids?.length ? `solo ${typeNames(ids, types).join(', ')}` : 'todas las entradas';

/**
 * Tipos de entrada por nombre o id → ids de este evento (`[]` = todos). Tira {@link ToolInputError}
 * con los que no están.
 * @param {unknown} raw
 * @param {readonly TicketType[]} types
 * @param {string} what para el mensaje
 */
function typeIdsOf(raw, types, what) {
	if (raw === undefined || raw === null) return [];
	if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string'))
		throw new ToolInputError(
			`\`solo_para_tipos\` (${what}) es una lista de nombres de tipos de entrada.`
		);
	if (!raw.length) return [];
	if (!types.length)
		throw new ToolInputError(
			`Este evento todavía no tiene tipos de entrada: sacá \`solo_para_tipos\` (${what}).`
		);
	/** @type {string[]} */
	const ids = [];
	const missing = [];
	for (const name of raw) {
		const t =
			types.find((x) => x.id === name) ?? types.find((x) => foldText(x.name) === foldText(name));
		if (t) ids.push(t.id);
		else missing.push(name);
	}
	if (missing.length)
		throw new ToolInputError(
			`El evento no tiene ${missing.map((m) => `«${m.slice(0, 60)}»`).join(', ')} (${what}). Sus tipos de entrada: ${types.map((t) => t.name).join(', ')}.`
		);
	const scope = validateFieldScope(
		{ scope: 'some', ticketTypes: ids },
		types.map((t) => t.id)
	);
	return scope.ok ? scope.ticketTypes : [];
}

/**
 * Una general por su id o su texto.
 * @param {unknown} raw
 * @param {readonly import('$lib/server/tickets/signupFields.js').StoredField[]} general
 */
function findGeneral(raw, general) {
	const list = () =>
		general.length
			? `Las que hay: ${general.map((g) => `«${g.label}» (${g.id})`).join(', ')}.`
			: 'Todavía no hay ninguna: se crean en el panel, Eventos › Roles y preguntas.';
	const id =
		typeof raw === 'number' ? raw : /^\d+$/.test(String(raw ?? '').trim()) ? Number(raw) : null;
	if (id !== null) {
		const byId = general.find((g) => g.id === id);
		if (byId) return byId;
		throw new ToolInputError(`No hay una pregunta general ${id}. ${list()}`);
	}
	const q = foldText(oneLine(raw, 200));
	if (!q) throw new ToolInputError(`Cada general va con su texto o su id. ${list()}`);
	const exact = general.filter(
		(g) => foldText(g.label) === q || (g.shortLabel && foldText(g.shortLabel) === q)
	);
	const found = exact.length ? exact : general.filter((g) => foldText(g.label).includes(q));
	if (found.length === 1) return found[0];
	throw new ToolInputError(
		found.length
			? `Hay varias generales que coinciden con «${oneLine(raw, 80)}»: ${found.map((g) => `«${g.label}» (${g.id})`).join(', ')}. Volvé a pedir con el id.`
			: `No encontré la pregunta general «${oneLine(raw, 80)}». ${list()}`
	);
}

/**
 * Una pregunta propia como la manda Claude → como la manda el editor del panel.
 * @param {unknown} item
 * @param {number} i
 * @param {readonly TicketType[]} types
 */
function ownInput(item, i, types) {
	const what = `pregunta propia ${i + 1}`;
	if (!item || typeof item !== 'object' || Array.isArray(item))
		throw new ToolInputError(`La ${what} es un objeto \`{ pregunta, tipo, … }\`.`);
	const q = /** @type {Record<string, unknown>} */ (item);
	const unknown = Object.keys(q).filter((k) => !OWN_FIELDS.includes(k));
	if (unknown.length)
		throw new ToolInputError(
			`La ${what} no lleva ${unknown.map((k) => `«${k.slice(0, 30)}»`).join(', ')}. Lo que sí: ${OWN_FIELDS.join(', ')}.`
		);
	const tipo = typeof q.tipo === 'string' ? q.tipo.trim() : '';
	// El nombre del conector (texto, opciones…) o el del panel (text, choice…), que muestra `leer`.
	const kind = KINDS.includes(tipo) ? KIND_IN[tipo] : isFieldKind(tipo) ? tipo : null;
	if (!kind) throw new ToolInputError(`El \`tipo\` de la ${what} es uno de: ${KINDS.join(', ')}.`);
	for (const k of /** @type {const} */ (['obligatoria', 'una_por_entrada']))
		if (q[k] !== undefined && typeof q[k] !== 'boolean')
			throw new ToolInputError(`\`${k}\` (${what}) va como \`true\` o \`false\`.`);
	if (q.opciones !== undefined && !Array.isArray(q.opciones))
		throw new ToolInputError(`\`opciones\` (${what}) es una lista de textos.`);
	for (const k of /** @type {const} */ (['minimo', 'maximo']))
		if (q[k] !== undefined && q[k] !== null && typeof q[k] !== 'number')
			throw new ToolInputError(`\`${k}\` (${what}) va como número.`);
	const ticketTypes = typeIdsOf(q.solo_para_tipos, types, what);
	const id = Number(q.id);
	return {
		...(Number.isSafeInteger(id) && id > 0 ? { id } : {}),
		label: typeof q.pregunta === 'string' ? q.pregunta : '',
		shortLabel: typeof q.etiqueta_corta === 'string' ? q.etiqueta_corta : '',
		kind,
		required: q.obligatoria === true,
		options: Array.isArray(q.opciones) ? q.opciones.map((o) => String(o ?? '')) : [],
		help: typeof q.ayuda === 'string' ? q.ayuda : '',
		low: typeof q.bajo === 'string' ? q.bajo : '',
		high: typeof q.alto === 'string' ? q.alto : '',
		min: typeof q.minimo === 'number' ? q.minimo : '',
		max: typeof q.maximo === 'number' ? q.maximo : '',
		perTicket: q.una_por_entrada === true,
		scope: ticketTypes.length ? 'some' : 'all',
		ticketTypes
	};
}

/**
 * Una pregunta propia guardada → como la manda el editor (para copiarla o compararla).
 * @param {SignupField} f
 * @param {string[]} ticketTypes
 */
const asPanelItem = (f, ticketTypes) => ({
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
	scope: ticketTypes.length ? 'some' : 'all',
	ticketTypes
});

/**
 * Una pregunta propia para comparar (y decir en el resumen), con las mismas claves antes y después.
 * @param {number | null} id
 * @param {Omit<SignupField, 'id'>} f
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
	ticketTypes: f.ticketTypes ?? []
});

/**
 * Los tipos de entrada de otro evento → los de este (por id y, si no, por nombre).
 * @param {readonly string[]} ids los del otro evento (`[]` = todos)
 * @param {readonly TicketType[]} from
 * @param {readonly TicketType[]} to
 * @returns {{ ids: string[], missing: string[] }} `missing`: los nombres que este no tiene
 */
export function mapTicketTypes(ids, from, to) {
	/** @type {string[]} */
	const out = [];
	/** @type {string[]} */
	const missing = [];
	for (const id of ids) {
		const name = from.find((t) => t.id === id)?.name ?? id;
		const t = to.find((x) => x.id === id) ?? to.find((x) => foldText(x.name) === foldText(name));
		if (t) {
			if (!out.includes(t.id)) out.push(t.id);
		} else missing.push(name);
	}
	const scope = validateFieldScope(
		{ scope: 'some', ticketTypes: out },
		to.map((t) => t.id)
	);
	return { ids: scope.ok ? scope.ticketTypes : [], missing };
}

/**
 * Lo que hay de las preguntas de un evento, en un texto corto (la `version`).
 * @param {readonly import('$lib/server/tickets/signupFields.js').StoredField[]} own
 * @param {readonly Chosen[]} chosen
 */
async function signature(own, chosen) {
	const text = canonicalJson({
		own: own.map((f) => [f.id, f.updatedAt, f.position]),
		chosen: chosen.map((c) => [c.id, c.ticketTypes])
	});
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return [...new Uint8Array(digest)]
		.slice(0, 8)
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

/**
 * Cuántas compras de un evento tienen respuestas guardadas.
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} slug
 */
async function answeredOrders(db, slug) {
	const row = await db
		.prepare(
			`SELECT COUNT(*) AS n FROM order_answers a JOIN orders o ON o.id = a.order_id
			WHERE o.event_slug = ?1`
		)
		.bind(slug)
		.first();
	return Number(row?.n ?? 0);
}

/**
 * Lo que haría `editar_evento` con `preguntas_de_compra`, ya validado. Tira {@link ToolInputError}.
 *
 * @param {ToolContext} ctx
 * @param {string} slug el evento
 * @param {string} title
 * @param {Record<string, unknown>} cambios
 */
export async function planQuestions(ctx, slug, title, cambios) {
	const others = Object.keys(cambios).filter((k) => k !== QUESTIONS_KEY);
	if (others.length)
		throw new ToolInputError(
			`\`${QUESTIONS_KEY}\` va solo: mandá ${others.map((k) => `«${k.slice(0, 30)}»`).join(', ')} en otra vista previa.`
		);
	const raw = cambios[QUESTIONS_KEY];
	if (!raw || typeof raw !== 'object' || Array.isArray(raw))
		throw new ToolInputError(`\`${QUESTIONS_KEY}\` es un objeto con ${KEYS.join(', ')}.`);
	const input = /** @type {Record<string, unknown>} */ (raw);
	const unknown = Object.keys(input).filter((k) => !KEYS.includes(k));
	if (unknown.length)
		throw new ToolInputError(
			`\`${QUESTIONS_KEY}\` no lleva ${unknown.map((k) => `«${k.slice(0, 30)}»`).join(', ')}. Lo que sí: ${KEYS.join(', ')}.`
		);
	const copy = input.copiar_de !== undefined;
	if (copy && (input.generales !== undefined || input.propias !== undefined))
		throw new ToolInputError(
			'`copiar_de` va solo (copia las generales y las propias del otro evento). Para cambiar algo después, otra vista previa.'
		);
	if (!copy && input.generales === undefined && input.propias === undefined)
		throw new ToolInputError(
			`\`${QUESTIONS_KEY}\` lleva \`generales\`, \`propias\` o \`copiar_de\`.`
		);
	// Como la pestaña Preguntas: solo eventos que venden entradas (o se inscriben) por el sitio.
	if (!(await getEventTickets(slug)))
		throw new ToolInputError(
			`«${title}» no vende entradas por el sitio: las preguntas de compra van en esa compra.`
		);

	const [own, general, chosen, types] = await Promise.all([
		listOwnFields(ctx.db, slug),
		listGeneralFields(ctx.db),
		chosenGeneral(ctx.db, slug),
		eventTicketTypes(slug)
	]);
	let base = await signature(own, chosen);
	/** @type {string[]} */
	const warnings = [];
	/** @type {Record<string, unknown>} */
	const inputs = {};

	/** @type {Chosen[] | null} lo que va a quedar elegido (null: no cambia) */
	let nextChosen = null;
	/** @type {Array<Record<string, unknown>> | null} las propias como las manda el editor (null: no cambian) */
	let nextOwn = null;

	if (copy) {
		const from = await findTarget(ctx, 'evento', String(input.copiar_de ?? ''));
		if (from.slug === slug) throw new ToolInputError('`copiar_de` es otro evento, no el mismo.');
		const [srcOwn, srcChosen, srcTypes] = await Promise.all([
			listOwnFields(ctx.db, from.slug),
			chosenGeneral(ctx.db, from.slug),
			eventTicketTypes(from.slug)
		]);
		base += `:${await signature(srcOwn, srcChosen)}`;
		inputs.copiar_de = from.slug;
		/** @param {string} label @param {string[]} ids */
		const mapped = (label, ids) => {
			const r = mapTicketTypes(ids, srcTypes, types);
			if (r.missing.length) {
				const names = r.missing.map((n) => `«${n}»`).join(', ');
				warnings.push(
					r.ids.length
						? `«${label}»: ${names} no está en este evento; queda para ${scopeWords(r.ids, types)}.`
						: `«${label}» era solo para ${names}, que este evento no tiene: queda para todas las entradas. Acotala después si hace falta.`
				);
			}
			return r.ids;
		};
		const labelOf = (/** @type {number} */ id) =>
			general.find((g) => g.id === id)?.label ?? String(id);
		nextChosen = srcChosen.map((c) => ({
			id: c.id,
			ticketTypes: mapped(labelOf(c.id), c.ticketTypes)
		}));
		nextOwn = keepIds(
			srcOwn.map((f) => asPanelItem(f, mapped(f.label, f.ticketTypes ?? []))),
			own
		);
		inputs.generales = nextChosen;
		if (!srcOwn.length && !srcChosen.length)
			warnings.push(
				`«${from.object.title}» no tiene preguntas de compra: este evento queda sin ninguna.`
			);
	} else {
		if (input.generales !== undefined) {
			if (!Array.isArray(input.generales) || input.generales.length > MAX_GENERAL_FIELDS)
				throw new ToolInputError(
					'`generales` es la lista entera de las que usa el evento: `[{ pregunta, solo_para_tipos? }]` (o solo los textos); vacía, ninguna.'
				);
			/** @type {Chosen[]} */
			const list = [];
			for (const item of input.generales) {
				/** @type {Record<string, unknown>} */
				const obj =
					item && typeof item === 'object' && !Array.isArray(item)
						? /** @type {Record<string, unknown>} */ (item)
						: { pregunta: item };
				const extra = Object.keys(obj).filter((k) => !['pregunta', 'solo_para_tipos'].includes(k));
				if (extra.length)
					throw new ToolInputError(
						`Cada general va como \`{ pregunta, solo_para_tipos? }\` (no lleva ${extra.map((k) => `«${k.slice(0, 30)}»`).join(', ')}).`
					);
				const g = findGeneral(obj.pregunta, general);
				if (list.some((c) => c.id === g.id))
					throw new ToolInputError(`La general «${g.label}» está dos veces.`);
				list.push({ id: g.id, ticketTypes: typeIdsOf(obj.solo_para_tipos, types, `«${g.label}»`) });
			}
			nextChosen = list;
			inputs.generales = list;
		}
		if (input.propias !== undefined) {
			if (!Array.isArray(input.propias))
				throw new ToolInputError(
					'`propias` es la lista entera de las preguntas del evento, en orden (vacía: ninguna).'
				);
			nextOwn = keepIds(
				input.propias.map((item, i) => ownInput(item, i, types)),
				own
			);
		}
	}

	/** @type {Array<{ campo: string, antes: string, despues: string }>} */
	const changes = [];
	const generalsChanged =
		nextChosen !== null && canonicalJson(nextChosen) !== canonicalJson(chosen);
	if (nextChosen && generalsChanged) {
		const old = new Map(chosen.map((c) => [c.id, c]));
		const labelOf = (/** @type {number} */ id) =>
			`«${general.find((g) => g.id === id)?.label ?? id}»`;
		for (const c of nextChosen) {
			const was = old.get(c.id);
			if (!was)
				changes.push({
					campo: 'pregunta general que se suma',
					antes: '',
					despues: `${labelOf(c.id)} (${scopeWords(c.ticketTypes, types)})`
				});
			else if (canonicalJson(was.ticketTypes) !== canonicalJson(c.ticketTypes))
				changes.push({
					campo: `entradas de la general ${labelOf(c.id)}`,
					antes: scopeWords(was.ticketTypes, types),
					despues: scopeWords(c.ticketTypes, types)
				});
		}
		const next = new Set(nextChosen.map((c) => c.id));
		for (const c of chosen)
			if (!next.has(c.id))
				changes.push({
					campo: 'pregunta general que se deja de usar',
					antes: labelOf(c.id),
					despues: '(no se pregunta más en este evento)'
				});
		const kept = chosen.filter((c) => next.has(c.id)).map((c) => c.id);
		const order = nextChosen.filter((c) => old.has(c.id)).map((c) => c.id);
		if (kept.join() !== order.join())
			changes.push({
				campo: 'orden de las generales',
				antes: chosen.map((c) => labelOf(c.id)).join(', '),
				despues: nextChosen.map((c) => labelOf(c.id)).join(', ')
			});
	}

	let ownChanged = false;
	if (nextOwn) {
		if (nextOwn.length > MAX_EVENT_FIELDS)
			throw new ToolInputError(`Hasta ${MAX_EVENT_FIELDS} preguntas propias por evento.`);
		const checked = validateFieldList(
			nextOwn,
			types.map((t) => t.id)
		);
		if (!checked.ok)
			throw new ToolInputError(
				`${checked.message} ${Object.entries(checked.errors)
					.map(([i, e]) => `Pregunta propia ${Number(i) + 1}: ${Object.values(e).join(' ')}`)
					.join(' ')}`
			);
		const known = new Set(own.map((f) => f.id));
		const before = own.map((f) => comparable(f.id, f));
		const after = checked.wanted.map((w, i) =>
			comparable(w.id !== null && known.has(w.id) ? w.id : -1 - i, w.field)
		);
		/** @param {ReturnType<typeof comparable>} q */
		const text = (q) =>
			`${questionText(/** @type {any} */ (q))}${q.shortLabel ? ` [${q.shortLabel}]` : ''}; ${scopeWords(q.ticketTypes, types)}${q.perTicket ? ', una por entrada' : ''}`;
		const own2 = questionChanges(before, after, text).map((c) => ({
			...c,
			campo: c.campo
				.replace(/^pregunta/, 'pregunta propia')
				.replace(/^orden de las preguntas/, 'orden de las propias')
		}));
		ownChanged = own2.length > 0;
		changes.push(...own2);
		// La huella: las propias como van a quedar (con los ids que se mantienen).
		inputs.propias = after;
	}

	if (!changes.length) throw new ToolInputError('Eso ya está así: no hay nada para cambiar.');
	const touchesAnswers = changes.some((c) => c.antes);
	if (touchesAnswers) {
		const n = await answeredOrders(ctx.db, slug);
		if (n > 0)
			warnings.push(
				`Ya ${n === 1 ? 'hay 1 compra' : `hay ${n} compras`} con respuestas: no cambian (cada una tiene las preguntas como estaban al comprar). Una propia que se saca se recupera desde Actividad.`
			);
	}

	const path = (/** @type {string} */ action) =>
		`/admin/eventos/${encodeURIComponent(slug)}/preguntas?/${action}`;
	return {
		head: `Cambiar las preguntas de compra de «${title}»:`,
		links: { panel: eventHref(slug, 'preguntas'), publico: `/calendario/${slug}` },
		inputs: { [QUESTIONS_KEY]: inputs },
		base: `preguntas:${base}`,
		changes,
		warnings,
		/** @param {ToolContext} c @returns {Promise<import('./edicion.js').ApplyResult>} */
		apply: async (c) => {
			const { actions } =
				await import('../../../routes/(authed)/admin/eventos/[slug]/preguntas/+page.server.js');
			if (nextChosen && generalsChanged) {
				const form = new FormData();
				for (const g of nextChosen) {
					form.append('general', String(g.id));
					if (g.ticketTypes.length) {
						form.set(`scope_${g.id}`, 'some');
						for (const t of g.ticketTypes) form.append(`ticket_types_${g.id}`, t);
					}
				}
				const r = await runPanelAction(c, actions.setGeneral, {
					path: path('setGeneral'),
					params: { slug },
					form
				});
				if (isFail(r)) return { ok: false, stale: false, message: failMessage(r, 'general') };
			}
			if (nextOwn && ownChanged) {
				const form = new FormData();
				form.set('questions', JSON.stringify(nextOwn));
				const r = await runPanelAction(c, actions.saveFields, {
					path: path('saveFields'),
					params: { slug },
					form
				});
				if (isFail(r)) return { ok: false, stale: false, message: failMessage(r, 'fields') };
			}
			return { ok: true, warnings: [] };
		}
	};
}
