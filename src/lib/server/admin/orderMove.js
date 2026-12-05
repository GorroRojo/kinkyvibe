/**
 * «Pasar a otro evento…» en Ventas › Órdenes (solo admins; decisión 0060): una compra aprobada
 * pasa a otro evento (tipo y tramo a elección) sin reembolsar ni cobrar nada. Nada de esto es
 * público: ni el sitio ni los mails ni las políticas lo ofrecen.
 *
 * - La plata queda como se pagó (`orders` no toca montos): si el evento nuevo sale más caro no se
 *   cobra la diferencia y si sale más barato no se devuelve. Como Gastos y reparto y la ganancia
 *   suman por `orders.event_slug`, la plata pasa entera al evento nuevo. Por eso no se puede si la
 *   cuenta de alguno de los dos eventos está cerrada (`event_account_closings`).
 * - Cupo: el del tipo y el del tramo del evento nuevo, en la MISMA sentencia que pasa la orden (como
 *   `reserveOrder`). Si no alcanza, se puede pasar igual con «Pasar límites» (overrides.js), que
 *   queda en Actividad (`tickets.override`). Moverla libera un lugar en el evento de antes: quien
 *   llama empuja su lista de espera.
 * - Las entradas guardan su id y su token (el QR sigue siendo el mismo); el código corto se
 *   cambia solo si ya lo usa otra entrada del evento nuevo (es único por evento). Si una entrada
 *   ya había ingresado (también a una parte de un taller), el ingreso se borra para que pueda
 *   entrar al evento nuevo, y queda en el historial de la compra.
 * - Se borran los recordatorios y avisos de cambio de fecha ya mandados a la orden
 *   (`reminder_sends`, `date_change_sends`): si no, el evento nuevo no le mandaría los suyos.
 * - No se puede con extras (`order_extras` son del evento de antes; por ahora).
 * - Las respuestas a las preguntas de inscripción quedan como estaban; los reembolsos de MP van
 *   por el id de la orden y siguen andando.
 * - El historial es el de «Editar» (`order_edits`, sin migración): una fila con el evento, el
 *   tipo, los códigos cambiados y los ingresos borrados (lo que hace falta para volver va en
 *   `move`, que el historial no muestra). Las filas de la orden pasan al evento nuevo, así la
 *   tarjeta las sigue mostrando. «Deshacer» la vuelve al evento de antes con los mismos controles
 *   y devuelve los ingresos y códigos que tenía (si el código sigue libre).
 */
import { getEventTickets, listTicketedEvents } from '$lib/server/tickets/events.js';
import {
	getOrderTickets,
	newTicketCode,
	takenPlaces,
	tierTaken
} from '$lib/server/tickets/orders.js';
import {
	cancelledLimit,
	capacityLimit,
	checkOverride,
	limitMessage,
	tierLimit
} from '$lib/server/tickets/overrides.js';
import { withTier } from '$lib/server/tickets/config.js';
import { HOLDING } from '$lib/server/tickets/holding.js';
import { shortTime } from '$lib/admin/orderFormat.js';
import { orderReference } from '$lib/utils/tickets.js';

/** @typedef {import('@cloudflare/workers-types').D1Database} D1Database */
/** @typedef {import('$lib/server/tickets/orders.js').Order} Order */
/** @typedef {import('$lib/server/tickets/overrides.js').ExceededLimit} ExceededLimit */
/** @typedef {import('./orderEdits.js').Change} Change */

/** La clave del primer cambio de un pase en `order_edits` (lleva `move` con lo de volver). */
export const MOVE_KEY = 'move.event';

/**
 * Adónde va (o de dónde viene) una compra: evento, tipo y tramo (`''` sin tramo).
 * @typedef {{ slug: string, type: string, tier: string }} MoveSpot
 */

/**
 * Lo que guarda un pase para poder volver: de dónde y adónde, los códigos de antes (por id de
 * entrada), los ingresos que se borraron y `versions`: el `link_version` de cada entrada (cuántas
 * veces se pasó a otra persona, src/lib/server/tickets/pass.js). Al volver, una entrada que se
 * pasó a otra persona después no recupera el código ni los ingresos de antes (eran de la persona
 * de antes). Un pase guardado sin `versions` cuenta como 0.
 * @typedef {{ from: MoveSpot, to: MoveSpot, codes: Record<string, string | null>,
 *   checkins: { ticket: string, at: number, by: string }[],
 *   parts: { ticket: string, part: string, at: number, by: string }[],
 *   versions?: Record<string, number> }} MoveRecord
 */

/**
 * Un lado del pase, para la confirmación. `unit`: el precio de lista por entrada (`null` a la
 * gorra, sin precio fijo).
 * @typedef {{ slug: string, title: string, typeId: string, typeName: string, tierId: string,
 *   tierName: string, unit: number | null }} MoveSide
 */

/**
 * Lo que muestra la confirmación. `paid`: lo que se pagó (queda igual). `before` / `after`: el
 * precio de lista de la compra en cada evento (`after` `null` a la gorra) y `diff` la diferencia
 * (`null` si no se puede calcular). `capacity`: cuántas cuentan en el tipo (y el tramo) del evento
 * nuevo y su cupo (`null` sin cupo). `limits`: lo que se pasaría (vacío si nada).
 * @typedef {{ from: MoveSide, to: MoveSide, quantity: number, paid: number,
 *   before: number, after: number | null, diff: number | null,
 *   capacity: { taken: number, capacity: number | null,
 *     tier: { name: string, taken: number, quantity: number | null } | null },
 *   limits: ExceededLimit[] }} MovePlan
 */

/**
 * @typedef {{ ok: false, status: number, message: string }} MoveRefusal
 */

/**
 * Los eventos con entradas a los que se puede pasar una compra (todos, sin límite de fecha;
 * gorrite): primero los próximos (del más cercano al más lejano), después los que ya pasaron (del
 * más nuevo al más viejo). Sin el evento de la compra.
 *
 * @param {{ except?: string, now?: number }} [input]
 */
export async function moveTargets({ except = '', now = Date.now() } = {}) {
	const list = (await listTicketedEvents({ now }))
		.filter((e) => e.slug !== except)
		.map(({ slug, config }) => {
			const end = Date.parse(String(config.end ?? config.start ?? ''));
			return {
				slug,
				title: config.title || slug,
				start: String(config.start ?? ''),
				cancelled: config.status === 'cancelado',
				past: Number.isFinite(end) && end < now,
				types: config.types.map((t) => ({
					id: t.id,
					name: t.name,
					price: t.gorra ? null : t.price,
					tiers: (t.tiers ?? []).map((x) => ({ id: x.id, name: x.name, price: x.price }))
				}))
			};
		});
	const upcoming = list.filter((e) => !e.past).sort((a, b) => a.start.localeCompare(b.start));
	const past = list.filter((e) => e.past).sort((a, b) => b.start.localeCompare(a.start));
	return [...upcoming, ...past];
}

/**
 * Lee del formulario adónde pasar la compra.
 * @param {FormData} form
 * @returns {MoveSpot}
 */
export function readMoveTarget(form) {
	/** @param {string} k */
	const get = (k) => String(form.get(k) ?? '').slice(0, 200);
	return { slug: get('to'), type: get('type'), tier: get('tier') };
}

/**
 * ¿Están cerradas las cuentas (Gastos y reparto) de estos eventos? Los títulos de las cerradas.
 * @param {D1Database} db
 * @param {string[]} slugs
 */
async function closedAccounts(db, slugs) {
	const { results } = await db
		.prepare(
			`SELECT event_slug, event_title FROM event_account_closings WHERE event_slug IN (?1, ?2)`
		)
		.bind(slugs[0], slugs[1] ?? slugs[0])
		.all();
	return results.map((r) => ({ slug: String(r.event_slug), title: String(r.event_title ?? '') }));
}

/**
 * Lo que pasaría al pasar la compra a `to`, o por qué no se puede. No cambia nada.
 *
 * @param {D1Database} db
 * @param {{ order: Order, to: MoveSpot, now?: number }} input
 * @returns {Promise<{ ok: true, plan: MovePlan } | MoveRefusal>}
 */
export async function movePlan(db, { order, to, now = Date.now() }) {
	const ref = orderReference(order.id);
	if (order.status !== 'approved') {
		return {
			ok: false,
			status: 409,
			message: `${ref} no está aprobada: solo se puede pasar a otro evento una compra aprobada.`
		};
	}
	if (!to.slug || to.slug === order.event_slug) {
		return { ok: false, status: 400, message: 'Elegí otro evento.' };
	}
	const extras = await db
		.prepare('SELECT 1 AS ok FROM order_extras WHERE order_id = ?1 LIMIT 1')
		.bind(order.id)
		.first();
	if (extras) {
		return {
			ok: false,
			status: 409,
			message: `${ref} tiene extras: por ahora una compra con extras no se puede pasar a otro evento.`
		};
	}
	const [fromConfig, toConfig] = await Promise.all([
		getEventTickets(order.event_slug),
		getEventTickets(to.slug)
	]);
	if (!toConfig) return { ok: false, status: 404, message: 'Ese evento no vende entradas.' };
	const type = toConfig.types.find((t) => t.id === to.type);
	if (!type) return { ok: false, status: 400, message: 'Elegí un tipo de entrada de ese evento.' };
	const tiers = type.tiers ?? [];
	const tier = tiers.find((t) => t.id === to.tier) ?? null;
	if (tiers.length ? !tier : to.tier) {
		return { ok: false, status: 400, message: 'Elegí un tramo de ese tipo de entrada.' };
	}
	const closed = await closedAccounts(db, [order.event_slug, to.slug]);
	if (closed.length) {
		const titles = closed.map((c) =>
			c.slug === to.slug ? toConfig.title || c.slug : fromConfig?.title || c.title || c.slug
		);
		return {
			ok: false,
			status: 409,
			message: `La cuenta de ${titles.map((t) => `«${t}»`).join(' y de ')} ya está cerrada en Gastos y reparto: reabrila antes de pasar la compra.`
		};
	}
	const fromType = fromConfig?.types.find((t) => t.id === order.ticket_type);
	const fromTier = fromType?.tiers?.find((t) => t.id === order.ticket_tier) ?? null;
	const effective = withTier(type, tier);
	const quantity = order.quantity;
	const [taken, inTier] = await Promise.all([
		takenPlaces(db, { eventSlug: to.slug, typeId: type.id, now }),
		tier ? tierTaken(db, { eventSlug: to.slug, typeId: type.id, tierId: tier.id, now }) : 0
	]);
	const limits = /** @type {ExceededLimit[]} */ (
		[
			capacityLimit(type, taken, quantity),
			tier ? tierLimit(type, tier, inTier, quantity) : null,
			cancelledLimit(toConfig)
		].filter(Boolean)
	);
	const unit = type.gorra ? null : effective.price;
	const before = order.unit_price * quantity;
	const after = unit === null ? null : unit * quantity;
	return {
		ok: true,
		plan: {
			from: {
				slug: order.event_slug,
				title: fromConfig?.title || order.event_slug,
				typeId: order.ticket_type,
				typeName: fromType?.name ?? order.ticket_type,
				tierId: order.ticket_tier ?? '',
				tierName: fromTier?.name ?? order.ticket_tier ?? '',
				unit: order.unit_price
			},
			to: {
				slug: to.slug,
				title: toConfig.title || to.slug,
				typeId: type.id,
				typeName: type.name,
				tierId: tier?.id ?? '',
				tierName: tier?.name ?? '',
				unit
			},
			quantity,
			paid: order.total,
			before,
			after,
			diff: after === null ? null : after - before,
			capacity: {
				taken,
				capacity: type.capacity ?? null,
				tier: tier ? { name: tier.name, taken: inTier, quantity: tier.quantity } : null
			},
			limits
		}
	};
}

/**
 * La confirmación para la página: el plan con el texto de cada límite y la clave para pasarlos
 * (`key`, vacía si no hay ninguno).
 * @param {MovePlan} plan
 */
export function movePreview(plan) {
	const check = checkOverride(plan.limits, '');
	return {
		...plan,
		limits: plan.limits.map((l) => ({ ...l, message: limitMessage(l) })),
		key: check.ok ? '' : check.needsConfirmation.key
	};
}

/** «General · Preventa 1». @param {{ typeName: string, tierName: string }} side */
const typeLabel = (side) => (side.tierName ? `${side.typeName} · ${side.tierName}` : side.typeName);

/** Cómo se lee un ingreso en el historial. @param {number} at @param {string} by */
const checkinText = (at, by) => `${shortTime(at)} · ${by}`;

/**
 * Pasa la compra a `to`: controla todo de nuevo (`movePlan`), pide confirmar si pasa un límite y,
 * si `override` es la clave de exactamente esos límites, la pasa en una sola tanda (la orden, sus
 * entradas, los ingresos, los recordatorios, el historial). Si algo cambió en el medio (otra
 * compra ocupó el lugar, otre admin la pasó), no cambia nada.
 *
 * `restore` (solo al deshacer un pase): los códigos y los ingresos que tenía en este evento.
 *
 * @param {D1Database} db
 * @param {{ order: Order, to: MoveSpot, by: string, override?: string, now?: number,
 *   undoes?: number | null, restore?: MoveRecord | null }} input
 * @returns {Promise<{ ok: true, order: Order, plan: MovePlan, editId: number, changes: Change[],
 *     limits: ExceededLimit[], cleared: number }
 *   | { ok: false, status: 409, message: string, needsConfirmation: import('$lib/server/tickets/overrides.js').NeedsConfirmation, plan: MovePlan }
 *   | MoveRefusal>}
 */
export async function moveOrder(
	db,
	{ order, to, by, override = '', now = Date.now(), undoes = null, restore = null }
) {
	const ref = orderReference(order.id);
	const planned = await movePlan(db, { order, to, now });
	if (!planned.ok) return planned;
	const { plan } = planned;
	const check = checkOverride(plan.limits, override);
	if (!check.ok) {
		return {
			ok: false,
			status: 409,
			message: `Para pasar ${ref} hay que pasar un límite: confirmalo.`,
			needsConfirmation: check.needsConfirmation,
			plan
		};
	}
	// Pasar el cupo solo si lo confirmado incluía un límite de lugar (confirmar «evento cancelado»
	// no saltea el control del cupo).
	const placeOverride =
		check.override && check.limits.some((l) => l.kind === 'capacity' || l.kind === 'tier');
	const tickets = await getOrderTickets(db, order.id);
	const [{ results: partRows }, { results: codeRows }] = await Promise.all([
		db
			.prepare(
				`SELECT p.ticket_id, p.part_slug, p.checked_in_at, p.checked_in_by
				FROM ticket_part_checkins p JOIN tickets t ON t.id = p.ticket_id
				WHERE t.order_id = ?1 ORDER BY p.part_slug`
			)
			.bind(order.id)
			.all(),
		db
			.prepare('SELECT code FROM tickets WHERE event_slug = ?1 AND code IS NOT NULL')
			.bind(to.slug)
			.all()
	]);
	const used = new Set(codeRows.map((r) => String(r.code)));
	/** @param {string | null} wanted */
	const freeCode = (wanted) => {
		if (wanted && !used.has(wanted)) return wanted;
		for (let i = 0; i < 20; i++) {
			const c = newTicketCode();
			if (!used.has(c)) return c;
		}
		return null;
	};
	/** @type {MoveRecord} */
	const record = {
		from: { slug: order.event_slug, type: order.ticket_type, tier: order.ticket_tier ?? '' },
		to: { slug: to.slug, type: to.type, tier: to.tier },
		codes: {},
		checkins: [],
		parts: [],
		versions: {}
	};
	const back = restore && restore.from.slug === to.slug ? restore : null;
	/** ¿La entrada sigue en manos de quien la tenía cuando se pasó la compra? */
	const sameHolder = (/** @type {{ id: string, link_version?: number }} */ t) =>
		Number(t.link_version ?? 0) === Number(back?.versions?.[t.id] ?? 0);
	/** @type {Change[]} */
	const changes = [
		{ key: MOVE_KEY, label: 'Evento', before: plan.from.title, after: plan.to.title },
		{ key: 'move.type', label: 'Entrada', before: typeLabel(plan.from), after: typeLabel(plan.to) }
	];
	const updates = tickets.map((t, i) => {
		const n = i + 1;
		record.codes[t.id] = t.code ?? null;
		/** @type {Record<string, number>} */ (record.versions)[t.id] = Number(t.link_version ?? 0);
		const code = freeCode(back && sameHolder(t) ? (back.codes[t.id] ?? t.code) : t.code);
		if (code) used.add(code);
		if (code !== (t.code ?? null)) {
			changes.push({
				key: `move.code.${n}`,
				label: `Código de la entrada ${n}`,
				before: t.code ?? '',
				after: code ?? ''
			});
		}
		if (t.checked_in_at) {
			const at = Number(t.checked_in_at);
			const who = String(t.checked_in_by ?? '');
			record.checkins.push({ ticket: t.id, at, by: who });
			changes.push({
				key: `move.checkin.${n}`,
				label: `Ingreso de la entrada ${n} (${plan.from.title})`,
				before: checkinText(at, who),
				after: ''
			});
		}
		const again =
			back && sameHolder(t) ? (back.checkins.find((c) => c.ticket === t.id) ?? null) : null;
		if (again) {
			changes.push({
				key: `move.checkin_back.${n}`,
				label: `Ingreso de la entrada ${n} (${plan.to.title})`,
				before: '',
				after: checkinText(again.at, again.by)
			});
		}
		return db
			.prepare(
				`UPDATE tickets SET event_slug = ?2, ticket_type = ?4, code = ?5, checked_in_at = ?6,
					checked_in_by = ?7
				WHERE id = ?8 AND order_id = ?1 AND event_slug = ?9 AND ${MOVED_SQL}`
			)
			.bind(
				order.id,
				to.slug,
				now,
				to.type,
				code,
				again?.at ?? null,
				again?.by ?? null,
				t.id,
				order.event_slug
			);
	});
	for (const p of partRows) {
		const n = tickets.findIndex((t) => t.id === p.ticket_id) + 1;
		const at = Number(p.checked_in_at);
		const who = String(p.checked_in_by ?? '');
		record.parts.push({ ticket: String(p.ticket_id), part: String(p.part_slug), at, by: who });
		changes.push({
			key: `move.part.${n}.${p.part_slug}`,
			label: `Ingreso de la entrada ${n} a ${p.part_slug}`,
			before: checkinText(at, who),
			after: ''
		});
	}
	const partsBack = (back?.parts ?? []).filter((p) =>
		tickets.some((t) => t.id === p.ticket && sameHolder(t))
	);
	for (const p of partsBack) {
		const n = tickets.findIndex((t) => t.id === p.ticket) + 1;
		changes.push({
			key: `move.part_back.${n}.${p.part}`,
			label: `Ingreso de la entrada ${n} a ${p.part}`,
			before: '',
			after: checkinText(p.at, p.by)
		});
	}
	// Lo que hace falta para volver, en el primer cambio (el historial no lo muestra).
	const stored = [{ ...changes[0], move: record }, ...changes.slice(1)];
	/** @type {import('@cloudflare/workers-types').D1PreparedStatement[]} */
	const statements = [
		db
			.prepare(
				`UPDATE orders SET event_slug = ?2, ticket_type = ?3, ticket_tier = ?4, updated_at = ?5
				WHERE id = ?1 AND status = 'approved' AND event_slug = ?6 AND ticket_type = ?7
					AND ticket_tier IS ?8
					AND NOT EXISTS (SELECT 1 FROM order_extras WHERE order_id = ?1)
					AND NOT EXISTS (SELECT 1 FROM event_account_closings WHERE event_slug IN (?2, ?6))
					AND (?9 = 1 OR (
						(?10 IS NULL OR (
							SELECT COALESCE(SUM(o2.quantity), 0) FROM orders o2
							WHERE o2.event_slug = ?2 AND o2.ticket_type = ?3 AND o2.id != ?1
								AND (o2.status = 'approved' OR (o2.status IN ${HOLDING} AND o2.expires_at > ?5))
						) + orders.quantity <= ?10)
						AND (?11 IS NULL OR (
							SELECT COALESCE(SUM(o3.quantity), 0) FROM orders o3
							WHERE o3.event_slug = ?2 AND o3.ticket_type = ?3 AND o3.ticket_tier = ?4
								AND o3.id != ?1
								AND (o3.status = 'approved' OR (o3.status IN ${HOLDING} AND o3.expires_at > ?5))
						) + orders.quantity <= ?11)
					))`
			)
			.bind(
				order.id,
				to.slug,
				to.type,
				to.tier || null,
				now,
				order.event_slug,
				order.ticket_type,
				order.ticket_tier ?? null,
				placeOverride ? 1 : 0,
				plan.capacity.capacity,
				plan.capacity.tier?.quantity ?? null
			),
		...updates,
		db
			.prepare(
				`DELETE FROM ticket_part_checkins
				WHERE ticket_id IN (SELECT id FROM tickets WHERE order_id = ?1) AND ${MOVED_SQL}`
			)
			.bind(order.id, to.slug, now),
		...partsBack.map((p) =>
			db
				.prepare(
					`INSERT OR IGNORE INTO ticket_part_checkins (ticket_id, part_slug, checked_in_at,
						checked_in_by)
					SELECT ?4, ?5, ?6, ?7 WHERE ${MOVED_SQL}`
				)
				.bind(order.id, to.slug, now, p.ticket, p.part, p.at, p.by)
		),
		db
			.prepare(`DELETE FROM reminder_sends WHERE order_id = ?1 AND ${MOVED_SQL}`)
			.bind(order.id, to.slug, now),
		db
			.prepare(`DELETE FROM date_change_sends WHERE order_id = ?1 AND ${MOVED_SQL}`)
			.bind(order.id, to.slug, now),
		// El historial de la compra la sigue al evento nuevo (Órdenes lo lee por evento).
		db
			.prepare(`UPDATE order_edits SET event_slug = ?2 WHERE order_id = ?1 AND ${MOVED_SQL}`)
			.bind(order.id, to.slug, now),
		db
			.prepare(
				`INSERT INTO order_edits (order_id, event_slug, at, by, changes, undoes)
				SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE ${MOVED_SQL} RETURNING id`
			)
			.bind(order.id, to.slug, now, by, JSON.stringify(stored), undoes)
	];
	/** @type {import('@cloudflare/workers-types').D1Result[]} */
	let results;
	try {
		results = await db.batch(statements);
	} catch (error) {
		const text = String(error);
		if (/order_edits_undoes|undoes/i.test(text) && undoes !== null) {
			return { ok: false, status: 409, message: 'Ese cambio ya se deshizo.' };
		}
		if (/UNIQUE/i.test(text)) {
			return {
				ok: false,
				status: 409,
				message: 'Otra entrada tomó el mismo código a la vez: probá de nuevo.'
			};
		}
		throw error;
	}
	const fresh = /** @type {Order | null} */ (
		await db.prepare('SELECT * FROM orders WHERE id = ?1').bind(order.id).first()
	);
	if (results[0].meta.changes !== 1 || !fresh) {
		if (fresh?.event_slug === to.slug) {
			return { ok: false, status: 409, message: `${ref} ya está en «${plan.to.title}».` };
		}
		return {
			ok: false,
			status: 409,
			message: `Algo cambió mientras tanto (el cupo, el estado o la cuenta): revisá de nuevo antes de pasar ${ref}.`
		};
	}
	const editId = Number(/** @type {any} */ (results.at(-1))?.results?.[0]?.id ?? 0);
	return {
		ok: true,
		order: fresh,
		plan,
		editId,
		changes,
		limits: check.limits,
		cleared: record.checkins.length + record.parts.length
	};
}

/**
 * La condición que ata cada paso de la tanda al pase: la orden quedó en el evento nuevo (`?2`) en
 * este mismo momento (`?3`). Si el primer UPDATE no la pasó (sin cupo, ya pasada), nada más cambia.
 */
const MOVED_SQL = `EXISTS (SELECT 1 FROM orders WHERE id = ?1 AND event_slug = ?2 AND updated_at = ?3)`;

/**
 * Lo guardado de un pase en el historial (`move` del primer cambio), o `null` si la fila no es un
 * pase.
 * @param {unknown} json
 * @returns {MoveRecord | null}
 */
export function moveRecordOf(json) {
	let list;
	try {
		list = typeof json === 'string' ? JSON.parse(json) : json;
	} catch {
		return null;
	}
	const first = Array.isArray(list) ? list[0] : null;
	const m = first?.key === MOVE_KEY ? first.move : null;
	if (!m || typeof m !== 'object' || !m.from?.slug || !m.to?.slug) return null;
	/** @param {any} s @returns {MoveSpot} */
	const spot = (s) => ({
		slug: String(s.slug),
		type: String(s.type ?? ''),
		tier: String(s.tier ?? '')
	});
	return {
		from: spot(m.from),
		to: spot(m.to),
		codes: m.codes && typeof m.codes === 'object' ? m.codes : {},
		checkins: Array.isArray(m.checkins) ? m.checkins : [],
		parts: Array.isArray(m.parts) ? m.parts : [],
		versions: m.versions && typeof m.versions === 'object' ? m.versions : {}
	};
}

/**
 * «Deshacer» un pase: lo vuelve al evento, tipo y tramo de antes con los mismos controles que
 * `moveOrder` (cupo, cuentas cerradas, extras) y le devuelve los ingresos y los códigos que tenía.
 * `null` si esa fila del historial no es un pase (quien llama sigue con `undoOrderEdit`).
 *
 * @param {D1Database} db
 * @param {{ order: Order, editId: number, by: string, override?: string, now?: number }} input
 * @returns {Promise<null | Awaited<ReturnType<typeof moveOrder>>>}
 */
export async function undoMove(db, { order, editId, by, override = '', now = Date.now() }) {
	if (!Number.isSafeInteger(editId)) return null;
	const row = await db
		.prepare(
			`SELECT e.changes, (SELECT 1 FROM order_edits u WHERE u.undoes = e.id) AS undone
			FROM order_edits e WHERE e.id = ?1 AND e.order_id = ?2 AND e.event_slug = ?3`
		)
		.bind(editId, order.id, order.event_slug)
		.first();
	const record = row ? moveRecordOf(row.changes) : null;
	if (!row || !record) return null;
	if (row.undone) return { ok: false, status: 409, message: 'Ese cambio ya se deshizo.' };
	const here = record.to;
	if (
		order.event_slug !== here.slug ||
		order.ticket_type !== here.type ||
		(order.ticket_tier ?? '') !== here.tier
	) {
		return { ok: false, status: 409, message: 'Eso cambió después: deshacé primero lo más nuevo.' };
	}
	return moveOrder(db, {
		order,
		to: record.from,
		by,
		override,
		now,
		undoes: editId,
		restore: record
	});
}
