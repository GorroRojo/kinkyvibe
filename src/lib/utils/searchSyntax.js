/**
 * La sintaxis de búsqueda de kinkyvibe (docs/buscar.md, decisión 0046): el registro de operadores
 * y el parser de la base, el mismo para el sitio, el bot y el panel. Puro (sin base ni DOM).
 *
 * El parser solo entiende lo escrito; qué hace cada filtro lo decide cada motor (el índice público
 * en $lib/utils/search.js para el sitio y el bot; D1 para el panel). Lo que es solo de un buscador
 * (`orden:`, `tipo:`… del panel) también está en el registro, con sus buscadores: el parser lo
 * reconoce solo en esos y lo devuelve aparte (`extra`) para que ese buscador lo use. En los demás,
 * `orden:algo` es texto.
 *
 * FUENTE ÚNICA DE LA GUÍA «Cómo buscar» de los tres (sitio, bot y panel; docs/buscar.md, «Dónde
 * vive cada texto de la guía»). Cada línea de las tres guías (cómo se escribe, el ejemplo y qué
 * hace) sale de acá, de `OPERATORS` y `HELP_ROWS`, por `searchHelp(buscador)`; ninguna guía escribe
 * una línea a mano (lo chequea searchGuide.test.js). Las frases de arriba de cada guía también
 * están acá (`SEARCH_GUIDE_TEXT`, con el título y qué cubre el buscador, que vive en
 * searchScope.js), salvo la del bot, que es un «Texto del bot» editable desde el
 * panel (`sitio.como_buscar` en $lib/utils/botTexts.js). Quién muestra cada guía:
 * - sitio: $lib/components/SearchPalette.svelte (`searchHelp('sitio')`, `SEARCH_GUIDE_TEXT.sitio`);
 * - bot: `searchHelpScreen` en $lib/server/telegram/screens.js (`searchHelp('bot')`), con el
 *   encabezado `sitio.como_buscar` de $lib/utils/botTexts.js;
 * - panel: $lib/components/admin/panel/SearchBox.svelte (`SEARCH_TIPS` de
 *   $lib/admin/paletteActions.js, que es `searchHelp('panel')`, y `SEARCH_GUIDE_TEXT.panel`).
 */

import { SEARCH_SCOPE } from './searchScope.js';
import { foldText } from './text.js';

/** @typedef {'sitio' | 'bot' | 'panel'} Engine */
/** @typedef {'calendario' | 'material' | 'amigues' | 'wiki' | 'serie'} DocType */

/**
 * Un operador del registro.
 *
 * @typedef {{
 *   id: string,
 *   names: readonly string[],
 *   short?: readonly string[],
 *   prefix?: string,
 *   kind: 'type' | 'tag' | 'person' | 'place' | 'when' | 'since' | 'until' | 'extra',
 *   types?: readonly DocType[],
 *   engines: readonly Engine[],
 *   public: boolean,
 *   example: string,
 *   help: string,
 *   helpFor?: Partial<Record<Engine, string | null>>
 * }} Operator
 * `names`: cómo se escribe (sin tildes ni mayúsculas, la primera es la forma larga de la guía);
 * `short`: las formas cortas; `prefix`: el signo que lo reemplaza (`#`, `@`); `types`: qué tipos
 * de resultado deja (los de tipo) o cuál implica (los que solo sirven para eventos); `public`: un
 * operador que no es público nunca anda en el sitio ni en el bot, aunque se lo liste ahí por error.
 * `helpFor`: otra explicación para la guía de un buscador, o `null` para no listarlo en esa guía
 * (lo que ese buscador lee pero no usa, o que ahí significa otra cosa).
 */

const ALL = /** @type {const} */ (['sitio', 'bot', 'panel']);
const PANEL = /** @type {const} */ (['panel']);

/** @type {readonly Operator[]} */
export const OPERATORS = Object.freeze([
	{
		id: 'evento',
		names: ['evento', 'eventos'],
		short: ['e'],
		kind: 'type',
		types: ['calendario'],
		engines: ALL,
		public: true,
		example: 'evento: cuerdas',
		help: 'Solo eventos.'
	},
	{
		id: 'material',
		names: ['material', 'materiales'],
		short: ['m'],
		kind: 'type',
		types: ['material'],
		engines: ALL,
		public: true,
		example: 'material: consentimiento',
		help: 'Solo material.',
		// El panel no busca material: lo lee, pero no encuentra nada.
		helpFor: { panel: null }
	},
	{
		id: 'wiki',
		names: ['wiki', 'kinkipedia'],
		short: ['w'],
		kind: 'type',
		types: ['wiki', 'serie'],
		engines: ALL,
		public: true,
		example: 'wiki: aftercare',
		help: 'Solo la Kinkipedia (entradas y series).'
	},
	{
		id: 'serie',
		names: ['serie', 'series'],
		short: ['s'],
		kind: 'type',
		types: ['serie'],
		engines: ALL,
		public: true,
		example: 'serie: picantearla',
		help: 'Solo series.'
	},
	{
		id: 'amigues',
		names: ['amigues', 'amigue'],
		short: ['a'],
		kind: 'type',
		types: ['amigues'],
		engines: ALL,
		public: true,
		example: 'amigues: cuerdas',
		help: 'Solo amigues.'
	},
	{
		id: 'etiqueta',
		names: ['etiqueta'],
		prefix: '#',
		kind: 'tag',
		engines: ALL,
		public: true,
		example: '#shibari',
		help: 'Con esa etiqueta (o una hija), por su nombre o sus otros nombres.'
	},
	{
		id: 'persona',
		names: [],
		prefix: '@',
		kind: 'person',
		engines: ALL,
		public: true,
		example: '@gorrite',
		help: 'Lo que esa persona firma u organiza.',
		// En el panel, `@` es su `persona:` (personas y perfiles), que va en la guía con su `@`.
		helpFor: { panel: null }
	},
	{
		id: 'lugar',
		names: ['lugar'],
		kind: 'place',
		types: ['calendario'],
		engines: ALL,
		public: true,
		example: 'lugar: palermo',
		help: 'Eventos en ese lugar (su nombre, barrio o ciudad).'
	},
	{
		id: 'cuando',
		names: ['cuando'],
		kind: 'when',
		types: ['calendario'],
		engines: ALL,
		public: true,
		example: 'cuando: sabado',
		help: 'Eventos ese día, esa fecha (15/10), ese mes o en un rango (1/11..30/11).'
	},
	{
		id: 'desde',
		names: ['desde'],
		kind: 'since',
		types: ['calendario'],
		engines: ALL,
		public: true,
		example: 'desde: 1/11',
		help: 'Eventos desde ese día.'
	},
	{
		id: 'hasta',
		names: ['hasta'],
		kind: 'until',
		types: ['calendario'],
		engines: ALL,
		public: true,
		example: 'hasta: hoy',
		help: 'Eventos hasta ese día.'
	},
	// Solo en el panel: el parser los reconoce ahí y los devuelve en `extra`.
	{
		id: 'persona-panel',
		names: ['persona'],
		prefix: '@',
		kind: 'extra',
		engines: PANEL,
		public: false,
		example: 'persona: ana',
		help: 'Solo personas y perfiles.'
	},
	{
		id: 'orden',
		names: ['orden'],
		kind: 'extra',
		engines: PANEL,
		public: false,
		example: 'orden: pendiente',
		help: 'Solo órdenes (o las de ese estado).'
	},
	{
		id: 'estado',
		names: ['estado'],
		kind: 'extra',
		engines: PANEL,
		public: false,
		example: 'estado: aprobada',
		help: 'Órdenes en ese estado.'
	},
	{
		id: 'tipo',
		names: ['tipo'],
		kind: 'extra',
		engines: PANEL,
		public: false,
		example: 'tipo: orden,persona',
		help: 'Solo esos tipos.'
	}
]);

/** Largo máximo de lo buscado (docs/buscar.md: lo mismo en los tres buscadores). */
export const QUERY_MAX = 100;

/**
 * Los operadores de un buscador, por cómo se escriben (sin tildes). Un operador que no es público
 * no entra en el sitio ni en el bot.
 * @type {Map<Engine, Map<string, Operator>>}
 */
const KEYS_BY_ENGINE = new Map();
for (const engine of ALL) {
	/** @type {Map<string, Operator>} */
	const keys = new Map();
	for (const op of OPERATORS) {
		if (!op.engines.includes(engine)) continue;
		if (!op.public && engine !== 'panel') continue;
		for (const name of [...op.names, ...(op.short ?? [])]) keys.set(name, op);
	}
	KEYS_BY_ENGINE.set(engine, keys);
}

/**
 * El operador que es `key` en ese buscador, o `null`.
 * @param {string} key ya sin tildes ni mayúsculas
 * @param {Engine} engine
 */
export function operatorFor(key, engine) {
	return KEYS_BY_ENGINE.get(engine)?.get(key) ?? null;
}

/**
 * Las palabras sueltas que nombran un tipo: no son obligatorias, suben lo de ese tipo (docs/buscar.md,
 * «Las palabras ordenan, los operadores filtran»).
 * @type {Readonly<Record<string, readonly DocType[]>>}
 */
export const TYPE_WORDS = Object.freeze({
	evento: ['calendario'],
	eventos: ['calendario'],
	taller: ['calendario'],
	talleres: ['calendario'],
	material: ['material'],
	materiales: ['material'],
	wiki: ['wiki', 'serie'],
	kinkipedia: ['wiki', 'serie'],
	serie: ['serie'],
	series: ['serie'],
	amigue: ['amigues'],
	amigues: ['amigues']
});

/* ------------------------------------------------------------------ */
/* Fechas                                                               */
/* ------------------------------------------------------------------ */

/**
 * @typedef {{ kind: 'hoy' | 'manana' | 'semana' | 'finde' }
 *   | { kind: 'weekday', weekday: number }
 *   | { kind: 'date', day: number, month: number, year?: number }
 *   | { kind: 'month', month: number, offset?: number }
 *   | { kind: 'range', from?: When, to?: When }} When
 * `month`: un mes por nombre (`month` 1–12, el próximo con ese nombre) o relativo (`offset` 0
 * este mes, 1 el que viene; entonces `month` es 0). `range`: `cuando:a..b`, `desde:` y `hasta:`
 * (cada punta, una fecha de las otras: se toma su primer día o su último).
 */

export const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

export const MONTHS = [
	'enero',
	'febrero',
	'marzo',
	'abril',
	'mayo',
	'junio',
	'julio',
	'agosto',
	'septiembre',
	'octubre',
	'noviembre',
	'diciembre'
];

/** Palabras de fecha que valen solas, sin `cuando:` (con la regla de respaldo del sitio y el bot). */
const BARE_WHEN = /** @type {Record<string, 'hoy' | 'manana' | 'semana' | 'finde'>} */ ({
	hoy: 'hoy',
	manana: 'manana',
	semana: 'semana',
	finde: 'finde'
});

/** @param {string} v ya sin tildes @returns {number} 1–12, o 0 */
function monthOf(v) {
	if (v === 'setiembre') return 9;
	const i = MONTHS.findIndex((m) => m === v || (v.length >= 3 && m.startsWith(v)));
	return i + 1;
}

/**
 * Lo que va después de `cuando:` (o una palabra de fecha suelta): `hoy`, `manana`, `semana`,
 * `finde`, un día de la semana, un mes, una fecha `d/m` o `d/m/aaaa`, o un rango `a..b`.
 * @param {string} v ya sin tildes
 * @returns {When | null}
 */
export function parseWhen(v) {
	const range = /^(.*)\.\.(.*)$/.exec(v);
	if (range) {
		const from = range[1] ? parseWhen(range[1]) : null;
		const to = range[2] ? parseWhen(range[2]) : null;
		if ((range[1] && !from) || (range[2] && !to) || (!from && !to)) return null;
		if (from?.kind === 'range' || to?.kind === 'range') return null;
		return { kind: 'range', ...(from ? { from } : {}), ...(to ? { to } : {}) };
	}
	const bare = BARE_WHEN[v];
	if (bare) return /** @type {When} */ ({ kind: bare });
	const wd = WEEKDAYS.findIndex((d) => d === v || (v.length >= 3 && d.startsWith(v)));
	if (wd !== -1) return { kind: 'weekday', weekday: wd };
	const month = monthOf(v);
	if (month) return { kind: 'month', month };
	const m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(v);
	if (m) {
		const day = Number(m[1]);
		const mo = Number(m[2]);
		if (day < 1 || day > 31 || mo < 1 || mo > 12) return null;
		if (!m[3]) return { kind: 'date', day, month: mo };
		const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
		return { kind: 'date', day, month: mo, year };
	}
	return null;
}

/** Desfase de Argentina (UTC−3, sin horario de verano). */
const AR_OFFSET_MS = -3 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

/** El día (Argentina, `YYYY-MM-DD`) de un momento. @param {number} ms */
export const arDay = (ms) => new Date(ms + AR_OFFSET_MS).toISOString().slice(0, 10);

/** @param {number} y @param {number} m 1–12 @param {number} d */
const ymd = (y, m, d) =>
	`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Último día del mes. @param {number} y @param {number} m 1–12 */
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Días (Argentina, `YYYY-MM-DD`, ambos incluidos) que abarca una fecha pedida, contando desde
 * `now`. `semana`: de hoy al domingo; `finde`: de viernes a domingo (si ya es finde, de hoy al
 * domingo); un día de la semana: el próximo (hoy cuenta); un mes: el próximo con ese nombre (este,
 * si es este). Un rango puede quedar abierto de un lado (`from` o `to` vacío). Una fecha sin año
 * fuera de un rango: `null` (se compara solo día y mes; ver {@link dayInWhen}).
 * @param {When} when
 * @param {number} [now]
 * @returns {{ from: string, to: string } | null}
 */
export function whenRange(when, now = Date.now()) {
	const today = arDay(now);
	const [ty, tm] = today.split('-').map(Number);
	const wd = new Date(`${today}T12:00:00Z`).getUTCDay();
	const plus = (/** @type {number} */ n) => arDay(now + n * DAY_MS);
	switch (when.kind) {
		case 'hoy':
			return { from: today, to: today };
		case 'manana':
			return { from: plus(1), to: plus(1) };
		case 'semana':
			return { from: today, to: plus((7 - wd) % 7) };
		case 'finde':
			return wd === 5 || wd === 6 || wd === 0
				? { from: today, to: plus((7 - wd) % 7) }
				: { from: plus(5 - wd), to: plus(7 - wd) };
		case 'weekday': {
			const d = plus((when.weekday - wd + 7) % 7);
			return { from: d, to: d };
		}
		case 'month': {
			let y = ty;
			let m = when.month;
			if (!m) {
				m = tm + (when.offset ?? 0);
				if (m > 12) [y, m] = [y + 1, m - 12];
			} else if (m < tm) y++;
			return { from: ymd(y, m, 1), to: ymd(y, m, lastDay(y, m)) };
		}
		case 'date': {
			if (!when.year) return null;
			const d = ymd(when.year, when.month, when.day);
			return { from: d, to: d };
		}
		case 'range': {
			/** @param {When | undefined} w @param {'from' | 'to'} side */
			const end = (w, side) => {
				if (!w) return side === 'from' ? '0000-01-01' : '9999-12-31';
				// En un rango, una fecha sin año es de este año.
				const r =
					w.kind === 'date' && !w.year ? whenRange({ ...w, year: ty }, now) : whenRange(w, now);
				return r ? r[side] : side === 'from' ? '0000-01-01' : '9999-12-31';
			};
			let from = end(when.from, 'from');
			let to = end(when.to, 'to');
			// `1/12..15/1`: la segunda punta, del año que viene.
			if (to < from && when.to?.kind === 'date' && !when.to.year) {
				to = ymd(Number(to.slice(0, 4)) + 1, Number(to.slice(5, 7)), Number(to.slice(8, 10)));
			}
			return { from, to };
		}
	}
	return null;
}

/**
 * ¿Algo que va del día `start` al día `end` (Argentina, `YYYY-MM-DD`) cae en esa fecha? Si dura
 * varios días, vale con que alguno caiga adentro.
 * @param {string} start
 * @param {string} end
 * @param {When} when
 * @param {number} [now]
 */
export function dayInWhen(start, end, when, now = Date.now()) {
	if (end < start) end = start;
	if (when.kind === 'date' && !when.year) {
		const [, m, d] = start.split('-').map(Number);
		return m === when.month && d === when.day;
	}
	const range = whenRange(when, now);
	return (
		Boolean(range) &&
		start <= /** @type {any} */ (range).to &&
		end >= /** @type {any} */ (range).from
	);
}

/* ------------------------------------------------------------------ */
/* Lectura                                                              */
/* ------------------------------------------------------------------ */

/**
 * Texto para comparar sin distinguir mayúsculas ni tildes ("Ñandú José" → "nandu jose"): la
 * receta única ({@link foldText} de ./text.js).
 */
export const foldQuery = foldText;

/**
 * @typedef {{ neg: boolean, key: string | null, value: string, quoted: boolean, src: string }} Piece
 */

/**
 * Parte lo escrito en pedazos: separa por espacios y respeta las comillas (`"dos palabras"`,
 * `lugar:"club x"`, `-"sin esto"`). Una comilla sin cerrar llega hasta el final.
 * @param {string} raw
 * @returns {Piece[]}
 */
export function splitQuery(raw) {
	/** @type {Piece[]} */
	const out = [];
	const s = String(raw ?? '');
	let i = 0;
	while (i < s.length) {
		while (i < s.length && /\s/.test(s[i])) i++;
		if (i >= s.length) break;
		const from = i;
		let neg = false;
		if (s[i] === '-' && i + 1 < s.length && !/\s/.test(s[i + 1])) {
			neg = true;
			i++;
		}
		/** @type {string | null} */
		let key = null;
		let value = '';
		let quoted = false;
		// `clave:` pegado a una comilla: el valor es lo de adentro.
		const keyed = /^([\p{L}]+):"/u.exec(s.slice(i));
		if (keyed) {
			key = keyed[1];
			i += keyed[0].length - 1;
		}
		if (s[i] === '"') {
			quoted = true;
			const end = s.indexOf('"', i + 1);
			value = s.slice(i + 1, end === -1 ? s.length : end);
			i = end === -1 ? s.length : end + 1;
		} else {
			let j = i;
			while (j < s.length && !/\s/.test(s[j]) && s[j] !== '"') j++;
			value = s.slice(i, j);
			i = j;
		}
		if (!value && !quoted && !key) continue;
		out.push({ neg, key, value, quoted, src: s.slice(from, i) });
	}
	return out;
}

/**
 * Lo entendido de una búsqueda. Todo sin tildes ni mayúsculas salvo `text` y `extra[].value`.
 *
 * @typedef {object} ParsedSearch
 * @prop {string} raw lo que se escribió (cortado a {@link QUERY_MAX})
 * @prop {string[]} words palabras sueltas: tienen que estar todas
 * @prop {string[]} phrases frases entre comillas: esas palabras juntas y en ese orden
 * @prop {string[]} hints palabras sueltas que nombran un tipo (`evento`, `taller`…): no son
 *   obligatorias, suben lo de ese tipo
 * @prop {DocType[]} hintTypes los tipos que suben esas palabras
 * @prop {string[]} exclude palabras o frases que no tienen que estar
 * @prop {DocType[] | null} types qué tipos pueden salir por los operadores de tipo (`null`: todos)
 * @prop {DocType[]} excludeTypes tipos que no (`-evento:`, sin valor)
 * @prop {{ types: DocType[], value: string }[]} excludeTyped lo de esos tipos que dice eso
 *   (`-evento:latex`: los eventos que dicen «latex»; lo demás sigue)
 * @prop {DocType[] | null} implied el tipo que implican los operadores de un solo tipo (`lugar:`,
 *   las fechas): `['calendario']` o `null`
 * @prop {string[]} tags etiquetas pedidas (`#…`, `etiqueta:…`): tienen que estar todas
 * @prop {string[]} excludeTags etiquetas que no
 * @prop {string[]} people personas pedidas (`@…`)
 * @prop {string[]} excludePeople personas que no
 * @prop {string[]} places lugares pedidos (`lugar:…`)
 * @prop {string[]} excludePlaces lugares que no
 * @prop {{ when: When, soft: boolean, src: string }[]} dates fechas pedidas (todas tienen que
 *   cumplirse); `soft`: una palabra suelta (`finde`, `noviembre`), que en el sitio y el bot vuelve a
 *   ser texto si no deja nada (la regla de respaldo; ver `datesAsText`)
 * @prop {{ op: Operator, key: string, value: string, neg: boolean, quoted: boolean,
 *   at: { words: number, phrases: number, parts: number, plain: number } }[]} extra los operadores
 *   propios de ese buscador (en el orden escrito), para que los use él; `key` como se escribió
 *   (`@` para `@nombre`), `at`: dónde iría su texto en `words`, `phrases`, `parts` y `plain`
 * @prop {string[]} parts las palabras y frases como se escribieron, una por pieza (`text` es esto
 *   junto)
 * @prop {string} text las palabras y frases, como se escribieron
 * @prop {string[]} plain lo que no es un operador con clave, como se escribió y en orden: palabras,
 *   frases, palabras de tipo y de fecha (el panel busca sus acciones con esto)
 * @prop {boolean} operators si se usó algún operador
 */

/**
 * Lee lo escrito en un buscador. Nunca falla: lo que no entiende queda como texto.
 *
 * @param {unknown} raw
 * @param {Engine} engine
 * @param {{ datesAsText?: boolean }} [opts] `datesAsText`: las palabras de fecha sueltas son texto
 *   (la segunda pasada de la regla de respaldo)
 * @returns {ParsedSearch}
 */
export function parseSearch(raw, engine, { datesAsText = false } = {}) {
	const s = String(raw ?? '').slice(0, QUERY_MAX);
	/** @type {ParsedSearch} */
	const pq = {
		raw: s,
		words: [],
		phrases: [],
		hints: [],
		hintTypes: [],
		exclude: [],
		types: null,
		excludeTypes: [],
		excludeTyped: [],
		implied: null,
		tags: [],
		excludeTags: [],
		people: [],
		excludePeople: [],
		places: [],
		excludePlaces: [],
		dates: [],
		extra: [],
		text: '',
		parts: [],
		plain: [],
		operators: false
	};
	// En el panel, las palabras de tipo son texto (no ordena por tipo) y los meses sueltos también
	// (la fecha ahí manda siempre, sin regla de respaldo: «Mayo» puede ser un apellido). Con
	// `cuando:mayo`, sí.
	const panel = engine === 'panel';
	/** @type {string[]} */
	const textParts = [];
	/** @type {{ when: When, src: string }[]} */
	const since = [];
	/** @type {{ when: When, src: string }[]} */
	const until = [];

	/** @param {string} original @param {boolean} [phrase] */
	const addText = (original, phrase = false) => {
		const f = foldQuery(original);
		if (!f) return;
		if (phrase) pq.phrases.push(f);
		else pq.words.push(...f.split(' '));
		textParts.push(original.trim());
		pq.plain.push(original.trim());
	};
	/** @param {DocType[]} types */
	const addTypes = (types) => {
		pq.types = [...new Set([...(pq.types ?? []), ...types])];
	};
	const implyEvents = () => {
		pq.implied = ['calendario'];
	};
	/** @param {When} when @param {boolean} soft @param {string} src */
	const addDate = (when, soft, src) => {
		pq.dates.push({ when, soft, src });
		if (soft) pq.plain.push(src);
		pq.operators = true;
		implyEvents();
	};

	const pieces = splitQuery(s);
	for (let pi = 0; pi < pieces.length; pi++) {
		const t = pieces[pi];
		let key = t.key;
		let value = t.value;
		if (!key && !t.quoted) {
			const m = /^([\p{L}]+):(.*)$/su.exec(value);
			if (m && operatorFor(foldQuery(m[1]), engine)) {
				key = m[1];
				value = m[2];
			} else if (value.length > 1 && value.startsWith('#')) {
				key = 'etiqueta';
				value = value.slice(1);
			} else if (value.length > 1 && value.startsWith('@')) {
				key = '@';
				value = value.slice(1);
			}
		}
		const k = key ? foldQuery(key) : null;
		// `@`: en el sitio y el bot, lo que firma u organiza; en el panel, su `persona:` (personas y
		// perfiles).
		const op =
			k === '@'
				? /** @type {Operator} */ (
						OPERATORS.find((o) => o.id === (panel ? 'persona-panel' : 'persona'))
					)
				: k
					? operatorFor(k, engine)
					: null;

		if (k && !op) {
			// `algo:"…"` con una clave que no existe: va como texto.
			if (t.neg) pq.exclude.push(foldQuery(`${key}:${value}`));
			else addText(`${key}:${value}`, t.quoted);
			continue;
		}

		if (!op) {
			const v = foldQuery(value);
			if (!v) continue;
			if (t.neg) {
				pq.exclude.push(v);
				pq.operators = true;
				continue;
			}
			if (t.quoted) {
				addText(value, true);
				pq.operators = true;
				continue;
			}
			if (!datesAsText) {
				// «este mes», «mes que viene», «esta semana»: más de una pieza.
				const next = (/** @type {number} */ n) => {
					const p = pieces[pi + n];
					return p && !p.key && !p.neg && !p.quoted ? foldQuery(p.value) : '';
				};
				if (!panel && v === 'este' && next(1) === 'mes') {
					addDate({ kind: 'month', month: 0, offset: 0 }, true, `${value} ${pieces[pi + 1].value}`);
					pi += 1;
					continue;
				}
				if (!panel && v === 'mes' && next(1) === 'que' && next(2) === 'viene') {
					addDate({ kind: 'month', month: 0, offset: 1 }, true, `${value} que viene`);
					pi += 2;
					continue;
				}
				if (v === 'esta' && next(1) === 'semana') {
					addDate({ kind: 'semana' }, true, `${value} ${pieces[pi + 1].value}`);
					pi += 1;
					continue;
				}
				const bare = BARE_WHEN[v];
				const month = bare || panel ? 0 : MONTHS.includes(v) || v === 'setiembre' ? monthOf(v) : 0;
				if (bare || month) {
					addDate(
						bare ? /** @type {When} */ ({ kind: bare }) : { kind: 'month', month },
						true,
						value
					);
					continue;
				}
			}
			const hint = panel ? undefined : TYPE_WORDS[v];
			if (hint) {
				pq.hints.push(v);
				pq.hintTypes = [...new Set([...pq.hintTypes, ...hint])];
				textParts.push(value);
				pq.plain.push(value);
				continue;
			}
			addText(value);
			continue;
		}

		// Un operador. `nombre:` solo: el valor es la pieza siguiente, si no es otro operador.
		if (!value && !t.quoted && op.kind !== 'type') {
			const n = pieces[pi + 1];
			if (n && !n.neg && !n.key && !/^[#@]/.test(n.value)) {
				const m = /^([\p{L}]+):/u.exec(n.value);
				if (!(m && operatorFor(foldQuery(m[1]), engine))) {
					value = n.value;
					t.quoted = n.quoted;
					pi++;
				}
			}
		}
		const v = foldQuery(value);
		if (op.kind === 'extra') {
			// Dónde va lo que el buscador saque de acá (texto), para que quede en el orden escrito.
			const at = {
				words: pq.words.length,
				phrases: pq.phrases.length,
				parts: textParts.length,
				plain: pq.plain.length
			};
			pq.extra.push({ op, key: key ?? '', value, neg: t.neg, quoted: t.quoted, at });
			continue;
		}
		pq.operators = true;
		if (t.neg) {
			// `-evento:` saca los eventos; `-evento:latex`, solo los eventos que dicen «latex».
			if (op.kind === 'type' && v) pq.excludeTyped.push({ types: [...(op.types ?? [])], value: v });
			else if (op.kind === 'type') pq.excludeTypes.push(...(op.types ?? []));
			else if (op.kind === 'tag') v && pq.excludeTags.push(v);
			else if (op.kind === 'person') v && pq.excludePeople.push(v);
			else if (op.kind === 'place') v && pq.excludePlaces.push(v);
			else if (v) pq.exclude.push(v);
			continue;
		}
		switch (op.kind) {
			case 'type':
				addTypes([...(op.types ?? [])]);
				// `evento:cuerdas` o `evento: cuerdas`: el resto es texto.
				if (value) addText(value, t.quoted);
				break;
			case 'tag':
				if (v) pq.tags.push(v);
				break;
			case 'person':
				if (v) pq.people.push(v);
				break;
			case 'place':
				if (v) {
					pq.places.push(v);
					implyEvents();
				}
				break;
			case 'when':
			case 'since':
			case 'until': {
				const w = v ? parseWhen(v) : null;
				if (!w || (op.kind !== 'when' && w.kind === 'range')) {
					if (value) addText(`${key}:${value}`);
					break;
				}
				if (op.kind === 'when') addDate(w, false, t.src);
				else (op.kind === 'since' ? since : until).push({ when: w, src: t.src });
				break;
			}
		}
	}
	// `desde:a hasta:b` = `cuando:a..b`.
	for (let i = 0; i < Math.max(since.length, until.length); i++) {
		const from = since[i]?.when;
		const to = until[i]?.when;
		addDate(
			{ kind: 'range', ...(from ? { from } : {}), ...(to ? { to } : {}) },
			false,
			[since[i]?.src, until[i]?.src].filter(Boolean).join(' ')
		);
	}
	pq.parts = textParts;
	pq.text = textParts.filter(Boolean).join(' ');
	return pq;
}

/**
 * ¿Qué tipos pueden salir? Los de los operadores de tipo, acotados por lo que implican los demás
 * (`lugar:`, las fechas) y sin los excluidos. `null`: todos.
 * @param {ParsedSearch} pq
 * @returns {DocType[] | null}
 */
export function allowedTypes(pq) {
	/** @type {DocType[] | null} */
	let types = pq.types;
	if (pq.implied) types = types ? types.filter((x) => pq.implied?.includes(x)) : [...pq.implied];
	if (pq.excludeTypes.length) {
		types ??= ['calendario', 'material', 'amigues', 'wiki', 'serie'];
		types = types.filter((x) => !pq.excludeTypes.includes(x));
	}
	return types;
}

/**
 * Saca de lo escrito los operadores de tipo (`evento:`, `e:cuerdas`, `material:`…, en cualquier
 * lugar) y devuelve los tipos que piden (sumados) y el resto, tal como se escribió. Para el bot,
 * que lista todo lo de un tipo cuando no hay nada más. Un `-evento:` queda en el resto (lo saca
 * el motor).
 *
 * @param {string} raw
 * @param {Engine} engine
 * @returns {{ types: DocType[] | null, text: string }}
 */
export function splitTypes(raw, engine) {
	/** @type {Set<DocType>} */
	const types = new Set();
	/** @type {string[]} */
	const rest = [];
	for (const p of splitQuery(String(raw ?? '').slice(0, QUERY_MAX))) {
		let key = p.key;
		let value = p.value;
		if (!key && !p.quoted) {
			const m = /^([\p{L}]+):(.*)$/su.exec(value);
			if (m) [key, value] = [m[1], m[2]];
		}
		const op = key && !p.neg ? operatorFor(foldQuery(key), engine) : null;
		if (op?.kind !== 'type') {
			rest.push(p.src);
			continue;
		}
		for (const t of op.types ?? []) types.add(t);
		if (value) rest.push(p.quoted ? `"${value}"` : value);
	}
	return { types: types.size ? [...types] : null, text: rest.join(' ') };
}

/* ------------------------------------------------------------------ */
/* «¿Cómo buscar?»                                                      */
/* ------------------------------------------------------------------ */

/**
 * Una línea de la ayuda «¿Cómo buscar?»: cómo se escribe (`label`; sin él, la línea es solo el
 * ejemplo), un ejemplo y qué hace.
 * @typedef {{ id: string, label?: string, example: string, help: string }} SearchHelpRow
 */

/**
 * Una línea de la ayuda que no es un operador (no tiene clave): en qué guías va (`engines`, como
 * los operadores: los tres buscadores o solo el panel) y si va antes o después de los operadores
 * (`place`).
 * @typedef {SearchHelpRow & { engines: readonly Engine[], place: 'before' | 'after' }} HelpRowDef
 */

/**
 * Las líneas de la ayuda que no son operadores del registro. Antes de los operadores, lo de la
 * base que anda igual en los tres buscadores: las frases, las exclusiones y las palabras de fecha
 * sueltas. Después, lo que es solo del panel: la palabra de pestaña y `>` (datos inventados).
 * @type {readonly HelpRowDef[]}
 */
export const HELP_ROWS = Object.freeze([
	{
		id: 'frase',
		label: '"…"',
		example: '"reducción de daños"',
		help: 'Esas palabras juntas y en ese orden.',
		engines: ALL,
		place: 'before'
	},
	{
		id: 'sin',
		label: '-',
		example: 'taller -online',
		help: 'Sin esa palabra (también -#etiqueta, -evento: o -evento:latex, que saca solo los eventos con «latex»). Sola, muestra todo lo demás.',
		engines: ALL,
		place: 'before'
	},
	{
		id: 'fechas',
		label: 'hoy · mañana · semana · finde',
		// Un ejemplo que no sea una de las formas (si no, la guía repite «finde»).
		example: 'fiesta finde',
		help: 'Eventos de esos días.',
		engines: ALL,
		place: 'before'
	},
	// Solo en el panel, después de los operadores: no son operadores del registro (no tienen
	// clave), así que la línea es solo el ejemplo.
	{
		id: 'pestana',
		example: 'e:fiesta puerta',
		help: 'Con puerta, órdenes, mail, ventas o duplicar al final, directo a esa pestaña del evento.',
		engines: PANEL,
		place: 'after'
	},
	{
		id: 'acciones',
		example: '>tema',
		help: 'Solo acciones (tiene que ir al principio).',
		engines: PANEL,
		place: 'after'
	}
]);

/**
 * Una línea de {@link HELP_ROWS} sin lo que dice dónde va.
 * @param {HelpRowDef} def
 * @returns {SearchHelpRow}
 */
function toHelpRow({ id, label, example, help }) {
	return label === undefined ? { id, example, help } : { id, label, example, help };
}

/**
 * Lo de la base que no es un operador del registro pero anda igual en los tres buscadores: las
 * líneas de {@link HELP_ROWS} que van antes de los operadores en todas las guías.
 * @type {readonly SearchHelpRow[]}
 */
export const SEARCH_BASICS = Object.freeze(
	HELP_ROWS.filter((r) => r.place === 'before' && ALL.every((e) => r.engines.includes(e))).map(
		toHelpRow
	)
);

const TRY_EXAMPLE = 'Tocá un ejemplo para probarlo.';

/**
 * Las frases de las guías que no son líneas: lo que va arriba de la lista y las pistas cortas que
 * llevan a la guía. La del bot no está acá: es el «Texto del bot» `sitio.como_buscar`
 * ($lib/utils/botTexts.js, se edita desde el panel); si cambiás una de estas, mirá esa también.
 */
export const SEARCH_GUIDE_TEXT = Object.freeze({
	/**
	 * El título de la guía en el sitio y el panel. El del bot está en `sitio.como_buscar`
	 * ($lib/utils/botTexts.js), con 🔎 adelante.
	 */
	title: '¿Cómo buscar?',
	/** Qué cubre el buscador del sitio (vive en searchScope.js: el buscador lo usa sin el registro). */
	scope: SEARCH_SCOPE,
	/** El buscador del sitio (SearchPalette.svelte): el párrafo de arriba de la lista. */
	sitio: Object.freeze({
		intro: `Escribí palabras sueltas o sumá alguno de estos. ${TRY_EXAMPLE}`,
		/** El link al pie de la guía, a la misma guía en /ayuda/buscar (para mandarla). */
		pageLink: 'Ver esta guía en una página'
	}),
	/** /ayuda/buscar: la guía del sitio en una página, con el mismo `title` y `sitio.intro`. */
	pagina: Object.freeze({
		/** El párrafo de arriba, antes de `sitio.intro`. */
		lead: `Buscá en todo el sitio: ${SEARCH_SCOPE}.`,
		/** El botón que abre el buscador (los ejemplos también lo abren, ya escritos). */
		open: 'Abrir el buscador',
		/** La descripción de la página para los buscadores y al compartir el link. */
		description: `Cómo buscar en Kinky Vibe: palabras, frases, etiquetas, personas, tipos y fechas.`
	}),
	/** La paleta del panel (SearchBox.svelte) y su acción «Cómo buscar» (paletteActions.js). */
	panel: Object.freeze({
		/** El párrafo de arriba de la lista: `intro`, el ejemplo `combined` (se toca), «.» y `outro`. */
		intro: 'Sin tildes ni mayúsculas, y las palabras en cualquier orden. Se pueden combinar:',
		combined: '#shibari finde',
		outro: TRY_EXAMPLE,
		/** La línea de la paleta vacía: «Probá #etiqueta, @nombre, hoy o "frase".» */
		teaser: Object.freeze(['#etiqueta', '@nombre', 'hoy', '"frase"']),
		/** La pista de la acción «Cómo buscar» en la lista de acciones. */
		commandHint: 'Operadores: #etiqueta, @nombre, hoy, "frase", -palabra…'
	})
});

/**
 * Cómo se escribe un operador en la ayuda: la forma larga y las cortas (`evento: · e:`), o el
 * signo (`#etiqueta · etiqueta:`, `@nombre`).
 * @param {Operator} op
 */
export function operatorLabel(op) {
	const forms = [];
	if (op.prefix) forms.push(`${op.prefix}${op.prefix === '@' ? 'nombre' : (op.names[0] ?? '')}`);
	if (op.names[0]) forms.push(`${op.names[0]}:`);
	for (const s of op.short ?? []) forms.push(`${s}:`);
	return forms.join(' · ');
}

/**
 * La ayuda «¿Cómo buscar?» de un buscador, armada desde el registro: las líneas de
 * {@link HELP_ROWS} de ese buscador que van antes (las frases, las exclusiones y las fechas), cada
 * operador de `OPERATORS` que anda en ese buscador (en el sitio y el bot, solo los públicos) con su
 * ejemplo y su explicación, y las de {@link HELP_ROWS} que van después (en el panel, la pestaña y
 * `>`). Sumar un operador o una línea al registro lo suma a la guía del sitio, del bot y del panel.
 *
 * @param {Engine} engine
 * @returns {SearchHelpRow[]}
 */
export function searchHelp(engine) {
	const ops = OPERATORS.filter(
		(op) =>
			op.engines.includes(engine) &&
			(op.public || engine === 'panel') &&
			op.helpFor?.[engine] !== null
	);
	const extras = (/** @type {'before' | 'after'} */ place) =>
		HELP_ROWS.filter((r) => r.place === place && r.engines.includes(engine)).map(toHelpRow);
	return [
		...extras('before'),
		...ops.map((op) => ({
			id: op.id,
			label: operatorLabel(op),
			example: op.example,
			help: op.helpFor?.[engine] ?? op.help
		})),
		...extras('after')
	];
}
