/**
 * saveObject(): el ÚNICO camino para escribir `objects`, `edges` y `object_types`. Nada más en
 * el código hace INSERT/UPDATE/DELETE sobre esas tablas (lo verifica ./writePath.test.js).
 *
 * En un solo `db.batch` (una transacción de D1: o entra todo o nada):
 * 1. da de alta el tipo núcleo en `object_types` si hacía falta;
 * 2. inserta o actualiza el objeto, subiendo `version` en 1;
 * 3. reemplaza los edges salientes de los `kind` que se mandaron y los que el tipo calcula de
 *    sus datos (`derived`, p. ej. `adjunto` del material: siguen al texto en cada guardado);
 * 4. escribe las tablas de apoyo del que llama (`also`), por ejemplo quién gestiona un perfil
 *    (`profile_managers`, src/lib/server/cuentas/perfiles.js);
 * 5. deja la versión en el historial (`object_revisions`, ./revisions.js): todo guardado, de
 *    cualquier tipo, quien sea que llame. Quien llama dice de dónde viene (`source`).
 *
 * Control de versión: para editar hay que mandar la `version` con la que se abrió el editor. Si
 * no coincide con la actual → VersionConflictError (409). Además, el trigger
 * `objects_version_check` (migración 0012) aborta la tanda si otro guardado se metió entre la
 * lectura y la escritura: nunca se pisa un cambio en silencio.
 *
 * Borrar es "suave" (`deleted: true`, se deshace con `deleted: false`); los edges quedan para
 * poder deshacer. La purga definitiva todavía no existe.
 *
 * `saveObjects()` guarda varios objetos en UNA tanda (todo o nada), con las mismas reglas y las
 * mismas sentencias que `saveObject()` uno por uno: para las importaciones grandes (la semilla de
 * etiquetas), que de a uno eran cientos de idas y vueltas a la base.
 *
 * Todavía falta (fase 2): el registro en admin_audit en esta misma tanda.
 *
 * Solo usa imports relativos.
 */
import { ObjectError, VersionConflictError } from './errors.js';
import {
	assertEdgeTargets,
	checkEdgeTargets,
	edgeTargetRows,
	normalizeEdges,
	withDerivedEdges
} from './edges.js';
import { OBJECT_COLUMNS, rowToObject } from './read.js';
import { DEFAULT_REVISION_SOURCE, REVISION_SOURCES, revisionStatement } from './revisions.js';
import { coreTypes, validateData } from './types/index.js';
import { DEFAULT_VISIBILITY, VISIBILITIES } from './visibility.js';
// Relativo y sin dependencias: el cron nocturno carga objects/ sin Vite.
import { slugify } from '../../utils/text.js';

export { slugify };

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('@cloudflare/workers-types').D1PreparedStatement} D1PreparedStatement */

export const TITLE_MAX = 200;
export const SLUG_MAX = 100;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * @typedef {object} SaveInput
 * @prop {number} [id] para editar; sin id, se crea
 * @prop {string} type
 * @prop {number} [version] obligatoria al editar: la versión que se estaba editando
 * @prop {string} [title] obligatorio al crear
 * @prop {string} [slug] al crear, si falta sale del título
 * @prop {Record<string, unknown>} [data] reemplaza todos los datos (validados según el tipo)
 * @prop {import('./visibility.js').Visibility} [visibility]
 * @prop {Record<string, import('./edges.js').EdgeInput[]>} [edges] reemplaza esos `kind`
 * @prop {boolean} [deleted] true = borrar (suave), false = deshacer el borrado
 */

/**
 * @typedef {object} SaveContext
 * @prop {string} actor quién guarda (hoy, el login de GitHub de le admin)
 * @prop {number} [now] ms desde epoch
 * @prop {import('./types/index.js').Registry} [registry] para tests; por defecto, los tipos núcleo
 * @prop {(self: SavedRef) => D1PreparedStatement[]} [also] sentencias de tablas de apoyo que
 *   van en la MISMA tanda (entra todo o nada). Nunca sobre objects, edges ni object_types, y
 *   nunca la revisión del historial (la escribe saveObject(), después de `also`).
 * @prop {(typeof REVISION_SOURCES)[number]} [source] de dónde viene el guardado, para el historial
 *   (por defecto 'panel')
 * @prop {string | null} [confirmedBy] solo con `source` = 'claude': quién del equipo lo confirmó
 * @prop {false} [revision] `false`: este guardado no deja versión en el historial. Solo para un
 *   paso intermedio que el mismo proceso completa enseguida (el importador de etiquetas crea cada
 *   una con su nombre y después le carga los datos: queda en el historial la completa).
 * @prop {string} [createdBy] solo al editar: reemplaza `created_by`. Es para desvincular los
 *   objetos de una cuenta que se borra (src/lib/server/cuentas/perfiles.js,
 *   `releaseAccountProfiles`); en un guardado normal, `created_by` no cambia nunca.
 */

/**
 * Cómo encontrar el objeto que se está guardando desde una sentencia de `also`: por `id` al
 * editar; al crear el id todavía no existe y se busca por (`type`, `slug`), que es único.
 *
 * @typedef {{ id: number | null, type: string, slug: string }} SavedRef
 */

/**
 * @param {unknown} error
 * @returns {string}
 */
function errorText(error) {
	const e = /** @type {any} */ (error);
	return `${e?.message ?? ''} ${e?.cause?.message ?? ''}`;
}

/**
 * Lo que se va a escribir de un guardado: las validaciones de siempre y las sentencias de su tanda.
 *
 * @param {D1Database} db
 * @param {SaveInput} input
 * @param {SaveContext} context
 * @param {{ prefetched?: Record<string, unknown> | null, deferTargets?: boolean }} [opts]
 *   `prefetched`: la fila actual ya leída (`null`: no existe), para no volver a leerla;
 *   `deferTargets`: no verificar los destinos de los edges acá (lo hace quien llama, para todos
 *   juntos, con {@link assertEdgeTargets})
 */
async function planSave(
	db,
	input,
	{
		actor,
		now = Date.now(),
		registry = coreTypes,
		also,
		createdBy,
		source = DEFAULT_REVISION_SOURCE,
		confirmedBy = null,
		revision
	},
	{ prefetched, deferTargets = false } = {}
) {
	if (!actor || typeof actor !== 'string') throw new ObjectError('invalid', 'Falta quién guarda.');
	if (createdBy !== undefined && (typeof createdBy !== 'string' || !createdBy))
		throw new ObjectError('invalid', 'Autoría inválida.');
	if (!REVISION_SOURCES.includes(/** @type {any} */ (source)))
		throw new ObjectError('invalid', `Origen del guardado desconocido: «${source}».`);
	if (revision !== undefined && revision !== false)
		throw new ObjectError('invalid', '`revision` solo puede ser false.');
	const def = registry.get(input?.type);
	if (!def) throw new ObjectError('unknown_type', `No existe el tipo de objeto «${input?.type}».`);

	const isNew = input.id === undefined || input.id === null;
	/** @type {import('./read.js').StoredObject | null} */
	let current = null;
	if (!isNew) {
		if (!Number.isSafeInteger(input.id)) throw new ObjectError('invalid', 'Id inválido.');
		const row =
			prefetched !== undefined
				? prefetched
				: await db
						.prepare(`SELECT ${OBJECT_COLUMNS} FROM objects WHERE id = ?1`)
						.bind(input.id)
						.first();
		if (!row) throw new ObjectError('not_found', 'Ese objeto ya no existe.', { status: 404 });
		current = rowToObject(row);
		if (current.type !== def.type) {
			throw new ObjectError('invalid', 'Todavía no se puede cambiar el tipo de un objeto.');
		}
		if (!Number.isSafeInteger(input.version)) {
			throw new ObjectError('invalid', 'Falta la versión que estabas editando.');
		}
		if (input.version !== current.version) {
			throw new VersionConflictError(
				current.id,
				/** @type {number} */ (input.version),
				current.version
			);
		}
	}

	/** @type {import('./fields.js').FieldError[]} */
	const errors = [];
	const title = String(input.title ?? current?.title ?? '').trim();
	if (!title) errors.push({ path: 'title', message: 'Falta el título.' });
	else if (title.length > TITLE_MAX) {
		errors.push({ path: 'title', message: `El título es demasiado largo (máximo ${TITLE_MAX}).` });
	}
	const slug = String(input.slug ?? current?.slug ?? slugify(title)).trim();
	if (!slug) errors.push({ path: 'slug', message: 'Falta la dirección de la página.' });
	else if (slug.length > SLUG_MAX || !SLUG.test(slug)) {
		errors.push({
			path: 'slug',
			message:
				'La dirección solo puede tener letras minúsculas sin tildes, números y guiones (máximo 100).'
		});
	}
	const visibility = input.visibility ?? current?.visibility ?? DEFAULT_VISIBILITY;
	if (!VISIBILITIES.includes(visibility)) {
		errors.push({ path: 'visibility', message: 'Visibilidad inválida.' });
	}
	const validated = validateData(def, input.data ?? current?.data ?? {});
	if (!validated.ok) errors.push(...validated.errors);
	if (errors.length || !validated.ok) {
		throw new ObjectError('invalid', 'Revisá los datos marcados.', { errors });
	}

	const edgeInput = await withDerivedEdges(db, def, input.edges, validated.data, {
		id: current?.id ?? null
	});
	const edges = normalizeEdges(def, edgeInput, current?.id ?? null);
	if (!deferTargets) await checkEdgeTargets(db, def, edges);

	const data = JSON.stringify(validated.data);
	const searchText = def.searchText?.(validated.data) ?? '';
	const deletedAt =
		input.deleted === undefined
			? (current?.deleted_at ?? null)
			: input.deleted
				? (current?.deleted_at ?? now)
				: null;
	if (isNew && deletedAt !== null) throw new ObjectError('invalid', 'No se crea algo borrado.');
	if (isNew && createdBy !== undefined) {
		throw new ObjectError('invalid', 'Al crear, la autoría es quien guarda.');
	}

	/** @type {D1PreparedStatement[]} */
	const batch = [
		db
			.prepare(
				"INSERT INTO object_types (type, origin, created_at) VALUES (?1, 'core', ?2) ON CONFLICT (type) DO NOTHING"
			)
			.bind(def.type, now)
	];
	const objectIndex = batch.length;
	if (isNew) {
		batch.push(
			db
				.prepare(
					`INSERT INTO objects (type, slug, title, data, search_text, visibility, version,
					 created_at, created_by, updated_at, updated_by)
					 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?7, ?8) RETURNING id`
				)
				.bind(def.type, slug, title, data, searchText, visibility, now, actor)
		);
	} else {
		const c = /** @type {import('./read.js').StoredObject} */ (current);
		// version = la que se editó + 1: si otro guardado ya la subió, el trigger aborta la tanda.
		batch.push(
			db
				.prepare(
					`UPDATE objects SET slug = ?2, title = ?3, data = ?4, search_text = ?5, visibility = ?6,
					 version = ?7, updated_at = ?8, updated_by = ?9, deleted_at = ?10,
					 created_by = COALESCE(?11, created_by) WHERE id = ?1 RETURNING id`
				)
				.bind(
					c.id,
					slug,
					title,
					data,
					searchText,
					visibility,
					c.version + 1,
					now,
					actor,
					deletedAt,
					createdBy ?? null
				)
		);
	}

	// El id del objeto nuevo todavía no se conoce: se busca por (type, slug), que es único.
	const selfId = isNew ? '(SELECT id FROM objects WHERE type = ?1 AND slug = ?2)' : '?1';
	const selfBind = isNew ? [def.type, slug] : [/** @type {number} */ (current?.id), null];
	for (const [kind, list] of edges) {
		batch.push(
			db
				.prepare(
					`DELETE FROM edges WHERE from_id = ${selfId} AND kind = ?3
					 AND to_id NOT IN (SELECT value FROM json_each(?4))`
				)
				.bind(...selfBind, kind, JSON.stringify(list.map((e) => e.to)))
		);
		for (const edge of list) {
			batch.push(
				db
					.prepare(
						`INSERT INTO edges (from_id, kind, to_id, position, data, created_at, created_by)
						 VALUES (${selfId}, ?3, ?4, ?5, ?6, ?7, ?8)
						 ON CONFLICT (from_id, kind, to_id) DO UPDATE SET position = excluded.position, data = excluded.data`
					)
					.bind(...selfBind, kind, edge.to, edge.position, edge.data, now, actor)
			);
		}
	}

	const self = { id: current?.id ?? null, type: def.type, slug };
	if (also) batch.push(...also(self));
	// El historial, al final: lee la fila (y sus edges) como quedó.
	if (revision !== false) batch.push(revisionStatement(db, self, source, confirmedBy));
	return { def, current, edges, batch, objectIndex };
}

/**
 * Un error de la tanda de un guardado, con el mensaje de siempre (versión, dirección repetida,
 * relación rota) o tal cual.
 *
 * @param {D1Database} db
 * @param {unknown} error
 * @param {SaveInput} input
 * @param {{ def: import('./types/index.js').CoreType, current: import('./read.js').StoredObject | null }} plan
 * @returns {Promise<never>}
 */
async function saveError(db, error, input, { def, current }) {
	const text = errorText(error);
	if (text.includes('objects_version_conflict')) {
		const row = await db
			.prepare('SELECT version FROM objects WHERE id = ?1')
			.bind(current?.id ?? 0)
			.first();
		throw new VersionConflictError(
			/** @type {number} */ (current?.id),
			/** @type {number} */ (input.version),
			row ? Number(row.version) : null,
			error
		);
	}
	if (text.includes('UNIQUE constraint failed: objects.type, objects.slug')) {
		throw new ObjectError('slug_taken', `Ya hay un ${def.label.toLowerCase()} con esa dirección.`, {
			status: 409,
			errors: [{ path: 'slug', message: 'Esa dirección ya está usada.' }],
			cause: error
		});
	}
	if (text.includes('FOREIGN KEY constraint failed')) {
		throw new ObjectError(
			'invalid_reference',
			'Una de las relaciones apunta a algo que ya no existe.',
			{
				cause: error
			}
		);
	}
	throw error;
}

/**
 * @param {D1Database} db
 * @param {SaveInput} input
 * @param {SaveContext} context
 * @returns {Promise<import('./read.js').StoredObject>}
 */
export async function saveObject(db, input, context) {
	const plan = await planSave(db, input, context);
	const { batch, objectIndex } = plan;
	let results;
	try {
		results = await db.batch(batch);
	} catch (error) {
		throw await saveError(db, error, input, plan);
	}

	// RETURNING y no meta.changes: D1 cuenta también lo que escriben los triggers (FTS).
	const returned = /** @type {any} */ (results[objectIndex].results?.[0]);
	if (!returned) throw new ObjectError('not_found', 'Ese objeto ya no existe.', { status: 404 });
	const id = Number(returned.id);
	const saved = await db
		.prepare(`SELECT ${OBJECT_COLUMNS} FROM objects WHERE id = ?1`)
		.bind(id)
		.first();
	if (!saved) throw new ObjectError('not_found', 'Ese objeto ya no existe.', { status: 404 });
	return rowToObject(saved);
}

/**
 * @typedef {object} SaveItem
 * @prop {SaveInput} input
 * @prop {SaveContext['also']} [also] las tablas de apoyo de ESTE objeto (como `also` de saveObject)
 * @prop {false} [revision] como `revision` de saveObject, para ESTE objeto
 */

/**
 * Varios guardados en UNA tanda de la base (una transacción: entra todo o nada), con las mismas
 * validaciones y las mismas sentencias que {@link saveObject} de a uno. Las lecturas también van
 * juntas: los objetos que se editan (una consulta) y los destinos de los edges (una consulta).
 *
 * Para importaciones grandes. Si algo no pasa (una validación o la tanda), tira y no escribe
 * nada: quien llama puede volver a guardar de a uno con saveObject() para saber cuál falló y por
 * qué (el error es el de ese guardado solo).
 *
 * Para que valga lo mismo que uno por uno, un mismo objeto no puede estar dos veces y no se borra
 * ni se deshace un borrado acá (cambiaría lo que ven los guardados que siguen).
 *
 * @param {D1Database} db
 * @param {readonly SaveItem[]} items
 * @param {Omit<SaveContext, 'also' | 'revision'>} context
 * @returns {Promise<import('./read.js').StoredObject[]>} en el orden de `items`
 */
export async function saveObjects(db, items, context) {
	if (!items.length) return [];
	const ids = items.map((i) => i.input?.id).filter((id) => id !== undefined && id !== null);
	if (new Set(ids).size !== ids.length) {
		throw new ObjectError('invalid', 'Un mismo objeto no puede guardarse dos veces en una tanda.');
	}
	if (items.some((i) => i.input?.deleted !== undefined)) {
		throw new ObjectError('invalid', 'Borrar o deshacer un borrado va de a uno.');
	}
	const safe = ids.filter((id) => Number.isSafeInteger(id));
	/** @type {Map<number, Record<string, unknown>>} */
	const rows = new Map();
	if (safe.length) {
		const { results } = await db
			.prepare(
				`SELECT ${OBJECT_COLUMNS} FROM objects WHERE id IN (SELECT value FROM json_each(?1))`
			)
			.bind(JSON.stringify(safe))
			.all();
		for (const r of results) rows.set(Number(r.id), r);
	}
	/** @type {Awaited<ReturnType<typeof planSave>>[]} */
	const plans = [];
	for (const { input, also, revision } of items) {
		const id = input?.id;
		plans.push(
			await planSave(
				db,
				input,
				{ ...context, also, revision },
				{
					prefetched: id === undefined || id === null ? undefined : (rows.get(Number(id)) ?? null),
					deferTargets: true
				}
			)
		);
	}
	const targets = await edgeTargetRows(
		db,
		plans.flatMap((p) => [...p.edges.values()].flat().map((e) => e.to))
	);
	for (const p of plans) assertEdgeTargets(p.def, p.edges, targets);

	/** @type {D1PreparedStatement[]} */
	const batch = [];
	const objectIndexes = plans.map((p) => {
		const at = batch.length + p.objectIndex;
		batch.push(...p.batch);
		return at;
	});
	const results = await db.batch(batch);
	const savedIds = objectIndexes.map((at) => {
		const returned = /** @type {any} */ (results[at].results?.[0]);
		if (!returned) throw new ObjectError('not_found', 'Ese objeto ya no existe.', { status: 404 });
		return Number(returned.id);
	});
	const { results: saved } = await db
		.prepare(`SELECT ${OBJECT_COLUMNS} FROM objects WHERE id IN (SELECT value FROM json_each(?1))`)
		.bind(JSON.stringify(savedIds))
		.all();
	const byId = new Map(saved.map((r) => [Number(r.id), rowToObject(r)]));
	return savedIds.map((id) => {
		const object = byId.get(id);
		if (!object) throw new ObjectError('not_found', 'Ese objeto ya no existe.', { status: 404 });
		return object;
	});
}
