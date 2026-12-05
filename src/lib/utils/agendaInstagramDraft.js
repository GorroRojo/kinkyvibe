/**
 * El borrador de Agenda impresa › Instagram en el navegador (`localStorage`), uno por rango de
 * fechas: lo armado en las placas (`posts`, lo guarda InstagramPosts) y los eventos elegidos con
 * sus cambios (`picks`, lo guarda la página). Nada va al sitio. Si el navegador no deja guardar
 * (modo privado, sin lugar), cada función falla callada y la página sigue andando.
 */

const PREFIX = 'kv:agenda-instagram:';

/** @param {{ from: string, to: string }} range */
export const draftKey = (range) => `${PREFIX}${range.from}/${range.to}`;

/**
 * El borrador guardado (o null).
 * @param {string} key
 * @returns {Record<string, any> | null}
 */
export function readDraft(key) {
	try {
		const raw = localStorage.getItem(key);
		const value = raw ? JSON.parse(raw) : null;
		return value && typeof value === 'object' ? value : null;
	} catch {
		return null;
	}
}

/**
 * Guarda una parte del borrador (`posts` o `picks`) sin tocar la otra. false si no se pudo.
 * @param {string} key
 * @param {'posts' | 'picks'} part
 * @param {unknown} value
 */
export function writeDraft(key, part, value) {
	try {
		localStorage.setItem(key, JSON.stringify({ ...readDraft(key), [part]: value }));
		return true;
	} catch {
		return false;
	}
}

/** Borra el borrador del rango. @param {string} key */
export function clearDraft(key) {
	try {
		localStorage.removeItem(key);
	} catch {
		// Nada que borrar.
	}
}

/**
 * Junta lo elegido guardado con los eventos de ahora: el orden guardado (sin los que ya no están)
 * y atrás los nuevos, que entran tildados como siempre en Instagram.
 * @param {{ order?: unknown, checked?: unknown }} saved
 * @param {readonly string[]} slugs los eventos del rango, en el orden de los datos
 * @returns {{ order: string[], checked: string[] }}
 */
export function mergePicks(saved, slugs) {
	const list = (/** @type {unknown} */ v) =>
		Array.isArray(v) ? v.filter((s) => typeof s === 'string' && slugs.includes(s)) : [];
	const order = list(saved.order);
	const fresh = slugs.filter((s) => !order.includes(s));
	return { order: [...order, ...fresh], checked: [...list(saved.checked), ...fresh] };
}

/**
 * Pone `slugs` en ese orden en los lugares que ocupan en `order`, sin mover los demás (los
 * destildados quedan donde estaban).
 * @param {readonly string[]} order
 * @param {readonly string[]} slugs
 */
export function reorderSubset(order, slugs) {
	const set = new Set(slugs);
	let k = 0;
	return order.map((s) => (set.has(s) ? slugs[k++] : s));
}
