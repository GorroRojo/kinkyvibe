/**
 * `perfiles` (lectura) del conector de Claude (docs/conector-claude.md): la lista de Comunidad ›
 * Perfiles del panel con sus filtros (los por aprobar, rechazados, sin revisar…), sus pedidos «Es
 * mi perfil» y los candidatos de «Invitar en tanda» (gorrite, 8/12: «el conector tiene que ver
 * todo lo que ve el panel»).
 *
 * - Las mismas funciones que esas páginas: {@link listProfiles} (con los mismos filtros de la URL),
 *   {@link pendingManageInvites} (hasta cuándo vale la invitación de les admins de cada perfil),
 *   {@link listClaims} (los pedidos) y {@link listBatchCandidates} (Invitar en tanda).
 * - Los mails, como el panel: el de los datos del perfil (el que propone «Invitar a manejarlo»), el
 *   de las cuentas que lo manejan y el de quien pidió un perfil.
 * - Solo lee: aprobar, rechazar, decidir un pedido o invitar siguen siendo del panel.
 * - Actividad anota qué vista y qué filtros se miraron, nunca mails.
 */
import {
	PROFILES_HREF,
	PROFILE_KIND_FILTERS,
	PROFILE_ORIGINS,
	PROFILE_STATES,
	profileRowHref,
	profileState
} from '$lib/admin/perfiles.js';
import { listProfiles } from '$lib/server/admin/cuentas.js';
import { listClaims } from '$lib/server/amigues/claims.js';
import { listBatchCandidates, pendingManageInvites } from '$lib/server/cuentas/invitarManejar.js';
import { ROLE_LABELS } from '$lib/utils/perfiles.js';
import { ToolInputError } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */

/** @param {number | null | undefined} t */
const iso = (t) => (t == null ? undefined : new Date(t).toISOString());

const VIEWS = Object.freeze(['lista', 'pedidos', 'invitar']);

/** Estado de un pedido «Es mi perfil». */
const CLAIM_STATUS = /** @type {Record<string, string>} */ ({
	pending: 'esperando',
	approved: 'aceptado',
	rejected: 'rechazado'
});

/**
 * Una de las claves permitidas, o '' (sin filtro); otra cosa es un error.
 * @param {unknown} v
 * @param {Readonly<Record<string, string>>} allowed
 * @param {string} name
 */
function pick(v, allowed, name) {
	if (v == null || v === '') return '';
	if (typeof v === 'string' && Object.hasOwn(allowed, v)) return v;
	throw new ToolInputError(`\`${name}\` es uno de: ${Object.keys(allowed).join(', ')}.`);
}

export const PROFILES_TOOL = {
	definition: {
		name: 'perfiles',
		title: 'Perfiles: por aprobar, pedidos e invitaciones',
		description:
			'Comunidad › Perfiles del panel. `vista: lista` (la de siempre): los perfiles con los ' +
			'filtros del panel (`estado`: para-aprobar, sin-revisar, aprobado, rechazado, oculto, ' +
			'borrado; `tipo`, `origen`, `texto`), cada uno con su estado, de dónde salió, su mail, ' +
			'quiénes lo manejan y si tiene una invitación de les admins pendiente, y las cuentas de la ' +
			'lista (cuántos sin revisar, para aprobar, ocultos, borrados). `vista: pedidos`: los pedidos ' +
			'«Es mi perfil» (los que esperan o, con `todos`, también los decididos), con el mail y el ' +
			'mensaje de quien lo pidió. `vista: invitar`: los perfiles de «Invitar en tanda» (con mail ' +
			'y sin nadie que los maneje). Los mails son datos privados: usalos solo para lo que pidió ' +
			'le admin.',
		inputSchema: {
			type: 'object',
			properties: {
				vista: { type: 'string', enum: [...VIEWS], default: 'lista' },
				estado: { type: 'string', enum: Object.keys(PROFILE_STATES) },
				tipo: { type: 'string', enum: Object.keys(PROFILE_KIND_FILTERS) },
				origen: { type: 'string', enum: Object.keys(PROFILE_ORIGINS) },
				texto: { type: 'string', description: 'Parte del nombre o de la dirección.' },
				todos: {
					type: 'boolean',
					description: 'En `pedidos`: también los ya decididos.'
				},
				limite: { type: 'integer', minimum: 1, maximum: 200, default: 100 }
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
		const vista = args.vista == null || args.vista === '' ? 'lista' : args.vista;
		if (typeof vista !== 'string' || !VIEWS.includes(vista))
			throw new ToolInputError(`\`vista\` es una de: ${VIEWS.join(', ')}.`);
		const limite =
			typeof args.limite === 'number' && Number.isFinite(args.limite)
				? Math.min(200, Math.max(1, Math.floor(args.limite)))
				: 100;

		if (vista === 'pedidos') {
			const all = args.todos === true;
			const claims = await listClaims(ctx.db, { status: all ? 'all' : 'pending', limit: limite });
			return {
				result: {
					vista,
					pedidos: claims.map((c) => ({
						perfil: { slug: c.profileSlug, titulo: c.profileTitle, tipo: c.kind },
						...(c.profileDeleted ? { perfil_borrado: true } : {}),
						quien: c.email ?? '(cuenta sin mail)',
						...(c.accountDeleted ? { cuenta_borrada: true } : {}),
						puede_tener_perfiles: c.canHaveProfiles,
						mensaje: c.message,
						estado: CLAIM_STATUS[c.status] ?? c.status,
						pedido: iso(c.createdAt),
						...(c.decidedAt ? { decidido: iso(c.decidedAt), por: c.decidedBy } : {})
					})),
					total: claims.length,
					panel: `${PROFILES_HREF}?vista=pedidos`
				},
				log: { summary: `Claude: miró los pedidos «Es mi perfil» (${claims.length})` }
			};
		}

		if (vista === 'invitar') {
			const candidates = await listBatchCandidates(ctx.db, { now: ctx.now });
			const shown = candidates.slice(0, limite);
			return {
				result: {
					vista,
					candidatos: shown.map((c) => ({
						titulo: c.title,
						tipo: c.kind,
						mail: c.email,
						...(c.valid ? {} : { mail_no_valido: true })
					})),
					total: candidates.length,
					panel: `${PROFILES_HREF}/invitar`
				},
				log: { summary: `Claude: miró a quiénes invitar en tanda (${candidates.length})` }
			};
		}

		const filters = {
			q: typeof args.texto === 'string' ? args.texto.trim().slice(0, 200) : '',
			kind: pick(args.tipo, PROFILE_KIND_FILTERS, 'tipo'),
			origin: pick(args.origen, PROFILE_ORIGINS, 'origen'),
			state: pick(args.estado, PROFILE_STATES, 'estado')
		};
		const [{ profiles, counts }, invites] = await Promise.all([
			listProfiles(ctx.db, { ...filters, limit: limite }),
			pendingManageInvites(ctx.db, { now: ctx.now })
		]);
		const state = (/** @type {(typeof profiles)[number]} */ p) =>
			PROFILE_STATES[
				/** @type {keyof typeof PROFILE_STATES} */ (
					profileState({
						deletedAt: p.deletedAt,
						visibility: p.visibility,
						approved: p.approved,
						rejected: p.rejected
					})
				)
			];
		return {
			result: {
				vista,
				cuentas: {
					total: counts.total,
					sin_revisar: counts.toReview,
					para_aprobar: counts.toApprove,
					ocultos: counts.hidden,
					borrados: counts.deleted
				},
				perfiles: profiles.map((p) => ({
					slug: p.slug,
					titulo: p.title,
					tipo: p.kind,
					estado: state(p),
					...(p.byAccount && !p.reviewed ? { sin_revisar: true } : {}),
					origen: PROFILE_ORIGINS[p.origin] ?? p.origin,
					creado: iso(p.createdAt),
					...(p.email ? { mail: p.email } : {}),
					lo_manejan: p.managers.map((m) => ({
						mail: m.email ?? '(cuenta sin mail)',
						rol: ROLE_LABELS[m.role] ?? m.role,
						...(m.deleted ? { cuenta_borrada: true } : {})
					})),
					...(invites.has(p.id) ? { invitacion_pendiente_hasta: iso(invites.get(p.id)) } : {}),
					panel: profileRowHref(p)
				})),
				mostrados: profiles.length,
				panel: PROFILES_HREF
			},
			log: {
				summary: `Claude: miró los perfiles${filters.state ? ` (${PROFILE_STATES[/** @type {keyof typeof PROFILE_STATES} */ (filters.state)]})` : ''}: ${profiles.length}`,
				detail: { estado: filters.state, tipo: filters.kind, origen: filters.origin }
			}
		};
	}
};
