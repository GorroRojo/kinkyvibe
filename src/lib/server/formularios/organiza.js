/**
 * Las respuestas de los formularios de un evento para quienes lo organizan (docs/formularios.md):
 * la misma regla que las respuestas de inscripción (decisión 0024, src/lib/server/personas/
 * organiza.js `requireOrganizer`): gestionar un perfil que figura con el rol «Organiza» en ese
 * evento. Además, el formulario es de ese evento y no es «Solo admins». Si algo no se cumple, 404 (no 403).
 *
 * Ven todas las respuestas (sin mínimo), con nombre solo si la privacidad de hoy lo deja ver y
 * nunca el mail (como en las de inscripción). Cada vista y cada CSV quedan en Actividad.
 */
import { error } from '@sveltejs/kit';
import { requireOrganizer } from '$lib/server/personas/organiza.js';
import { organizersSee } from '$lib/utils/formularios.js';
import { getForm, organizerForms } from './store.js';

/**
 * La entrada de la página y del CSV: lo de `requireOrganizer` más el formulario de `params.id`.
 *
 * @param {import('@sveltejs/kit').RequestEvent} event
 */
export async function requireOrganizerForm(event) {
	const access = await requireOrganizer(event);
	const id = Number(event.params.id);
	const form = Number.isSafeInteger(id) && id > 0 ? await getForm(access.db, id) : null;
	if (
		!form ||
		form.kind === 'template' ||
		form.eventSlug !== access.event.slug ||
		!organizersSee(form)
	)
		error(404, 'Not found');
	return { ...access, form };
}

/**
 * Los formularios de un evento que puede ver quien lo organiza (para su página de respuestas).
 *
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} eventSlug
 */
export async function formsForOrganizer(db, eventSlug) {
	return (await organizerForms(db, eventSlug)).map((f) => ({
		id: f.id,
		kind: f.kind,
		title: f.title,
		responses: f.responses
	}));
}
