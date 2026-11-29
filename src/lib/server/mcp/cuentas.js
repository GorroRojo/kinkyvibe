/**
 * `cuentas` y `actividad` (lectura) del conector de Claude (docs/conector-claude.md): las cuentas
 * del público como en Comunidad › Cuentas, qué sigue cada una y cómo viene la actividad. gorrite,
 * 24/11: «make sure the mcp cover everything including accounts».
 *
 * - Lo mismo que el panel le muestra a le admin: el mail de cada cuenta sí (les admins ven el mail
 *   en Cuentas), nunca la contraseña, los códigos de ingreso ni los tokens de sesión.
 * - Solo lee. Suspender, borrar o dar permiso de perfiles sigue siendo del panel.
 * - Actividad anota qué se miró, nunca mails.
 */
import { getAccountDetail, isAccountId, listAccounts } from '$lib/server/admin/cuentas.js';
import { normalizeEmail } from '$lib/server/cuentas/accounts.js';
import { ordersForAccount } from '$lib/server/cuentas/orders.js';
import { orderReference } from '$lib/utils/tickets.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Argentina: UTC−3 todo el año. */
const AR_OFFSET_MS = 3 * 60 * 60 * 1000;

/** @param {unknown} t */
const iso = (t) =>
	t == null || !Number.isFinite(Number(t)) ? null : new Date(Number(t)).toISOString();

/** @param {unknown} v @param {number} min @param {number} max @param {number} fallback */
function intIn(v, min, max, fallback) {
	return typeof v === 'number' && Number.isFinite(v)
		? Math.min(max, Math.max(min, Math.floor(v)))
		: fallback;
}

/**
 * @param {ToolContext} ctx
 * @param {string} sql
 * @param {unknown[]} [binds]
 */
async function rows(ctx, sql, binds = []) {
	const { results } = await ctx.db
		.prepare(sql)
		.bind(...binds)
		.all();
	return /** @type {any[]} */ (results);
}

/**
 * Una cuenta como la lista del panel, con su último ingreso y cuántas cosas sigue.
 * @param {import('$lib/server/admin/cuentas.js').AdminAccount} a * @param {{ last?: number, follows?: number }} extra
 */
function accountRow(a, extra) {
	return {
		id: a.id,
		mail: a.email,
		verificada: a.verified,
		con_contrasena: a.hasPassword,
		creada: iso(a.createdAt),
		ultima_vez: iso(extra.last),
		perfiles: a.profiles,
		puede_tener_perfiles: a.canHaveProfiles,
		sigue: extra.follows ?? 0,
		...(a.suspendedAt ? { suspendida: iso(a.suspendedAt) } : {}),
		...(a.deletedAt ? { borrada: iso(a.deletedAt) } : {})
	};
}

/**
 * Lo que sigue: etiquetas (las series son etiquetas) y perfiles, con el título del perfil.
 * @param {ToolContext} ctx
 * @param {string} accountId
 */
async function followsOf(ctx, accountId) {
	const list = await rows(
		ctx,
		`SELECT f.target_kind, f.target_key, f.in_calendar, f.mail_new, f.mail_reminder,
			f.tg_new, f.tg_reminder, f.created_at, o.title AS profile_title, o.slug AS profile_slug
		FROM follows f
		LEFT JOIN objects o ON f.target_kind = 'perfil' AND o.id = CAST(f.target_key AS INTEGER)
		WHERE f.account_id = ?1 ORDER BY f.created_at, f.target_kind, f.target_key`,
		[accountId]
	);
	return list.map((f) => ({
		tipo: f.target_kind,
		...(f.target_kind === 'perfil'
			? { perfil: f.profile_title ?? null, slug: f.profile_slug ?? null }
			: { etiqueta: f.target_key }),
		desde: iso(f.created_at),
		avisos: channels(f)
	}));
}

/** Los avisos que eligió en algo que sigue. @param {any} f */
function channels(f) {
	/** @type {string[]} */
	const out = [];
	if (Number(f.in_calendar)) out.push('en su calendario');
	if (Number(f.mail_new)) out.push('mail cuando se anuncia algo');
	if (Number(f.mail_reminder)) out.push('mail el día antes');
	if (Number(f.tg_new)) out.push('Telegram cuando se anuncia algo');
	if (Number(f.tg_reminder)) out.push('Telegram el día antes');
	return out;
}

/** @param {ToolContext} ctx @param {string} query */
async function findAccountId(ctx, query) {
	if (isAccountId(query)) return query;
	const email = normalizeEmail(query);
	if (!email) return null;
	const r = await ctx.db.prepare('SELECT id FROM accounts WHERE email = ?1').bind(email).first();
	return r ? String(r.id) : null;
}

export const ACCOUNTS_TOOL = {
	definition: {
		name: 'cuentas',
		title: 'Cuentas del público',
		description:
			'Las cuentas del público, como Comunidad › Cuentas del panel. Sin `cuenta`: los totales ' +
			'y la lista (más nueva primero; `buscar` filtra por parte del mail) con mail, si está ' +
			'verificada, si tiene contraseña, cuándo se creó, su último ingreso (se anota una vez por ' +
			'día), cuántos perfiles gestiona, cuántas cosas sigue y si está suspendida o borrada. Con ' +
			'`cuenta` (el id o el mail exacto): esa cuenta con sus perfiles y su rol, lo que sigue ' +
			'(etiquetas, series y perfiles, con qué avisos), sus «Avisame si se repite» y sus compras. ' +
			'Nunca contraseñas, códigos ni sesiones.',
		inputSchema: {
			type: 'object',
			properties: {
				cuenta: { type: 'string', description: 'El id o el mail exacto de una cuenta.' },
				buscar: { type: 'string', description: 'Parte del mail, para filtrar la lista.' },
				limite: { type: 'integer', minimum: 1, maximum: 500, default: 50 }
			},
			additionalProperties: false
		}
	},
	/**
	 * @param {ToolContext} ctx
	 * @param {Record<string, unknown>} args
	 * @returns {Promise<ToolOutput>}
	 */
	async run(ctx, args) {
		const cuenta = typeof args.cuenta === 'string' ? args.cuenta.trim().slice(0, 254) : '';
		if (cuenta) return accountDetail(ctx, cuenta);
		const q = typeof args.buscar === 'string' ? args.buscar.trim().slice(0, 254) : '';
		const limite = intIn(args.limite, 1, 500, 50);
		const [{ accounts, totals }, last, follows] = await Promise.all([
			listAccounts(ctx.db, { q, limit: limite }),
			rows(
				ctx,
				'SELECT account_id, MAX(last_seen_at) AS last FROM account_sessions GROUP BY account_id'
			),
			rows(ctx, 'SELECT account_id, COUNT(*) AS n FROM follows GROUP BY account_id')
		]);
		const lastBy = new Map(last.map((r) => [String(r.account_id), Number(r.last)]));
		const followsBy = new Map(follows.map((r) => [String(r.account_id), Number(r.n)]));
		return {
			result: {
				totales: {
					cuentas: totals.total,
					activas: totals.active,
					con_perfiles: totals.withProfiles,
					suspendidas: totals.suspended,
					borradas: totals.deleted
				},
				cuentas: accounts.map((a) =>
					accountRow(a, { last: lastBy.get(a.id), follows: followsBy.get(a.id) })
				),
				listadas: accounts.length,
				...(q ? { buscando: q } : {}),
				panel: '/admin/comunidad/cuentas'
			},
			log: {
				summary: q ? 'Claude: buscó entre las cuentas' : 'Claude: miró la lista de cuentas'
			}
		};
	}
};

/**
 * @param {ToolContext} ctx
 * @param {string} query
 * @returns {Promise<ToolOutput>}
 */
async function accountDetail(ctx, query) {
	const id = await findAccountId(ctx, query);
	const detail = id ? await getAccountDetail(ctx.db, id) : null;
	if (!id || !detail) {
		return {
			result: { encontrada: false, mensaje: 'No hay ninguna cuenta con ese id o ese mail.' },
			log: { summary: 'Claude: buscó una cuenta (no estaba)' }
		};
	}
	const a = detail.account;
	const [[last], follows, subs, orders] = await Promise.all([
		rows(
			ctx,
			`SELECT MAX(last_seen_at) AS last, COUNT(*) AS sessions FROM account_sessions
			WHERE account_id = ?1`,
			[id]
		),
		followsOf(ctx, id),
		rows(
			ctx,
			`SELECT series_tag, created_at, confirmed_at FROM series_subscriptions
			WHERE account_id = ?1 ORDER BY created_at`,
			[id]
		),
		a.deletedAt ? [] : ordersForAccount(ctx.db, id, { limit: 100 })
	]);
	return {
		result: {
			encontrada: true,
			cuenta: {
				...accountRow(a, { last: last?.last, follows: follows.length }),
				sesiones_abiertas: Number(last?.sessions ?? 0)
			},
			perfiles: detail.profiles.map((p) => ({
				titulo: p.title,
				slug: p.slug,
				tipo: p.kind,
				visibilidad: p.visibility,
				rol: p.role === 'owner' ? 'dueñe' : 'gestiona',
				...(p.deletedAt ? { borrado: iso(p.deletedAt) } : {})
			})),
			sigue: follows,
			avisame_si_se_repite: subs.map((s) => ({
				serie: s.series_tag,
				desde: iso(s.created_at),
				confirmado: s.confirmed_at != null
			})),
			compras: orders.map((o) => ({
				referencia: orderReference(o.id),
				evento: o.event_slug,
				tipo: o.ticket_type,
				cantidad: o.quantity,
				total: o.total,
				estado: o.status,
				fecha: iso(o.created_at)
			})),
			panel: `/admin/comunidad/cuentas/${a.id}`
		},
		log: {
			summary: 'Claude: miró una cuenta',
			targetType: 'account',
			targetId: a.id
		}
	};
}

/**
 * El lunes (00:00 de Buenos Aires) de la semana de `t`, como AAAA-MM-DD.
 * @param {number} t
 */
export function weekOf(t) {
	const local = new Date(t - AR_OFFSET_MS);
	const back = (local.getUTCDay() + 6) % 7;
	return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - back))
		.toISOString()
		.slice(0, 10);
}

export const ACTIVITY_TOOL = {
	definition: {
		name: 'actividad',
		title: 'Actividad de las cuentas',
		description:
			'Cómo vienen las cuentas: altas por semana (lunes a domingo, hora de Buenos Aires), ' +
			'cuántas entraron en el último día, 7 y 30 días (el último ingreso se anota una vez por ' +
			'día), lo más seguido (etiquetas, series y perfiles, con cuántes piden mail o Telegram) y ' +
			'los «Avisame si se repite» por serie (confirmados y sin cuenta). Sin mails ni nombres.',
		inputSchema: {
			type: 'object',
			properties: {
				semanas: { type: 'integer', minimum: 1, maximum: 52, default: 12 },
				limite: {
					type: 'integer',
					minimum: 1,
					maximum: 50,
					default: 15,
					description: 'Cuántos de lo más seguido.'
				}
			},
			additionalProperties: false
		}
	},
	/**
	 * @param {ToolContext} ctx
	 * @param {Record<string, unknown>} args
	 * @returns {Promise<ToolOutput>}
	 */
	async run(ctx, args) {
		const semanas = intIn(args.semanas, 1, 52, 12);
		const limite = intIn(args.limite, 1, 50, 15);
		const since = Date.parse(`${weekOf(ctx.now - (semanas - 1) * 7 * DAY_MS)}T03:00:00Z`);
		const [created, [active], [totals], top, subs] = await Promise.all([
			rows(ctx, 'SELECT created_at FROM accounts WHERE created_at >= ?1', [since]),
			rows(
				ctx,
				`SELECT COUNT(DISTINCT CASE WHEN last_seen_at >= ?1 THEN account_id END) AS d1,
					COUNT(DISTINCT CASE WHEN last_seen_at >= ?2 THEN account_id END) AS d7,
					COUNT(DISTINCT CASE WHEN last_seen_at >= ?3 THEN account_id END) AS d30
				FROM account_sessions`,
				[ctx.now - DAY_MS, ctx.now - 7 * DAY_MS, ctx.now - 30 * DAY_MS]
			),
			rows(
				ctx,
				`SELECT COUNT(*) AS total, SUM(deleted_at IS NULL) AS live,
					SUM(deleted_at IS NULL AND suspended_at IS NOT NULL) AS suspended
				FROM accounts`
			),
			rows(
				ctx,
				`SELECT f.target_kind, f.target_key, COUNT(*) AS n,
					SUM(f.mail_new OR f.mail_reminder) AS by_mail,
					SUM(f.tg_new OR f.tg_reminder) AS by_telegram,
					MAX(o.title) AS profile_title
				FROM follows f
				LEFT JOIN objects o ON f.target_kind = 'perfil' AND o.id = CAST(f.target_key AS INTEGER)
				GROUP BY f.target_kind, f.target_key ORDER BY n DESC, f.target_key LIMIT ?1`,
				[limite]
			),
			rows(
				ctx,
				`SELECT series_tag, COUNT(*) AS n, SUM(confirmed_at IS NOT NULL) AS confirmed,
					SUM(account_id IS NULL) AS without_account
				FROM series_subscriptions GROUP BY series_tag ORDER BY n DESC, series_tag`
			)
		]);
		/** @type {Map<string, number>} */
		const weeks = new Map();
		for (let i = 0; i < semanas; i++) weeks.set(weekOf(since + i * 7 * DAY_MS + DAY_MS), 0);
		for (const r of created) {
			const w = weekOf(Number(r.created_at));
			if (weeks.has(w)) weeks.set(w, (weeks.get(w) ?? 0) + 1);
		}
		return {
			result: {
				cuentas: {
					total: Number(totals?.live ?? 0),
					suspendidas: Number(totals?.suspended ?? 0),
					borradas: Number(totals?.total ?? 0) - Number(totals?.live ?? 0)
				},
				altas_por_semana: [...weeks].map(([semana, altas]) => ({ semana, altas })),
				entraron: {
					ultimo_dia: Number(active?.d1 ?? 0),
					ultimos_7_dias: Number(active?.d7 ?? 0),
					ultimos_30_dias: Number(active?.d30 ?? 0)
				},
				lo_mas_seguido: top.map((t) => ({
					tipo: t.target_kind,
					...(t.target_kind === 'perfil'
						? { perfil: t.profile_title ?? `#${t.target_key}` }
						: { etiqueta: t.target_key }),
					cuentas: Number(t.n),
					con_mail: Number(t.by_mail ?? 0),
					con_telegram: Number(t.by_telegram ?? 0)
				})),
				avisame_si_se_repite: subs.map((s) => ({
					serie: s.series_tag,
					anotades: Number(s.n),
					confirmades: Number(s.confirmed ?? 0),
					sin_cuenta: Number(s.without_account ?? 0)
				}))
			},
			log: { summary: `Claude: miró la actividad de las cuentas (${semanas} semanas)` }
		};
	}
};
