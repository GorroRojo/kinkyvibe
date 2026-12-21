/**
 * Cambiar la dirección (`objects.slug`) de un material, un perfil o un evento desde el panel, con
 * un 301 desde la vieja (ítem `url-cambiar`, decisión P6.4; tabla `slug_redirects`, migración
 * 0088). Es la opción C del PR #764: por ahora no se cambia la de un evento con ventas, entradas,
 * mails o formularios (esas tablas lo nombran por su dirección, `event_slug`) ni la de algo que
 * vino de un `.md` (su dirección es `legacy_slug`, y esas tablas no se tocan: docs/contenido.md).
 *
 * - {@link slugChangeBlock}: por qué no se puede cambiar (o `null`); lo usa el panel para mostrar
 *   el campo o el aviso, y {@link changeObjectSlug} lo vuelve a mirar antes de guardar.
 * - {@link changeObjectSlug}: guarda la dirección nueva y, en la misma tanda, la vieja en
 *   `slug_redirects` (apuntando al id: dos cambios seguidos no arman cadenas).
 * - {@link redirectPath}: para las páginas públicas, cuando una dirección no encuentra nada.
 */

import { ObjectError } from './errors.js';
import { SLUG_MAX, saveObject } from './save.js';
import { ANON, visibleWhere } from './visibility.js';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Los tipos con página pública cuya dirección se puede cambiar: dónde está su página y de qué
 * tabla sale la dirección de lo importado de un `.md`.
 *
 * @type {Readonly<Record<string, { base: string, legacySql: string, byLegacySql: string }>>}
 */
export const SLUG_CHANGE_TYPES = Object.freeze({
	material: {
		base: '/material/',
		legacySql:
			"SELECT legacy_slug FROM content_sources WHERE object_id = ?1 AND category = 'material'",
		byLegacySql:
			"SELECT object_id AS id FROM content_sources WHERE legacy_slug = ?1 AND category = 'material'"
	},
	evento: {
		base: '/calendario/',
		legacySql:
			"SELECT legacy_slug FROM content_sources WHERE object_id = ?1 AND category = 'calendario'",
		byLegacySql:
			"SELECT object_id AS id FROM content_sources WHERE legacy_slug = ?1 AND category = 'calendario'"
	},
	perfil: {
		base: '/amigues/',
		legacySql: 'SELECT legacy_slug FROM profile_sources WHERE profile_id = ?1',
		byLegacySql: 'SELECT profile_id AS id FROM profile_sources WHERE legacy_slug = ?1'
	}
});

/**
 * Las tablas que nombran un evento por su dirección (`event_slug` y parecidas). Con una fila en
 * cualquiera, la dirección del evento todavía no se cambia (ítem `eventos-clave-id`).
 * `tips.post_slug` también nombra materiales.
 */
export const EVENT_SLUG_TABLES = Object.freeze([
	['orders', 'event_slug'],
	['tickets', 'event_slug'],
	['order_extras', 'event_slug'],
	['order_edits', 'event_slug'],
	['event_ticket_settings', 'event_slug'],
	['discount_codes', 'event_slug'],
	['ticket_combos', 'event_slug'],
	['ticket_combos', 'target_slug'],
	['ticket_part_checkins', 'part_slug'],
	['event_signup_general', 'event_slug'],
	['signup_fields', 'event_slug'],
	['forms', 'event_slug'],
	['event_mail_sends', 'event_slug'],
	['event_email_templates', 'event_slug'],
	['event_date_changes', 'event_slug'],
	['waitlist_entries', 'event_slug'],
	['door_links', 'event_slug'],
	['event_accounts', 'event_slug'],
	['event_account_closings', 'event_slug'],
	['series_editions_seen', 'event_slug'],
	['series_notifications', 'event_slug'],
	['follow_events_seen', 'event_slug'],
	['follow_notifications', 'event_slug']
]);

export const BLOCKED_LEGACY =
	'Esta dirección no se puede cambiar todavía: viene de la página vieja del sitio.';
export const BLOCKED_EVENT =
	'Esta dirección no se puede cambiar todavía: el evento ya tiene entradas, ventas, mails o formularios que la usan.';
export const BLOCKED_TIPS =
	'Esta dirección no se puede cambiar todavía: ya se dejaron propinas desde esta página.';

/**
 * @typedef {{ id: number, type: string, slug: string, version: number }} SlugObject
 */

/**
 * El objeto cuya página está en esa dirección: la de un `.md` importado (`legacy_slug`, que manda,
 * como en las páginas públicas) o la del objeto. Incluye los borrados (el panel decide).
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} type
 * @param {string} urlSlug
 * @returns {Promise<SlugObject | null>}
 */
export async function findByUrl(db, type, urlSlug) {
	const def = SLUG_CHANGE_TYPES[type];
	if (!def || typeof urlSlug !== 'string' || !urlSlug) return null;
	const [legacy, own] = await db.batch([
		db.prepare(def.byLegacySql).bind(urlSlug),
		db.prepare('SELECT id FROM objects WHERE type = ?1 AND slug = ?2').bind(type, urlSlug)
	]);
	const id = /** @type {any} */ (legacy.results?.[0] ?? own.results?.[0])?.id;
	if (id == null) return null;
	const row = /** @type {any} */ (
		await db
			.prepare('SELECT id, slug, version FROM objects WHERE id = ?1 AND type = ?2')
			.bind(id, type)
			.first()
	);
	return row
		? { id: Number(row.id), type, slug: String(row.slug), version: Number(row.version) }
		: null;
}

/**
 * Por qué no se puede cambiar la dirección de este objeto (el texto para el panel), o `null`.
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {SlugObject} object
 * @returns {Promise<string | null>}
 */
export async function slugChangeBlock(db, object) {
	const def = SLUG_CHANGE_TYPES[object.type];
	if (!def) throw new ObjectError('invalid', 'La dirección de este tipo no se cambia desde acá.');
	const checks = [db.prepare(def.legacySql).bind(object.id)];
	if (object.type === 'evento' || object.type === 'material') {
		checks.push(
			db
				.prepare('SELECT 1 FROM tips WHERE post_category = ?2 AND post_slug = ?1 LIMIT 1')
				.bind(object.slug, object.type === 'evento' ? 'calendario' : 'material')
		);
	}
	if (object.type === 'evento') {
		// Un EXISTS por tabla (con su índice) y no un UNION: D1 limita los términos de un SELECT
		// compuesto.
		const any = EVENT_SLUG_TABLES.map(
			([table, column]) => `EXISTS (SELECT 1 FROM ${table} WHERE ${column} = ?1)`
		).join(' OR ');
		checks.push(db.prepare(`SELECT (${any}) AS used`).bind(object.slug));
		// Las partes de un taller se nombran por su dirección en el ingreso por parte.
		checks.push(
			db
				.prepare(
					"SELECT 1 FROM edges WHERE kind = 'parte' AND (from_id = ?1 OR to_id = ?1) LIMIT 1"
				)
				.bind(object.id)
		);
	}
	const [legacy, tips, used, parts] = await db.batch(checks);
	if (legacy.results?.length) return BLOCKED_LEGACY;
	if (tips?.results?.length) return BLOCKED_TIPS;
	if (/** @type {any} */ (used?.results?.[0])?.used || parts?.results?.length) return BLOCKED_EVENT;
	return null;
}

/**
 * Cambia la dirección y deja la vieja llevando a la nueva. Tira {@link ObjectError} si no se
 * puede (con el texto para el panel); si la dirección es la misma, no hace nada.
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {{ type: string, id: number, newSlug: string, actor: string, now?: number }} input
 * @returns {Promise<{ slug: string, path: string, changed: boolean }>}
 */
export async function changeObjectSlug(db, { type, id, newSlug, actor, now = Date.now() }) {
	const def = SLUG_CHANGE_TYPES[type];
	if (!def) throw new ObjectError('invalid', 'La dirección de este tipo no se cambia desde acá.');
	const row = /** @type {any} */ (
		await db
			.prepare('SELECT id, type, slug, version FROM objects WHERE id = ?1 AND type = ?2')
			.bind(id, type)
			.first()
	);
	if (!row) throw new ObjectError('not_found', 'Ese objeto ya no existe.', { status: 404 });
	/** @type {SlugObject} */
	const current = {
		id: Number(row.id),
		type,
		slug: String(row.slug),
		version: Number(row.version)
	};
	const slug = String(newSlug ?? '').trim();
	if (slug === current.slug) return { slug, path: def.base + slug, changed: false };
	if (!slug || slug.length > SLUG_MAX || !SLUG.test(slug)) {
		throw new ObjectError('invalid', 'Revisá la dirección.', {
			errors: [
				{
					path: 'slug',
					message:
						'La dirección solo puede tener letras minúsculas sin tildes, números y guiones (máximo 100).'
				}
			]
		});
	}
	const blocked = await slugChangeBlock(db, current);
	if (blocked) throw new ObjectError('slug_locked', blocked, { status: 409 });
	// La dirección vieja de otra cosa importada (que se busca antes que `objects.slug`) taparía la
	// nueva: no se puede usar.
	const legacyTaken = await db.prepare(def.byLegacySql).bind(slug).first();
	if (legacyTaken) {
		throw new ObjectError('slug_taken', 'Esa dirección ya está usada.', {
			status: 409,
			errors: [{ path: 'slug', message: 'Esa dirección ya está usada.' }]
		});
	}

	await saveObject(
		db,
		{ type, id: current.id, version: current.version, slug },
		{
			actor,
			now,
			also: () => [
				// Si la nueva era una dirección vieja (de este u otro objeto), deja de redirigir.
				db.prepare('DELETE FROM slug_redirects WHERE type = ?1 AND old_slug = ?2').bind(type, slug),
				db
					.prepare(
						`INSERT INTO slug_redirects (type, old_slug, object_id, created_at, created_by)
						 VALUES (?1, ?2, ?3, ?4, ?5)
						 ON CONFLICT (type, old_slug) DO UPDATE SET object_id = excluded.object_id,
							created_at = excluded.created_at, created_by = excluded.created_by`
					)
					.bind(type, current.slug, current.id, now, actor)
			]
			// La versión la escribe saveObject() (#802), con origen 'panel'.
		}
	);
	return { slug, path: def.base + slug, changed: true };
}

/**
 * Si `slug` fue la dirección de un objeto vivo de este tipo, la página de hoy de ese objeto
 * (`/material/nueva`); si no, `null`. Para las páginas públicas, después de no encontrar nada.
 *
 * Solo si quien mira puede ver ese objeto (y un perfil, si está aprobado): la dirección nueva de
 * algo oculto no se dice; la vieja da el mismo 404 que una que nunca existió.
 *
 * @param {import('@cloudflare/workers-types').D1Database | null | undefined} db
 * @param {string} type
 * @param {string} slug
 * @param {import('./visibility.js').Viewer} [viewer]
 * @returns {Promise<string | null>}
 */
export async function redirectPath(db, type, slug, viewer = ANON) {
	const def = SLUG_CHANGE_TYPES[type];
	if (!db || !def || typeof slug !== 'string' || !slug || slug.length > SLUG_MAX) return null;
	try {
		const visible = visibleWhere(viewer, 'o');
		const row = await db
			.prepare(
				`SELECT o.slug FROM slug_redirects r JOIN objects o ON o.id = r.object_id
				 WHERE r.type = ? AND r.old_slug = ? AND o.slug <> r.old_slug AND ${visible.sql}
					AND (o.type <> 'perfil'
						OR EXISTS (SELECT 1 FROM profile_approvals pa WHERE pa.profile_id = o.id))`
			)
			.bind(type, slug, ...visible.params)
			.first();
		return row ? def.base + encodeURIComponent(String(row.slug)) : null;
	} catch (e) {
		// Sin la migración 0091 todavía (o la base caída), la página sigue con su 404 de siempre.
		console.error('[direcciones viejas] no se pudo buscar:', e);
		return null;
	}
}
