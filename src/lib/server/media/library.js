/**
 * La biblioteca (docs/imagenes.md): cada imagen es un objeto `imagen` en la base y su archivo está
 * en R2 (binding `MEDIA`). Cada uso es un edge hacia la imagen (evento → imagen `portada`,
 * material → `portada`, etiqueta de serie → `imagen`, perfil → `avatar`). Los documentos y los
 * videos (PDF, MP4, WebM, ODT, ODS, ODP) son objetos `archivo`, en el mismo bucket; un texto los
 * enlaza por su dirección (`/media/file/<hash>.pdf`) y el material tiene además un edge `adjunto`
 * hacia cada uno, que sigue al texto (types/material.js). Solo les admins los suben.
 *
 * Todas las escrituras pasan por saveObject(); las lecturas, por la visibilidad
 * (`visibleWhere`/`canSee`). Sin imports de SvelteKit: lo usan las rutas, el script de
 * importación y vitest.
 *
 * Solo usa imports relativos.
 */
import { ObjectError, VersionConflictError } from '../objects/errors.js';
import { OBJECT_COLUMNS, forViewer, rowToObject } from '../objects/read.js';
import { saveObject } from '../objects/save.js';
import { ANON, canSee, visibleWhere } from '../objects/visibility.js';
import { ALT_MAX, MEDIA_KEY } from '../objects/types/imagen.js';
import { FILE_KEY } from '../objects/types/archivo.js';
import { fileKey, mediaKey, mediaPath, sha256Hex, sniffDocument, sniffImage } from './sniff.js';
import { stripImageMetadata } from './metadata.js';
import { usageText } from '../../utils/imageChoice.js';
import { MAX_FILE_BYTES, fileSizeProblem } from '../../utils/libraryFiles.js';
import { MAX_COPY_BYTES, copyKey, copySize, parseCopyKey } from '../../utils/mediaCopies.js';
import { parseColors } from '../../utils/flyerColors.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('@cloudflare/workers-types').R2Bucket} R2Bucket */
/** @typedef {import('../objects/visibility.js').Viewer} Viewer */
/** @typedef {import('../objects/read.js').StoredObject} StoredObject */
/**
 * De dónde viene un guardado, para el historial que escribe saveObject() en cada uno (por
 * defecto 'panel'; 'cuenta' si sube una cuenta, 'claude' con quién confirmó si es el conector).
 * @typedef {Pick<import('../objects/save.js').SaveContext, 'source' | 'confirmedBy'>} SaveFrom
 */

export const IMAGE_TYPE = 'imagen';
/** Documentos y videos de la biblioteca (tipo hermano de `imagen`, ver types/archivo.js). */
export const FILE_TYPE = 'archivo';
export { MAX_FILE_BYTES };

/**
 * Peso máximo de lo que llega al servidor. El navegador achica antes de subir (lado mayor 2000
 * px, WEBP), así que esto casi nunca se alcanza: es el tope para un archivo que no se pudo achicar.
 */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Cómo se guarda en caché un archivo: para siempre (la clave cambia si cambia el contenido). */
export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

/**
 * La imagen de un perfil (avatar) se guarda un día, no para siempre: si el perfil se oculta o se
 * borra, la foto deja de servirse (ver {@link servableImage}) y la caché del borde y de los
 * navegadores la sueltan como mucho al día siguiente (docs/imagenes.md, docs/moderacion.md).
 */
export const AVATAR_CACHE = 'public, max-age=86400';

/**
 * La imagen de un perfil que no ve cualquiera (oculto, sin aprobar, solo con cuenta), servida a
 * quien sí lo ve (admins, quien lo gestiona): nunca en la caché compartida del borde.
 */
export const PRIVATE_CACHE = 'private, max-age=3600';

/**
 * Quién pide un archivo de `/media`, para las imágenes de perfiles que no ve cualquiera.
 * @typedef {{ viewer?: Viewer, accountId?: string | null }} MediaViewer
 */

/** Los usos de una imagen: qué edge, desde qué tipo. */
export const IMAGE_USES = Object.freeze({
	evento: 'portada',
	material: 'portada',
	etiqueta: 'imagen',
	perfil: 'avatar'
});

/** Sin texto alternativo no se sube (lo leen los lectores de pantalla). */
export const ALT_REQUIRED =
	'Escribí qué se ve en la imagen (texto alternativo): lo leen quienes usan lector de pantalla.';

/** Un problema para mostrarle a la persona, con su código HTTP. */
export class ImageError extends Error {
	/** @param {number} status @param {string} message */
	constructor(status, message) {
		super(message);
		this.name = 'ImageError';
		this.status = status;
	}
}

/**
 * @typedef {{ id: number, key: string, url: string, title: string, alt: string, width: number | null,
 *   height: number | null, mime: string, size: number }} PublicImage
 *   Lo que ve el editor de una imagen (sin quién la subió).
 */

/**
 * @param {StoredObject} o
 * @returns {PublicImage}
 */
export function publicImage(o) {
	const d = /** @type {Record<string, any>} */ (o.data);
	return {
		id: o.id,
		key: String(d.key ?? ''),
		url: mediaPath(String(d.key ?? '')),
		title: o.title,
		alt: typeof d.alt === 'string' ? d.alt : '',
		width: Number.isSafeInteger(d.width) ? d.width : null,
		height: Number.isSafeInteger(d.height) ? d.height : null,
		mime: String(d.mime ?? ''),
		size: Number(d.size ?? 0)
	};
}

/** `img/<hash>.<ext>` → `<hash>` (el slug del objeto). @param {string} key */
export const slugOfKey = (key) => (MEDIA_KEY.test(key) ? key.slice(4, 68) : null);

/** `file/<hash>.<ext>` → `<hash>` (el slug del objeto `archivo`). @param {string} key */
export const slugOfFileKey = (key) => (FILE_KEY.test(key) ? key.slice(5, 69) : null);

/** Cómo se nombra cada tipo de archivo para mostrar. */
const FILE_LABELS = /** @type {Record<string, string>} */ ({
	'application/pdf': 'PDF',
	'video/mp4': 'Video MP4',
	'video/webm': 'Video WebM',
	'application/vnd.oasis.opendocument.text': 'Documento ODT',
	'application/vnd.oasis.opendocument.spreadsheet': 'Planilla ODS',
	'application/vnd.oasis.opendocument.presentation': 'Presentación ODP',
	'text/vtt': 'Subtítulos VTT'
});

/**
 * @typedef {{ id: number, kind: 'documento' | 'video', key: string, url: string, title: string,
 *   mime: string, size: number, typeLabel: string, originalName: string }} PublicFile
 *   Un documento o un video de la biblioteca (sin quién lo subió).
 * @typedef {((PublicImage & { kind: 'imagen', typeLabel: string, originalName: string }) |
 *   PublicFile) & { version?: number }} LibraryItem
 *   Lo que lista la biblioteca con filtro por tipo; `version` (siempre en las de
 *   {@link libraryItem}), para editar el nombre y el texto alternativo sin pisar otro cambio
 *   ({@link editLibraryItem}).
 */

/**
 * @param {StoredObject} o
 * @returns {PublicFile}
 */
export function publicFile(o) {
	const d = /** @type {Record<string, any>} */ (o.data);
	const mime = String(d.mime ?? '');
	return {
		id: o.id,
		kind: mime.startsWith('video/') ? 'video' : 'documento',
		key: String(d.key ?? ''),
		url: mediaPath(String(d.key ?? '')),
		title: o.title,
		mime,
		size: Number(d.size ?? 0),
		typeLabel: FILE_LABELS[mime] ?? 'Archivo',
		originalName: typeof d.original_name === 'string' ? d.original_name : ''
	};
}

/**
 * Un objeto de la biblioteca (imagen o archivo) como lo lista la biblioteca.
 * @param {StoredObject} o
 * @returns {LibraryItem}
 */
export function libraryItem(o) {
	if (o.type === FILE_TYPE) return { ...publicFile(o), version: o.version };
	const image = publicImage(o);
	const original = /** @type {Record<string, any>} */ (o.data).original_name;
	return {
		...image,
		kind: 'imagen',
		typeLabel: `Imagen ${image.mime.replace('image/', '').toUpperCase()}`,
		originalName: typeof original === 'string' ? original : '',
		version: o.version
	};
}

/** Lo que se sacó o se editó mientras tanto. */
export const LIBRARY_EDIT_CONFLICT =
	'Esto cambió mientras lo editabas (o lo sacaron). Recargá la página y probá de nuevo.';

/**
 * Editar en Contenido › Biblioteca el nombre (para buscarla; en un documento o un video, el que
 * se ve en el enlace) y, en una imagen, el texto alternativo. El archivo no cambia. Va con la
 * versión que se estaba viendo (si cambió, no pisa nada) y con saveObject(), así queda en el
 * historial (lo escribe saveObject(); `source`/`confirmedBy`: de dónde viene, ver {@link SaveFrom}).
 *
 * @param {D1Database} db
 * @param {{ id: number, version: number, title: unknown, alt?: unknown }} input
 * @param {{ actor: string, now?: number } & SaveFrom} ctx
 * @returns {Promise<{ ok: true, item: LibraryItem, before: LibraryItem, changed: boolean }
 *   | { ok: false, status: number, error: string }>}
 */
export async function editLibraryItem(db, input, { actor, now = Date.now(), ...from }) {
	const o = await findLibraryObject(db, input.id);
	if (!o || o.deleted_at !== null) return { ok: false, status: 404, error: LIBRARY_EDIT_CONFLICT };
	const isImage = o.type === IMAGE_TYPE;
	const title = cleanTitle(input.title);
	if (!title) {
		return {
			ok: false,
			status: 400,
			error: isImage ? 'Escribí un nombre para buscar la imagen.' : FILE_TITLE_REQUIRED
		};
	}
	const alt = isImage ? String(input.alt ?? '').trim() : '';
	if (isImage && !alt) return { ok: false, status: 400, error: ALT_REQUIRED };
	if (alt.length > ALT_MAX) {
		return {
			ok: false,
			status: 400,
			error: `El texto alternativo es muy largo (hasta ${ALT_MAX}).`
		};
	}
	const before = libraryItem(o);
	if (input.version !== o.version) return { ok: false, status: 409, error: LIBRARY_EDIT_CONFLICT };
	const sameAlt = !isImage || alt === /** @type {any} */ (o.data.alt ?? '');
	if (title === o.title && sameAlt) return { ok: true, item: before, before, changed: false };
	try {
		const saved = await saveObject(
			db,
			{
				id: o.id,
				type: o.type,
				version: o.version,
				title,
				...(isImage ? { data: { ...o.data, alt } } : {})
			},
			{ actor, now, ...from }
		);
		return { ok: true, item: libraryItem(saved), before, changed: true };
	} catch (e) {
		if (e instanceof VersionConflictError) {
			return { ok: false, status: 409, error: LIBRARY_EDIT_CONFLICT };
		}
		throw e;
	}
}

/**
 * El nombre para buscar una imagen: el del archivo, sin la extensión ni caracteres raros.
 * @param {unknown} name
 */
export function imageTitle(name) {
	const clean = String(name ?? '')
		.replace(/\.[a-z0-9]{2,5}$/i, '')
		// Sin caracteres de control (tabulaciones, saltos de línea…).
		.replace(/\p{Cc}/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 200);
	return clean || 'Imagen';
}

/**
 * Un nombre escrito por una persona, sin caracteres de control ni espacios de más.
 * @param {unknown} name
 */
function cleanTitle(name) {
	return String(name ?? '')
		.replace(/\p{Cc}/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 200);
}

/**
 * @param {D1Database} db
 * @param {string} slug
 * @param {string} [type]
 * @returns {Promise<StoredObject | null>}
 */
async function findBySlug(db, slug, type = IMAGE_TYPE) {
	const row = await db
		.prepare(`SELECT ${OBJECT_COLUMNS} FROM objects WHERE type = ?1 AND slug = ?2`)
		.bind(type, slug)
		.first();
	return row ? rowToObject(row) : null;
}

/**
 * Guarda una imagen: el archivo en R2 (si no estaba) y su objeto en la base. El mismo archivo
 * subido otra vez es la misma imagen (si estaba borrada, vuelve; si no tenía texto alternativo y
 * ahora lo trae, se le suma).
 *
 * Las copias chicas para las tarjetas (`copies`, hechas en el navegador; $lib/utils/mediaCopies.js)
 * se guardan solo si el original llegó a R2 recién ahora (la primera subida de ese archivo) y si
 * son WEBP con las medidas que corresponden; una copia que no cumple se ignora sin frenar la subida
 * (la tarjeta usa el original). Nunca se pisa nada que ya esté en R2.
 *
 * Los colores (`colors`, sacados en el navegador; $lib/utils/flyerColors.js) se guardan si son
 * válidos; a una imagen que ya estaba y no los tenía, se le suman (como el texto alternativo).
 *
 * @param {D1Database} db
 * @param {R2Bucket | undefined | null} bucket
 * @param {{ bytes: Uint8Array, name?: string, alt?: string, title?: string, width?: number,
 *   height?: number, sourcePath?: string, copies?: { side: number, bytes: Uint8Array }[],
 *   colors?: unknown }} file
 * @param {{ actor: string, now?: number } & SaveFrom} ctx
 * @returns {Promise<{ image: PublicImage, created: boolean, copies: number[] }>}
 */
export async function storeImage(db, bucket, file, { actor, now = Date.now(), ...from }) {
	if (!bucket) throw new ImageError(503, 'Todavía no hay dónde guardar imágenes en este sitio.');
	if (!(file.bytes instanceof Uint8Array) || file.bytes.length === 0) {
		throw new ImageError(400, 'No llegó ningún archivo. Volvé a elegir la imagen.');
	}
	// Sin GPS, fecha ni comentarios (media/metadata.js), antes del hash: lo guardado nunca los lleva.
	const bytes = stripImageMetadata(file.bytes);
	if (bytes.length > MAX_UPLOAD_BYTES) {
		throw new ImageError(
			413,
			`La imagen pesa ${(bytes.length / 1024 / 1024).toFixed(1)} MB. El máximo es ${
				MAX_UPLOAD_BYTES / 1024 / 1024
			} MB.`
		);
	}
	const sniffed = sniffImage(bytes);
	if (!sniffed)
		throw new ImageError(415, 'El archivo no es una imagen JPG, PNG, WEBP, GIF o AVIF.');
	const hash = await sha256Hex(bytes);
	const key = mediaKey(hash, sniffed.ext);
	const alt = String(file.alt ?? '').trim();
	const colors = parseColors(file.colors);

	const width = sniffed.width ?? positive(file.width);
	const height = sniffed.height ?? positive(file.height);
	/** @type {number[]} */
	let copies = [];
	if (!(await bucket.head(key))) {
		await bucket.put(key, bytes, {
			httpMetadata: { contentType: sniffed.mime, cacheControl: IMMUTABLE_CACHE }
		});
		copies = await storeCopies(bucket, key, { width, height }, file.copies ?? []);
	}

	const existing = await findBySlug(db, hash);
	if (existing) {
		const d = /** @type {Record<string, any>} */ (existing.data);
		const addAlt = alt && !d.alt;
		const addColors = colors && !parseColors(d.colors);
		if (existing.deleted_at === null && !addAlt && !addColors)
			return { image: publicImage(existing), created: false, copies };
		const saved = await saveObject(
			db,
			{
				id: existing.id,
				type: IMAGE_TYPE,
				version: existing.version,
				data: { ...d, ...(addAlt ? { alt } : {}), ...(addColors ? { colors } : {}) },
				deleted: false
			},
			{ actor, now, ...from }
		);
		return { image: publicImage(saved), created: false, copies };
	}

	const saved = await saveObject(
		db,
		{
			type: IMAGE_TYPE,
			slug: hash,
			title: file.title ? imageTitle(file.title) : imageTitle(file.name),
			data: {
				key,
				mime: sniffed.mime,
				size: bytes.length,
				...(width ? { width } : {}),
				...(height ? { height } : {}),
				...(alt ? { alt } : {}),
				...(file.name ? { original_name: String(file.name).slice(0, 200) } : {}),
				...(file.sourcePath ? { source_path: file.sourcePath } : {}),
				...(colors ? { colors } : {})
			}
		},
		{ actor, now, ...from }
	);
	return { image: publicImage(saved), created: true, copies };
}

/** Cuántas imágenes sin colores devuelve {@link imagesWithoutColors} de una vez. */
export const COLORS_BATCH = 200;

/**
 * Las imágenes vivas que todavía no tienen sus colores (subidas antes de que se calcularan), las
 * portadas de eventos primero y después las más nuevas, para «Calcular los colores que faltan»
 * (Ajustes › Carrusel de la portada). Un GIF también (el navegador dibuja su primer cuadro).
 *
 * @param {D1Database} db
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<{ total: number, images: { id: number, url: string, small: string }[] }>}
 *   `url`: el original; `small`: la copia de 360 px (redirige al original si no existe)
 */
export async function imagesWithoutColors(db, { limit = COLORS_BATCH } = {}) {
	const missing = `o.type = ?1 AND o.deleted_at IS NULL AND json_extract(o.data, '$.colors') IS NULL`;
	const [count, rows] = await db.batch([
		db.prepare(`SELECT COUNT(*) AS n FROM objects o WHERE ${missing}`).bind(IMAGE_TYPE),
		db
			.prepare(
				`SELECT o.id, json_extract(o.data, '$.key') AS key,
					EXISTS (SELECT 1 FROM edges e JOIN objects f ON f.id = e.from_id AND f.type = 'evento'
						WHERE e.to_id = o.id AND e.kind = 'portada') AS portada
				FROM objects o WHERE ${missing}
				ORDER BY portada DESC, o.created_at DESC, o.id DESC LIMIT ?2`
			)
			.bind(IMAGE_TYPE, limit)
	]);
	const images = [];
	for (const r of /** @type {Record<string, unknown>[]} */ (rows.results ?? [])) {
		const key = String(r.key ?? '');
		if (!MEDIA_KEY.test(key)) continue;
		images.push({ id: Number(r.id), url: mediaPath(key), small: smallCopyPath(key) });
	}
	return { total: Number(/** @type {any} */ (count.results?.[0])?.n ?? 0), images };
}

/** La copia de 360 px de una imagen (`/media/img/<hash>-360.webp`); un GIF no tiene: el original. @param {string} key */
function smallCopyPath(key) {
	return mediaPath((!key.endsWith('.gif') && copyKey(key, 360)) || key);
}

/**
 * Guarda los colores calculados en el navegador de varias imágenes (la pasada de «Calcular los
 * colores que faltan»). Solo imágenes vivas que no los tenían: si otra pestaña ya los guardó, no
 * los pisa. Cada una por saveObject (con su versión), de a una: si una falla, las demás siguen.
 *
 * @param {D1Database} db
 * @param {readonly { id: unknown, colors: unknown }[]} items
 * @param {{ actor: string, now?: number } & SaveFrom} ctx
 * @returns {Promise<{ saved: number, skipped: number }>}
 */
export async function saveImageColors(db, items, { actor, now = Date.now(), ...from }) {
	let saved = 0;
	let skipped = 0;
	for (const item of items) {
		const id = Number(item.id);
		const colors = parseColors(item.colors);
		const o = Number.isSafeInteger(id) && id > 0 && colors ? await findLibraryObject(db, id) : null;
		const d = /** @type {Record<string, any>} */ (o?.data ?? {});
		if (!o || o.type !== IMAGE_TYPE || o.deleted_at !== null || parseColors(d.colors)) {
			skipped++;
			continue;
		}
		try {
			await saveObject(
				db,
				{ id: o.id, type: IMAGE_TYPE, version: o.version, data: { ...d, colors } },
				{ actor, now, ...from }
			);
			saved++;
		} catch (e) {
			if (!(e instanceof ObjectError)) throw e;
			skipped++;
		}
	}
	return { saved, skipped };
}

/**
 * ¿Es esta copia chica la que corresponde al original? Un WEBP de las medidas de
 * `copySize(original, side)` (±1 px, por cómo redondea cada navegador) y de peso razonable.
 * @param {Uint8Array} bytes
 * @param {number} side
 * @param {{ width?: number, height?: number }} original
 */
export function validCopy(bytes, side, original) {
	if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_COPY_BYTES)
		return false;
	if (!original.width || !original.height) return false;
	const sniffed = sniffImage(bytes);
	if (sniffed?.mime !== 'image/webp' || !sniffed.width || !sniffed.height) return false;
	const want = copySize(original.width, original.height, side);
	return Math.abs(sniffed.width - want.width) <= 1 && Math.abs(sniffed.height - want.height) <= 1;
}

/**
 * Guarda las copias chicas que llegaron con la subida de un original nuevo (las que valen y no
 * están ya en R2). Devuelve los lados guardados.
 * @param {R2Bucket} bucket
 * @param {string} originalKey
 * @param {{ width?: number, height?: number }} original
 * @param {{ side: number, bytes: Uint8Array }[]} copies
 * @returns {Promise<number[]>}
 */
async function storeCopies(bucket, originalKey, original, copies) {
	/** @type {number[]} */
	const stored = [];
	for (const c of copies) {
		const key = copyKey(originalKey, c.side);
		if (!key || stored.includes(c.side) || !validCopy(c.bytes, c.side, original)) continue;
		try {
			if (await bucket.head(key)) continue;
			await bucket.put(key, c.bytes, {
				httpMetadata: { contentType: 'image/webp', cacheControl: IMMUTABLE_CACHE }
			});
			stored.push(c.side);
		} catch (e) {
			// Sin la copia, la tarjeta usa el original: la subida sigue.
			console.log('imagenes: no se pudo guardar una copia chica', e);
		}
	}
	return stored;
}

/** @param {unknown} n */
function positive(n) {
	const v = Number(n);
	return Number.isSafeInteger(v) && v > 0 && v <= 20_000 ? v : undefined;
}

/** Sin nombre no se sube un documento o un video (es lo que se ve en el enlace). */
export const FILE_TITLE_REQUIRED =
	'Escribí un nombre para el archivo: es lo que se ve en el enlace y con lo que se busca.';

/**
 * Guarda un documento o un video (PDF, MP4, WebM, ODT, ODS, ODP): el archivo en R2 (si no estaba)
 * y su objeto `archivo` en la base. El tipo sale de los bytes; el mismo archivo subido otra vez es
 * el mismo objeto (si estaba borrado, vuelve). Quién puede subir lo decide la ruta (solo admins).
 *
 * @param {D1Database} db
 * @param {R2Bucket | undefined | null} bucket
 * @param {{ bytes: Uint8Array, name?: string, title?: string, sourcePath?: string }} file
 * @param {{ actor: string, now?: number } & SaveFrom} ctx
 * @returns {Promise<{ file: PublicFile, created: boolean }>}
 */
export async function storeFile(db, bucket, file, { actor, now = Date.now(), ...from }) {
	if (!bucket) throw new ImageError(503, 'Todavía no hay dónde guardar archivos en este sitio.');
	const bytes = file.bytes;
	if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
		throw new ImageError(400, 'No llegó ningún archivo. Volvé a elegirlo.');
	}
	const tooBig = fileSizeProblem(bytes.length);
	if (tooBig) throw new ImageError(413, tooBig);
	const sniffed = sniffDocument(bytes);
	if (!sniffed) {
		throw new ImageError(
			415,
			'El archivo no es un PDF, un video MP4 o WebM, ni un documento ODT, ODS u ODP.'
		);
	}
	// El nombre escrito va tal cual (limpio); sin nombre, el del archivo sin la extensión.
	const title = String(file.title ?? '').trim()
		? cleanTitle(file.title)
		: String(file.name ?? '').trim()
			? imageTitle(file.name)
			: '';
	if (!title) throw new ImageError(400, FILE_TITLE_REQUIRED);
	const hash = await sha256Hex(bytes);
	const key = fileKey(hash, sniffed.ext);

	if (!(await bucket.head(key))) {
		await bucket.put(key, bytes, {
			httpMetadata: { contentType: sniffed.mime, cacheControl: IMMUTABLE_CACHE }
		});
	}

	const existing = await findBySlug(db, hash, FILE_TYPE);
	if (existing) {
		if (existing.deleted_at === null) return { file: publicFile(existing), created: false };
		const saved = await saveObject(
			db,
			{ id: existing.id, type: FILE_TYPE, version: existing.version, deleted: false },
			{ actor, now, ...from }
		);
		return { file: publicFile(saved), created: false };
	}

	const saved = await saveObject(
		db,
		{
			type: FILE_TYPE,
			slug: hash,
			title,
			data: {
				key,
				mime: sniffed.mime,
				size: bytes.length,
				...(file.name ? { original_name: String(file.name).slice(0, 200) } : {}),
				...(file.sourcePath ? { source_path: file.sourcePath } : {})
			}
		},
		{ actor, now, ...from }
	);
	return { file: publicFile(saved), created: true };
}

/** Cuántas cosas muestra cada página de Contenido › Biblioteca (y cada «Cargar más»). */
export const LIBRARY_PAGE = 48;

/** Qué tipos de objeto trae cada filtro de la biblioteca. */
const KIND_TYPES = Object.freeze({
	todo: [IMAGE_TYPE, FILE_TYPE],
	imagen: [IMAGE_TYPE],
	documento: [FILE_TYPE],
	video: [FILE_TYPE],
	/** Documentos y videos juntos (el conector de Claude, `buscar` con `tipo: archivo`). */
	archivo: [FILE_TYPE]
});

/**
 * Buscar en toda la biblioteca (imágenes, documentos y videos) con un filtro por tipo, por nombre
 * (y texto alternativo en las imágenes). Sin texto, lo más nuevo. Para les admins (el selector de
 * imágenes sigue usando {@link searchImages}, que trae solo imágenes). `offset`: para «Cargar más»
 * (Contenido › Biblioteca).
 *
 * @param {D1Database} db
 * @param {{ q?: string, kind?: 'todo' | 'imagen' | 'documento' | 'video' | 'archivo',
 *   viewer: Viewer, createdBy?: string, limit?: number, offset?: number }} opts
 * @returns {Promise<LibraryItem[]>}
 */
export async function searchLibrary(
	db,
	{ q = '', kind = 'todo', viewer, createdBy, limit = 24, offset = 0 }
) {
	const types = KIND_TYPES[kind] ?? KIND_TYPES.todo;
	// Los documentos y los videos son el mismo tipo (`archivo`): los separa el mime, en la consulta
	// (así «Cargar más» no se saltea nada).
	const media = kind === 'documento' || kind === 'video' ? kind : null;
	const found = await searchObjectsOf(db, types, { q, viewer, createdBy, limit, offset, media });
	return found.map(libraryItem);
}

/**
 * Una página de la biblioteca para Contenido › Biblioteca (y `/imagenes?tipo=…&desde=…`): lo que
 * hay, con dónde se usa cada cosa (en texto, `usedIn`, y con qué objeto, `uses`, para enlazarlo),
 * y si hay más.
 *
 * @param {D1Database} db
 * @param {{ q?: string, kind?: 'todo' | 'imagen' | 'documento' | 'video' | 'archivo',
 *   viewer: Viewer, limit?: number, offset?: number }} opts
 * @returns {Promise<{ items: (LibraryItem & { usedIn: string[], uses: LibraryUse[] })[],
 *   more: boolean }>}
 */
export async function browseLibrary(db, { q = '', kind = 'todo', viewer, limit = 24, offset = 0 }) {
	const n = Math.min(Math.max(1, limit), 59);
	const found = await searchLibrary(db, { q, kind, viewer, limit: n + 1, offset });
	const page = found.slice(0, n);
	const uses = await libraryUses(
		db,
		page.map((i) => i.id),
		viewer
	);
	return {
		items: page.map((i) => {
			const list = uses.get(i.id) ?? [];
			return { ...i, usedIn: list.map(useText), uses: list };
		}),
		more: found.length > n
	};
}

/**
 * Buscar en la biblioteca por nombre o texto alternativo (cada palabra como prefijo). Sin texto,
 * las más nuevas. `createdBy`: solo las que subió esa cuenta (Mi rincón: una cuenta del público
 * no recorre la biblioteca entera).
 *
 * @param {D1Database} db
 * @param {{ q?: string, viewer: Viewer, createdBy?: string, limit?: number }} opts
 * @returns {Promise<PublicImage[]>}
 */
export async function searchImages(db, { q = '', viewer, createdBy, limit = 24 }) {
	const found = await searchObjectsOf(db, [IMAGE_TYPE], { q, viewer, createdBy, limit });
	return found.map(publicImage);
}

/**
 * La búsqueda de la biblioteca, para uno o más tipos (`imagen`, `archivo`): cada palabra como
 * prefijo en el índice de objetos; sin texto, lo más nuevo. Pasa por la visibilidad. `media`:
 * entre los archivos, solo los videos (`video/…`) o solo los documentos (el resto).
 *
 * @param {D1Database} db
 * @param {string[]} types
 * @param {{ q?: string, viewer: Viewer, createdBy?: string, limit?: number, offset?: number,
 *   media?: 'documento' | 'video' | null }} opts
 * @returns {Promise<StoredObject[]>}
 */
async function searchObjectsOf(
	db,
	types,
	{ q = '', viewer, createdBy, limit = 24, offset = 0, media = null }
) {
	const terms = String(q)
		.split(/\s+/)
		.map((w) => w.replace(/["*^():{}[\]]/g, '').trim())
		.filter(Boolean)
		.slice(0, 8)
		.map((w) => `"${w}"*`);
	const visible = visibleWhere(viewer, 'o');
	const cols = OBJECT_COLUMNS.split(', ')
		.map((c) => `o.${c}`)
		.join(', ');
	const n = Math.min(Math.max(1, limit), 60);
	const skip = Number.isSafeInteger(offset) && offset > 0 ? Math.min(offset, 100_000) : 0;
	const by = createdBy ?? null;
	const byMime =
		media === 'video'
			? ` AND json_extract(o.data, '$.mime') LIKE 'video/%'`
			: media === 'documento'
				? ` AND json_extract(o.data, '$.mime') NOT LIKE 'video/%'`
				: '';
	const stmt = terms.length
		? db
				.prepare(
					`SELECT ${cols} FROM objects_fts f JOIN objects o ON o.id = f.rowid
					WHERE objects_fts MATCH ? AND o.type IN (SELECT value FROM json_each(?))
					AND ${visible.sql} AND (? IS NULL OR o.created_by = ?)${byMime}
					ORDER BY f.rank, o.id DESC LIMIT ? OFFSET ?`
				)
				.bind(terms.join(' '), JSON.stringify(types), ...visible.params, by, by, n, skip)
		: db
				.prepare(
					`SELECT ${cols} FROM objects o
					WHERE o.type IN (SELECT value FROM json_each(?)) AND ${visible.sql}
					AND (? IS NULL OR o.created_by = ?)${byMime}
					ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`
				)
				.bind(JSON.stringify(types), ...visible.params, by, by, n, skip);
	const { results } = await stmt.all();
	return results.map((r) => forViewer(rowToObject(r), viewer));
}

/** Cómo se nombra cada tipo de objeto que usa una imagen («Usada en: material «…»»). */
const USE_LABEL = Object.freeze({
	evento: 'evento',
	material: 'material',
	etiqueta: 'etiqueta',
	perfil: 'perfil'
});

/**
 * Dónde se usa cada imagen (los objetos con un edge hacia ella), para que el buscador del selector
 * diga de dónde es cada una: «material «Guía de prueba»». Hasta 3 por imagen; los dos extremos
 * pasan por la visibilidad.
 *
 * @param {D1Database} db
 * @param {number[]} imageIds
 * @param {Viewer} viewer
 * @returns {Promise<Map<number, string[]>>}
 */
export async function imageUses(db, imageIds, viewer) {
	/** @type {Map<number, string[]>} */
	const out = new Map();
	const list = [...new Set(imageIds.filter((i) => Number.isSafeInteger(i) && i > 0))];
	if (!list.length) return out;
	const vs = visibleWhere(viewer, 's');
	const { results } = await db
		.prepare(
			`SELECT DISTINCT e.to_id AS image, s.type AS type, s.title AS title FROM edges e
			JOIN objects s ON s.id = e.from_id
			WHERE e.to_id IN (SELECT value FROM json_each(?)) AND ${vs.sql}
			ORDER BY s.id DESC`
		)
		.bind(JSON.stringify(list), ...vs.params)
		.all();
	for (const r of /** @type {{ image: number, type: string, title: string }[]} */ (results)) {
		const label = /** @type {Record<string, string>} */ (USE_LABEL)[r.type];
		if (!label) continue;
		const uses = out.get(r.image) ?? [];
		if (uses.length < 3) uses.push(`${label} «${r.title}»`);
		out.set(r.image, uses);
	}
	return out;
}

/**
 * Las imágenes que usan estos objetos (cualquier edge hacia una imagen), sin repetir, las más
 * nuevas primero. Los dos extremos pasan por la visibilidad.
 *
 * @param {D1Database} db
 * @param {number[]} ids
 * @param {Viewer} viewer
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<PublicImage[]>}
 */
export async function imagesUsedBy(db, ids, viewer, { limit = 48 } = {}) {
	const list = [...new Set(ids.filter((i) => Number.isSafeInteger(i) && i > 0))];
	if (!list.length) return [];
	const vi = visibleWhere(viewer, 'i');
	const vs = visibleWhere(viewer, 's');
	const cols = OBJECT_COLUMNS.split(', ')
		.map((c) => `i.${c}`)
		.join(', ');
	const { results } = await db
		.prepare(
			`SELECT DISTINCT ${cols} FROM edges e
			JOIN objects i ON i.id = e.to_id AND i.type = ?
			JOIN objects s ON s.id = e.from_id
			WHERE e.from_id IN (SELECT value FROM json_each(?)) AND ${vi.sql} AND ${vs.sql}
			ORDER BY i.created_at DESC, i.id DESC LIMIT ?`
		)
		.bind(IMAGE_TYPE, JSON.stringify(list), ...vi.params, ...vs.params, limit)
		.all();
	return results.map((r) => publicImage(forViewer(rowToObject(r), viewer)));
}

/**
 * «De este evento»: las imágenes del objeto y, si es un evento, las de sus series (la etiqueta de
 * la serie y las otras ediciones). `seriesKeys`: los nombres de las etiquetas que son series
 * (lo sabe el árbol de etiquetas; ver seriesTagIds).
 *
 * @param {D1Database} db
 * @param {number} objectId
 * @param {Viewer} viewer
 * @param {{ seriesKeys?: readonly string[] }} [opts]
 * @returns {Promise<PublicImage[]>}
 */
export async function contextImages(db, objectId, viewer, { seriesKeys = [] } = {}) {
	const row = await db
		.prepare(`SELECT ${OBJECT_COLUMNS} FROM objects WHERE id = ?1`)
		.bind(objectId)
		.first();
	if (!row) return [];
	const object = rowToObject(row);
	if (!Object.hasOwn(IMAGE_USES, object.type) || !canSee(object, viewer)) return [];
	const ids = [object.id];
	const tags = Array.isArray(object.data.tags) ? object.data.tags.map(String) : [];
	const series = tags.filter((t) => seriesKeys.includes(t));
	if (object.type === 'evento' && series.length) {
		const { results } = await db
			.prepare(
				`SELECT id FROM objects WHERE type = 'etiqueta' AND deleted_at IS NULL
				AND json_extract(data, '$.key') IN (SELECT value FROM json_each(?1))
				UNION
				SELECT ev.id FROM objects ev, json_each(ev.data, '$.tags') t
				WHERE ev.type = 'evento' AND ev.deleted_at IS NULL AND json_valid(ev.data)
				AND t.value IN (SELECT value FROM json_each(?1))
				LIMIT 300`
			)
			.bind(JSON.stringify(series))
			.all();
		for (const r of results) ids.push(Number(r.id));
	}
	return imagesUsedBy(db, ids, viewer);
}

/**
 * La imagen de un uso (`kind`) de un objeto, si quien mira la puede ver.
 *
 * @param {D1Database} db
 * @param {number} objectId
 * @param {string} kind
 * @param {Viewer} viewer
 * @returns {Promise<PublicImage | null>}
 */
export function imageOf(db, objectId, kind, viewer) {
	return imageOfFrom(db, { sql: '?', params: [objectId] }, kind, viewer);
}

/**
 * {@link imageOf} del objeto que da una subconsulta (`from.sql`, un id; solo `?` sin número): para
 * pedirla a la par de la lectura del objeto, por su dirección.
 *
 * @param {D1Database} db
 * @param {{ sql: string, params: unknown[] }} from
 * @param {string} kind
 * @param {Viewer} viewer
 * @returns {Promise<PublicImage | null>}
 */
export async function imageOfFrom(db, from, kind, viewer) {
	const vi = visibleWhere(viewer, 'i');
	const row = await db
		.prepare(
			`SELECT ${OBJECT_COLUMNS.split(', ')
				.map((c) => `i.${c}`)
				.join(', ')} FROM edges e JOIN objects i ON i.id = e.to_id AND i.type = ?
			WHERE e.from_id = (${from.sql}) AND e.kind = ? AND ${vi.sql} ORDER BY e.position LIMIT 1`
		)
		.bind(IMAGE_TYPE, ...from.params, kind, ...vi.params)
		.first();
	return row ? publicImage(forViewer(rowToObject(row), viewer)) : null;
}

/**
 * Para las listas: la clave de la imagen de cada objeto de un tipo (por id), solo imágenes que
 * ve cualquiera. Una consulta.
 *
 * @param {D1Database} db
 * @param {string} fromType
 * @param {string} kind
 * @returns {Promise<Map<number, string>>}
 */
export async function imageKeysByObject(db, fromType, kind) {
	const vi = visibleWhere(ANON, 'i');
	const { results } = await db
		.prepare(
			`SELECT e.from_id AS id, json_extract(i.data, '$.key') AS key FROM edges e
			JOIN objects f ON f.id = e.from_id AND f.type = ?
			JOIN objects i ON i.id = e.to_id AND i.type = ?
			WHERE e.kind = ? AND ${vi.sql}
			ORDER BY e.position DESC`
		)
		.bind(fromType, IMAGE_TYPE, kind, ...vi.params)
		.all();
	/** @type {Map<number, string>} */
	const out = new Map();
	for (const r of results) if (typeof r.key === 'string') out.set(Number(r.id), r.key);
	return out;
}

/**
 * La imagen de la biblioteca de cada serie (edge `imagen` de su etiqueta), por nombre de la
 * etiqueta. Solo etiquetas vivas e imágenes que ve cualquiera. Una consulta.
 *
 * @param {D1Database} db
 * @returns {Promise<Map<string, string>>} nombre de la etiqueta → clave
 */
export async function seriesImageKeys(db) {
	const vi = visibleWhere(ANON, 'i');
	const { results } = await db
		.prepare(
			`SELECT json_extract(f.data, '$.key') AS tag, json_extract(i.data, '$.key') AS key
			FROM edges e
			JOIN objects f ON f.id = e.from_id AND f.type = 'etiqueta' AND f.deleted_at IS NULL
			JOIN objects i ON i.id = e.to_id AND i.type = ?
			WHERE e.kind = 'imagen' AND ${vi.sql}`
		)
		.bind(IMAGE_TYPE, ...vi.params)
		.all();
	/** @type {Map<string, string>} */
	const out = new Map();
	for (const r of results) {
		if (typeof r.tag === 'string' && typeof r.key === 'string') out.set(r.tag, r.key);
	}
	return out;
}

/**
 * Para el panel de series: la imagen de la biblioteca de cada serie, por nombre de la etiqueta.
 *
 * @param {D1Database} db
 * @param {Viewer} viewer
 * @returns {Promise<Map<string, PublicImage>>}
 */
export async function seriesImages(db, viewer) {
	const vi = visibleWhere(viewer, 'i');
	const cols = OBJECT_COLUMNS.split(', ')
		.map((c) => `i.${c}`)
		.join(', ');
	const { results } = await db
		.prepare(
			`SELECT json_extract(f.data, '$.key') AS tag, ${cols} FROM edges e
			JOIN objects f ON f.id = e.from_id AND f.type = 'etiqueta' AND f.deleted_at IS NULL
			JOIN objects i ON i.id = e.to_id AND i.type = ?
			WHERE e.kind = 'imagen' AND ${vi.sql}`
		)
		.bind(IMAGE_TYPE, ...vi.params)
		.all();
	/** @type {Map<string, PublicImage>} */
	const out = new Map();
	for (const { tag, ...row } of results) {
		if (typeof tag === 'string') out.set(tag, publicImage(forViewer(rowToObject(row), viewer)));
	}
	return out;
}

/**
 * Para servir `/media/<clave>`: el objeto de esa clave si cualquiera lo puede ver (no borrado) y,
 * si es la imagen de un perfil, si quien pide la puede ver (ver {@link imageAccess}).
 *
 * @param {D1Database} db
 * @param {string} key
 * @param {MediaViewer} [who] quien pide (por defecto, anónime)
 * @returns {Promise<PublicImage | null>}
 */
export async function servableImage(db, key, who = {}) {
	return (await servableImageAccess(db, key, who))?.image ?? null;
}

/**
 * @param {D1Database} db
 * @param {string} key
 * @param {MediaViewer} who
 * @returns {Promise<{ image: PublicImage, cacheControl: string } | null>}
 */
async function servableImageAccess(db, key, who) {
	const slug = slugOfKey(key);
	if (!slug) return null;
	const o = await findBySlug(db, slug);
	if (!o || o.data.key !== key || !canSee(o, ANON)) return null;
	const cacheControl = await imageAccess(db, o, who);
	return cacheControl ? { image: publicImage(o), cacheControl } : null;
}

/** Que un perfil `s` se muestre al público: no oculto y aprobado (como amigues/profiles.js). */
const SHOWN_PROFILE = `(s.type != 'perfil' OR (s.visibility != 'hidden'
	AND EXISTS (SELECT 1 FROM profile_approvals pa WHERE pa.profile_id = s.id)))`;

/**
 * Si una imagen (viva y pública) se puede servir a quien la pide, y con qué caché; `null` si no.
 *
 * Una imagen que es la imagen de algún perfil (edge `avatar`, aunque el perfil esté borrado) se
 * sirve solo si algún objeto vivo que se muestra la usa (un perfil visible y aprobado, un evento,
 * un texto que la nombra), con {@link AVATAR_CACHE}. Si no (el perfil se ocultó, se borró o
 * todavía no se aprobó), solo a quien ve ese perfil: admins, quien lo gestiona, quien subió la
 * imagen o una cuenta si el perfil es «solo con cuenta», con {@link PRIVATE_CACHE}. Las demás
 * imágenes (portadas, series) siguen con {@link IMMUTABLE_CACHE}: nada cambia para ellas.
 *
 * @param {D1Database} db
 * @param {StoredObject} image
 * @param {MediaViewer} who
 * @returns {Promise<string | null>}
 */
async function imageAccess(db, image, { viewer = ANON, accountId = null }) {
	const vs = visibleWhere(ANON, 's');
	const row = await db
		.prepare(
			`SELECT
				EXISTS (SELECT 1 FROM edges e JOIN objects p ON p.id = e.from_id AND p.type = 'perfil'
					WHERE e.to_id = ? AND e.kind = 'avatar') AS avatar,
				EXISTS (SELECT 1 FROM edges e JOIN objects s ON s.id = e.from_id
					WHERE e.to_id = ? AND ${vs.sql} AND ${SHOWN_PROFILE}) AS shown`
		)
		.bind(image.id, image.id, ...vs.params)
		.first();
	if (!row?.avatar) return IMMUTABLE_CACHE;
	if (row.shown || (await namedByShownText(db, image, ANON))) return AVATAR_CACHE;
	if (viewer.role === 'anon') return null;
	if (viewer.role === 'admin') return PRIVATE_CACHE;
	if (image.created_by && image.created_by === viewer.id) return PRIVATE_CACHE;
	const vm = visibleWhere(viewer, 's');
	const mine = await db
		.prepare(
			`SELECT 1 FROM edges e JOIN objects s ON s.id = e.from_id AND s.deleted_at IS NULL
			WHERE e.to_id = ? AND e.kind = 'avatar' AND s.type = 'perfil'
				AND ((${vm.sql} AND ${SHOWN_PROFILE})
					OR s.id IN (SELECT profile_id FROM profile_managers WHERE account_id = ?))
			LIMIT 1`
		)
		.bind(image.id, ...vm.params, accountId ?? '')
		.first();
	return mine ? PRIVATE_CACHE : null;
}

/**
 * ¿Algún objeto vivo que ve quien mira (y, si es un perfil, que se muestra) nombra la imagen en
 * sus datos (un texto con la imagen adentro)? Como `libraryUses`; solo se pregunta para la imagen
 * de un perfil que dejó de mostrarse, que es raro.
 * @param {D1Database} db
 * @param {StoredObject} image
 * @param {Viewer} viewer
 */
async function namedByShownText(db, image, viewer) {
	const vs = visibleWhere(viewer, 's');
	const row = await db
		.prepare(
			`SELECT 1 FROM objects s
			WHERE s.type NOT IN (?, ?) AND s.id != ? AND instr(s.data, ?) > 0
				AND ${vs.sql} AND ${SHOWN_PROFILE}
			LIMIT 1`
		)
		.bind(IMAGE_TYPE, FILE_TYPE, image.id, image.slug, ...vs.params)
		.first();
	return Boolean(row);
}

/**
 * Para servir la copia chica `img/<hash>-<lado>.webp` (docs/imagenes.md): la clave del original si
 * su imagen se puede servir a quien la pide (como {@link servableImage}) y puede tener copias (no
 * es un GIF), con la caché del original; `null` si no.
 * @param {D1Database} db
 * @param {string} key
 * @param {MediaViewer} [who]
 * @returns {Promise<{ original: string, cacheControl: string } | null>}
 */
export async function servableCopy(db, key, who = {}) {
	const copy = parseCopyKey(key);
	if (!copy) return null;
	const o = await findBySlug(db, copy.hash);
	if (!o || !canSee(o, ANON)) return null;
	const original = String(o.data.key ?? '');
	if (copyKey(original, copy.side) !== key) return null;
	const cacheControl = await imageAccess(db, o, who);
	return cacheControl ? { original, cacheControl } : null;
}

/**
 * Para servir `/media/<clave>`: una imagen (`img/…`) o un documento o video (`file/…`) si
 * cualquiera lo puede ver (no borrado), con su `Cache-Control`; `null` si no. La imagen de un
 * perfil sigue la regla de {@link servableImage}.
 *
 * @param {D1Database} db
 * @param {string} key
 * @param {MediaViewer} [who]
 * @returns {Promise<{ kind: 'imagen' | 'documento' | 'video', mime: string, size: number,
 *   title: string, ext: string, cacheControl: string } | null>}
 */
export async function servableMedia(db, key, who = {}) {
	const ext = key.slice(key.lastIndexOf('.') + 1);
	if (MEDIA_KEY.test(key)) {
		const found = await servableImageAccess(db, key, who);
		if (!found) return null;
		const { image, cacheControl } = found;
		return {
			kind: 'imagen',
			mime: image.mime,
			size: image.size,
			title: image.title,
			ext,
			cacheControl
		};
	}
	const slug = slugOfFileKey(key);
	if (!slug) return null;
	const o = await findBySlug(db, slug, FILE_TYPE);
	if (!o || o.data.key !== key || !canSee(o, ANON)) return null;
	const f = publicFile(o);
	return {
		kind: f.kind,
		mime: f.mime,
		size: f.size,
		title: f.title,
		ext,
		cacheControl: IMMUTABLE_CACHE
	};
}

/**
 * Cambia la imagen de un uso de un objeto (o la saca, con `imageId` null): un guardado del objeto
 * con solo ese edge (los datos quedan como están). Para quien guarda el objeto por otro camino
 * (las series se guardan como etiquetas); los eventos y el material mandan el edge en el mismo
 * guardado del texto.
 *
 * @param {D1Database} db
 * @param {number} objectId
 * @param {string} kind
 * @param {number | null} imageId
 * @param {{ actor: string, now?: number } & SaveFrom} ctx
 */
export async function linkImage(db, objectId, kind, imageId, { actor, now = Date.now(), ...from }) {
	const row = await db
		.prepare(`SELECT ${OBJECT_COLUMNS} FROM objects WHERE id = ?1`)
		.bind(objectId)
		.first();
	if (!row) throw new ObjectError('not_found', 'Ese objeto ya no existe.', { status: 404 });
	const o = rowToObject(row);
	const current = await db
		.prepare('SELECT to_id FROM edges WHERE from_id = ?1 AND kind = ?2 ORDER BY position')
		.bind(objectId, kind)
		.all();
	const before = current.results.map((r) => Number(r.to_id));
	const after = imageId ? [imageId] : [];
	if (before.length === after.length && before.every((v, i) => v === after[i])) return o;
	return saveObject(
		db,
		{ id: o.id, type: o.type, version: o.version, edges: { [kind]: after } },
		{ actor, now, ...from }
	);
}

/**
 * Borrar una imagen (o un documento o video, solo admins) de la biblioteca: borrado suave (se
 * deshace con {@link restoreLibraryItem} o subiéndola de nuevo). El archivo queda en R2; los edges
 * quedan (para deshacer), pero nadie la ve: ni las páginas ni `/media/…`. `also`: sentencias que
 * van en la misma tanda (la fila de «Recuperar» de Actividad, ver admin/deletions.js).
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {{ actor: string, now?: number } & SaveFrom & {
 *   also?: (o: StoredObject) => import('@cloudflare/workers-types').D1PreparedStatement[] }} ctx
 * @returns {Promise<boolean>} false si no existe (o ya estaba borrada)
 */
export async function deleteImage(db, id, { actor, now = Date.now(), also, ...from }) {
	const o = await findLibraryObject(db, id);
	if (!o || o.deleted_at !== null) return false;
	await saveObject(
		db,
		{ id: o.id, type: o.type, version: o.version, deleted: true },
		{ actor, now, ...from, ...(also ? { also: () => also(o) } : {}) }
	);
	return true;
}

/**
 * Una imagen o un archivo de la biblioteca por id (borrado o no), o `null`.
 * @param {D1Database} db
 * @param {number} id
 * @returns {Promise<StoredObject | null>}
 */
export async function findLibraryObject(db, id) {
	const row = await db
		.prepare(`SELECT ${OBJECT_COLUMNS} FROM objects WHERE id = ?1 AND type IN (?2, ?3)`)
		.bind(id, IMAGE_TYPE, FILE_TYPE)
		.first();
	return row ? rowToObject(row) : null;
}

/** Un uso que quien mira no puede ver: se cuenta, pero sin decir cuál. */
export const HIDDEN_USE = 'otra publicación';

/**
 * Un uso de algo de la biblioteca: el objeto que lo usa (si quien mira lo puede ver) o, si no,
 * `{ hidden: true }` (se cuenta sin decir cuál, ver {@link HIDDEN_USE}).
 * @typedef {{ hidden?: false, type: string, id: number, slug: string, title: string }
 *   | { hidden: true }} LibraryUse
 */

/** El uso en texto: «material «Guía de prueba»» u «otra publicación». @param {LibraryUse} u */
export function useText(u) {
	if (u.hidden) return HIDDEN_USE;
	const label = /** @type {Record<string, string>} */ (USE_LABEL)[u.type];
	return label ? `${label} «${u.title}»` : HIDDEN_USE;
}

/**
 * Dónde se usa cada imagen o archivo, TODO lo que lo usa (para decidir si se puede borrar): los
 * edges desde objetos vivos (portada, imagen, avatar, el `adjunto` de un material…) y los objetos
 * vivos que nombran su archivo en sus datos (por ejemplo, un texto con `/media/img/<hash>.webp`,
 * que no es edge; para un archivo, un texto que no es de un material o uno guardado antes del
 * edge `adjunto`). Un objeto que hace las dos cosas cuenta una vez. Lo que quien mira no ve se cuenta
 * igual, como {@link HIDDEN_USE}. Sin usos, la imagen no está en el mapa.
 *
 * @param {D1Database} db
 * @param {number[]} imageIds
 * @param {Viewer} viewer
 * @returns {Promise<Map<number, string[]>>}
 */
export async function imageUsage(db, imageIds, viewer) {
	const uses = await libraryUses(db, imageIds, viewer);
	return new Map([...uses].map(([id, list]) => [id, list.map(useText)]));
}

/**
 * Lo mismo que {@link imageUsage}, con el objeto de cada uso (tipo, id, dirección y nombre) para
 * enlazarlo (Contenido › Biblioteca). Un objeto de un tipo que no tiene nombre para mostrar, o que
 * quien mira no ve, va como `{ hidden: true }`.
 *
 * @param {D1Database} db
 * @param {number[]} imageIds
 * @param {Viewer} viewer
 * @returns {Promise<Map<number, LibraryUse[]>>}
 */
export async function libraryUses(db, imageIds, viewer) {
	/** @type {Map<number, LibraryUse[]>} */
	const out = new Map();
	const list = [...new Set(imageIds.filter((i) => Number.isSafeInteger(i) && i > 0))];
	if (!list.length) return out;
	const cols = OBJECT_COLUMNS.split(', ')
		.map((c) => `s.${c}`)
		.join(', ');
	const ids = JSON.stringify(list);
	const [byEdge, byText] = await Promise.all([
		db
			.prepare(
				`SELECT DISTINCT e.to_id AS image, ${cols} FROM edges e
				JOIN objects s ON s.id = e.from_id AND s.deleted_at IS NULL
				WHERE e.to_id IN (SELECT value FROM json_each(?1))
				ORDER BY s.id DESC`
			)
			.bind(ids)
			.all(),
		// El slug de una imagen es el SHA-256 de su archivo: si aparece en los datos de otro
		// objeto, ese objeto la nombra (64 caracteres hexadecimales: no hay falsos parecidos).
		db
			.prepare(
				`SELECT DISTINCT i.id AS image, ${cols} FROM objects i
				JOIN objects s ON s.deleted_at IS NULL AND s.type NOT IN (?2, ?3) AND s.id != i.id
					AND instr(s.data, i.slug) > 0
				WHERE i.type IN (?2, ?3) AND i.id IN (SELECT value FROM json_each(?1))
				ORDER BY s.id DESC`
			)
			.bind(ids, IMAGE_TYPE, FILE_TYPE)
			.all()
	]);
	/** @type {Map<number, Set<number>>} */
	const seen = new Map();
	for (const { image, ...row } of [...byEdge.results, ...byText.results]) {
		const imageId = Number(image);
		const source = rowToObject(row);
		const done = seen.get(imageId) ?? new Set();
		if (done.has(source.id)) continue;
		done.add(source.id);
		seen.set(imageId, done);
		const named = Object.hasOwn(USE_LABEL, source.type);
		const uses = out.get(imageId) ?? [];
		uses.push(
			named && canSee(source, viewer)
				? { type: source.type, id: source.id, slug: source.slug, title: source.title }
				: { hidden: true }
		);
		out.set(imageId, uses);
	}
	return out;
}

/**
 * Deshacer {@link deleteImage}: vuelve a la biblioteca una imagen o un archivo borrado (el
 * «Deshacer» de Contenido › Biblioteca y «Recuperar» de Actividad, admin/deletions.js). Solo les
 * admins (lo revisa la ruta). `also`: sentencias que van en la misma tanda.
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {{ actor: string, now?: number } & SaveFrom & {
 *   also?: (o: StoredObject) => import('@cloudflare/workers-types').D1PreparedStatement[] }} ctx
 * @returns {Promise<boolean>} false si no existe o no estaba borrado
 */
export async function restoreLibraryItem(db, id, { actor, now = Date.now(), also, ...from }) {
	const o = await findLibraryObject(db, id);
	if (!o || o.deleted_at === null) return false;
	await saveObject(
		db,
		{ id: o.id, type: o.type, version: o.version, deleted: false },
		{ actor, now, ...from, ...(also ? { also: () => also(o) } : {}) }
	);
	return true;
}

/**
 * Una cuenta del público borra una imagen que subió ella, solo si nada la usa (ni edges ni
 * menciones; ver {@link imageUsage}). El mismo borrado suave que el de les admins
 * ({@link deleteImage}): se deshace subiéndola de nuevo.
 *
 * @param {D1Database} db
 * @param {number} id
 * @param {{ actor: string, viewer: Viewer, now?: number }} ctx
 * @returns {Promise<{ ok: true } | { ok: false, status: number, error: string, usedIn?: string[] }>}
 *   404 si no existe, ya estaba borrada o la subió otra persona (no se dice cuál); 409 si se usa.
 */
export async function deleteOwnImage(db, id, { actor, viewer, now = Date.now() }) {
	const row = await db
		.prepare(`SELECT ${OBJECT_COLUMNS} FROM objects WHERE id = ?1 AND type = ?2`)
		.bind(id, IMAGE_TYPE)
		.first();
	const o = row ? rowToObject(row) : null;
	if (!o || o.deleted_at !== null || o.created_by !== actor) {
		return { ok: false, status: 404, error: 'No existe.' };
	}
	const usedIn = (await imageUsage(db, [id], viewer)).get(id) ?? [];
	if (usedIn.length) {
		return {
			ok: false,
			status: 409,
			error: `No la podés borrar: se usa en ${usageText(usedIn)}. Primero sacala de ahí.`,
			usedIn
		};
	}
	await deleteImage(db, id, { actor, now, source: 'cuenta' });
	return { ok: true };
}

/**
 * ¿Puede una cuenta del público usar esta imagen en un objeto? Solo si la subió ella o si el
 * objeto ya la usa (así no se enlaza cualquier imagen de la biblioteca adivinando su id).
 *
 * @param {D1Database} db
 * @param {number} imageId
 * @param {{ actor: string, objectId: number }} who
 */
export async function memberMayUse(db, imageId, { actor, objectId }) {
	const row = await db
		.prepare(
			`SELECT 1 AS ok FROM objects i WHERE i.id = ?1 AND i.type = ?2 AND i.deleted_at IS NULL
			AND (i.created_by = ?3 OR EXISTS (SELECT 1 FROM edges e WHERE e.from_id = ?4 AND e.to_id = i.id))`
		)
		.bind(imageId, IMAGE_TYPE, actor, objectId)
		.first();
	return Boolean(row);
}

/**
 * Una imagen viva por id (para validar lo que manda un formulario antes de crear el edge).
 *
 * @param {D1Database} db
 * @param {unknown} id
 * @param {Viewer} viewer
 * @returns {Promise<PublicImage | null>}
 */
export async function findImage(db, id, viewer) {
	const n = Number(id);
	if (!Number.isSafeInteger(n) || n <= 0) return null;
	const row = await db
		.prepare(`SELECT ${OBJECT_COLUMNS} FROM objects WHERE id = ?1 AND type = ?2`)
		.bind(n, IMAGE_TYPE)
		.first();
	if (!row) return null;
	const o = rowToObject(row);
	return canSee(o, viewer) ? publicImage(forViewer(o, viewer)) : null;
}
