/**
 * «¿Es esta persona?» en «Vender en puerta» (modo puerta del panel, solo admins): mientras quien
 * vende escribe el nombre, sugiere personas que ya compraron o que tienen cuenta con ese nombre,
 * para que la venta en la puerta lleve su mail (las entradas por mail y, después, la encuesta)
 * sin que nadie lo tipee. Ver docs/tickets.md, «¿Es esta persona?».
 *
 * - **Qué viaja al navegador**: solo nombre, pronombres, el último evento al que compró, si tiene
 *   cuenta y los últimos 3 dígitos del DNI que ya tenemos (como «Buscar persona»), con una
 *   referencia opaca (`o:<id de una orden>` o `a:<id de una cuenta>`). **Nunca** el mail, el
 *   teléfono ni el DNI completo.
 * - **Al vender**, el servidor resuelve la referencia (`resolvePersonRef`) y pone en la orden el
 *   mail de esa persona, si tiene su cuenta (`account_id`) y, si quien vende dejó el DNI vacío, el
 *   DNI que ya tenemos (`storedDnis`: el de su última compra aprobada que lo tenga).
 * - De dónde salen: órdenes aprobadas con mail (agrupadas por mail, el nombre más reciente que
 *   coincide) y cuentas vivas (ni borradas ni suspendidas) con nombre guardado para la compra
 *   (`preferences.savedBuyer`, solo `name` y `pronouns`: el DNI guardado en la cuenta no se lee;
 *   el DNI sale solo de las órdenes, que les admins ya ven).
 * - Coincide si cada palabra de lo escrito es el comienzo de una palabra del nombre, sin tildes ni
 *   mayúsculas (`foldText`). Desde 3 letras, como mucho {@link PERSON_SUGGEST_MAX}.
 */
import { foldText } from '$lib/utils/text.js';
import { hitRateLimit } from '$lib/server/db/rateLimit.js';
import { sha256Hex } from '$lib/server/hash.js';
import { getEventInfo } from './events.js';
import { dniTail } from './door.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */

/** Cuántas sugerencias como máximo. */
export const PERSON_SUGGEST_MAX = 5;
/** Desde cuántas letras se sugiere. */
export const PERSON_SUGGEST_MIN = 3;
/** Pedidos de sugerencias por admin: 60 por minuto (se escribe con pausa: sobra). */
export const PERSON_SUGGEST_RATE_LIMIT = { limit: 60, windowSeconds: 60 };

/**
 * Una sugerencia, tal como viaja al navegador (sin mail, teléfono ni DNI completo: `dniTail` son
 * los últimos 3 dígitos, o '' si no tenemos su DNI).
 * @typedef {{ ref: string, name: string, pronouns: string, lastEvent: string | null,
 *   hasAccount: boolean, dniTail: string }} PersonSuggestion
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {string} s */
const words = (s) =>
	foldText(s)
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);

/**
 * Si `name` coincide con lo escrito: cada palabra de `query` es el comienzo de alguna palabra del
 * nombre (sin tildes ni mayúsculas). «mar» → «Mariana», «Ana María»; «ana» no → «Mariana».
 *
 * @param {string} name
 * @param {string} query
 * @returns {0 | 1 | null} 0 si el nombre empieza con lo escrito, 1 si coincide en otra palabra,
 *   `null` si no coincide
 */
export function nameMatch(name, query) {
	const q = words(query);
	if (!q.length) return null;
	const w = words(name);
	if (!q.every((part) => w.some((x) => x.startsWith(part)))) return null;
	return foldText(name).startsWith(q.join(' ')) ? 0 : 1;
}

/**
 * Elige las sugerencias (pura: los tests la llaman con filas inventadas).
 *
 * @param {{ id: string, name: string, pronouns: string | null, email: string,
 *   eventSlug: string, at: number, accountId: string | null }[]} orders aprobadas, con mail
 *   normalizado, de la más nueva a la más vieja
 * @param {{ id: string, email: string, name: string, pronouns: string | null }[]} accounts
 * @param {string} query
 * @param {number} [max]
 * @returns {{ ref: string, email: string, name: string, pronouns: string,
 *   eventSlug: string | null, hasAccount: boolean, rank: number, at: number }[]} `email` es solo
 *   para el servidor: no va al navegador
 */
export function pickPeople(orders, accounts, query, max = PERSON_SUGGEST_MAX) {
	/** @type {Map<string, ReturnType<typeof pickPeople>[number]>} */
	const byEmail = new Map();
	/** Mails con alguna orden (coincida o no): una cuenta con ese mail no se suma aparte. */
	const latest = new Map();
	/** Los pronombres más nuevos (no vacíos) de cada mail, para quien vino sin ellos. */
	const pronounsOf = new Map();
	for (const o of orders) {
		if (!latest.has(o.email)) latest.set(o.email, o);
		if (o.pronouns?.trim() && !pronounsOf.has(o.email)) pronounsOf.set(o.email, o.pronouns.trim());
		if (byEmail.has(o.email)) continue;
		const rank = nameMatch(o.name, query);
		if (rank === null) continue;
		const newest = latest.get(o.email);
		byEmail.set(o.email, {
			// La referencia es la orden más nueva de ese mail (su mail es el que se usa).
			ref: `o:${newest.id}`,
			email: o.email,
			name: o.name,
			pronouns: o.pronouns ?? '',
			eventSlug: newest.eventSlug,
			hasAccount: Boolean(newest.accountId),
			rank,
			at: newest.at
		});
	}
	for (const a of accounts) {
		if (a.pronouns?.trim() && !pronounsOf.has(a.email)) pronounsOf.set(a.email, a.pronouns.trim());
		const found = byEmail.get(a.email);
		if (found) {
			found.hasAccount = true;
			continue;
		}
		const rank = nameMatch(a.name, query);
		if (rank === null) continue;
		const bought = latest.get(a.email);
		byEmail.set(a.email, {
			ref: bought ? `o:${bought.id}` : `a:${a.id}`,
			email: a.email,
			name: a.name,
			pronouns: a.pronouns ?? '',
			eventSlug: bought?.eventSlug ?? null,
			hasAccount: true,
			rank,
			at: bought?.at ?? 0
		});
	}
	// Sin pronombres en la compra que coincidió: los de su compra más nueva que los tenga o los
	// guardados en su cuenta (para completarlos al elegirla).
	for (const p of byEmail.values()) if (!p.pronouns) p.pronouns = pronounsOf.get(p.email) ?? '';
	return [...byEmail.values()].sort((x, y) => x.rank - y.rank || y.at - x.at).slice(0, max);
}

/**
 * El DNI que ya tenemos de cada mail: el de su compra aprobada más nueva que lo tenga. Solo de las
 * órdenes (les admins ya lo ven ahí); el DNI guardado en una cuenta no se lee (docs/cuentas.md).
 * Solo para el servidor: al navegador van los últimos 3 dígitos.
 *
 * @param {D1Database} db
 * @param {string[]} emails normalizados (minúsculas, sin espacios)
 * @returns {Promise<Map<string, string>>}
 */
export async function storedDnis(db, emails) {
	/** @type {Map<string, string>} */
	const out = new Map();
	const list = [...new Set(emails.filter(Boolean))];
	if (!list.length) return out;
	const { results } = await db
		.prepare(
			`SELECT lower(trim(buyer_email)) AS email, buyer_dni AS dni FROM orders
			WHERE status = 'approved' AND trim(coalesce(buyer_dni, '')) <> ''
				AND lower(trim(buyer_email)) IN (${list.map((_, i) => `?${i + 1}`).join(', ')})
			ORDER BY created_at DESC`
		)
		.bind(...list)
		.all();
	for (const r of results ?? []) {
		const email = String(r.email);
		if (!out.has(email)) out.set(email, String(r.dni));
	}
	return out;
}

/**
 * Las sugerencias para lo escrito (vacío con menos de {@link PERSON_SUGGEST_MIN} letras).
 *
 * @param {D1Database} db
 * @param {string} query
 * @returns {Promise<PersonSuggestion[]>}
 */
export async function suggestPeople(db, query) {
	const q = String(query ?? '').slice(0, 80);
	if (foldText(q).replace(/\s/g, '').length < PERSON_SUGGEST_MIN) return [];
	const [orders, accounts] = await db.batch([
		db.prepare(
			`SELECT id, buyer_name AS name, buyer_pronouns AS pronouns,
				lower(trim(buyer_email)) AS email, event_slug AS eventSlug, created_at AS at,
				account_id AS accountId
			FROM orders WHERE status = 'approved' AND trim(buyer_email) <> ''
			ORDER BY created_at DESC`
		),
		db.prepare(
			`SELECT id, email, json_extract(preferences, '$.savedBuyer.name') AS name,
				json_extract(preferences, '$.savedBuyer.pronouns') AS pronouns
			FROM accounts
			WHERE deleted_at IS NULL AND suspended_at IS NULL
				AND json_extract(preferences, '$.savedBuyer.name') IS NOT NULL`
		)
	]);
	const picked = pickPeople(
		/** @type {any[]} */ (orders.results ?? []),
		/** @type {any[]} */ (accounts.results ?? []).filter((a) => typeof a.name === 'string'),
		q
	);
	// Quien compró y tiene cuenta con ese mail aunque no tenga nombre guardado.
	const unknown = picked.filter((p) => !p.hasAccount).map((p) => p.email);
	if (unknown.length) {
		const { results } = await db
			.prepare(
				`SELECT email FROM accounts WHERE deleted_at IS NULL AND suspended_at IS NULL
				AND email IN (${unknown.map((_, i) => `?${i + 1}`).join(', ')})`
			)
			.bind(...unknown)
			.all();
		const withAccount = new Set((results ?? []).map((r) => String(r.email)));
		for (const p of picked) if (withAccount.has(p.email)) p.hasAccount = true;
	}
	const dnis = await storedDnis(
		db,
		picked.map((p) => p.email)
	);
	/** @type {Map<string, string | null>} */
	const titles = new Map();
	await Promise.all(
		[...new Set(picked.map((p) => p.eventSlug).filter(Boolean))].map(async (slug) => {
			const info = await getEventInfo(/** @type {string} */ (slug)).catch(() => null);
			titles.set(/** @type {string} */ (slug), info?.title ?? null);
		})
	);
	return picked.map((p) => ({
		ref: p.ref,
		name: p.name,
		pronouns: p.pronouns,
		lastEvent: p.eventSlug ? (titles.get(p.eventSlug) ?? null) : null,
		hasAccount: p.hasAccount,
		dniTail: dniTail(dnis.get(p.email))
	}));
}

/**
 * Tope de pedidos de sugerencias de une admin (el bucket es un hash: sin el login).
 *
 * @param {D1Database} db
 * @param {string} login
 * @param {number} [now]
 */
export async function personSuggestAllowed(db, login, now = Date.now()) {
	const key = await sha256Hex(`puerta-persona:${login}`);
	return (await hitRateLimit(db, `puerta-persona:${key}`, PERSON_SUGGEST_RATE_LIMIT, now)).allowed;
}

/**
 * El mail (y la cuenta y el DNI que ya tenemos, si hay) de la persona elegida, a partir de su
 * referencia. `null` si la referencia no es válida o la persona ya no está (orden no aprobada,
 * cuenta borrada o suspendida). El DNI es solo para el servidor (va a la orden si quien vende no
 * escribió otro).
 *
 * @param {D1Database} db
 * @param {unknown} ref `o:<id de orden>` o `a:<id de cuenta>`
 * @returns {Promise<{ email: string, accountId: string | null, dni: string | null,
 *   source: 'compra' | 'cuenta' } | null>}
 */
export async function resolvePersonRef(db, ref) {
	const m = /^([oa]):(.+)$/.exec(String(ref ?? ''));
	if (!m || !UUID_RE.test(m[2])) return null;
	/** @param {string} sql @param {string} v */
	const account = (sql, v) =>
		db
			.prepare(
				`SELECT id, email FROM accounts
				WHERE ${sql} AND deleted_at IS NULL AND suspended_at IS NULL`
			)
			.bind(v)
			.first();
	if (m[1] === 'a') {
		const a = await account('id = ?1', m[2]);
		if (!a?.email) return null;
		const email = String(a.email);
		const key = email.trim().toLowerCase();
		const dni = (await storedDnis(db, [key])).get(key) ?? null;
		return { email, accountId: String(a.id), dni, source: 'cuenta' };
	}
	const o = await db
		.prepare(
			`SELECT lower(trim(buyer_email)) AS email, account_id FROM orders
			WHERE id = ?1 AND status = 'approved' AND trim(buyer_email) <> ''`
		)
		.bind(m[2])
		.first();
	if (!o?.email) return null;
	const email = String(o.email);
	// La cuenta de la orden si sigue viva; si no, la cuenta con ese mail (si hay).
	const a =
		(o.account_id ? await account('id = ?1', String(o.account_id)) : null) ??
		(await account('email = ?1', email));
	const dni = (await storedDnis(db, [email])).get(email) ?? null;
	return { email, accountId: a ? String(a.id) : null, dni, source: 'compra' };
}
