/**
 * La dirección de la ficha de un evento en el panel. Va aparte de `nav.js` (que la reexporta) para
 * que la entrada (`/entradas/t/…`) y la puerta no bajen el menú del panel con todos sus íconos.
 */

/**
 * Lo que sigue a `/admin/eventos/<slug>` en cada vista y pestaña de `EVENT_TABS` (nav.js; un test
 * mira que coincidan). `mails` es a la vez una vista y una pestaña: gana la vista (las plantillas).
 * @type {Readonly<Record<string, string>>}
 */
export const EVENT_SUFFIXES = Object.freeze({
	resumen: '',
	editar: '/editar',
	ventas: '/ventas',
	ordenes: '/ordenes',
	'lista-espera': '/lista-espera',
	gastos: '/gastos',
	ingreso: '/ingreso',
	codigos: '/codigos',
	mail: '/mail',
	mails: '/mails',
	encuesta: '/encuesta',
	preguntas: '/preguntas'
});

/**
 * URL de la ficha de un evento (o de una de sus pestañas o vistas). `tab` es un id de
 * {@link EVENT_SUFFIXES}; con otro, va al Resumen.
 * @param {string} slug
 * @param {string} [tab]
 */
export function eventHref(slug, tab = 'resumen') {
	const suffix = Object.hasOwn(EVENT_SUFFIXES, tab) ? EVENT_SUFFIXES[tab] : '';
	return `/admin/eventos/${encodeURIComponent(slug)}${suffix}`;
}
