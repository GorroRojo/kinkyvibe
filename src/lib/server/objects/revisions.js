/**
 * El historial (`object_revisions`, migración 0031; decisión 0004: «historial: todo, para
 * siempre»). saveObject() (./save.js) agrega {@link revisionStatement} al final de la tanda de
 * CADA guardado, de cualquier tipo (eventos, material, perfiles, imágenes, archivos, etiquetas…):
 * copia la fila tal como quedó, con sus relaciones. Quien llama dice de dónde viene el guardado
 * (`source`); nunca escribe la revisión por su cuenta (quedarían dos filas por versión y choca
 * `UNIQUE (object_id, version)`).
 *
 * Leerlo y mostrarlo: ../contenido/revisions.js. Solo imports relativos (el cron carga objects/
 * sin Vite).
 */

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('./save.js').SavedRef} SavedRef */

/** De dónde vino un guardado. */
export const REVISION_SOURCES = /** @type {const} */ ([
	'import',
	'panel',
	'agenda',
	'deshacer',
	'lugar',
	'partes',
	'migracion',
	// Los eventos de prueba del modo demo (src/lib/server/demo/seedEvents.js), solo en un preview.
	'demo',
	// Un cambio del conector de Claude (docs/conector-claude.md): `saved_by` es le admin que lo
	// autorizó y `confirmed_by`, si vino, quién del equipo lo confirmó (migración 0072).
	'claude',
	// Lo que guarda una cuenta desde Mi rincón (sus perfiles: src/lib/server/cuentas/perfiles.js),
	// y vaciar los perfiles de una cuenta que se borra (`releaseAccountProfiles`).
	'cuenta'
]);

/** De dónde viene un guardado si quien llama no lo dice. */
export const DEFAULT_REVISION_SOURCE = 'panel';

/**
 * Las relaciones del objeto `alias` como quedan en el historial (columna `edges`, migración 0073):
 * una lista JSON de `{ kind, to, position, data, slug, key }`, con la dirección (y el nombre, si es
 * una etiqueta) del objeto al que apunta cada una. Así volver a una versión (deshacer, ver
 * docs/conector-claude.md) puede devolver las etiquetas, las personas, la imagen y el lugar.
 *
 * @param {string} alias el alias de `objects` en la consulta de afuera
 */
export function edgesSnapshotSql(alias) {
	return `(SELECT json_group_array(json_object('kind', e.kind, 'to', e.to_id, 'position', e.position,
			'data', json(e.data), 'slug', t.slug, 'key', json_extract(t.data, '$.key')))
		FROM (SELECT * FROM edges WHERE from_id = ${alias}.id ORDER BY kind, position, id) e
		JOIN objects t ON t.id = e.to_id)`;
}

/**
 * La sentencia que copia el objeto recién guardado al historial, con sus relaciones. La agrega
 * saveObject() al final de la tanda (después del objeto, sus edges y `also`, así lee la fila ya
 * escrita); nadie más la usa.
 *
 * @param {D1Database} db
 * @param {SavedRef} self el objeto que se guarda
 * @param {(typeof REVISION_SOURCES)[number]} source
 * @param {string | null} [confirmedBy] solo con `source` = 'claude': quién confirmó el cambio
 */
export function revisionStatement(db, self, source, confirmedBy = null) {
	return db
		.prepare(
			`INSERT INTO object_revisions (object_id, version, slug, title, data, visibility, deleted_at,
				saved_at, saved_by, source, confirmed_by, edges)
			SELECT o.id, o.version, o.slug, o.title, o.data, o.visibility, o.deleted_at, o.updated_at,
				o.updated_by, ?4, ?5, ${edgesSnapshotSql('o')}
			FROM objects o
			WHERE (?1 IS NOT NULL AND o.id = ?1) OR (?1 IS NULL AND o.type = ?2 AND o.slug = ?3)`
		)
		.bind(self.id, self.type, self.slug, source, source === 'claude' ? confirmedBy || null : null);
}
