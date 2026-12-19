/**
 * Gastos y reparto de un evento desde el conector de Claude (docs/conector-claude.md, «Cambios»;
 * decisión 0070: el conector hace todo menos mover plata): `editar_evento` con `cambios.gastos`,
 * solo (sin otros cambios del evento). Lo mismo que cargar a mano en la pestaña Gastos y reparto:
 *
 * - `contrataciones`: con monto fijo o con un % de las ventas (qué entradas cuentan, cuánto cuenta
 *   un pase, el mínimo), del equipo o no, y quién pagó;
 * - `otros_gastos` y `otros_ingresos`.
 *
 * Cada lista es la lista entera: el renglón que falta se saca. Un renglón con el `id` que da
 * `gastos` se mantiene, y lo que no se manda queda como estaba. Es anotar la cuenta, no mover
 * plata: nada de cobrar, reembolsar ni donar. La validación es la del panel (`cleanAccount`) y
 * `aplicar` guarda por la acción «Guardar» de la página (con su versión y su anotación en
 * Actividad, `event_account.save`). Con la cuenta cerrada, no: hay que reabrirla en el panel.
 */
import { eventHref } from '$lib/admin/nav.js';
import {
	CAJA,
	CAJA_LABEL,
	cleanAccount,
	computeAccount,
	feeSummaryText,
	newFee,
	partNames,
	shownAccount,
	suggestShare
} from '$lib/admin/reparto.js';
import { MISSING_MIGRATION } from '$lib/server/tickets/cuentas.js';
import { getEventTickets } from '$lib/server/tickets/events.js';
import { formatARS, formatSignedARS } from '$lib/utils/money.js';
import { foldText } from '$lib/utils/text.js';
import { eventAccountState } from './gastos.js';
import { failMessage, isFail, oneLine, runPanelAction } from './objetos.js';
import { ToolInputError } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('$lib/admin/reparto.js').AccountData} AccountData */
/** @typedef {import('$lib/admin/reparto.js').Fee} Fee */
/** @typedef {{ id: string, name: string, price: number }} TicketType */

/** La clave de `cambios`. */
export const GASTOS_KEY = 'gastos';

/** Las listas que se cambian, y las claves de cada renglón. */
const LISTS = /** @type {const} */ ({
	contrataciones: [
		'id',
		'concepto',
		'cobra',
		'monto',
		'porcentaje',
		'minimo',
		'entradas',
		'del_equipo',
		'lo_deja_en_la_caja',
		'pago',
		'pagado_el'
	],
	otros_gastos: ['id', 'concepto', 'monto', 'pago', 'pagado_el'],
	otros_ingresos: ['id', 'concepto', 'monto', 'lo_tiene']
});
const LIST_KEYS = /** @type {(keyof typeof LISTS)[]} */ (Object.keys(LISTS));

/** Cómo se explica en las herramientas (la descripción de `cambios`). */
export const GASTOS_TEXT =
	' Gastos y reparto de un evento que vende entradas (`editar_evento`, solo, sin otros cambios; ' +
	'anota la cuenta, no mueve plata; con la cuenta cerrada, no): `gastos: { contrataciones?, ' +
	'otros_gastos?, otros_ingresos? }`, cada una la lista entera (el renglón que falta se saca; con ' +
	'el `id` que da `gastos`, lo que no mandás queda como estaba). Contratación: `{ id?, concepto, ' +
	'cobra: fijo | ventas, monto? (fijo), porcentaje?, minimo?, entradas?: todas | [tipo | { tipo, ' +
	'cuenta? }], del_equipo?, lo_deja_en_la_caja?, pago?, pagado_el? }`: con `ventas`, cobra el ' +
	'`porcentaje` de las ventas de las `entradas` (por nombre; un pase que cubre otros bloques cuenta ' +
	'en parte: `cuenta` en %, sin él lo sugiere según los precios) y nunca menos que `minimo`. ' +
	'Gasto: `{ id?, concepto, monto, pago?, pagado_el? }`; ingreso: `{ id?, concepto, monto, ' +
	'lo_tiene? }`. `pago` / `lo_tiene`: «Caja KV», el nombre de una parte del reparto u otro nombre ' +
	'(vacío: falta pagar); `pagado_el`: AAAA-MM-DD. La vista previa muestra lo que cobra cada ' +
	'contratación y la ganancia estimada.';

/**
 * ¿`cambios` trae Gastos y reparto?
 * @param {unknown} cambios
 */
export const hasGastos = (cambios) =>
	Boolean(cambios && typeof cambios === 'object' && Object.hasOwn(cambios, GASTOS_KEY));

/** @param {string[]} keys */
const quoted = (keys) => keys.map((k) => `«${k.slice(0, 30)}»`).join(', ');

/** Un id nuevo para un renglón (como los de la página). */
const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8);

/**
 * Un número ≥ 0 (o un error claro).
 * @param {unknown} v @param {string} what @param {number} [max]
 */
function amount(v, what, max = Number.MAX_SAFE_INTEGER) {
	const n = typeof v === 'string' ? Number(v.replace(/[$\s]/g, '').replace(',', '.')) : Number(v);
	if (!Number.isFinite(n) || n < 0 || n > max)
		throw new ToolInputError(`${what}: un número entre 0 y ${max === 100 ? 100 : 'mucho'}.`);
	return n;
}

/**
 * Quién pagó o tiene la plata: la Caja KV, una parte del reparto (por su nombre) u otro nombre.
 * @param {unknown} v @param {AccountData} account
 */
function who(v, account) {
	const name = oneLine(v, 120);
	if (!name) return '';
	const key = foldText(name);
	if (key === foldText(CAJA_LABEL) || key === 'caja' || key === 'caja kv') return CAJA;
	const names = partNames(account.parts);
	const i = names.findIndex((n) => foldText(n) === key);
	return i >= 0 ? account.parts[i].id : name;
}

/** @param {unknown} v @param {string} what */
function day(v, what) {
	const s = oneLine(v, 10);
	if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ToolInputError(`${what}: AAAA-MM-DD.`);
	return s;
}

/**
 * Qué entradas cuentan: «todas» o una lista de tipos (por nombre o id), cada uno con su parte
 * (`cuenta`); sin ella, la sugerida según los precios, como al marcarlo en la página.
 * @param {unknown} raw @param {TicketType[]} types @param {string} what
 * @returns {{ allTypes: boolean, types: { id: string, share: number }[] }}
 */
function chosenTypes(raw, types, what) {
	if (raw === 'todas' || raw === 'Todas' || raw == null) return { allTypes: true, types: [] };
	if (!Array.isArray(raw) || !raw.length)
		throw new ToolInputError(`${what}: \`entradas\` es «todas» o una lista de tipos de entrada.`);
	/** @type {{ id: string, share: number }[]} */
	const chosen = [];
	for (const item of raw.slice(0, 50)) {
		const q = oneLine(typeof item === 'string' ? item : item?.tipo, 120);
		const type =
			types.find((t) => t.id === q) ?? types.find((t) => foldText(t.name) === foldText(q));
		if (!type)
			throw new ToolInputError(
				`${what}: no hay un tipo de entrada «${q}». Los de este evento: ${types.map((t) => t.name).join(', ') || 'ninguno'}.`
			);
		if (chosen.some((c) => c.id === type.id)) continue;
		const share =
			typeof item === 'object' && item?.cuenta != null
				? amount(item.cuenta, `${what}, cuánto cuenta ${type.name}`, 100)
				: suggestShare(types, chosen, type.id);
		chosen.push({ id: type.id, share });
	}
	return { allTypes: false, types: chosen };
}

/**
 * Un renglón pedido: sus claves conocidas, y el de antes si trae un `id` que existe.
 * @template {{ id: string }} T
 * @param {unknown} raw @param {readonly string[]} keys @param {T[]} before @param {string} what
 */
function row(raw, keys, before, what) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw))
		throw new ToolInputError(`${what}: cada renglón es un objeto.`);
	const r = /** @type {Record<string, unknown>} */ (raw);
	const unknown = Object.keys(r).filter((k) => !keys.includes(k));
	if (unknown.length)
		throw new ToolInputError(`${what} no lleva ${quoted(unknown)}. Lo que sí: ${keys.join(', ')}.`);
	const id = oneLine(r.id, 40);
	const old = id ? before.find((x) => x.id === id) : undefined;
	if (id && !old)
		throw new ToolInputError(
			`${what}: no hay un renglón con id «${id}» (los da \`gastos\`). Para uno nuevo, sin id.`
		);
	if (!old && !oneLine(r.concepto, 120))
		throw new ToolInputError(`${what}: falta \`concepto\` (quién y qué).`);
	return { r, old };
}

/**
 * La lista de contrataciones que queda.
 * @param {unknown[]} list @param {AccountData} account @param {TicketType[]} types
 * @returns {Fee[]}
 */
function nextFees(list, account, types) {
	return list.map((raw, i) => {
		const what = `Contratación ${i + 1}`;
		const { r, old } = row(raw, LISTS.contrataciones, account.fees, what);
		/** @type {Fee} */
		const f = old ? { ...old } : newFee({ id: newId() });
		if (r.concepto !== undefined) f.concept = oneLine(r.concepto, 120);
		if (r.cobra !== undefined) {
			if (r.cobra !== 'fijo' && r.cobra !== 'ventas')
				throw new ToolInputError(`${what}: \`cobra\` es «fijo» o «ventas».`);
			f.pay = r.cobra;
		} else if (!old && (r.porcentaje !== undefined || r.entradas !== undefined)) f.pay = 'ventas';
		if (r.monto !== undefined) f.amount = Math.round(amount(r.monto, `${what}, monto`));
		if (r.porcentaje !== undefined) f.pct = amount(r.porcentaje, `${what}, porcentaje`, 100);
		if (r.minimo !== undefined) f.minAmount = Math.round(amount(r.minimo, `${what}, mínimo`));
		if (r.entradas !== undefined) Object.assign(f, chosenTypes(r.entradas, types, what));
		if (r.del_equipo !== undefined) f.team = r.del_equipo === true;
		if (r.lo_deja_en_la_caja !== undefined)
			f.keep = r.lo_deja_en_la_caja === true ? 'caja' : 'cobra';
		if (r.pago !== undefined) f.paidBy = who(r.pago, account);
		if (r.pagado_el !== undefined) f.paidAt = day(r.pagado_el, `${what}, pagado_el`);
		if (f.pay === 'ventas' && !(f.pct > 0))
			throw new ToolInputError(`${what}: con \`cobra: ventas\` falta \`porcentaje\`.`);
		return f;
	});
}

/**
 * Lo de una contratación en palabras, con lo que cobra hoy.
 * @param {Fee} f @param {ReturnType<typeof computeAccount>['feeCosts'][number] | undefined} cost
 * @param {(id: string) => string} typeName
 */
function feeText(f, cost, typeName) {
	const base = feeSummaryText(f, cost, typeName, { shares: true });
	const extra = [
		f.team ? (f.keep === 'caja' ? 'del equipo, lo deja en la caja' : 'del equipo') : '',
		f.paidBy ? `pagó ${f.paidBy === CAJA ? CAJA_LABEL : f.paidBy}` : ''
	].filter(Boolean);
	const now = f.pay === 'ventas' ? ` → hoy ${formatARS(cost?.amount ?? 0)}` : '';
	return `${base}${now}${extra.length ? ` (${extra.join(', ')})` : ''}`;
}

/**
 * Lo que cambia en una lista: cada renglón nuevo, cambiado o que se saca.
 * @template {{ id: string, concept: string }} T
 * @param {string} label @param {T[]} before @param {T[]} after @param {(x: T, side: 'antes' | 'despues') => string} text
 */
function lineChanges(label, before, after, text) {
	/** @type {{ campo: string, antes: string, despues: string }[]} */
	const out = [];
	for (const x of after) {
		const old = before.find((b) => b.id === x.id);
		const now = text(x, 'despues');
		const was = old ? text(old, 'antes') : '';
		if (old && was === now && old.concept === x.concept) continue;
		out.push({ campo: `${label} «${x.concept || 'sin nombre'}»`, antes: was, despues: now });
	}
	for (const b of before) {
		if (after.some((x) => x.id === b.id)) continue;
		out.push({
			campo: `${label} «${b.concept || 'sin nombre'}»`,
			antes: text(b, 'antes'),
			despues: 'se saca'
		});
	}
	return out;
}

/**
 * Lo que haría `editar_evento` con `cambios.gastos`, ya validado.
 * @param {ToolContext} ctx
 * @param {string} slug
 * @param {string} title
 * @param {Record<string, unknown>} cambios
 */
export async function planGastos(ctx, slug, title, cambios) {
	const others = Object.keys(cambios).filter((k) => k !== GASTOS_KEY);
	if (others.length)
		throw new ToolInputError(
			`\`${GASTOS_KEY}\` va solo: mandá ${quoted(others)} en otra vista previa.`
		);
	const raw = cambios[GASTOS_KEY];
	if (!raw || typeof raw !== 'object' || Array.isArray(raw))
		throw new ToolInputError(`\`${GASTOS_KEY}\` es un objeto con ${LIST_KEYS.join(', ')}.`);
	const input = /** @type {Record<string, unknown>} */ (raw);
	const unknown = Object.keys(input).filter((k) => !LIST_KEYS.includes(/** @type {any} */ (k)));
	if (unknown.length)
		throw new ToolInputError(
			`\`${GASTOS_KEY}\` no lleva ${quoted(unknown)}. Lo que sí: ${LIST_KEYS.join(', ')}.`
		);
	const given = LIST_KEYS.filter((k) => input[k] !== undefined);
	if (!given.length) throw new ToolInputError(`Falta qué cambiar: ${LIST_KEYS.join(', ')}.`);
	for (const k of given)
		if (!Array.isArray(input[k]))
			throw new ToolInputError(`\`${k}\` es la lista entera (puede ser vacía).`);

	const config = await getEventTickets(slug);
	if (!config) throw new ToolInputError(`«${title}» no vende entradas: no tiene Gastos y reparto.`);
	const { ready, income, rule, saved, closing } = await eventAccountState(ctx, slug);
	if (!ready) throw new ToolInputError(MISSING_MIGRATION);
	if (closing)
		throw new ToolInputError(
			`La cuenta de «${title}» está cerrada: para cambiarla, hay que reabrirla en el panel (${eventHref(slug, 'gastos')}).`
		);
	const before = shownAccount(saved?.data, rule);
	const types = config.types.map((t) => ({ id: t.id, name: t.name, price: t.price }));
	/** @param {string} id */
	const typeName = (id) => types.find((t) => t.id === id)?.name ?? id;

	const list = (/** @type {keyof typeof LISTS} */ k) => /** @type {unknown[]} */ (input[k]);
	const draft = {
		...before,
		...(input.contrataciones !== undefined
			? { fees: nextFees(list('contrataciones'), before, types) }
			: {}),
		...(input.otros_gastos !== undefined
			? {
					expenses: list('otros_gastos').map((x, i) => {
						const what = `Gasto ${i + 1}`;
						const { r, old } = row(x, LISTS.otros_gastos, before.expenses, what);
						const e = old
							? { ...old }
							: { id: newId(), concept: '', amount: 0, paidBy: '', paidAt: '' };
						if (r.concepto !== undefined) e.concept = oneLine(r.concepto, 120);
						if (r.monto !== undefined) e.amount = Math.round(amount(r.monto, `${what}, monto`));
						if (r.pago !== undefined) e.paidBy = who(r.pago, before);
						if (r.pagado_el !== undefined) e.paidAt = day(r.pagado_el, `${what}, pagado_el`);
						return e;
					})
				}
			: {}),
		...(input.otros_ingresos !== undefined
			? {
					otherIncome: list('otros_ingresos').map((x, i) => {
						const what = `Ingreso ${i + 1}`;
						const { r, old } = row(x, LISTS.otros_ingresos, before.otherIncome, what);
						const e = old ? { ...old } : { id: newId(), concept: '', amount: 0, heldBy: CAJA };
						if (r.concepto !== undefined) e.concept = oneLine(r.concepto, 120);
						if (r.monto !== undefined) e.amount = Math.round(amount(r.monto, `${what}, monto`));
						if (r.lo_tiene !== undefined) e.heldBy = who(r.lo_tiene, before) || CAJA;
						return e;
					})
				}
			: {})
	};
	// La validación del panel (recorta textos y listas, completa lo que falta).
	const after = cleanAccount(draft);
	const was = computeAccount(income, before);
	const now = computeAccount(income, after);
	/** @param {string} id @param {'antes' | 'despues'} side */
	const costOf = (id, side) => {
		const acc = side === 'antes' ? before : after;
		const res = side === 'antes' ? was : now;
		return res.feeCosts[acc.fees.findIndex((f) => f.id === id)];
	};
	/** @param {string} w */
	const whoText = (w) => (w === CAJA ? CAJA_LABEL : w);
	const changes = [
		...lineChanges('contratación', before.fees, after.fees, (f, side) =>
			feeText(f, costOf(f.id, side), typeName)
		),
		...lineChanges('gasto', before.expenses, after.expenses, (x) =>
			[formatARS(x.amount), x.paidBy ? `pagó ${whoText(x.paidBy)}` : 'falta pagar'].join(', ')
		),
		...lineChanges(
			'ingreso',
			before.otherIncome,
			after.otherIncome,
			(x) => `${formatARS(x.amount)}, lo tiene ${whoText(x.heldBy || CAJA)}`
		)
	];
	if (!changes.length) throw new ToolInputError('Eso ya está así: no hay nada para cambiar.');
	/** @param {string} campo @param {string} a @param {string} b */
	const total = (campo, a, b) => (a === b ? [] : [{ campo, antes: a, despues: b }]);
	changes.push(
		...total('Contrataciones', formatARS(was.feesTotal), formatARS(now.feesTotal)),
		...total('Otros gastos', formatARS(was.expensesTotal), formatARS(now.expensesTotal)),
		...total('Otros ingresos', formatARS(was.otherIncome), formatARS(now.otherIncome)),
		...total('Ganancia estimada', formatSignedARS(was.profit), formatSignedARS(now.profit))
	);
	/** @type {string[]} */
	const warnings = [];
	if (!saved)
		warnings.push(
			'La cuenta todavía no estaba guardada: se guarda con la regla del lugar que muestra el panel.'
		);
	if (now.split.problem) warnings.push(`El reparto queda con un problema: ${now.split.problem}`);
	const version = saved?.version ?? 0;
	return {
		head: `Cambiar Gastos y reparto de «${title}»:`,
		links: { panel: eventHref(slug, 'gastos') },
		// La huella va con lo pedido (los ids nuevos se eligen al guardar).
		inputs: { [GASTOS_KEY]: JSON.parse(JSON.stringify(input)) },
		base: `gastos:${version}`,
		changes,
		warnings,
		/** @param {ToolContext} c @returns {Promise<import('./edicion.js').ApplyResult>} */
		apply: async (c) => {
			const { actions } =
				await import('../../../routes/(authed)/admin/eventos/[slug]/gastos/+page.server.js');
			const form = new FormData();
			form.set('data', JSON.stringify(after));
			form.set('version', String(version));
			const r = await runPanelAction(c, actions.guardar, {
				path: `/admin/eventos/${encodeURIComponent(slug)}/gastos?/guardar`,
				params: { slug },
				form
			});
			if (isFail(r))
				return {
					ok: false,
					stale: /** @type {any} */ (r).status === 409,
					message: failMessage(r)
				};
			return { ok: true, warnings: [] };
		}
	};
}
