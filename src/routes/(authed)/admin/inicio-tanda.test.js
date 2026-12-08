/**
 * Panel → Inicio (/admin) en tanda: el load de la página y los contadores del menú (layout) dan
 * EXACTAMENTE lo mismo que antes, ahora con dos idas a la base en la página y dos en el layout (eran
 * 33 consultas sueltas por visita). Para comparar, abajo está el load de antes, tal cual (con las
 * funciones de inicio.js de siempre, que siguen existiendo y tienen sus propios tests).
 *
 * Lo único que cambió a propósito (decisión 0030, gorrite): «Para revisar» suma una fila nueva
 * (lo que Etiquetas tiene para revisar; la del importador de contenido se fue con él, decisión
 * 0032), que el load de antes no tenía (`NEW_ROWS`), y ya no lista los PRs de contenido de GitHub (el contenido vive solo
 * en la base; el load de antes tampoco los traía en estas pruebas, así que se sacaron de él sin
 * cambiar lo que da), y el contador `review` del menú es ahora la cantidad de filas de la
 * tarjeta (antes sumaba solo transferencias, órdenes, perfiles y eventos «Online» con lugar). Por
 * eso se compara todo lo demás con lo de antes y `review` con las filas de la tarjeta.
 * D1 de miniflare, datos inventados (example.com); los eventos, de mentira.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { getDB, logDBError } from '$lib/server/db';
import { ADMINS, requireAdmin } from '$lib/server/auth';
import { insertOrder, insertTicket } from '$lib/server/admin/testRows.js';
import { logAdminAction } from '$lib/server/admin/audit.js';
import { logAccountCreated } from '$lib/server/admin/accountEvents.js';
import { createProfile } from '$lib/server/cuentas/perfiles.js';
import { makeEvent, makeProfile } from '$lib/server/amigues/testing.js';
import { setEventVenue } from '$lib/server/amigues/venues.js';
import { saveObject } from '$lib/server/objects/save.js';
import { upsertVerifiedAccount } from '$lib/server/cuentas/accounts.js';
import { recordIntegrityRun } from '$lib/server/objects/integrity.js';
import { applyTipPayment, createTip, tipReference } from '$lib/server/propinas/index.js';
import { streamLinkHash } from '$lib/server/tickets/stream.js';
import { panelCounts } from '$lib/server/admin/panelCounts.js';
import {
	AGENDA_DAYS,
	agendaItems,
	arDay,
	arDayStart,
	checkinTotals,
	eventSalesTrend,
	expiringTransfers,
	failedReminders,
	groupReviewItems,
	integrityReviewRow,
	integrityRun,
	monthMoney,
	onlineMismatchCount,
	onlineMismatchItem,
	pendingTransfers,
	profileReviewItems,
	claimReviewItems,
	recentActivity,
	reviewItems,
	reviewOrders,
	salesFocus,
	salesSummary,
	sinceLastVisit,
	streamLinkSlugs,
	stuckSends,
	ticketTotals,
	unsentEmails,
	upcomingEvents,
	whenLabel
} from '$lib/server/admin/inicio.js';
import { touchLastSeen } from '$lib/server/admin/lastSeen.js';
import { countProfilesToReview, profilesToReview } from '$lib/server/admin/cuentas.js';
import { countPendingClaims, listClaims } from '$lib/server/amigues/claims.js';
import { sitePosts } from '$lib/server/contenido/posts.js';
import { listEvents } from '$lib/server/eventos/index.js';
import { isTestEventSlug, listTicketedEvents } from '$lib/server/tickets/events.js';
import { resolveFondoMonth } from '$lib/server/tickets/fondoMonth.js';
import { parseReminders } from '$lib/server/tickets/reminders.js';
import { getSalesSettings, saveSalesSettings } from '$lib/server/tickets/settings.js';
import {
	editEventHref,
	eventLink,
	orderHref,
	streamHref,
	transfersHref
} from '$lib/admin/links.js';
import { navItem, navLink } from '$lib/admin/nav.js';
import { load } from './+page.server.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const fake = vi.hoisted(() => ({
	/** @type {any[]} */ events: [],
	/** @type {{ slug: string, config: any }[]} */ ticketed: [],
	/** Las fichas .md no listadas (el contador «No listadas»). @type {any[]} */ unlisted: []
}));
vi.mock('$env/dynamic/private', () => ({ env: {} }));
vi.mock('$lib/server/eventos/index.js', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	listEvents: async () => structuredClone(fake.events)
}));
vi.mock('$lib/server/tickets/events.js', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	listTicketedEvents: async () => structuredClone(fake.ticketed),
	isTestEventSlug: (/** @type {string} */ slug) => slug.startsWith('prueba-')
}));
vi.mock('$lib/utils', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	fetchMarkdownPosts: async (/** @type {boolean} */ wiki, /** @type {boolean} */ unlisted) =>
		wiki || !unlisted ? [] : structuredClone(fake.unlisted)
}));

/** @param {string} local ej. '2026-09-30T12:00' (hora de Argentina) */
const ar = (local) => new Date(`${local}:00-03:00`).getTime();
const NOW = ar('2026-09-30T12:00');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const admin = { id: ADMINS[0].id, login: ADMINS[0].login };
const otherAdmin = { id: ADMINS[1].id, login: ADMINS[1].login };
const STREAM_LINK = 'https://example.com/sala-inventada';

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});
beforeEach(async () => {
	await resetDB(t.db);
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
	fake.events = [];
	fake.ticketed = [];
	fake.unlisted = [];
});
afterEach(() => {
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------------
// El load de antes, tal cual estaba (33 consultas sueltas), para comparar.
// ---------------------------------------------------------------------------------------------

/** @param {any} event */
async function oldLoad({ locals, url, platform, fetch, setHeaders }) {
	// Los loads corren en paralelo con el del layout: se controla acá también.
	const user = requireAdmin(locals, url);
	setHeaders({ 'cache-control': 'private, no-store' });
	const db = getDB(platform);
	const now = Date.now();

	const agendaUntil = arDayStart(now) + AGENDA_DAYS * 24 * 60 * 60 * 1000;
	// Lo que no depende de la lista de eventos sale ya, a la par de leerla (una vuelta a la base
	// menos antes de poder mostrar la página).
	const independent = Promise.all([
		pendingTransfers(db, now),
		reviewOrders(db),
		unsentEmails(db, now),
		monthMoney(db, now),
		resolveFondoMonth({ db, fetch, now }),
		touchLastSeen(db, user.id, now),
		db ? getSalesSettings(db).catch(() => null) : Promise.resolve(null),
		expiringTransfers(db, now, agendaUntil),
		// Lo que encontró el chequeo nocturno de integridad de los objetos (null si nada).
		integrityRun(db),
		// Perfiles creados por cuentas que ninguna admin revisó todavía (Perfiles).
		profilesToReview(db),
		// Pedidos "Es mi perfil" pendientes (docs/amigues.md). [] sin la migración 0017.
		db ? listClaims(db).catch(() => []) : Promise.resolve([]),
		// Eventos con la etiqueta «Online» y además un lugar (sumado con la fila de «Para revisar»).
		onlineMismatchCount(db, now)
	]);
	// Sin que quede un rechazo sin atender si la lista de eventos falla antes de esperarlo.
	independent.catch(() => {});

	const [events, ticketedList] = await Promise.all([listEvents(), listTicketedEvents()]);
	const ticketed = new Map(ticketedList.map((t) => [t.slug, t.config]));
	const titles = new Map(events.map((e) => [e.slug, e.title]));
	// Los eventos de prueba del repo solo existen en `vite dev`.
	/** @param {string} slug */
	const skip = (slug) => !dev && isTestEventSlug(slug);
	const today = arDay(now);
	const soonSlugs = events
		.filter((e) => !e.unpublished && e.start && arDay(e.start) >= today && !skip(e.slug))
		.map((e) => e.slug);
	const soonTicketed = soonSlugs.filter((s) => ticketed.has(s));

	const reminderEvents = soonTicketed.flatMap((slug) => {
		const c = ticketed.get(slug);
		const start = c?.start ? Date.parse(c.start) : NaN;
		return c && Number.isFinite(start)
			? [{ slug, start, reminders: c.reminders, cancelled: c.status === 'cancelado' }]
			: [];
	});

	const [
		[totals, checkins, streamLinks, stuck],
		[
			transfers,
			review,
			unsent,
			money,
			fondo,
			seen,
			settings,
			expiring,
			integrity,
			newProfiles,
			claims,
			onlineMismatch
		]
	] = await Promise.all([
		Promise.all([
			ticketTotals(db, soonTicketed, now),
			checkinTotals(
				db,
				soonTicketed.filter((s) => arDay(ticketed.get(s)?.start ?? '') === today)
			),
			streamLinkSlugs(db, soonTicketed),
			stuckSends(db, soonTicketed)
		]),
		independent
	]);
	// Solo necesitan los títulos y la última visita: a la par de los recordatorios.
	const activityP = recentActivity(db, { limit: 10, titles });
	const sinceP = seen ? sinceLastVisit(db, { since: seen.since, login: user.login, titles }) : null;
	activityP.catch(() => {});
	sinceP?.catch(() => {});
	const reminderList = settings ? parseReminders(settings.reminders) : [];
	const reminders = settings
		? await failedReminders(db, { events: reminderEvents, reminders: reminderList, now })
		: new Map();

	const upcoming = upcomingEvents({
		events,
		ticketed,
		totals,
		checkins,
		transfers,
		review,
		streamLinks,
		reminders,
		stuck,
		now,
		skip
	});
	const todoItems = reviewItems({
		upcoming,
		transfers,
		unsent,
		review,
		titles,
		links: { transfers: transfersHref, order: orderHref, stream: streamHref, edit: editEventHref },
		formatWhen: (ms) => whenLabel(ms, now)
	});
	// Lo repetitivo (sin imagen, borradores, perfiles nuevos) va en una fila por tipo con la cuenta.
	const onlineItem = onlineMismatchItem(onlineMismatch);
	const todo = groupReviewItems(
		[
			...todoItems,
			...(onlineItem ? [onlineItem] : []),
			...profileReviewItems(newProfiles, { formatWhen: (ms) => whenLabel(ms, now) }),
			...claimReviewItems(claims, { formatWhen: (ms) => whenLabel(ms, now) })
		],
		{ links: { noImage: '/admin/eventos?filtro=sin-imagen' } }
	);
	// El chequeo nocturno de los datos, en una sola fila que se despliega (solo si encontró algo).
	const integrityRow = integrityReviewRow(integrity, { formatWhen: (ms) => whenLabel(ms, now) });
	if (integrityRow) todo.push(integrityRow);

	// Los recordatorios se configuran en Mensajes → Configuración.
	const remindersItem = navItem('ajustes-mails');
	const agenda = agendaItems({
		events,
		ticketed,
		transfers: expiring,
		reminders: reminderList,
		now,
		skip,
		links: {
			event: eventLink,
			orders: (slug) => orderHref(slug),
			transfers: transfersHref,
			reminders: (remindersItem && navLink(remindersItem)) || '/admin/mensajes/configuracion'
		}
	});
	const focus = salesFocus(upcoming);

	const [activity, since, trend] = await Promise.all([
		activityP,
		sinceP,
		focus ? eventSalesTrend(db, focus.event.slug, now) : null
	]);
	const sales = focus
		? salesSummary({ focus, config: ticketed.get(focus.event.slug), totals, trend, now })
		: null;

	return {
		agenda,
		sales,
		now,
		dbAvailable: Boolean(db),
		upcoming,
		todayEvents: upcoming.filter((e) => e.today),
		todo,
		money,
		fondo,
		activity,
		since: since ? { ...since, first: seen?.first ?? false } : null
	};
}
const dev = true;

/**
 * Los contadores del menú de antes (+layout.server.js), tal cual.
 * @param {App.Platform | undefined} platform
 */
async function oldPanelCounts(platform) {
	/** @type {Record<string, number>} */
	const counts = {};
	const db = getDB(platform);
	const tasks = [
		(async () => {
			if (!db) return;
			try {
				// Transferencias esperando comprobante y todavía vigentes.
				const row = await db
					.prepare(
						"SELECT COUNT(*) AS n FROM orders WHERE status = 'awaiting_transfer' AND expires_at > ?"
					)
					.bind(Date.now())
					.first();
				counts.transfers = Number(row?.n ?? 0);
			} catch (error) {
				logDBError('contador de transferencias del panel', error);
			}
		})(),
		(async () => {
			if (!db) return;
			try {
				// Órdenes marcadas "para revisar" (pago tarde que pasó el cupo, posible cobro doble).
				const row = await db
					.prepare('SELECT COUNT(*) AS n FROM orders WHERE needs_review IS NOT NULL')
					.first();
				counts.reviewOrders = Number(row?.n ?? 0);
			} catch (error) {
				logDBError('contador de órdenes para revisar del panel', error);
			}
		})(),
		(async () => {
			const [review, claims] = await Promise.all([
				countProfilesToReview(db),
				countPendingClaims(db)
			]);
			counts.profilesToReview = review + claims;
		})(),
		(async () => {
			try {
				// Publicaciones no listadas (borradores). Cacheado por instancia fuera de dev.
				counts.unlisted = (await sitePosts(platform, false, true)).length;
			} catch (error) {
				console.error('[admin] contador de no listadas:', error);
			}
		})(),
		(async () => {
			// Eventos con la etiqueta «Online» y además un lugar (sumado con la fila de «Para revisar»).
			const n = await onlineMismatchCount(db, Date.now());
			if (n !== null) counts.onlineMismatch = n;
		})()
	];
	await Promise.all(tasks);
	counts.review =
		(counts.transfers ?? 0) +
		(counts.reviewOrders ?? 0) +
		(counts.profilesToReview ?? 0) +
		(counts.onlineMismatch ?? 0);
	return counts;
}

// ---------------------------------------------------------------------------------------------
// Datos inventados
// ---------------------------------------------------------------------------------------------

/**
 * @param {string} slug
 * @param {string} title
 * @param {string} start
 * @param {Record<string, any>} [o]
 */
const event = (slug, title, start, o = {}) => ({
	slug,
	title,
	start,
	end: '',
	status: 'abierto',
	location: 'Lugar Inventado',
	unlisted: false,
	unpublished: false,
	thumb: 'imagen.jpg',
	...o
});

/** @param {Record<string, any>} o */
const tickets = (o) => ({
	types: [{ id: 'general', name: 'General', capacity: 30, closesAt: null }],
	fondoEnabled: false,
	opensAt: null,
	closesAt: null,
	online: false,
	reminders: true,
	status: 'abierto',
	...o
});

/** La base con un poco de todo lo que muestra el Inicio. */
async function seed() {
	const fiestaStart = '2026-09-30T22:00-03:00';
	const tallerStart = '2026-09-30T19:00-03:00';
	const viernesStart = '2026-10-02T21:00-03:00';
	fake.events = [
		event('fiesta-hoy', 'Fiesta Inventada', fiestaStart),
		event('taller-hoy', 'Taller Inventado', tallerStart, { thumb: undefined }),
		event('viernes', 'Charla Online Inventada', viernesStart),
		event('borrador', 'Borrador Inventado', '2026-10-03T20:00-03:00', { unlisted: true }),
		event('cancelado', 'Cancelado Inventado', '2026-10-04T20:00-03:00'),
		event('sin-entradas', 'Sin Entradas', '2026-10-05T20:00-03:00', { thumb: undefined }),
		event('lejos', 'Lejos Inventado', '2026-11-20T20:00-03:00'),
		event('ayer', 'Ayer Inventado', '2026-09-29T21:00-03:00'),
		event('oculto', 'Oculto Inventado', '2026-10-01T21:00-03:00', { unpublished: true }),
		event('prueba-x', 'Prueba', '2026-10-01T21:00-03:00')
	];
	fake.ticketed = [
		{
			slug: 'fiesta-hoy',
			config: tickets({
				start: fiestaStart,
				online: true,
				types: [
					{ id: 'general', name: 'General', capacity: 3, closesAt: null },
					{ id: 'anticipada', name: 'Anticipada', capacity: null, closesAt: NOW - HOUR }
				]
			})
		},
		{ slug: 'taller-hoy', config: tickets({ start: tallerStart }) },
		{
			slug: 'viernes',
			config: tickets({
				start: viernesStart,
				online: true,
				fondoEnabled: true,
				opensAt: NOW - 3 * DAY,
				closesAt: ar('2026-10-02T18:00')
			})
		},
		{ slug: 'borrador', config: tickets({ start: '2026-10-03T20:00-03:00' }) },
		{
			slug: 'cancelado',
			config: tickets({ start: '2026-10-04T20:00-03:00', status: 'cancelado' })
		},
		{ slug: 'lejos', config: tickets({ start: '2026-11-20T20:00-03:00', opensAt: NOW + DAY }) },
		{ slug: 'ayer', config: tickets({ start: '2026-09-29T21:00-03:00' }) }
	];

	// Ventas: la fiesta de hoy se pasó del cupo y tiene ingresos en la puerta.
	const fiestaOrders = [];
	for (let i = 0; i < 4; i++) {
		fiestaOrders.push(
			await insertOrder(t.db, {
				slug: 'fiesta-hoy',
				quantity: 1,
				name: `Persona Inventada ${i}`,
				created: NOW - (5 - i) * DAY,
				updated: NOW - (5 - i) * DAY,
				contribution: i === 0 ? 1500 : 0
			})
		);
	}
	await insertOrder(t.db, {
		slug: 'fiesta-hoy',
		type: 'anticipada',
		quantity: 2,
		created: NOW - 2 * HOUR,
		emailSentAt: null
	});
	for (const [i, id] of fiestaOrders.entries()) {
		await insertTicket(t.db, {
			orderId: id,
			slug: 'fiesta-hoy',
			checkedInAt: i < 3 ? NOW - (40 - i * 15) * 60 * 1000 : null
		});
	}
	// El taller vendió menos (el bloque de ventas elige la fiesta).
	await insertOrder(t.db, { slug: 'taller-hoy', created: NOW - DAY, pronouns: 'elle' });
	// Viernes: transferencias (una por vencer hoy, otra en dos días, una vencida), una orden para
	// revisar, un mail que no salió y una reservada con Mercado Pago.
	const transfer = { slug: 'viernes', status: 'awaiting_transfer', method: 'transferencia' };
	await insertOrder(t.db, { ...transfer, created: NOW - HOUR, expires: NOW + 5 * HOUR });
	await insertOrder(t.db, { ...transfer, created: NOW - 3 * HOUR, expires: NOW + 2 * DAY });
	await insertOrder(t.db, { ...transfer, created: NOW - 3 * DAY, expires: NOW - DAY });
	await insertOrder(t.db, {
		slug: 'viernes',
		created: NOW - 4 * DAY,
		needsReview: 'late_payment'
	});
	const unsentId = await insertOrder(t.db, {
		slug: 'viernes',
		created: NOW - 6 * HOUR,
		emailSentAt: null,
		fondoAmount: 500
	});
	await insertOrder(t.db, {
		slug: 'viernes',
		status: 'pending',
		created: NOW - 60_000,
		expires: NOW + 10 * 60_000
	});
	await insertOrder(t.db, { slug: 'ayer', status: 'refunded', created: NOW - 2 * DAY });
	// Link de la transmisión del viernes: a una orden no le llegó (con el link de ahora) y a otra no
	// le llegó uno viejo (no cuenta).
	await t.db
		.prepare(
			"INSERT INTO event_ticket_settings (event_slug, stream_link, updated_by) VALUES ('viernes', ?1, 'x')"
		)
		.bind(STREAM_LINK)
		.run();
	const sends = [
		[unsentId, await streamLinkHash(STREAM_LINK)],
		[fiestaOrders[0], await streamLinkHash('https://example.com/viejo')]
	];
	for (const [orderId, hash] of sends) {
		await t.db
			.prepare(
				"INSERT INTO stream_link_sends (order_id, link_hash, sent_at, status, attempts) VALUES (?1, ?2, ?3, 'failed', 5)"
			)
			.bind(orderId, hash, NOW - HOUR)
			.run();
	}
	// Recordatorios: uno que se rindió en la fiesta; el de las 9 de hoy no salió para nadie.
	await t.db
		.prepare(
			"INSERT INTO reminder_sends (order_id, reminder_id, sent_at, status, attempts) VALUES (?1, 'h48', ?2, 'failed', 5)"
		)
		.bind(fiestaOrders[1], NOW - 2 * DAY)
		.run();
	await t.db
		.prepare(
			`INSERT INTO ticket_settings (key, value, updated_at, updated_by) VALUES ('reminders', ?1, ?2, 'x')`
		)
		.bind(
			JSON.stringify([
				{ kind: 'hours_before', hours: 48, enabled: true },
				{ kind: 'day_at', days: 0, time: '09:00', enabled: true }
			]),
			NOW - 10 * DAY
		)
		.run();
	// Actividad: acciones de otre admin y mías, una cuenta nueva, una propina al Fondo.
	await logAdminAction(
		t.db,
		{ user: otherAdmin },
		{ action: 'event.edit', targetType: 'event', targetId: 'viernes', summary: 'Editó el viernes' },
		{ now: NOW - HOUR }
	);
	await logAdminAction(
		t.db,
		{ user: admin },
		{ action: 'event.edit', targetType: 'event', targetId: 'lejos', summary: 'Editó lejos' },
		{ now: NOW - 4 * HOUR }
	);
	await logAccountCreated(t.db, '00000000-0000-4000-8000-000000000000', { now: NOW - 5 * HOUR });
	const tip = await createTip(
		t.db,
		{ amount: 3000, message: null, category: 'material', slug: 'guia', destination: 'fondo' },
		{ now: NOW - 7 * HOUR }
	);
	await applyTipPayment(
		t.db,
		{
			id: 1,
			status: 'approved',
			external_reference: tipReference(tip.id),
			transaction_amount: 3000,
			currency_id: 'ARS'
		},
		{ now: NOW - 7 * HOUR }
	);
	// Un perfil nuevo de una cuenta, y otra cuenta que lo pide como suyo.
	const owner = await upsertVerifiedAccount(t.db, 'duene-inventade@example.com');
	await t.db
		.prepare('UPDATE accounts SET can_have_profiles = 1 WHERE id = ?1')
		.bind(owner.id)
		.run();
	const created = await createProfile(t.db, owner.id, { kind: 'persona', title: 'Perfil Nuevo' });
	if (!created.ok) throw new Error(created.message);
	const asker = await upsertVerifiedAccount(t.db, 'pide-inventade@example.com');
	await t.db
		.prepare(
			"INSERT INTO profile_claims (profile_id, account_id, message, status, created_at) VALUES (?1, ?2, 'Soy yo', 'pending', ?3)"
		)
		.bind(created.profile.id, asker.id, NOW - DAY)
		.run();
	// El chequeo nocturno encontró algo.
	await recordIntegrityRun(
		t.db,
		[{ code: 'dangling_edge', message: 'inventado', edgeId: 7 }],
		NOW - 8 * HOUR
	);
	// Última visita: hace dos horas (visita nueva), vista hasta hace tres días.
	await t.db
		.prepare('INSERT INTO admin_last_seen (admin_id, seen_at, last_at) VALUES (?1, ?2, ?3)')
		.bind(admin.id, NOW - 3 * DAY, NOW - 2 * HOUR)
		.run();
	// Un perfil no listado (el contador del menú): «solo base», sale de la base como los eventos
	// (antes era una ficha .md no listada).
	await makeProfile(t.db, { title: 'Perfil No Listado Inventado', data: { unlisted: true } });
	await seedOnlineWithPlace();
}

/**
 * Eventos de la base con la etiqueta «Online» y además un lugar («Para revisar»): cuentan 3 (uno
 * que viene con «Dónde» en texto libre, uno con lugar vinculado y la etiqueta como edge, y uno de
 * hace 10 días); no cuentan el de hace 40 días, el despublicado, el que dice «Zoom» ni el
 * presencial sin la etiqueta.
 */
async function seedOnlineWithPlace() {
	await makeEvent(t.db, 'online-con-nombre', {
		data: {
			start: '2026-10-08T20:00-03:00',
			tags: ['Online'],
			location_name: 'Casa Ficticia | Sala Inventada'
		}
	});
	// La etiqueta como edge `etiqueta` (así quedan casi todas desde la migración 0042).
	const tag = await saveObject(
		t.db,
		{ type: 'etiqueta', title: 'online', slug: 'online', data: { key: 'online' } },
		{ actor: 'admin-de-prueba' }
	);
	const linked = await makeEvent(t.db, 'online-con-lugar-vinculado', {
		data: { start: '2026-09-30T19:00-03:00' }
	});
	await t.db
		.prepare(
			`INSERT INTO edges (from_id, kind, to_id, position, data, created_at, created_by)
			VALUES (?1, 'etiqueta', ?2, 0, '{"at":[0]}', ?3, 'admin-de-prueba')`
		)
		.bind(linked, tag.id, NOW)
		.run();
	const venue = await makeProfile(t.db, { title: 'Sala Inventada', kind: 'lugar' });
	const set = await setEventVenue(t.db, {
		eventSlug: 'online-con-lugar-vinculado',
		venueId: Number(venue.id),
		privacy: null,
		by: 'admin-de-prueba'
	});
	if (!set.ok) throw new Error(set.message);
	await makeEvent(t.db, 'online-hace-10-dias', {
		data: { start: '2026-09-20T20:00-03:00', tags: ['Online'], location: 'Calle Falsa 123' }
	});
	await makeEvent(t.db, 'online-hace-40-dias', {
		data: { start: '2026-08-21T20:00-03:00', tags: ['Online'], location: 'Calle Falsa 123' }
	});
	await makeEvent(t.db, 'online-despublicado', {
		visibility: 'hidden',
		data: { start: '2026-10-08T20:00-03:00', tags: ['Online'], location: 'Calle Falsa 123' }
	});
	await makeEvent(t.db, 'online-de-verdad', {
		data: { start: '2026-10-08T20:00-03:00', tags: ['Virtual'], location_name: 'Zoom' }
	});
	await makeEvent(t.db, 'presencial', {
		data: { start: '2026-10-08T20:00-03:00', tags: ['AMBA'], location: 'Calle Falsa 123' }
	});
}

/** Las filas de «Para revisar» que el load de antes no tenía (decisión 0030). */
const NEW_ROWS = new Set(['tags-review']);

/**
 * El resultado del load sin las filas nuevas de «Para revisar» ni `unreadable` (lo que no se pudo
 * leer, auditoría de confiabilidad O18: el load viejo no lo tenía), para compararlo con el de antes.
 * Tampoco la ganancia (Mesa 24/11): `pastProfits` y `monthProfit` son nuevas y el `profit` de cada
 * evento (en `upcoming`, `todayEvents`…) el load de antes lo daba siempre en `null`. Gastos y
 * reparto ya no tiene interruptor (gorrite, 29/11): acá se compara con `profit` en `null` y la
 * ganancia la prueba inicio-ganancia.test.js.
 * @template {{ todo: { id: string }[] }} T
 * @param {T} data
 * @returns {T}
 */
const withoutNewRows = (data) => {
	const rest = /** @type {any} */ ({ ...data });
	delete rest.unreadable;
	delete rest.pastProfits;
	delete rest.monthProfit;
	return {
		...withoutProfit(rest),
		todo: data.todo.filter((r) => !NEW_ROWS.has(r.id))
	};
};

/**
 * Una copia con cada `profit` (la ganancia de un evento) en `null`, como en el load de antes.
 * @param {any} value
 * @returns {any}
 */
const withoutProfit = (value) => {
	if (Array.isArray(value)) return value.map(withoutProfit);
	if (!value || typeof value !== 'object' || value instanceof Date) return value;
	return Object.fromEntries(
		Object.entries(value).map(([k, v]) => [k, k === 'profit' ? null : withoutProfit(v)])
	);
};

/**
 * Los contadores del menú sin `review` (desde la decisión 0030 cuenta las filas de la tarjeta).
 * @param {Record<string, number>} counts
 */
const withoutReview = (counts) => {
	const rest = { ...counts };
	delete rest.review;
	return rest;
};

/**
 * Los contadores del menú como los pide el layout (con quién mira: las etiquetas van con su
 * login).
 * @param {App.Platform | undefined} platform
 */
const menuCounts = (platform) =>
	panelCounts(platform, Date.now(), { locals: fakeEvent(platform).locals });

/** La fila de la última visita, para volver a dejarla igual entre las dos corridas. */
async function lastSeenRow() {
	return t.db.prepare('SELECT * FROM admin_last_seen').all();
}
/** @param {Awaited<ReturnType<typeof lastSeenRow>>} saved */
async function restoreLastSeen(saved) {
	await t.db.prepare('DELETE FROM admin_last_seen').run();
	for (const r of saved.results) {
		await t.db
			.prepare('INSERT INTO admin_last_seen (admin_id, seen_at, last_at) VALUES (?1, ?2, ?3)')
			.bind(r.admin_id, r.seen_at, r.last_at)
			.run();
	}
}

/**
 * La base de pruebas contando las idas: cada `batch` es una, y cada sentencia que no va en una
 * tanda, otra.
 */
function countingPlatform() {
	const stats = { prepared: 0, batches: 0, batched: 0 };
	const db = /** @type {import('@cloudflare/workers-types').D1Database} */ (
		new Proxy(t.db, {
			get(target, prop) {
				if (prop === 'prepare') {
					return (/** @type {string} */ sql) => {
						stats.prepared++;
						return target.prepare(sql);
					};
				}
				if (prop === 'batch') {
					return (/** @type {any[]} */ statements) => {
						stats.batches++;
						stats.batched += statements.length;
						return target.batch(statements);
					};
				}
				const value = /** @type {any} */ (target)[prop];
				return typeof value === 'function' ? value.bind(target) : value;
			}
		})
	);
	return {
		platform: /** @type {App.Platform} */ (/** @type {unknown} */ ({ env: { DB: db } })),
		stats,
		/** Idas a la base. */
		trips: () => stats.batches + stats.prepared - stats.batched
	};
}

/** fondo.kinkyvibe.ar, de mentira. */
const fondoFetch = /** @type {typeof fetch} */ (
	async () => Response.json({ collected: 120000, goal: 500000, updatedAt: NOW - DAY })
);

/** @param {App.Platform | undefined} platform */
function fakeEvent(platform) {
	return /** @type {any} */ ({
		url: new URL('https://kinkyvibe.ar/admin'),
		locals: { user: admin, user_token: 'token-de-prueba' },
		platform,
		fetch: fondoFetch,
		setHeaders: () => {}
	});
}

/**
 * Corre el load de antes y el de ahora sobre la misma base (con la misma última visita).
 * @param {App.Platform | undefined} platform
 */
async function bothLoads(platform) {
	const saved = await lastSeenRow();
	const before = await oldLoad(fakeEvent(platform));
	const seenAfterOld = await lastSeenRow();
	await restoreLastSeen(saved);
	const after = /** @type {typeof before} */ (await load(fakeEvent(platform)));
	// Las dos anotan la visita igual.
	expect((await lastSeenRow()).results).toEqual(seenAfterOld.results);
	return { before, after };
}

describe('Inicio en tanda: lo mismo que antes', () => {
	it('con datos de todo tipo: la página y los contadores del menú son idénticos', async () => {
		await seed();
		const { before, after } = await bothLoads(t.platform);
		expect(withoutNewRows(after)).toEqual(before);
		// La etiqueta «online» de seedOnlineWithPlace no tiene madre: Etiquetas la muestra «fuera del
		// árbol», y eso es una fila nueva de «Para revisar».
		expect(after.todo.find((r) => r.id === 'tags-review')).toMatchObject({
			kind: 'item',
			title: '1 cosa para revisar en Etiquetas',
			text: '1 fuera del árbol',
			href: '/admin/etiquetas'
		});
		// Que la comparación no sea entre dos cosas vacías.
		expect(before.upcoming.map((e) => e.slug)).toEqual([
			'taller-hoy',
			'fiesta-hoy',
			// Los eventos de prueba se ven en `vite dev` (y en los tests).
			'prueba-x',
			'viernes',
			'borrador',
			'cancelado',
			'sin-entradas',
			'lejos'
		]);
		const fiesta = before.upcoming.find((e) => e.slug === 'fiesta-hoy');
		expect(fiesta).toMatchObject({
			sold: 6,
			checkedIn: 3,
			issued: 4,
			missingStream: true,
			// h48 (3 órdenes, menos la que se rindió) y el de las 9 de hoy (las 4 de antes de las 9).
			failedReminders: 7,
			stuckReminders: 1
		});
		expect(before.upcoming.find((e) => e.slug === 'viernes')).toMatchObject({
			transfers: 2,
			review: 1,
			stuckStreamLinks: 1
		});
		expect(before.sales?.event.slug).toBe('fiesta-hoy');
		expect(before.sales?.trend?.days.some((d) => d.count > 0)).toBe(true);
		expect(before.money?.fondoTips).toBe(3000);
		expect(before.fondo).toMatchObject({ collected: 120000 });
		expect(before.activity.length).toBe(10);
		expect(before.since).toMatchObject({ first: false, since: NOW - 2 * HOUR, audit: 1 });
		expect(before.since?.items.length).toBeGreaterThan(0);
		expect(before.todo.length).toBeGreaterThan(4);
		expect(before.agenda.length).toBeGreaterThan(1);

		const counts = await menuCounts(t.platform);
		expect(withoutReview(counts)).toEqual(withoutReview(await oldPanelCounts(t.platform)));
		expect(counts).toEqual({
			transfers: 2,
			reviewOrders: 1,
			profilesToReview: 2,
			unlisted: 1,
			// Los 3 eventos «Online» con lugar de seedOnlineWithPlace (una fila de «Para revisar»).
			onlineMismatch: 3,
			// El botón «Para revisar» cuenta las filas de la tarjeta (antes, 8: 2 + 1 + 2 + 3).
			review: after.todo.length
		});
		// Las 16 filas (antes el botón decía 8 sobre esta misma tarjeta): cada una cuenta 1, también
		// la de las 2 transferencias del viernes, la de los sin imagen y la del chequeo nocturno.
		expect(after.todo.map((r) => r.id.replace(/-[0-9a-f-]{36}$/, ''))).toEqual([
			'transfer-viernes',
			'review',
			'mail',
			'mail',
			'reminder-taller-hoy',
			'oversold-fiesta-hoy-General',
			'stream-fiesta-hoy',
			'reminder-fiesta-hoy',
			'reminder-failed-fiesta-hoy',
			'stream-failed-viernes',
			'group-image',
			'online-mismatch',
			'profile-1',
			'claim-1',
			'tags-review',
			'group-integrity'
		]);
		// Y su fila en la tarjeta, que lleva a esa lista de Eventos.
		expect(after.todo.find((r) => r.id === 'online-mismatch')).toMatchObject({
			kind: 'item',
			tone: 'warn',
			title: '3 eventos con lugar y etiqueta «Online»',
			action: 'Ver',
			href: '/admin/eventos?filtro=online-con-lugar'
		});
	});

	it('primera visita y base vacía: igual', async () => {
		fake.events = [event('fiesta-hoy', 'Fiesta Inventada', '2026-09-30T22:00-03:00')];
		const { before, after } = await bothLoads(t.platform);
		expect(withoutNewRows(after)).toEqual(before);
		expect(before.since).toMatchObject({ first: true, since: NOW - 7 * DAY });
		const counts = await menuCounts(t.platform);
		expect(withoutReview(counts)).toEqual(withoutReview(await oldPanelCounts(t.platform)));
		expect(counts.review).toBe(after.todo.length);
	});

	it('sin base de datos: igual (todo vacío, nunca rompe)', async () => {
		await seed();
		const none = /** @type {App.Platform} */ (/** @type {unknown} */ ({ env: {} }));
		const before = await oldLoad(fakeEvent(none));
		const after = /** @type {typeof before} */ (await load(fakeEvent(none)));
		expect(withoutNewRows(after)).toEqual(before);
		expect(after).toMatchObject({ dbAvailable: false, money: null, since: null, activity: [] });
		const counts = await menuCounts(none);
		expect(withoutReview(counts)).toEqual(withoutReview(await oldPanelCounts(none)));
		// Sin base, la tarjeta igual muestra lo que sale de la lista de eventos (los sin imagen).
		expect(counts.review).toBe(after.todo.length);
		expect(after.todo.length).toBeGreaterThan(0);
	});

	it('si a la base le falta una tabla, lo demás sale igual que antes', async () => {
		await seed();
		// Como una base sin la migración de propinas: la tanda falla y cada consulta va sola.
		await t.db.prepare('ALTER TABLE tips RENAME TO tips_aparte').run();
		try {
			const { before, after } = await bothLoads(t.platform);
			expect(withoutNewRows(after)).toEqual(before);
			expect(after.money).toMatchObject({ fondoTips: 0 });
			expect(after.upcoming.find((e) => e.slug === 'fiesta-hoy')?.sold).toBe(6);
			const counts = await menuCounts(t.platform);
			expect(withoutReview(counts)).toEqual(withoutReview(await oldPanelCounts(t.platform)));
			expect(counts.review).toBe(after.todo.length);
		} finally {
			await t.db.prepare('ALTER TABLE tips_aparte RENAME TO tips').run();
		}
	});
});

describe('Inicio en tanda: cuántas idas a la base', () => {
	it('la página hace 2 (antes, 33 consultas) y los contadores del menú 2 (antes, 5)', async () => {
		await seed();
		// fondo.kinkyvibe.ar ya leído en este isolate (lo normal: se recuerda unos minutos).
		await load(fakeEvent(t.platform));

		const page = countingPlatform();
		await load(fakeEvent(page.platform));
		expect(page.trips()).toBe(2);
		expect(page.stats.batches).toBe(2);
		// Las sentencias de este escenario (no crecen sin que se note): 26 en la primera tanda (con
		// la de los eventos «Online» con lugar, las 2 de las etiquetas, la de los mails de la lista
		// de espera que no salieron, la del aviso de cupo de Resend, la de la salud del webhook del
		// bot y las 4 de los arreglos de contenido —fotos sin descripción, imágenes pesadas, portadas
		// pesadas y videos sin transcripción, contentReview.js—, de «Para revisar»; la de la última
		// revisión del importador se fue con él, decisión 0032) y 19 en la segunda (totales, ingresos, links, 3 de envíos
		// fallidos, 4 recordatorios vencidos —2 por evento de hoy—, 5 de la última visita, 2 por
		// evento de hoy para el gráfico, 1 de lo que queda por devolver de los eventos cancelados,
		// porque el escenario tiene uno, y 1 de los lugares vinculados de los próximos, que mandan
		// sobre el «Dónde» en texto libre). Más 1 en la primera: los links de formularios que no
		// salieron (docs/formularios.md). Y 4 en la segunda: la ganancia (Gastos y reparto,
		// `profitsQuery`), que ya no tiene interruptor (gorrite, 29/11).
		expect(page.stats.prepared).toBe(27 + 21 + 4);

		// El de antes, con las mismas funciones: una ida por consulta (acá sin las de la lista de
		// eventos, que son de mentira).
		const old = countingPlatform();
		await oldLoad(fakeEvent(old.platform));
		expect(old.trips()).toBeGreaterThan(20);

		// El menú: «Para revisar» cuenta las filas de la tarjeta (decisión 0030), así que hace las
		// mismas consultas de «Para revisar» que la página, en dos tandas como ella.
		const layout = countingPlatform();
		await menuCounts(layout.platform);
		expect(layout.trips()).toBe(2);
		expect(layout.stats.batches).toBe(2);
		// Primera tanda: los 5 contadores de siempre (la cuenta de «No listadas» son 2) y las 17 de
		// «Para revisar» que no dependen de los eventos (con la de los eventos «Online» con lugar, que
		// es también su contador, la de los mails de la lista de espera que no salieron, la del aviso
		// de cupo de Resend, la de la salud del webhook del bot y las 4 de los arreglos de contenido). Segunda: totales, links, 3 de envíos fallidos, 4 recordatorios
		// vencidos y lo que queda por devolver del evento cancelado.
		// Más 1 en la primera: los links de formularios que no salieron (docs/formularios.md).
		expect(layout.stats.prepared).toBe(5 + 18 + 10);

		// Sin eventos que vienen con entradas, la segunda tanda no tiene nada: una sola ida.
		fake.ticketed = [];
		const quiet = countingPlatform();
		await menuCounts(quiet.platform);
		expect(quiet.trips()).toBe(1);
	});
});

describe('Inicio: «Transferencia» tildada sin datos para transferir', () => {
	/** @param {string[]} paymentMethods @param {Record<string, any>} [o] */
	const setEvents = (paymentMethods, o = {}) => {
		fake.events = [event('fiesta-transfer', 'Fiesta Inventada', '2026-10-03T22:00-03:00')];
		fake.ticketed = [
			{
				slug: 'fiesta-transfer',
				config: tickets({ start: '2026-10-03T22:00-03:00', paymentMethods, ...o })
			}
		];
	};
	/** @returns {Promise<any[]>} */
	const todo = async () => /** @type {any} */ (await load(fakeEvent(t.platform))).todo;

	it('avisa en «Para revisar», con link a Ajustes → Cobros y sin datos de la cuenta', async () => {
		setEvents(['mercadopago', 'transferencia']);
		const item = (await todo()).find((i) => i.id === 'transfer-missing');
		expect(item).toMatchObject({
			kind: 'item',
			tone: 'warn',
			title:
				'Activaste transferencia pero faltan los datos en Ajustes → Cobros: por ahora no se ofrece',
			text: 'En Fiesta Inventada',
			href: '/admin/ajustes/cobros'
		});
	});

	it('con datos en Ajustes → Cobros, sin transferencia o con el evento cancelado: no avisa', async () => {
		setEvents(['mercadopago']);
		expect((await todo()).some((i) => i.id === 'transfer-missing')).toBe(false);
		setEvents(['mercadopago', 'transferencia'], { status: 'cancelado' });
		expect((await todo()).some((i) => i.id === 'transfer-missing')).toBe(false);

		setEvents(['transferencia']);
		await saveSalesSettings(t.db, { transfer_alias: 'ALIAS.INVENTADO' }, { by: admin.login });
		const rows = await todo();
		expect(rows.some((i) => i.id === 'transfer-missing')).toBe(false);
		// Los datos nunca van a la página del Inicio.
		expect(JSON.stringify(rows)).not.toContain('ALIAS.INVENTADO');
	});
});
