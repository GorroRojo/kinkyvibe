// Prueba de carga de la venta de entradas (plan `lanzamiento-cupo-carga`, docs/pruebas-y-ci.md):
// N intentos de compra en pocos segundos contra un `npm run dev:tickets` LOCAL (Mercado Pago
// simulado), cada uno pagado en el checkout simulado, y al final revisa en la base local que no se
// vendió de más ni hay entradas repetidas. Nunca contra producción ni un preview: solo acepta
// localhost. No está en la CI (tarda y necesita el servidor de desarrollo).
//
//   # 1) el servidor, con el evento de prueba y sin los límites por cliente (todo sale de localhost)
//   TICKETS_DEV_RELAX_LIMITS=1 TICKETS_DEV_FIXTURE=<slug> npm run dev:tickets -- --port 5371
//   # 2) la carga (otra terminal)
//   node scripts/carga-compras.js --event <slug> [--n 80] [--seconds 60] [--type anticipada]
//                                 [--capacity 3] [--base http://localhost:5371] [--no-pay]
//
// <slug> sale de `node -e "import('./tests/tickets/event.js').then(m => console.log(m.ticketsE2EEvent()))"`.
// El tipo `anticipada` del evento de prueba tiene cupo 3 (src/lib/server/tickets/events.js); con
// `--type general` (sin cupo) se mide solo el tiempo de respuesta.
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { openLocalD1 } from './local-d1.js';

const { values: args } = parseArgs({
	options: {
		base: { type: 'string', default: 'http://localhost:5371' },
		event: { type: 'string' },
		n: { type: 'string', default: '80' },
		seconds: { type: 'string', default: '60' },
		type: { type: 'string', default: 'anticipada' },
		capacity: { type: 'string', default: '3' },
		'no-pay': { type: 'boolean', default: false }
	}
});

const base = new URL(args.base);
if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) {
	console.error('Solo contra un servidor local (localhost): nunca producción ni un preview.');
	process.exit(2);
}
if (!args.event) {
	console.error('Falta --event <slug> (el de TICKETS_DEV_FIXTURE).');
	process.exit(2);
}
const N = Number(args.n);
const SECONDS = Number(args.seconds);
const CAPACITY = args.type === 'general' ? Infinity : Number(args.capacity);
const run = Date.now().toString(36);

/**
 * Un form action de SvelteKit pedido como lo pide la página (`x-sveltekit-action`): contesta JSON
 * `{ type: 'redirect' | 'failure' | 'success' | 'error', ... }`.
 *
 * @param {string} path
 * @param {Record<string, string>} form
 */
async function action(path, form) {
	const res = await fetch(new URL(path, base), {
		method: 'POST',
		body: new URLSearchParams(form),
		headers: {
			origin: base.origin,
			accept: 'application/json',
			'x-sveltekit-action': 'true',
			'content-type': 'application/x-www-form-urlencoded'
		},
		redirect: 'manual'
	});
	const body = await res.json().catch(() => ({ type: 'http', status: res.status }));
	return { status: res.status, body };
}

/**
 * El texto de un rechazo: `data` viene serializado con devalue (un arreglo plano); el mensaje es su
 * texto más largo.
 *
 * @param {unknown} data
 */
function failureText(data) {
	try {
		const flat = typeof data === 'string' ? JSON.parse(data) : [];
		const texts = flat.filter((/** @type {unknown} */ x) => typeof x === 'string');
		return (
			texts.sort((/** @type {string} */ a, /** @type {string} */ b) => b.length - a.length)[0] ?? ''
		);
	} catch {
		return '';
	}
}

/** @param {number} i */
async function attempt(i) {
	const started = performance.now();
	const name = `Persona Carga ${i}`;
	const buy = await action(`/calendario/${encodeURIComponent(String(args.event))}/entradas?/buy`, {
		type: String(args.type),
		quantity: '1',
		name,
		pronouns: 'elle',
		email: `carga-${run}-${i}@example.com`,
		dni: String(30000000 + i),
		holder_name_0: name,
		holder_pronouns_0: 'elle',
		method: 'mercadopago',
		accept: 'on'
	});
	const buyMs = performance.now() - started;
	const location = buy.body?.type === 'redirect' ? String(buy.body.location) : '';
	const order = location.match(/\/entradas\/simular-pago\/([0-9a-f-]{36})/)?.[1];
	if (!order) {
		const status = buy.body?.status ?? buy.status;
		return {
			i,
			outcome: `rechazada ${status}`,
			message: failureText(buy.body?.data),
			buyMs,
			payMs: 0
		};
	}
	if (args['no-pay']) return { i, outcome: 'reservada', message: '', buyMs, payMs: 0 };
	const payStarted = performance.now();
	const pay = await action(`/entradas/simular-pago/${order}`, { outcome: 'approved' });
	const payMs = performance.now() - payStarted;
	const paid = pay.body?.type === 'redirect';
	return {
		i,
		outcome: paid ? 'pagada' : `pago ${pay.body?.status ?? pay.status}`,
		message: '',
		buyMs,
		payMs
	};
}

/** @param {number[]} xs @param {number} p */
const pct = (xs, p) => {
	if (!xs.length) return 0;
	const s = [...xs].sort((a, b) => a - b);
	return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};

console.log(
	`${N} intentos de compra de «${args.type}» en ${SECONDS} s contra ${base.origin} (evento ${args.event})…`
);
const gap = (SECONDS * 1000) / N;
const results = await Promise.all(
	Array.from(
		{ length: N },
		(_, i) => new Promise((resolve) => setTimeout(() => resolve(attempt(i)), Math.round(i * gap)))
	)
);

/** @type {Record<string, number>} */
const byOutcome = {};
for (const r of results) byOutcome[r.outcome] = (byOutcome[r.outcome] ?? 0) + 1;
console.log('Resultados:', byOutcome);
const messages = [...new Set(results.map((r) => r.message).filter(Boolean))];
if (messages.length) console.log('Mensajes de rechazo:', messages);
const buyMs = results.map((r) => r.buyMs);
const payMs = results.filter((r) => r.payMs).map((r) => r.payMs);
console.log(
	`Compra: p50 ${pct(buyMs, 50)} ms, p95 ${pct(buyMs, 95)} ms, máx ${pct(buyMs, 100)} ms` +
		(payMs.length ? ` · Pago simulado: p50 ${pct(payMs, 50)} ms, p95 ${pct(payMs, 95)} ms` : '')
);

// La base local: lo vendido de este tipo no pasa el cupo y no hay códigos de entrada repetidos.
const { db, dispose } = await openLocalD1({ migrate: false });
let failed = false;
try {
	const sold = await db
		.prepare(
			`SELECT COALESCE(SUM(quantity), 0) AS n FROM orders
			WHERE event_slug = ?1 AND ticket_type = ?2 AND status = 'approved'`
		)
		.bind(args.event, args.type)
		.first();
	const tickets = await db
		.prepare(
			`SELECT COUNT(*) AS n FROM tickets t JOIN orders o ON o.id = t.order_id
			WHERE o.event_slug = ?1 AND o.ticket_type = ?2 AND o.status = 'approved'`
		)
		.bind(args.event, args.type)
		.first();
	const dupes = await db
		.prepare(
			'SELECT COUNT(*) AS n FROM (SELECT code FROM tickets GROUP BY code HAVING COUNT(*) > 1)'
		)
		.first();
	const review = await db
		.prepare('SELECT COUNT(*) AS n FROM orders WHERE event_slug = ?1 AND needs_review IS NOT NULL')
		.bind(args.event)
		.first();
	const soldN = Number(sold?.n ?? 0);
	console.log(
		`Base local: ${soldN} vendidas de «${args.type}» (cupo ${CAPACITY}), ${tickets?.n} entradas, ` +
			`${dupes?.n} códigos repetidos, ${review?.n} órdenes en «Para revisar».`
	);
	if (soldN > CAPACITY) {
		console.error('✗ Se vendió de más.');
		failed = true;
	}
	if (Number(tickets?.n) !== soldN) {
		console.error('✗ Las entradas emitidas no coinciden con lo vendido.');
		failed = true;
	}
	if (Number(dupes?.n) > 0) {
		console.error('✗ Hay códigos de entrada repetidos.');
		failed = true;
	}
} finally {
	await dispose();
}
if (failed) process.exit(1);
console.log('✓ Sin sobreventa ni entradas repetidas.');
