/**
 * Las herramientas de lectura del conector de Claude (docs/conector-claude.md). Todas solo leen;
 * las de cambios (`vista_previa` y `aplicar`) están en ./edicion.js.
 *
 * - Nunca reciben SQL ni ids numéricos: un evento u objeto se pide por su dirección (slug) o por su
 *   nombre, y acá se resuelve. Si el nombre no alcanza (varios parecidos), se devuelven las
 *   opciones con su slug para volver a pedir.
 * - Muestra lo mismo que el panel le muestra a le admin que usa el conector (gorrite, 3/11), ni
 *   más ni menos: una orden como en Ventas › Órdenes (del DNI, los últimos 3 dígitos, como la
 *   lista; el completo se pide aparte en el panel), un objeto con todos sus datos, como el editor.
 * - Actividad anota solo qué herramienta se usó y sobre qué, nunca datos de quien compra.
 * - Los eventos de prueba de la venta (`prueba-entradas-*`) no aparecen fuera de `vite dev`, como en
 *   el buscador del panel.
 */
import { dev } from '$app/environment';
import { eventHref } from '$lib/admin/nav.js';
import { eventOrderRows } from '$lib/server/admin/eventOrders.js';
import { getAllCounts, summarizeEvent } from '$lib/server/admin/sales.js';
import { listEvents } from '$lib/server/eventos/index.js';
import { getObject, searchObjects } from '$lib/server/objects/read.js';
import { getEdges } from '$lib/server/objects/edges.js';
import { listRevisions, revisionAuthorLabel } from '$lib/server/contenido/revisions.js';
import {
	getEventTickets,
	isTestEventSlug,
	listTicketedEvents
} from '$lib/server/tickets/events.js';
import { resolveFondoPercent } from '$lib/server/tickets/fondo.js';
import { getCounts, foldText } from '$lib/server/tickets/orders.js';
import { fondoOptionLabel } from '$lib/utils/tickets.js';
import { orderPaid } from '$lib/utils/extras.js';
import { EMAIL_PROBLEM } from '$lib/admin/orderFormat.js';
import { argDeadline } from '$lib/utils/dates.js';
import { runQuery } from '$lib/server/db/batch.js';
import { profitsQuery } from '$lib/server/tickets/ganancia.js';
import { fieldsForEvent } from '$lib/server/tickets/signupFields.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('$lib/server/objects/read.js').StoredObject} StoredObject */

/**
 * @typedef {{
 *   db: D1Database,
 *   user: { id: number, login: string },
 *   canEdit?: boolean,
 *   via?: 'llave' | 'oauth',
 *   llave?: { id: number, name: string } | null,
 *   fetch: typeof fetch,
 *   now: number,
 *   platform?: App.Platform,
 *   origin: string
 * }} ToolContext
 *
 * `canEdit`: la conexión tiene el permiso `edicion` (o es una llave para rutinas); sin él, ni
 * aparecen las herramientas de cambios. `via` y `llave`: si llegó con una llave para rutinas y
 * cuál (el tope de subidas a la biblioteca es por llave, ./biblioteca.js).
 *
 * @typedef {{
 *   result: Record<string, unknown>,
 *   log: { summary: string, targetType?: string, targetId?: string, detail?: unknown },
 *   isError?: boolean
 * }} ToolOutput
 */

/** Los tipos de objeto que se pueden buscar y leer (las imágenes y archivos, aparte). */
export const OBJECT_TYPES = Object.freeze(['evento', 'material', 'perfil', 'etiqueta', 'lugar']);

/**
 * La biblioteca: imágenes y archivos (documentos y video), que `buscar` y `leer` atienden aparte
 * (./biblioteca.js, que se carga al usarla porque usa este módulo).
 */
const LIBRARY_TYPES = Object.freeze(['imagen', 'archivo']);

/** @param {unknown} t @returns {t is 'imagen' | 'archivo'} */
const isLibraryType = (t) => typeof t === 'string' && LIBRARY_TYPES.includes(t);

/** Estados de una orden, como los dice el panel. */
const STATUS_LABEL = /** @type {Record<string, string>} */ ({
	pending: 'pendiente',
	awaiting_transfer: 'espera transferencia',
	approved: 'aprobada',
	rejected: 'rechazada',
	cancelled: 'cancelada',
	refunded: 'reembolsada',
	expired: 'vencida'
});

/** Una orden donada al Fondo (decisión 0071): `refunded` con `donatedAt`. */
const DONATED_LABEL = 'donada al Fondo';

/** @param {{ status: string, donatedAt?: number | null }} o */
const statusLabel = (o) =>
	o.status === 'refunded' && o.donatedAt ? DONATED_LABEL : (STATUS_LABEL[o.status] ?? o.status);

/**
 * El filtro `estado` de `ventas` → qué órdenes entran. Las donadas al Fondo van aparte de las
 * reembolsadas (las dos quedan `refunded`).
 * @type {Record<string, ((o: { status: string, donatedAt?: number | null }) => boolean) | null>}
 */
const STATUS_FILTER = {
	todas: null,
	aprobadas: (o) => o.status === 'approved',
	pendientes: (o) => o.status === 'pending' || o.status === 'awaiting_transfer',
	reembolsadas: (o) => o.status === 'refunded' && !o.donatedAt,
	donadas: (o) => o.status === 'refunded' && Boolean(o.donatedAt),
	vencidas: (o) => o.status === 'expired',
	canceladas: (o) => o.status === 'cancelled' || o.status === 'rejected'
};

/** Dónde vive cada tipo en el sitio público (como src/lib/server/seo/indexnow.js). */
const PUBLIC_PREFIX = /** @type {Record<string, string>} */ ({
	evento: '/calendario/',
	material: '/material/',
	perfil: '/amigues/',
	etiqueta: '/wiki/'
});

/** Texto corto, sin caracteres de control, para las entradas. @param {unknown} v @param {number} max */
function cleanText(v, max) {
	return typeof v === 'string'
		? v
				// eslint-disable-next-line no-control-regex -- sacar caracteres de control es la idea
				.replace(/[\u0000-\u001f\u007f]/g, ' ')
				.trim()
				.slice(0, max)
		: '';
}

/** Un entero entre `min` y `max`, o `fallback`. @param {unknown} v @param {number} min @param {number} max @param {number} fallback */
function intIn(v, min, max, fallback) {
	const n = typeof v === 'number' ? Math.floor(v) : NaN;
	return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/** ./formularios.js (se carga acá adentro porque ./formularios.js usa este módulo). */
const formsModule = () => import('./formularios.js');

/**
 * Las preguntas generales (Eventos › Roles y preguntas; ./preguntasGenerales.js, que usa este
 * módulo): `tipo: pregunta_general` en `buscar` y `leer`.
 */
const GENERAL_TYPE = 'pregunta_general';
const generalModule = () => import('./preguntasGenerales.js');

/** El error de un `tipo` que no existe. */
const typeError = () =>
	`\`tipo\` es uno de: ${[...OBJECT_TYPES, 'formulario', GENERAL_TYPE].join(', ')}.`;

/** @param {unknown} t */
const objectType = (t) =>
	typeof t === 'string' && OBJECT_TYPES.includes(t) ? t : t == null || t === '' ? null : false;

/**
 * Cómo le fue al mail con las entradas de una orden aprobada, con el porqué cuando no llegó
 * (gorrite, 8/12): lo que muestra la orden en el panel («mail enviado», «mail no pedido», «mail NO
 * enviado» o el aviso de Resend), más si no tenía a quién mandárselo (una venta en la puerta sin
 * mail: no es un mail que falló, y el panel no la avisa en «Para revisar»).
 * @param {{ email?: string | null, emailSent: boolean, emailSkipped: boolean,
 *   emailProblem: string | null }} o
 */
export function ticketMailState(o) {
	if (o.emailProblem) return EMAIL_PROBLEM[o.emailProblem] ?? `enviado (${o.emailProblem})`;
	if (o.emailSent) return 'enviado';
	if (!String(o.email ?? '').trim())
		return 'sin mail (la compra no tiene dirección: no hay a quién mandárselo)';
	if (o.emailSkipped)
		return 'no pedido (al cargar la venta no se tildó mandarlo, o el link de la puerta no lo mandó; se puede mandar con «Reenviar mail» en Ventas › Órdenes)';
	return 'no salió (se reintenta solo durante 48 h desde que se aprobó; después, «Reenviar mail» en Ventas › Órdenes)';
}

/**
 * Una orden como la muestra el panel en Ventas › Órdenes (y Transferencias, el vencimiento): los
 * mismos datos, con los nombres en castellano. Lo vacío no va.
 * @param {Awaited<ReturnType<typeof eventOrderRows>>['rows'][number]} o
 */
export function orderForClaude(o) {
	const iso = (/** @type {number | null | undefined} */ t) =>
		t ? new Date(t).toISOString() : undefined;
	const transfer =
		o.method === 'transferencia' && (o.status === 'awaiting_transfer' || o.status === 'expired');
	return {
		referencia: o.reference,
		nombre: o.name,
		pronombres: o.pronouns || undefined,
		dni_ultimos_3: o.dniTail || undefined,
		email: o.email,
		tipo: o.type,
		cantidad: o.quantity,
		total: o.total,
		a_la_gorra_por_entrada: o.gorra ?? undefined,
		fondo_usado: o.fondo || undefined,
		aporte_al_fondo: o.contribution
			? { opcion: fondoOptionLabel(o.fondoOption), monto: o.contribution }
			: undefined,
		codigo_de_descuento: o.discountCode || undefined,
		descuento: o.discountAmount || undefined,
		recargo_mp: o.surcharge || undefined,
		medio: o.method,
		estado: statusLabel(o),
		fecha: new Date(o.createdAt).toISOString(),
		vence: transfer ? iso(o.expiresAt) : undefined,
		// Lo que tiene que llegar (las entradas, con el aporte al Fondo y los recargos, más los
		// extras: `orderPaid`), lo mismo que dice el mail «Datos para transferir»; y el vencimiento en
		// palabras, como en ese mail. Para encontrar la orden de un comprobante.
		a_transferir: transfer
			? orderPaid({ total: o.total, extras_amount: o.extrasAmount })
			: undefined,
		vence_texto: transfer ? argDeadline(o.expiresAt) : undefined,
		ingresaron: o.checkedIn,
		pago_mp: o.paymentId || undefined,
		[o.status === 'cancelled' ? 'cancelada_por' : 'confirmada_por']: o.confirmedBy || undefined,
		mail: o.status === 'approved' ? ticketMailState(o) : undefined,
		reembolsada:
			o.status === 'refunded' && !o.donatedAt
				? { cuando: iso(o.refundedAt), por: o.refundedBy || 'desde Mercado Pago' }
				: undefined,
		// Donada al Fondo (decisión 0071): no se devolvió nada; `monto` es lo que fue al Fondo (lo
		// pagado menos la comisión de MP).
		donada_al_fondo: o.donatedAt
			? {
					cuando: iso(o.donatedAt),
					por: o.donatedBy || 'quien compró',
					monto: o.donatedAmount ?? 0
				}
			: undefined,
		// Lo devuelto de una compra que sigue en pie (reembolso parcial de MP o la diferencia de un
		// pase a otro evento), como «Reembolso parcial» en la tarjeta.
		reembolso_parcial: o.refundedAmount || undefined,
		// Lo cobrado aparte con «Cobrar la diferencia» al pasarla a un evento más caro (decisión
		// 0062): ya está en los totales de la venta.
		diferencia_cobrada: o.chargedAmount || undefined,
		cambio_de_precio: o.priceChange || undefined,
		nota: o.note || undefined,
		entradas: o.holders.length
			? o.holders.map((h) => ({
					a_nombre_de: h.name,
					pronombres: h.pronouns || undefined,
					ingreso: h.checkedIn
				}))
			: undefined,
		respuestas: o.answers.length
			? o.answers.map((a) => ({
					...(a.ticket ? { entrada: a.ticket } : {}),
					pregunta: a.label,
					respuesta: a.value
				}))
			: undefined,
		para_revisar: o.needsReview || undefined,
		detalle_de_revision: o.needsReview ? o.reviewDetail || undefined : undefined
	};
}

/** Un error que se le devuelve a Claude como resultado de la herramienta (`isError`). */
export class ToolInputError extends Error {}

/** El viewer de les admins (ven lo oculto; nunca lo borrado). @param {ToolContext} ctx */
const viewerOf = (ctx) =>
	/** @type {import('$lib/server/objects/visibility.js').Viewer} */ ({
		role: 'admin',
		id: ctx.user.login
	});

/** Las direcciones de un objeto. @param {StoredObject} o */
function linksOf(o) {
	/** @type {Record<string, string>} */
	const out = {};
	if (PUBLIC_PREFIX[o.type]) out.publico = `${PUBLIC_PREFIX[o.type]}${o.slug}`;
	if (o.type === 'evento') out.panel = eventHref(o.slug);
	if (o.type === 'perfil') out.panel = `/admin/comunidad/perfiles/${encodeURIComponent(o.slug)}`;
	return out;
}

/**
 * Una pregunta del formulario de compra como la ve quien compra, con su id y si es general (para
 * cambiarlas con `editar_evento`, ./preguntasCompra.js).
 * @param {import('$lib/utils/signupFields.js').SignupField & { eventSlug?: string | null }} f
 */
export function questionForClaude(f) {
	return {
		id: f.id,
		...(f.eventSlug === null ? { general: true } : {}),
		// «Usar en los eventos nuevos» (Eventos › Roles y preguntas), solo en las generales.
		...(f.eventSlug === null ? { en_eventos_nuevos: Boolean(f.onNewEvents) } : {}),
		pregunta: f.label,
		tipo: f.kind,
		obligatoria: f.required,
		...(f.options?.length ? { opciones: f.options } : {}),
		...(f.help ? { ayuda: f.help } : {}),
		...(f.perTicket ? { una_por_entrada: true } : {}),
		...(f.ticketTypes?.length ? { solo_para_tipos: f.ticketTypes } : {})
	};
}

/** Una fila corta de un objeto (búsquedas y opciones). @param {StoredObject} o */
function brief(o) {
	return {
		tipo: o.type,
		slug: o.slug,
		titulo: o.title,
		visibilidad: o.visibility,
		...(o.type === 'evento' && typeof o.data?.start === 'string' ? { inicio: o.data.start } : {}),
		enlaces: linksOf(o)
	};
}

/** Los eventos que se pueden mostrar (sin los de prueba fuera de dev). */
async function visibleEvents() {
	return (await listEvents()).filter((e) => dev || !isTestEventSlug(e.slug));
}

/**
 * Un evento por slug o nombre: `{ event }` o `{ options }` si hay varios (o ninguno).
 * @param {string} query
 */
export async function resolveEvent(query) {
	const events = await visibleEvents();
	const bySlug = events.find((e) => e.slug === query);
	if (bySlug) return { event: bySlug };
	const f = foldText(query);
	const exact = events.filter((e) => foldText(e.title) === f);
	if (exact.length === 1) return { event: exact[0] };
	const words = f.split(/\s+/).filter(Boolean);
	const found = (exact.length ? exact : events).filter((e) => {
		const hay = foldText(`${e.title} ${e.slug}`);
		return words.every((w) => hay.includes(w));
	});
	if (found.length === 1) return { event: found[0] };
	return {
		options: found.slice(0, 10).map((e) => ({ slug: e.slug, titulo: e.title, inicio: e.start }))
	};
}

/**
 * Un objeto por slug o nombre (y tipo, si se sabe): `{ object }` u `{ options }`.
 * @param {ToolContext} ctx
 * @param {string} query
 * @param {string | null} type
 */
async function resolveObject(ctx, query, type) {
	const viewer = viewerOf(ctx);
	const types = type ? [type] : OBJECT_TYPES;
	const bySlug = (
		await Promise.all(types.map((t) => getObject(ctx.db, { type: t, slug: query }, viewer)))
	).filter(/** @returns {o is StoredObject} */ (o) => o !== null);
	if (bySlug.length === 1) return { object: bySlug[0] };
	if (bySlug.length > 1) return { options: bySlug.map(brief) };
	const found = (await searchObjects(ctx.db, query, viewer, { limit: 20 })).filter((o) =>
		types.includes(o.type)
	);
	const f = foldText(query);
	const exact = found.filter((o) => foldText(o.title) === f);
	if (exact.length === 1) return { object: exact[0] };
	if (found.length === 1) return { object: found[0] };
	return { options: (exact.length ? exact : found).slice(0, 10).map(brief) };
}

/** @type {Record<string, { definition: Record<string, unknown>, run: (ctx: ToolContext, args: Record<string, unknown>) => Promise<ToolOutput> }>} */
export const TOOLS = {
	buscar: {
		definition: {
			name: 'buscar',
			title: 'Buscar en el sitio',
			description:
				'Busca eventos, material, perfiles (amigues), lugares y etiquetas de KinkyVibe por texto ' +
				'(sin mayúsculas ni tildes; cada palabra como comienzo). Incluye lo oculto, que ven les ' +
				'admins. Devuelve tipo, slug, título y enlaces; para ver todo, usá `leer` con el slug. ' +
				'Con `tipo: imagen` o `tipo: archivo` (documentos y video), busca en la biblioteca por ' +
				'nombre (sin texto, lo más nuevo): cada resultado con su id, url, miniatura, peso y dónde se usa. ' +
				'Con `tipo: pregunta_general`, las preguntas generales (Eventos › Roles y preguntas) cuyo texto ' +
				'coincide: id, pregunta, tipo, `en_eventos_nuevos` («Usar en los eventos nuevos») y cuántos ' +
				'eventos la usan; sin tipo, también salen.',
			inputSchema: {
				type: 'object',
				properties: {
					texto: {
						type: 'string',
						description: 'Lo que se busca, p. ej. «shibari» o «fiesta latex».'
					},
					tipo: {
						type: 'string',
						enum: [...OBJECT_TYPES, ...LIBRARY_TYPES, GENERAL_TYPE],
						description:
							'Solo este tipo (`imagen` y `archivo`: la biblioteca; `pregunta_general`: las preguntas generales).'
					},
					limite: { type: 'integer', minimum: 1, maximum: 50, default: 20 }
				},
				required: ['texto'],
				additionalProperties: false
			}
		},
		async run(ctx, args) {
			if (isLibraryType(args.tipo)) {
				const library = await import('./biblioteca.js');
				return library.searchLibraryForClaude(ctx, {
					texto: cleanText(args.texto, 100),
					tipo: args.tipo,
					limite: intIn(args.limite, 1, 50, 20)
				});
			}
			const texto = cleanText(args.texto, 100);
			if (args.tipo === GENERAL_TYPE) {
				if (!texto) throw new ToolInputError('Falta `texto`.');
				const items = (await (await generalModule()).searchGeneralForClaude(ctx, texto)).slice(
					0,
					intIn(args.limite, 1, 50, 20)
				);
				return {
					result: { resultados: items, total: items.length },
					log: {
						summary: `Claude: buscó «${texto}» (preguntas generales): ${items.length} resultados`,
						detail: { texto, tipo: GENERAL_TYPE }
					}
				};
			}
			const forms = await formsModule();
			const tipo = args.tipo === forms.FORM_TYPE ? forms.FORM_TYPE : objectType(args.tipo);
			if (!texto) throw new ToolInputError('Falta `texto`.');
			if (tipo === false) throw new ToolInputError(typeError());
			const limite = intIn(args.limite, 1, 50, 20);
			const found =
				tipo === forms.FORM_TYPE
					? []
					: await searchObjects(ctx.db, texto, viewerOf(ctx), {
							type: tipo ?? undefined,
							limit: tipo ? limite : 100
						});
			// Los formularios: sin respuestas, solo cuántas tiene cada uno.
			const formRows =
				tipo === null || tipo === forms.FORM_TYPE
					? (await forms.searchForms(ctx, texto)).map(forms.formBrief)
					: [];
			// Las preguntas generales, en una fila corta (todo, con `tipo: pregunta_general`).
			const generalRows =
				tipo === null
					? (await (await generalModule()).searchGeneralForClaude(ctx, texto)).map((g) => ({
							tipo: GENERAL_TYPE,
							id: g.id,
							titulo: g.pregunta,
							en_eventos_nuevos: g.en_eventos_nuevos,
							enlaces: g.enlaces
						}))
					: [];
			const items = [
				...found.filter((o) => OBJECT_TYPES.includes(o.type)).map(brief),
				...formRows,
				...generalRows
			].slice(0, limite);
			return {
				result: { resultados: items, total: items.length },
				log: {
					summary: `Claude: buscó «${texto}»${tipo ? ` (${tipo})` : ''}: ${items.length} resultados`,
					detail: { texto, tipo }
				}
			};
		}
	},

	leer: {
		definition: {
			name: 'leer',
			title: 'Leer un objeto',
			description:
				'Lee un evento, material, perfil, lugar o etiqueta por su slug o su nombre: todos sus ' +
				'campos (los públicos y los que ve el panel), quién y cuándo lo editó, sus relaciones y ' +
				'sus enlaces; de un evento, también las preguntas que se hacen al comprar ' +
				'(`preguntas_de_compra`, con su `id` y `general: true` las generales, con `en_eventos_nuevos`; nunca las respuestas). Si el nombre coincide con varios, devuelve las opciones para elegir por slug. ' +
				'Con `tipo: pregunta_general`, una pregunta general (por su id o su texto): todo lo que la define, ' +
				'`en_eventos_nuevos` («Usar en los eventos nuevos») y cuántos eventos la usan. ' +
				'Con `tipo: imagen` o `tipo: archivo`, una cosa de la biblioteca (por id, slug, dirección ' +
				'o nombre): nombre, texto alternativo, peso, medidas, copias chicas, quién la subió y dónde se usa.',
			inputSchema: {
				type: 'object',
				properties: {
					nombre: {
						type: 'string',
						description: 'El slug (p. ej. «2026-11-07-fiesta») o el nombre.'
					},
					tipo: { type: 'string', enum: [...OBJECT_TYPES, ...LIBRARY_TYPES, GENERAL_TYPE] }
				},
				required: ['nombre'],
				additionalProperties: false
			}
		},
		async run(ctx, args) {
			if (isLibraryType(args.tipo)) {
				const nombre = cleanText(args.nombre, 200);
				if (!nombre) throw new ToolInputError('Falta `nombre`.');
				const library = await import('./biblioteca.js');
				return library.readLibraryForClaude(ctx, nombre, args.tipo);
			}
			const nombre = cleanText(args.nombre, 200);
			if (args.tipo === GENERAL_TYPE) {
				if (!nombre) throw new ToolInputError('Falta `nombre`.');
				return (await generalModule()).readGeneralForClaude(ctx, nombre);
			}
			const forms = await formsModule();
			const tipo = args.tipo === forms.FORM_TYPE ? forms.FORM_TYPE : objectType(args.tipo);
			if (!nombre) throw new ToolInputError('Falta `nombre`.');
			if (tipo === false) throw new ToolInputError(typeError());
			if (tipo === forms.FORM_TYPE) {
				// La definición y cuántas respuestas tiene; las respuestas, con `respuestas`.
				const f = await forms.findForm(ctx, nombre);
				return {
					result: await forms.formForClaude(ctx, f),
					log: {
						summary: `Claude: leyó el formulario «${f.title}»`,
						targetType: 'form',
						targetId: String(f.id)
					}
				};
			}
			const r = await resolveObject(ctx, nombre, tipo);
			if (!r.object) {
				return {
					result: {
						encontrado: false,
						mensaje: r.options?.length
							? 'Hay varios que coinciden: volvé a pedir con el slug (y el tipo).'
							: 'No encontré nada con ese nombre.',
						opciones: r.options ?? []
					},
					log: {
						summary: `Claude: buscó para leer «${nombre}» (sin uno solo)`,
						detail: { nombre, tipo }
					}
				};
			}
			const o = r.object;
			const [edges, [last], questions] = await Promise.all([
				getEdges(ctx.db, o.id, viewerOf(ctx)).catch(() => []),
				listRevisions(ctx.db, o.id, { limit: 1 }).catch(() => []),
				// Las preguntas del formulario de compra (Preguntas de inscripción); no viven en el
				// objeto. Nunca las respuestas.
				o.type === 'evento' ? fieldsForEvent(ctx.db, o.slug).catch(() => []) : []
			]);
			return {
				result: {
					encontrado: true,
					tipo: o.type,
					slug: o.slug,
					titulo: o.title,
					visibilidad: o.visibility,
					version: o.version,
					creado: { cuando: new Date(o.created_at).toISOString(), por: o.created_by },
					editado: {
						cuando: new Date(o.updated_at).toISOString(),
						por: o.updated_by,
						// Un cambio del conector: «Claude, confirmado por …» (el historial).
						...(last?.source === 'claude' && last.version === o.version
							? { como: revisionAuthorLabel(last) }
							: {})
					},
					datos: o.data,
					...(o.type === 'evento' ? { preguntas_de_compra: questions.map(questionForClaude) } : {}),
					relaciones: edges.map((e) => ({
						tipo_de_relacion: e.kind,
						tipo: e.object.type,
						slug: e.object.slug,
						titulo: e.object.title
					})),
					enlaces: linksOf(o)
				},
				log: {
					summary: `Claude: leyó ${o.type} «${o.title}»`,
					targetType: o.type === 'evento' ? 'event' : o.type === 'perfil' ? 'profile' : o.type,
					targetId: o.slug
				}
			};
		}
	},

	ventas: {
		definition: {
			name: 'ventas',
			title: 'Ventas de un evento',
			description:
				'Resumen de la venta de entradas de un evento (vendidas, reservadas, cupo, recaudado, ' +
				'neto, Fondo, ganancia si Gastos y reparto está prendido, por tipo de entrada) y la ' +
				'lista de sus órdenes (referencia, nombre, mail, ' +
				'tipo, cantidad, total, medio de pago, estado, fecha, cuántes ingresaron y lo demás que ' +
				'muestra la pestaña Órdenes del panel: últimos 3 del DNI, pago de Mercado Pago, entradas, ' +
				'respuestas, nota). Una compra donada al Fondo dice `donada_al_fondo` (cuándo, quién y ' +
				'cuánto fue al Fondo) y sus aportes ya están en `aportes_al_fondo`. Cada transferencia que espera el pago (o vencida) trae además ' +
				'`a_transferir` (el monto exacto que se le pidió, con Fondo, recargos y extras) y `vence` / ' +
				'`vence_texto` (hasta cuándo se guarda el lugar), para encontrar la orden de un comprobante. ' +
				'El evento va por slug o nombre.',
			inputSchema: {
				type: 'object',
				properties: {
					evento: { type: 'string', description: 'El slug o el nombre del evento.' },
					estado: {
						type: 'string',
						enum: Object.keys(STATUS_FILTER),
						default: 'todas',
						description: 'Qué órdenes listar.'
					},
					limite: { type: 'integer', minimum: 0, maximum: 500, default: 100 }
				},
				required: ['evento'],
				additionalProperties: false
			}
		},
		async run(ctx, args) {
			const query = cleanText(args.evento, 200);
			if (!query) throw new ToolInputError('Falta `evento`.');
			const estado = typeof args.estado === 'string' ? args.estado : 'todas';
			if (!Object.hasOwn(STATUS_FILTER, estado))
				throw new ToolInputError(`\`estado\` es uno de: ${Object.keys(STATUS_FILTER).join(', ')}.`);
			const limite = intIn(args.limite, 0, 500, 100);
			const r = await resolveEvent(query);
			if (!r.event) {
				return {
					result: {
						encontrado: false,
						mensaje: r.options?.length
							? 'Hay varios eventos que coinciden: volvé a pedir con el slug.'
							: 'No encontré ningún evento con ese nombre.',
						opciones: r.options ?? []
					},
					log: {
						summary: `Claude: buscó las ventas de «${query}» (sin un evento)`,
						detail: { query }
					}
				};
			}
			const { slug, title } = r.event;
			const fondo = await resolveFondoPercent({ db: ctx.db, fetch: ctx.fetch, staleOk: true });
			const config = await getEventTickets(slug, { fondoPercent: fondo.percent });
			const log = {
				summary: `Claude: miró las ventas de «${title}»`,
				targetType: 'event',
				targetId: slug
			};
			if (!config) {
				return {
					result: {
						encontrado: true,
						slug,
						titulo: title,
						vende_entradas: false,
						mensaje: 'Este evento no vende entradas (o no está publicado).'
					},
					log
				};
			}
			const [counts, { rows }, profit] = await Promise.all([
				getCounts(ctx.db, slug, ctx.now),
				eventOrderRows(ctx.db, slug, config, ctx.now),
				ventasProfit(ctx.db, slug)
			]);
			const s = summarizeEvent({ slug, config }, counts, { now: ctx.now, profit });
			const wanted = STATUS_FILTER[estado];
			const filtered = rows.filter((o) => !wanted || wanted(o));
			/** @type {Record<string, number>} */
			const byStatus = {};
			for (const o of rows) {
				const k = statusLabel(o);
				byStatus[k] = (byStatus[k] ?? 0) + 1;
			}
			const donated = rows.filter((o) => o.donatedAt);
			return {
				result: {
					encontrado: true,
					slug,
					titulo: s.title,
					inicio: s.start,
					vende_entradas: true,
					resumen: {
						vendidas: s.sold,
						reservadas: s.held,
						cupo: s.capacity,
						recaudado: s.revenue,
						neto_sin_comision_mp: s.net,
						fondo_usado: s.fondoUsed,
						// Con lo donado al Fondo (decisión 0071), como en el panel.
						aportes_al_fondo: s.contribution,
						...(donated.length
							? {
									donadas_al_fondo: {
										ordenes: donated.length,
										monto: donated.reduce((n, o) => n + (o.donatedAmount ?? 0), 0)
									}
								}
							: {}),
						recargos: s.surcharge,
						// Gastos y reparto: la del cierre o la estimada (lo que entró − gastos cargados).
						ganancia: profit && {
							monto: profit.amount,
							es: profit.closed ? 'la de la cuenta cerrada' : 'estimada (cuenta sin cerrar)',
							sin_gastos_cargados: !profit.closed && profit.noExpenses,
							con_regla_del_lugar: !profit.closed && profit.venueDefault
						},
						meta: s.progress,
						por_tipo: s.types.map((t) => ({
							tipo: t.name,
							precio: t.price,
							gorra: t.gorra,
							cupo: t.capacity,
							vendidas: t.sold,
							reservadas: t.held,
							recaudado: t.revenue,
							pasado_de_cupo: t.over
						})),
						ordenes_por_estado: byStatus
					},
					ordenes: filtered.slice(0, limite).map(orderForClaude),
					ordenes_listadas: Math.min(limite, filtered.length),
					ordenes_en_total: filtered.length,
					panel: eventHref(slug, 'ordenes')
				},
				log: { ...log, detail: { estado } }
			};
		}
	},

	eventos_proximos: {
		definition: {
			name: 'eventos_proximos',
			title: 'Próximos eventos',
			description:
				'Los próximos eventos (desde hoy), del más cercano al más lejano: slug, título, fecha, ' +
				'lugar, si está oculto, sin publicar o es borrador, y si vende entradas, cuántas vendió ' +
				'y su cupo.',
			inputSchema: {
				type: 'object',
				properties: {
					dias: { type: 'integer', minimum: 1, maximum: 365, default: 60 },
					limite: { type: 'integer', minimum: 1, maximum: 100, default: 30 }
				},
				additionalProperties: false
			}
		},
		async run(ctx, args) {
			const dias = intIn(args.dias, 1, 365, 60);
			const limite = intIn(args.limite, 1, 100, 30);
			const from = ctx.now - 12 * 60 * 60 * 1000;
			const to = ctx.now + dias * 24 * 60 * 60 * 1000;
			const upcoming = (await visibleEvents())
				.filter((e) => {
					const t = Date.parse(e.start);
					return Number.isFinite(t) && t >= from && t <= to;
				})
				.sort((a, b) => a.start.localeCompare(b.start))
				.slice(0, limite);
			const [ticketed, counts] = await Promise.all([
				listTicketedEvents(),
				getAllCounts(ctx.db, ctx.now)
			]);
			const configs = new Map(ticketed.map((t) => [t.slug, t.config]));
			const items = upcoming.map((e) => {
				const config = configs.get(e.slug);
				const s = config
					? summarizeEvent({ slug: e.slug, config }, counts.get(e.slug), { now: ctx.now })
					: null;
				return {
					slug: e.slug,
					titulo: e.title,
					inicio: e.start,
					fin: e.end || undefined,
					lugar: e.location || undefined,
					oculto: e.unlisted || undefined,
					sin_publicar: e.unpublished || undefined,
					// Borrador = todavía no se ve en la agenda: con la marca y oculto. Uno que se hizo
					// visible sin «Confirmar» conserva la marca, pero ya está publicado.
					borrador: (e.draft && e.unlisted) || undefined,
					vende_entradas: Boolean(s),
					...(s ? { vendidas: s.sold, reservadas: s.held, cupo: s.capacity } : {}),
					panel: eventHref(e.slug)
				};
			});
			return {
				result: { eventos: items, total: items.length, hasta_dias: dias },
				log: { summary: `Claude: miró los próximos eventos (${dias} días): ${items.length}` }
			};
		}
	}
};

/** La lista para `tools/list` de las de lectura, todas marcadas como de solo lectura. */
export function toolList() {
	return Object.values(TOOLS).map((t) => ({
		...t.definition,
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false
		}
	}));
}

/**
 * La ganancia de un evento para `ventas` (Gastos y reparto; $lib/admin/ganancia.js), o `null`
 * sin ventas ni cierre, o si no se puede leer.
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} slug
 */
async function ventasProfit(db, slug) {
	try {
		return (await runQuery(db, profitsQuery([slug]))).get(slug) ?? null;
	} catch {
		return null;
	}
}
