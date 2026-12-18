import { describe, expect, it } from 'vitest';
import { buildReminderEmail, buildTicketEmail } from './email.js';
import { fixtureOrder, fixtureTickets } from './email.fixtures.js';

// La línea de la devolución en los mails (refundDeadline.js). Evento el sábado 10/10: se puede
// pedir hasta el sábado 3/10 a las 23:59 (vie 9, jue 8, mié 7, mar 6, sáb 3).
const EVENT = { title: 'Fiesta de prueba', start: '2026-10-10T22:00:00-03:00' };
const LINE = 'Podés pedir la devolución hasta el sábado 3 de octubre.';
const BEFORE = Date.parse('2026-10-03T23:00:00-03:00');
const AFTER = Date.parse('2026-10-04T00:00:00-03:00');
const common = {
	tickets: fixtureTickets(),
	typeName: 'General',
	origin: 'https://kinkyvibe.example',
	contactEmail: 'contacto@example.com'
};
const reminder = /** @type {const} */ ({ kind: 'hours_before', hours: 48, enabled: true });

describe('mails: la línea de la devolución', () => {
	it('entradas pagas antes del vencimiento: la línea, después del precio (HTML y texto)', () => {
		const m = buildTicketEmail({ ...common, order: fixtureOrder(), event: EVENT, now: BEFORE });
		expect(m.html).toContain(`<p>${LINE}</p>`);
		expect(m.html.indexOf(LINE)).toBeGreaterThan(m.html.indexOf('Total: '));
		expect(m.html.indexOf(LINE)).toBeLessThan(m.html.indexOf('Devoluciones y cambios'));
		expect(m.text).toMatch(new RegExp(`\\nTotal: [^\\n]+\\n\\n${LINE}\\n`));
	});

	it('después del vencimiento, nada (nunca «ya no tiene devolución»)', () => {
		const m = buildTicketEmail({ ...common, order: fixtureOrder(), event: EVENT, now: AFTER });
		for (const s of [m.html, m.text]) {
			expect(s).not.toContain('Podés pedir la devolución');
			expect(s).not.toContain('ya no tiene devolución');
		}
	});

	it('entradas gratis: nada', () => {
		const order = fixtureOrder({
			payment_method: 'gratis',
			unit_price: 0,
			fondo_amount: 0,
			discount_code: null,
			discount_amount: 0,
			surcharge_amount: 0,
			subtotal: 0,
			total: 0
		});
		const m = buildTicketEmail({ ...common, order, event: EVENT, now: BEFORE });
		expect(m.text).not.toContain('Podés pedir la devolución');
	});

	it('el recordatorio: la línea mientras se puede, nada después', () => {
		const input = { ...common, order: fixtureOrder(), event: EVENT, reminder };
		const before = buildReminderEmail({ ...input, now: BEFORE });
		expect(before.html).toContain(`<p>${LINE}</p>`);
		expect(before.text).toContain(LINE);
		const after = buildReminderEmail({ ...input, now: AFTER });
		expect(after.text).not.toContain('devolución hasta');
		expect(after.text).not.toContain('ya no tiene devolución');
	});

	it('el recordatorio de una parte cuenta desde el taller comprado (`purchaseStart`)', () => {
		const m = buildReminderEmail({
			...common,
			order: fixtureOrder(),
			reminder,
			// La parte 2, una semana después; el taller (parte 1) es el sábado 10/10.
			event: { ...EVENT, start: '2026-10-17T22:00:00-03:00' },
			purchaseStart: EVENT.start,
			now: Date.parse('2026-10-05T12:00:00-03:00')
		});
		expect(m.text).not.toContain('Podés pedir la devolución');
		const early = buildReminderEmail({
			...common,
			order: fixtureOrder(),
			reminder,
			event: { ...EVENT, start: '2026-10-17T22:00:00-03:00' },
			purchaseStart: EVENT.start,
			now: BEFORE
		});
		expect(early.text).toContain(LINE);
	});
});

describe('mail «Reembolsamos tu compra»: el monto', () => {
	it('dice lo que se devuelve ahora: lo pagado (entradas y extras) menos el reembolso parcial previo', async () => {
		const { buildRefundEmail } = await import('./email.js');
		const base = fixtureOrder();
		const order = { ...base, extras_amount: 3000, refunded_amount: 2000 };
		const m = buildRefundEmail({
			order,
			event: EVENT,
			typeName: 'General',
			contactEmail: 'contacto@example.com'
		});
		const amount = Number(base.total) + 3000 - 2000;
		const { formatARS } = await import('$lib/utils/money.js');
		const ars = formatARS(amount);
		expect(m.text).toContain(`reembolso de ${ars} de tu compra`);
		expect(m.html).toContain(`reembolso de ${ars} de tu compra`);
	});
});
