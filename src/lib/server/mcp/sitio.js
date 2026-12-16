/**
 * `registro`, `interruptores` y `salud` (lectura) del conector de Claude (docs/conector-claude.md):
 * Ajustes › Actividad, Ajustes › Interruptores y cómo anda el sitio (Ajustes › Automatizaciones y
 * el chequeo nocturno de «Para revisar»), como el panel (gorrite, 8/12: «el conector tiene que ver
 * todo lo que ve el panel»).
 *
 * - `registro`: {@link queryAudit} y {@link auditFacets}, como la página: cuándo, quién, qué acción,
 *   sobre qué y el resumen. El detalle de cada entrada no va (la página tampoco lo muestra). Y lo
 *   borrado que se puede recuperar ({@link listRecoverable}).
 * - `interruptores`: {@link listFlags} y {@link emergencyPauses}, como la página: cada uno prendido
 *   o no, si una variable lo fuerza, quién lo cambió y cuándo, y las dos pausas de emergencia.
 * - `salud`: {@link loadAutomations} (lo que corre solo: cuándo corrió, cuándo corre, si hay un
 *   aviso) y {@link lastIntegrityRun} (lo que encontró el último chequeo nocturno de los datos).
 *   Las cuentas internas de errores y de los crons que solo van a los avisos de Telegram
 *   (`error_counts`, `cron_heartbeats`) no las muestra el panel: tampoco van acá.
 * - Solo leen. Prender o apagar, recuperar o correr algo siguen siendo del panel.
 */
import { env } from '$env/dynamic/private';
import {
	ACTION_FAMILIES,
	TARGET_TYPES,
	auditFacets,
	queryAudit
} from '$lib/server/admin/activity.js';
import { loadAutomations } from '$lib/server/admin/automatizaciones.js';
import { listRecoverable } from '$lib/server/admin/deletions.js';
import { emergencyPauses } from '$lib/server/emergencia.js';
import { isFlagOn, listFlags } from '$lib/server/flags.js';
import { lastIntegrityRun } from '$lib/server/objects/integrity.js';
import { getSalesSettings } from '$lib/server/tickets/settings.js';
import { ToolInputError, resolveEvent } from './tools.js';

/** @typedef {import('./tools.js').ToolContext} ToolContext */
/** @typedef {import('./tools.js').ToolOutput} ToolOutput */

/** @param {number | null | undefined} t */
const iso = (t) => (t == null ? undefined : new Date(t).toISOString());

/** Texto corto o `undefined`. @param {unknown} v @param {number} max */
const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

export const AUDIT_TOOL = {
	definition: {
		name: 'registro',
		title: 'Registro de actividad del panel',
		description:
			'Ajustes › Actividad del panel: lo que hicieron les admins (y Claude), de lo más nuevo a lo ' +
			'más viejo: cuándo, quién, la acción, sobre qué y el resumen. Filtros como la página: ' +
			'`admin` (su usuario), `tipo` (una acción exacta como `order.refund` o una familia como ' +
			'`order`), `objeto` (el tipo: order, event, discount, settings, account, profile, library) ' +
			'o `evento` (slug o nombre: lo hecho sobre ese evento). También lo borrado que todavía se ' +
			'puede recuperar. Sin el detalle de cada entrada (la página tampoco lo muestra).',
		inputSchema: {
			type: 'object',
			properties: {
				admin: { type: 'string' },
				tipo: { type: 'string' },
				objeto: { type: 'string', enum: Object.keys(TARGET_TYPES) },
				evento: { type: 'string', description: 'La dirección (slug) o el nombre del evento.' },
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
		const tipo = text(args.tipo, 80);
		if (tipo && !/^[a-z0-9_.-]+$/i.test(tipo))
			throw new ToolInputError('`tipo` es una acción (`order.refund`) o una familia (`order`).');
		const objeto = text(args.objeto, 40);
		if (objeto && !Object.hasOwn(TARGET_TYPES, objeto))
			throw new ToolInputError(`\`objeto\` es uno de: ${Object.keys(TARGET_TYPES).join(', ')}.`);
		const limite =
			typeof args.limite === 'number' && Number.isFinite(args.limite)
				? Math.min(500, Math.max(1, Math.floor(args.limite)))
				: 50;
		/** @type {import('$lib/server/admin/activity.js').AuditFilters} */
		const filters = { actor: text(args.admin, 100), type: tipo, targetType: objeto, limit: limite };
		const query = text(args.evento, 200);
		if (query) {
			const r = await resolveEvent(query);
			if (!r.event) {
				return {
					result: {
						encontrado: false,
						mensaje: r.options?.length
							? 'Hay varios eventos que coinciden: volvé a pedir con el slug.'
							: 'No encontré ningún evento con ese nombre.',
						opciones: r.options ?? []
					},
					log: { summary: `Claude: buscó la actividad de «${query}» (sin un evento)` }
				};
			}
			filters.targetType = 'event';
			filters.targetId = r.event.slug;
		}
		const [entries, facets, deletions] = await Promise.all([
			queryAudit(ctx.db, filters),
			auditFacets(ctx.db),
			listRecoverable(ctx.db).catch(() => [])
		]);
		return {
			result: {
				entradas: entries.map((e) => ({
					cuando: iso(e.at),
					quien: e.actorLogin,
					accion: e.action,
					familia: ACTION_FAMILIES[e.action.split('.')[0]] ?? undefined,
					...(e.targetType
						? { sobre: TARGET_TYPES[e.targetType] ?? e.targetType, cual: e.targetId }
						: {}),
					resumen: e.summary
				})),
				mostradas: entries.length,
				admins: facets.actors,
				acciones: facets.actions,
				borrado_que_se_puede_recuperar: deletions.map((d) => ({
					que: d.kind,
					slug: d.slug,
					titulo: d.title,
					borrado: iso(d.deletedAt),
					por: d.deletedBy
				})),
				panel: '/admin/ajustes/actividad'
			},
			log: {
				summary: `Claude: miró el registro de actividad (${entries.length})`,
				detail: { admin: filters.actor, tipo, objeto: filters.targetType, id: filters.targetId }
			}
		};
	}
};

export const FLAGS_TOOL = {
	definition: {
		name: 'interruptores',
		title: 'Interruptores del sitio',
		description:
			'Ajustes › Interruptores del panel: cada interruptor con su nombre, qué hace, si está ' +
			'prendido, si una variable de Cloudflare lo fuerza (y a qué), quién lo cambió y cuándo; y ' +
			'las dos pausas de emergencia (venta de entradas y mails en tanda).',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	/**
	 * @param {ToolContext} ctx
	 * @returns {Promise<ToolOutput>}
	 */
	async run(ctx) {
		const flags = await listFlags(ctx.db);
		const pauses = emergencyPauses();
		return {
			result: {
				interruptores: flags.map((f) => ({
					clave: f.key,
					nombre: f.label,
					que_hace: f.description,
					prendido: f.forced ?? f.enabled,
					...(f.forced !== null && f.forced !== undefined
						? { forzado_por: f.envVar, en_el_panel_dice: f.enabled ? 'prendido' : 'apagado' }
						: {}),
					...(f.updatedAt ? { cambiado: iso(f.updatedAt), por: f.updatedBy } : {})
				})),
				pausas: {
					venta_de_entradas: pauses.tickets ?? 'no',
					mails_en_tanda: pauses.mails ?? 'no'
				},
				panel: '/admin/ajustes/interruptores'
			},
			log: { summary: `Claude: miró los interruptores (${flags.length})` }
		};
	}
};

/** Lo que dice cada estado de una automatización. */
const STATE = /** @type {Record<string, string>} */ ({ on: 'anda', off: 'apagada', warn: 'aviso' });

/** @param {import('$lib/server/admin/automatizaciones.js').Automation} a */
const automationOut = (a) => ({
	nombre: a.title,
	que_hace: a.what,
	cuando: a.when,
	estado: STATE[a.state] ?? a.state,
	estado_dice: a.stateLabel,
	...(a.lastRun ? { ultima_vez: iso(a.lastRun), ultima_vez_es: a.lastRunLabel } : {}),
	...(a.nextRun ? { proxima: iso(a.nextRun) } : {}),
	...(a.details.length ? { detalles: a.details } : {}),
	se_configura_en: a.configLabel
});

export const HEALTH_TOOL = {
	definition: {
		name: 'salud',
		title: 'Cómo anda el sitio',
		description:
			'Cómo anda el sitio, como Ajustes › Automatizaciones y «Para revisar» del panel: lo que ' +
			'corre solo (la vuelta de mails, el backup nocturno, los mails automáticos y el bot de ' +
			'Telegram), cuándo corrió por última vez, cuándo corre y si tiene un aviso; y lo que ' +
			'encontró el último chequeo nocturno de los datos (cada problema con su código y dónde).',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false }
	},
	/**
	 * @param {ToolContext} ctx
	 * @returns {Promise<ToolOutput>}
	 */
	async run(ctx) {
		/** @type {Record<string, boolean>} */
		const flags = {};
		for (const key of /** @type {const} */ (['lo_que_sigo', 'telegram_bot']))
			flags[key] = await isFlagOn(ctx.db, key);
		const salesSettings = await getSalesSettings(ctx.db).catch(() => null);
		const [automations, run] = await Promise.all([
			loadAutomations({
				db: ctx.db,
				backups: ctx.platform?.env?.BACKUPS ?? null,
				env: {
					TELEGRAM_WEBHOOK_SECRET: env.TELEGRAM_WEBHOOK_SECRET,
					TELEGRAM_BOT_TOKEN: env.TELEGRAM_BOT_TOKEN
				},
				flags,
				salesSettings,
				now: ctx.now
			}),
			lastIntegrityRun(ctx.db)
		]);
		const all = [...automations.crons, ...automations.mails, automations.telegram];
		const warnings = all.filter((a) => a.state === 'warn').length;
		return {
			result: {
				avisos: warnings,
				automatizaciones: all.map(automationOut),
				chequeo_nocturno: run
					? {
							cuando: iso(run.ranAt),
							problemas: run.count,
							cuales: run.problems.map((p) => ({
								codigo: p.code,
								donde:
									p.slug ??
									(p.objectId !== undefined
										? `objeto ${p.objectId}`
										: p.edgeId !== undefined
											? `relación ${p.edgeId}`
											: (p.type ?? ''))
							})),
							...(run.count > run.problems.length
								? { mas_en_los_logs: run.count - run.problems.length }
								: {})
						}
					: 'todavía no corrió (o la base no tiene la tabla)',
				panel: {
					automatizaciones: '/admin/ajustes/automatizaciones',
					para_revisar: '/admin#para-revisar'
				}
			},
			log: { summary: `Claude: miró cómo anda el sitio (${warnings} avisos)` }
		};
	}
};
