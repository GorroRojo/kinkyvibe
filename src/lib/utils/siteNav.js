/**
 * Las secciones del menú del sitio (el de arriba en la compu y la barra de abajo en el celu), en el
 * orden en que se muestran. Con el interruptor `jerarquia_nav` (docs/estilo.md, «Jerarquía del
 * menú»), el orden y el peso salen de las visitas: Calendario primero y destacado, Material y
 * Amigues normales, y la Kinkipedia y la Tienda más chicas. Apagado, el menú de siempre.
 *
 * `icon` es el nombre del ícono de Lucide; el layout lo traduce al componente.
 */

/**
 * @typedef {'principal' | 'normal' | 'secundaria'} NavTier
 * @typedef {{ key: string, icon: string, name: string, sub: string, href: string,
 *   target?: string, tier: NavTier }} SiteNavLink
 */

/** @type {Record<string, Omit<SiteNavLink, 'tier'>>} */
const SECTIONS = {
	material: {
		key: 'material',
		icon: 'BookOpen',
		name: 'Material',
		sub: 'Textos y Materiales',
		href: '/material'
	},
	amigues: {
		key: 'amigues',
		icon: 'Heart',
		name: 'Amigues',
		sub: 'Emprendimientos y Profesionales',
		href: '/amigues'
	},
	calendario: {
		key: 'calendario',
		icon: 'CalendarRange',
		name: 'Calendario',
		sub: 'Talleres y Eventos',
		href: '/calendario'
	},
	tienda: {
		key: 'tienda',
		icon: 'ShoppingCart',
		name: 'Tienda',
		sub: 'Juguetes e Implementos',
		href: 'https://tienda.kinkyvibe.ar',
		target: '_blank'
	},
	wiki: {
		key: 'wiki',
		icon: 'Globe',
		name: 'Kinkipedia',
		sub: 'Enciclopedia Fetichista',
		href: '/wiki'
	}
};

/** El menú de siempre: todas iguales. */
const CLASSIC = /** @type {const} */ ([
	['material', 'normal'],
	['amigues', 'normal'],
	['calendario', 'normal'],
	['tienda', 'normal'],
	['wiki', 'normal']
]);

/**
 * Con la jerarquía: por visitas (Estadísticas › Visitas, 30 días al 14/12/2026: Calendario más de
 * 8.600, Amigues unas 1.300, Material unas 1.050, la portada de la Kinkipedia 331). La Tienda es
 * otro sitio: va al final, con la Kinkipedia.
 */
const HIERARCHY = /** @type {const} */ ([
	['calendario', 'principal'],
	['material', 'normal'],
	['amigues', 'normal'],
	['wiki', 'secundaria'],
	['tienda', 'secundaria']
]);

/**
 * @param {boolean} jerarquia el interruptor `jerarquia_nav`
 * @returns {SiteNavLink[]}
 */
export function siteNavLinks(jerarquia) {
	return (jerarquia ? HIERARCHY : CLASSIC).map(([key, tier]) => ({ ...SECTIONS[key], tier }));
}
