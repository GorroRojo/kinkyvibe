/**
 * Ficha del evento, pestaña Editar: el editor de /edit (datos, imagen, etiquetas, entradas y texto)
 * dentro del panel. Mismo load y mismas acciones (guarda con un commit por el mismo camino, así
 * que en los previews va a la capa demo), con la categoría fija en `calendario`.
 *
 * Abajo, la sección «Partes» (talleres en varias partes, docs/talleres-partes.md), con sus propias
 * acciones (`partes_*`): guardan los edges `parte` del taller en la base, aparte del editor. Si el
 * cambio toca entradas ya vendidas, contestan `needsConfirm` y el editor pregunta («Cambiar
 * igual» vuelve a mandar con `confirm`); el cambio confirmado queda en el registro de actividad.
 *
 * Al guardar con otro inicio o fin, el cambio de fecha queda anotado (dateChange.js) y la ficha
 * ofrece «Avisar a les compradores» (nunca manda nada sola).
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import {
	isOrganizerRequest,
	logOrganizerEdit,
	requireAdminOrOrganizer
} from '$lib/server/admin/organizadore.js';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { getDB } from '$lib/server/db';
import {
	coveredPartsByWorkshop,
	createWorkshopPart,
	panelParts,
	setHideParts,
	setPerPartTickets,
	setWorkshopParts
} from '$lib/server/eventos/partes.js';
import {
	_editActions,
	_editLoad
} from '../../../../edit/[category=category]/[postID]/+page.server.js';
import { readDbPostFile } from '$lib/server/contenido/repo.js';
import { resolveEventSlug } from '$lib/server/contenido/posts.js';
import { listRevisions, revisionAuthorLabel } from '$lib/server/contenido/revisions.js';
import { postFilePath } from '$lib/utils/postPaths.js';
import { recordDateChange, scheduleFromFile } from '$lib/server/tickets/dateChange.js';
import { siteOrigin } from '$lib/server/tickets/index.js';
import { parseReminders, reopenRemindersForNewStart } from '$lib/server/tickets/reminders.js';
import { getSalesSettings } from '$lib/server/tickets/settings.js';
import { queueWaitlistAdvance } from '$lib/server/tickets/waitlistEngine.js';
import { slugChangeAction, slugChangeState } from '$lib/server/admin/slugChangeRoutes.js';

/**
 * @template {{ params: { slug: string } }} E
 * @param {E} event
 */
function asEventEdit(event) {
	return Object.assign(Object.create(Object.getPrototypeOf(event)), event, {
		params: { category: 'calendario', postID: event.params.slug }
	});
}

/**
 * La última edición del evento (cuándo y quién, del historial), o `null` si no se puede leer. Un
 * cambio del conector de Claude dice «Claude, confirmado por …» (docs/conector-claude.md).
 * @param {import('@cloudflare/workers-types').D1Database | null} db
 * @param {string} slug
 */
async function lastEdit(db, slug) {
	if (!db) return null;
	try {
		const ref = await resolveEventSlug(db, slug);
		const [rev] = ref ? await listRevisions(db, ref.id, { limit: 1 }) : [];
		return rev ? { at: rev.savedAt, by: revisionAuthorLabel(rev, { withAdmin: true }) } : null;
	} catch (e) {
		console.error('[editar] no se pudo leer la última edición:', e);
		return null;
	}
}

/** @type {import('./$types').PageServerLoad} */
export async function load(event) {
	requireAdminOrOrganizer(event.locals, event.url, event.params.slug);
	const db = getDB(event.platform);
	// Partes (talleres) cambia otros eventos: une organizadore no la ve (organizadore.js).
	const organizer = isOrganizerRequest(event.locals);
	const [base, partes, edited] = await Promise.all([
		_editLoad(asEventEdit(event)),
		organizer
			? null
			: panelParts(db, event.params.slug).catch((e) => {
					console.error('[partes] no se pudieron leer las partes:', e);
					return null;
				}),
		lastEdit(db, event.params.slug)
	]);
	return {
		...base,
		partes,
		lastEdit: edited,
		// El formulario «Dirección de la página», sin esperar.
		direccion: slugChangeState(event.platform, 'evento', event.params.slug)
	};
}

/**
 * Lo que contestan las acciones de «Partes»: el estado nuevo y el mensaje. Con entradas vendidas
 * y sin `confirm`, `needsConfirm` (no se guardó nada); confirmado, queda en la actividad.
 *
 * @param {import('./$types').RequestEvent} event
 * @param {(db: import('@cloudflare/workers-types').D1Database, form: FormData, by: string, confirm: boolean) => Promise<{ ok: true, slug?: string, sold?: number } | { ok: false, message: string, needsConfirm?: true }>} run
 * @param {string} done mensaje si salió bien
 * @param {(form: FormData) => string} [logged] qué se cambió con entradas vendidas (para la actividad)
 */
async function partesAction(event, run, done, logged) {
	const user = requireAdmin(event.locals, event.url);
	const db = getDB(event.platform);
	if (!db) return fail(503, { partes: { ok: false, message: 'No hay base de datos disponible.' } });
	const form = await event.request.formData();
	const r = await run(db, form, user.login, form.get('confirm') === '1');
	if (!r.ok) {
		return fail(r.needsConfirm ? 409 : 400, {
			partes: { ok: false, message: r.message, needsConfirm: Boolean(r.needsConfirm) }
		});
	}
	if ('sold' in r && r.sold && logged) {
		await logAdminAction(db, event.locals, {
			action: 'event.parts_with_sales',
			targetType: 'event',
			targetId: event.params.slug,
			summary: `${logged(form)} con ${r.sold === 1 ? '1 entrada vendida' : `${r.sold} entradas vendidas`}`,
			detail: { sold: r.sold }
		});
	}
	return {
		partes: {
			ok: true,
			message: done,
			state: await panelParts(db, event.params.slug)
		}
	};
}

/**
 * «2026-10-09T22:00» (input datetime-local) → «2026-10-09T22:00-03:00» (hora de Argentina).
 *
 * @param {FormDataEntryValue | null} raw
 */
function argDateTime(raw) {
	const v = String(raw ?? '').trim();
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return v ? 'inválida' : '';
	return `${v}-03:00`;
}

/**
 * El inicio y el fin guardados del evento (antes de guardar), o `null` si no se pueden leer.
 * @param {string} slug
 */
async function savedSchedule(slug) {
	const path = postFilePath('calendario', slug);
	const file = path ? await readDbPostFile(path).catch(() => null) : null;
	return file && 'raw' in file ? scheduleFromFile(file.raw) : null;
}

/**
 * «Guardar» del editor y, si se guardó con otro inicio o fin, el cambio de fecha anotado para
 * ofrecer «Avisar a les compradores» (dateChange.js). Si anotarlo falla, el guardado vale igual.
 *
 * @param {import('./$types').RequestEvent} event
 */
async function saveWithDateChange(event) {
	const user = requireAdminOrOrganizer(event.locals, event.url, event.params.slug);
	const db = getDB(event.platform);
	const content = db ? (await event.request.clone().formData()).get('content') : null;
	const before = typeof content === 'string' ? await savedSchedule(event.params.slug) : null;
	const result = await _editActions.save(asEventEdit(event));
	// Lo que guarda une organizadore queda también en Actividad (el historial ya lo anota).
	if (user.organizer && result && 'save' in result) {
		await logOrganizerEdit(db, user.organizer, {
			slug: event.params.slug,
			title: user.organizer.event?.title ?? event.params.slug
		});
	}
	// Más cupo, un tipo o un tramo nuevo, dejó de estar agotado, otra fecha de cierre o se
	// canceló: la lista de espera se mueve (en segundo plano; sin gente en la lista, nada).
	if (db && result && 'save' in result) {
		queueWaitlistAdvance({
			platform: event.platform,
			db,
			eventSlug: event.params.slug,
			fetch: event.fetch,
			origin: siteOrigin(event.url)
		});
	}
	if (!db || !before || !result || !('save' in result)) return result;
	try {
		await recordDateChange(db, {
			eventSlug: event.params.slug,
			before,
			after: scheduleFromFile(/** @type {string} */ (content)),
			by: user.login
		});
	} catch (e) {
		console.error('[cambio de fecha] no se pudo anotar:', e);
	}
	try {
		await reopenReminders(db, event.params.slug, before, scheduleFromFile(String(content)));
	} catch (e) {
		console.error('[cambio de fecha] no se pudieron reabrir los recordatorios:', e);
	}
	return result;
}

/**
 * Si cambió el comienzo, los recordatorios que ya salieron para la fecha de antes y en la nueva
 * todavía no tocan vuelven a quedar pendientes (`reopenRemindersForNewStart`): los de las órdenes
 * del evento y, si es una parte de un taller con una sola entrada, los de esa parte en las órdenes
 * del taller. Un cambio solo del fin no reenvía nada.
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} slug
 * @param {import('$lib/server/tickets/dateChange.js').Schedule | null} before
 * @param {import('$lib/server/tickets/dateChange.js').Schedule | null} after
 */
async function reopenReminders(db, slug, before, after) {
	const start = after?.start ? Date.parse(after.start) : NaN;
	const old = before?.start ? Date.parse(before.start) : NaN;
	if (!Number.isFinite(start) || !Number.isFinite(old) || start === old) return;
	const reminders = parseReminders((await getSalesSettings(db)).reminders);
	let reopened = await reopenRemindersForNewStart(db, { slug, start, reminders });
	for (const [workshop, { parts }] of await coveredPartsByWorkshop(db)) {
		if (parts.some((p) => p.slug === slug)) {
			reopened += await reopenRemindersForNewStart(db, {
				slug: workshop,
				part: slug,
				start,
				reminders
			});
		}
	}
	if (reopened)
		console.log(`[cambio de fecha] ${slug}: ${reopened} recordatorio(s) de nuevo pendientes`);
}

/** @type {import('./$types').Actions} */
export const actions = {
	...Object.fromEntries(
		Object.entries(_editActions).map(([name, action]) => [
			name,
			/** @param {import('./$types').RequestEvent} event */
			(event) => action(asEventEdit(event))
		])
	),
	save: saveWithDateChange,
	direccion: slugChangeAction('evento', (slug) => `/admin/eventos/${slug}/editar`),

	// La lista entera de partes (2 en adelante), en orden: sumar, sacar y reordenar.
	partes_guardar: (event) =>
		partesAction(
			event,
			(db, form, by, confirm) =>
				setWorkshopParts(db, {
					eventSlug: event.params.slug,
					partSlugs: form
						.getAll('parte')
						.map((s) => String(s).trim())
						.filter(Boolean),
					by,
					confirm
				}),
			'Partes guardadas.',
			() => 'Sumó como parte un evento'
		),

	// Parte nueva copiando el taller, con su fecha.
	partes_crear: (event) =>
		partesAction(
			event,
			(db, form, by) =>
				createWorkshopPart(db, {
					eventSlug: event.params.slug,
					start: argDateTime(form.get('start')),
					end: argDateTime(form.get('end')) || null,
					by
				}),
			'Parte creada: completá lo que cambia (fecha, lugar, texto) desde su ficha.'
		),

	// «Entradas por parte»: cada parte vende la suya (si no, una sola entrada para todo el taller).
	partes_entradas: (event) =>
		partesAction(
			event,
			(db, form, by, confirm) =>
				setPerPartTickets(db, {
					eventSlug: event.params.slug,
					perPart: form.get('por_parte') === 'on',
					by,
					confirm
				}),
			'Listo.',
			(form) =>
				form.get('por_parte') === 'on'
					? 'Prendió «Entradas por parte»'
					: 'Apagó «Entradas por parte»'
		),

	// «Si ocultás el taller, ocultar también sus partes» (docs/talleres-partes.md).
	partes_ocultar: (event) =>
		partesAction(
			event,
			(db, form, by) =>
				setHideParts(db, {
					eventSlug: event.params.slug,
					hideParts: form.get('ocultar_partes') === 'on',
					by
				}),
			'Listo.'
		)
};
