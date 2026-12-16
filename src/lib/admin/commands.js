/**
 * Acciones y atajos de teclado de la paleta de comandos del panel (SearchBox). Sin dependencias
 * del navegador: se testea en Node.
 *
 * - Acciones: todas las secciones del menú (`NAV`) que ya tienen página (también las de
 *   Ajustes, como Interruptores; las "Próximamente" no), más atajos como
 *   "Nuevo código de descuento" o "Abrir la puerta de hoy". Las que no son secciones (crear,
 *   importar, preferencias) se suman en `paletteActions.js`.
 * - Atajos de dos teclas: `g` y después una letra (`g i` Inicio, `g e` Eventos…). `/` o
 *   Ctrl/⌘+K abren la paleta y `?` muestra la hoja de atajos.
 */
import { NAV, NAV_AREAS, navItem, navLink } from './nav.js';
import { foldText } from '$lib/utils/text.js';

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   hint: string,
 *   keywords: string,
 *   icon: string,
 *   href?: string,
 *   external?: boolean,
 *   run?: 'help',
 *   shortcut?: string,
 *   navId?: string
 * }} Command
 */

/**
 * `g` + letra → id de NAV. El orden es el de la hoja de atajos (el del menú). Letras por
 * frecuencia de uso (remapeo de «atajos visibles»): lo de todos los días tiene atajo, con la
 * letra de su nombre cuando se puede (`a` Asistencia, `f` perFiles, `u` cUentas, `m` Material,
 * `q` etiQuetas, `w` web: Visitas al sitio, `h` historial: Actividad, `g g` aGenda). Si cambiás
 * letras, subí `SHORTCUT_TIP_VERSION` en `shortcutHints.js` para que el aviso de atajos vuelva a
 * aparecer.
 */
export const GO_SHORTCUTS = Object.freeze([
	{ key: 'i', id: 'inicio' },
	{ key: 'c', id: 'checkin' },
	{ key: 'e', id: 'eventos' },
	// «Cargar evento» ya no está en el menú (es una acción, decisión 0038), pero su atajo sigue.
	{ key: 'n', id: 'eventos-nuevo' },
	{ key: 'g', id: 'eventos-agenda' },
	{ key: 'v', id: 'entradas' },
	{ key: 't', id: 'entradas-transferencias' },
	{ key: 'd', id: 'entradas-codigos' },
	{ key: 'p', id: 'personas' },
	{ key: 'f', id: 'amigues' },
	{ key: 'u', id: 'cuentas' },
	{ key: 'q', id: 'etiquetas' },
	{ key: 'm', id: 'material' },
	{ key: 's', id: 'estadisticas' },
	{ key: 'a', id: 'estadisticas-asistencia' },
	{ key: 'w', id: 'estadisticas-visitas' },
	{ key: 'h', id: 'actividad' }
]);

/** Otras teclas, para la hoja de atajos. */
export const OTHER_SHORTCUTS = Object.freeze([
	{ keys: ['/'], label: 'Buscar (abre la paleta)' },
	{ keys: ['Ctrl', 'K'], label: 'Buscar desde cualquier lado (⌘ K en Mac)' },
	{ keys: ['↑', '↓'], label: 'Moverse por los resultados' },
	{ keys: ['Enter'], label: 'Abrir el resultado elegido' },
	{ keys: ['Alt', 'F'], label: 'Fijar o soltar el resultado elegido (en la barra lateral)' },
	{ keys: ['Esc'], label: 'Cerrar la paleta' },
	{ keys: ['?'], label: 'Mostrar esta hoja de atajos' }
]);

/** Palabras extra para encontrar cada sección con otras palabras. */
const NAV_KEYWORDS = /** @type {Record<string, string>} */ ({
	inicio: 'home resumen principal',
	eventos: 'lista calendario agenda',
	'eventos-nuevo': 'nuevo crear evento cargar duplicar',
	'eventos-importar': 'importar planilla excel sheet',
	'eventos-agenda-impresa':
		'imprimir volante volantes flyer papel pdf repartir agenda impresa instagram posts carrusel redes',
	'eventos-agenda': 'agenda planilla tabla',
	'eventos-lugares': 'lugares direccion mapa venue espacio donde aprobar rechazados',
	'eventos-series': 'series ediciones recurrente repetir avisame',
	'ajustes-personas': 'personas roles preguntas inscripcion organiza facilita campos',
	checkin: 'check-in ingreso puerta qr escanear',
	entradas:
		'ventas entradas plata recaudado ganancia gastos reparto cuentas del año ordenes reembolso reembolsar devolver',
	'entradas-transferencias': 'transferencias pagos comprobante confirmar',
	'entradas-codigos': 'codigos descuento cupon',
	propinas: 'propinas cafecito aportes donaciones',
	'ajustes-paypal': 'paypal dolar cotizacion ajuste retiros propinas',
	personas: 'personas clientes compradores gente ficha nota notas internas',
	estadisticas:
		'estadisticas graficos tendencias ventas en el tiempo vendidas cobrado ganancia por serie medios de pago fondo finanzas',
	'estadisticas-asistencia':
		'estadisticas asistencia check-in vinieron primera vez vuelven retorno no vinieron por evento ganancia por persona',
	'estadisticas-visitas':
		'estadisticas visitas al sitio analytics trafico paginas mas vistas paises dispositivos origen embudo conversion',
	'estadisticas-bot':
		'estadisticas bot de telegram uso quien usa busquedas inline mini app pantallas comandos',
	'no-listadas': 'no listadas borradores ocultas sin listar',
	biblioteca: 'biblioteca imagenes fotos archivos documentos pdf videos subir borrar sacar media',
	'contenido-base': 'base de datos importar eventos md archivos migrar coinciden paridad',
	ajustes: 'ajustes configuracion portada plata comunicacion equipo sistema',
	'ajustes-cobros':
		'ajustes cobros alias cbu cvu mercado pago comision transferencia datos bancarios',
	'ajustes-fondo': 'ajustes fondo porcentaje kinky vibe descuento solidaria',
	'ajustes-mails':
		'ajustes de mails plantillas recordatorios remitente email envios pie de mail firma',
	'ajustes-vistas-previas':
		'vistas previas al compartir link whatsapp telegram tarjeta imagen og textos titulo descripcion',
	'ajustes-carrusel':
		'carrusel portada estilos flyers colores diapositivas inicio rotar pila franja stickers diagonal zines',
	'ajustes-plantillas':
		'plantillas textos mails email compra recordatorio mensajes pie de mail asunto',
	'ajustes-textos-bot':
		'textos del bot telegram mensajes botones comandos wording palabras inicio ayuda avisos',
	'ajustes-admins': 'admins permisos equipo organizadores github',
	'ajustes-interruptores': 'ajustes interruptores funciones nuevas prender apagar activar flags',
	'ajustes-automatizaciones':
		'ajustes automatizaciones crons cron tareas programadas backup recordatorios mails automaticos bot telegram reglas',
	cuentas: 'cuentas usuaries publico registradas contraseña entrar sesiones',
	formularios: 'formulario formularios encuesta encuestas preguntas respuestas beca propuesta',
	'avisos-puerta':
		'avisos de puerta no admitides no entra derecho de admision moderacion cuidados ingreso',
	amigues:
		'perfiles amigues personas proyectos lugares revisar aprobar pedidos es mi perfil importar fichas',
	actividad: 'actividad registro auditoria historial quien cambio recuperar deshacer borrado',
	etiquetas: 'etiquetas tags arbol kinkipedia wiki categorias alias renombrar juntar',
	'etiquetas-falta':
		'enlaces que faltan links rotos rojos kinkipedia wiki paginas por escribir crear menciones',
	material: 'material guias articulos nota notas kinkipedia contenido publicaciones',
	tienda: 'tienda tiendanube productos marcas stock espejo sincronizar',
	'lo-que-sigo':
		'lo que sigo seguimientos avisos seguir seguidores mas seguido ranking avisame telegram',
	bandeja: 'bandeja mails recibidos respuestas inbox',
	colecciones: 'colecciones listas agrupar material',
	videos: 'videos grabaciones youtube'
});

/** Ícono (nombre de Lucide, ver SearchBox) de cada sección. */
export const NAV_ICONS = /** @type {Record<string, string>} */ ({
	inicio: 'home',
	eventos: 'calendar',
	'eventos-nuevo': 'calendar-plus',
	'eventos-importar': 'sheet',
	'eventos-agenda-impresa': 'calendar',
	'eventos-agenda': 'calendar',
	'eventos-lugares': 'map-pin',
	'eventos-series': 'calendar',
	'ajustes-personas': 'users',
	checkin: 'scan',
	entradas: 'wallet',
	'entradas-transferencias': 'transfer',
	'entradas-codigos': 'tag',
	propinas: 'wallet',
	'ajustes-paypal': 'wallet',
	personas: 'users',
	estadisticas: 'chart',
	'estadisticas-asistencia': 'users',
	'estadisticas-visitas': 'eye',
	'estadisticas-bot': 'chart',
	material: 'book',
	amigues: 'person',
	etiquetas: 'tag',
	'etiquetas-falta': 'tag',
	'no-listadas': 'eye-off',
	biblioteca: 'book',
	'contenido-base': 'book',
	ajustes: 'settings',
	'ajustes-cobros': 'settings',
	'ajustes-fondo': 'settings',
	'ajustes-mails': 'mail',
	'ajustes-vistas-previas': 'eye',
	'ajustes-carrusel': 'eye',
	'ajustes-plantillas': 'mail',
	'ajustes-textos-bot': 'mail',
	'ajustes-admins': 'key',
	'ajustes-interruptores': 'settings',
	'ajustes-automatizaciones': 'history',
	cuentas: 'person',
	'avisos-puerta': 'person',
	formularios: 'mail',
	actividad: 'history',
	// Próximamente (no están en la paleta hasta que existan, pero ya tienen ícono).
	tienda: 'wallet',
	bandeja: 'mail',
	'lo-que-sigo': 'tag',
	colecciones: 'book',
	videos: 'book'
});

/**
 * Atajo `g x` de una sección, o `''`.
 * @param {string} id
 */
export function shortcutOf(id) {
	const s = GO_SHORTCUTS.find((x) => x.id === id);
	return s ? `g ${s.key}` : '';
}

/**
 * Las acciones de la paleta que salen del menú. `today`: eventos de hoy con venta (para «Abrir la
 * puerta de hoy»; si no hay, la acción va a elegir evento). La paleta usa `paletteCommands` de
 * `paletteActions.js`, que suma las demás.
 *
 * @param {{ today?: { slug: string, title: string, href: string }[] }} [opts]
 * @returns {Command[]}
 */
export function buildCommands({ today = [] } = {}) {
	/** @type {Command[]} */
	const out = [];
	const areaLabel = new Map(NAV_AREAS.map((a) => [a.id, a.label]));
	const checkin = navItem('checkin');
	const checkinFallback = checkin ? navLink(checkin) : null;

	if (today.length) {
		for (const e of today) {
			out.push({
				id: `checkin-today:${e.slug}`,
				label: `Abrir la puerta de hoy: ${e.title}`,
				hint: 'Puerta',
				keywords: 'check-in ingreso puerta hoy qr escanear',
				icon: 'scan',
				href: e.href
			});
		}
	} else if (checkinFallback) {
		out.push({
			id: 'checkin-today',
			label: 'Abrir la puerta de hoy',
			hint: 'Hoy no hay eventos con entradas: elegí uno',
			keywords: 'check-in ingreso puerta hoy qr escanear',
			icon: 'scan',
			href: checkinFallback
		});
	}
	out.push({
		id: 'new-code',
		label: 'Nuevo código de descuento',
		hint: 'Códigos',
		keywords: 'nuevo codigo descuento cupon crear',
		icon: 'tag',
		// El formulario de código nuevo está al pie de Códigos.
		href: '/admin/ventas/codigos#nuevo'
	});

	for (const item of NAV) {
		const href = navLink(item);
		if (!href) continue;
		out.push({
			id: `nav:${item.id}`,
			label: item.label,
			hint: item.area ? (areaLabel.get(item.area) ?? '') : 'Panel',
			keywords: `${NAV_KEYWORDS[item.id] ?? ''} ${item.area ?? ''}`,
			icon: NAV_ICONS[item.id] ?? 'arrow',
			href,
			shortcut: shortcutOf(item.id) || undefined,
			navId: item.id
		});
	}

	out.push(
		{
			id: 'site',
			label: 'Ver el sitio',
			hint: 'Se abre en otra pestaña',
			keywords: 'sitio publico web pagina',
			icon: 'external',
			href: '/',
			external: true
		},
		{
			id: 'help',
			label: 'Atajos de teclado',
			hint: 'Tecla ?',
			keywords: 'atajos teclado ayuda shortcuts',
			icon: 'keyboard',
			run: 'help'
		},
		{
			id: 'logout',
			label: 'Salir',
			hint: '',
			keywords: 'salir logout cerrar sesion',
			icon: 'logout',
			href: '/logout?redirectTo=/'
		}
	);
	return out;
}

/** Texto para comparar sin mayúsculas ni tildes: la receta única ({@link foldText}). */
export const fold = foldText;

/**
 * Filtra y ordena las acciones para lo que se escribió: primero las que empiezan igual, después
 * las que tienen una palabra que empieza igual, después las que lo contienen (en el nombre o en
 * las palabras extra). Con la búsqueda vacía, todas en su orden.
 *
 * @template {{ label: string, keywords: string, hint: string }} C
 * @param {C[]} commands
 * @param {string} q
 * @param {number} [limit]
 * @returns {C[]}
 */
export function matchCommands(commands, q, limit = Infinity) {
	const f = fold(q);
	if (!f) return commands.slice(0, limit);
	const words = f.split(' ');
	/** @type {{ c: C, rank: number, i: number }[]} */
	const found = [];
	commands.forEach((c, i) => {
		const label = fold(c.label);
		const all = `${label} ${fold(c.keywords)} ${fold(c.hint)}`;
		let rank = -1;
		if (label.startsWith(f)) rank = 0;
		else if (label.split(' ').some((w) => w.startsWith(f))) rank = 1;
		// A la mitad de una palabra solo desde 4 letras ("fer" no tiene que traer "Transferencias").
		else if (f.length >= 4 && label.includes(f)) rank = 2;
		else if (words.every((w) => all.split(' ').some((x) => x.startsWith(w)))) rank = 3;
		if (rank >= 0) found.push({ c, rank, i });
	});
	found.sort((a, b) => a.rank - b.rank || a.i - b.i);
	return found.slice(0, limit).map((x) => x.c);
}

/**
 * Sección a la que lleva `g` + `key`, si existe y tiene página.
 * @param {string} key
 * @returns {string | null} URL
 */
export function goShortcutHref(key) {
	const s = GO_SHORTCUTS.find((x) => x.key === key.toLowerCase());
	const item = s ? navItem(s.id) : undefined;
	return item ? navLink(item) : null;
}

/**
 * Filas de la hoja de atajos de navegación (las que todavía no tienen página, marcadas).
 * @returns {{ keys: string[], label: string, available: boolean }[]}
 */
export function goShortcutRows() {
	return GO_SHORTCUTS.map((s) => {
		const item = navItem(s.id);
		return {
			keys: ['g', s.key],
			label: item?.label ?? s.id,
			available: Boolean(item && navLink(item))
		};
	});
}
