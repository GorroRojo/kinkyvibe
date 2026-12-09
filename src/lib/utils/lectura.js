/**
 * Ajustes de lectura (prototipo, interruptor `lectura_ajustes`; docs/estilo.md, «Ajustes de
 * lectura»): el tamaño de la letra y el tema de las páginas públicas, guardados en el navegador.
 * Se aplican como atributos de `<html>` (`data-lectura-tamano`, `data-lectura-tema`) que
 * style.scss traduce a tamaño de letra y a tokens de color.
 */

/** La clave en localStorage. */
export const LECTURA_KEY = 'kv-lectura';

export const TAMANOS = Object.freeze([
	{ value: 'chica', label: 'A−' },
	{ value: 'normal', label: 'A' },
	{ value: 'grande', label: 'A+' },
	{ value: 'enorme', label: 'A++' }
]);

export const TEMAS = Object.freeze([
	{ value: 'claro', label: 'Claro' },
	{ value: 'sepia', label: 'Sepia' },
	{ value: 'oscuro', label: 'Oscuro' }
]);

/** @typedef {{ tamano: string, tema: string }} Lectura */

/** @type {Lectura} */
export const LECTURA_DEFAULT = Object.freeze({ tamano: 'normal', tema: 'claro' });

/**
 * Lo guardado, validado: cualquier cosa rara vuelve a lo de siempre.
 * @param {unknown} raw el texto de localStorage
 * @returns {Lectura}
 */
export function parseLectura(raw) {
	/** @type {any} */
	let v = null;
	try {
		v = typeof raw === 'string' ? JSON.parse(raw) : null;
	} catch {
		v = null;
	}
	const ok = (/** @type {readonly {value: string}[]} */ list, /** @type {unknown} */ x) =>
		list.some((o) => o.value === x);
	return {
		tamano: ok(TAMANOS, v?.tamano) ? v.tamano : LECTURA_DEFAULT.tamano,
		tema: ok(TEMAS, v?.tema) ? v.tema : LECTURA_DEFAULT.tema
	};
}

/** localStorage, o `undefined` si el navegador no deja tocarlo. */
function storage() {
	try {
		return globalThis.localStorage;
	} catch {
		return undefined;
	}
}

/** @returns {Lectura} */
export function loadLectura() {
	try {
		return parseLectura(storage()?.getItem(LECTURA_KEY));
	} catch {
		return { ...LECTURA_DEFAULT };
	}
}

/** @param {Lectura} l */
export function saveLectura(l) {
	try {
		const s = storage();
		if (l.tamano === LECTURA_DEFAULT.tamano && l.tema === LECTURA_DEFAULT.tema)
			s?.removeItem(LECTURA_KEY);
		else s?.setItem(LECTURA_KEY, JSON.stringify(l));
	} catch {
		// Modo privado o bloqueado: vale solo para esta página.
	}
}

/**
 * Pone (o saca, con lo de siempre) los atributos en `<html>`.
 * @param {Lectura | null} l `null` saca todo
 * @param {HTMLElement} [root]
 */
export function applyLectura(l, root = globalThis.document?.documentElement) {
	if (!root) return;
	const set = (
		/** @type {string} */ k,
		/** @type {string | undefined} */ v,
		/** @type {string} */ def
	) => {
		if (v && v !== def) root.dataset[k] = v;
		else delete root.dataset[k];
	};
	set('lecturaTamano', l?.tamano, LECTURA_DEFAULT.tamano);
	set('lecturaTema', l?.tema, LECTURA_DEFAULT.tema);
}
