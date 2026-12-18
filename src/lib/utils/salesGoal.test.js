/**
 * Meta de venta de un evento: leerla del frontmatter, el formulario, lo neto (lo cobrado menos la
 * comisión de Mercado Pago) y el avance contra la meta. Datos inventados.
 */
import { describe, expect, it } from 'vitest';
import { formatARS } from './money.js';
import {
	GOAL_MAX,
	describeSalesGoal,
	goalFromForm,
	goalProgress,
	goalToForm,
	netRevenue,
	orderMpFee,
	orderRevenue,
	parseSalesGoal,
	paymentMpFee,
	paymentRevenue,
	salesGoalProblem,
	storedSalesGoal
} from './salesGoal.js';
import { mpSurcharge } from './tickets.js';

describe('parseSalesGoal', () => {
	it('lee la forma guardada (plata o entradas)', () => {
		expect(parseSalesGoal('plata:250000')).toEqual({ kind: 'plata', value: 250000 });
		expect(parseSalesGoal('entradas:30')).toEqual({ kind: 'entradas', value: 30 });
		expect(parseSalesGoal(' Plata : 250.000 ')).toEqual({ kind: 'plata', value: 250000 });
	});

	it('acepta la forma de mapa escrita a mano en el frontmatter (una sola clave)', () => {
		expect(parseSalesGoal({ plata: 180000 })).toEqual({ kind: 'plata', value: 180000 });
		expect(parseSalesGoal({ entradas: '40' })).toEqual({ kind: 'entradas', value: 40 });
		expect(parseSalesGoal({ plata: 1, entradas: 2 })).toBeNull();
	});

	it('lo que no se entiende es sin meta (nunca tira)', () => {
		for (const raw of [
			undefined,
			null,
			'',
			'plata',
			'plata:',
			'plata:0',
			'plata:-5',
			'plata:12,5',
			'cupo:30',
			'entradas:abc',
			`entradas:${GOAL_MAX.entradas + 1}`,
			42,
			[],
			{ cupo: 3 }
		])
			expect(parseSalesGoal(raw)).toBeNull();
	});

	it('salesGoalProblem: nada si no hay meta o está bien; un mensaje si está rota', () => {
		expect(salesGoalProblem(undefined)).toBeNull();
		expect(salesGoalProblem('')).toBeNull();
		expect(salesGoalProblem('entradas:30')).toBeNull();
		expect(salesGoalProblem('entradas:0')).toMatch(/entero mayor a 0/);
	});

	it('storedSalesGoal y describeSalesGoal', () => {
		expect(storedSalesGoal({ kind: 'plata', value: 250000 })).toBe('plata:250000');
		expect(storedSalesGoal(null)).toBe('');
		expect(describeSalesGoal({ kind: 'plata', value: 250000 })).toBe(formatARS(250000));
		expect(describeSalesGoal({ kind: 'entradas', value: 1 })).toBe('1 entrada');
		expect(describeSalesGoal({ kind: 'entradas', value: 30 })).toBe('30 entradas');
	});
});

describe('formulario «Meta»', () => {
	it('sin meta no es un error', () => {
		expect(goalFromForm('', '123')).toEqual({ goal: null, error: '' });
	});

	it('plata y entradas válidas', () => {
		expect(goalFromForm('plata', '250.000')).toEqual({
			goal: { kind: 'plata', value: 250000 },
			error: ''
		});
		expect(goalFromForm('entradas', ' 30 ')).toEqual({
			goal: { kind: 'entradas', value: 30 },
			error: ''
		});
	});

	it('errores en voseo, según la medida', () => {
		expect(goalFromForm('plata', '').error).toBe(
			'Meta: escribí cuánta plata querés juntar, en pesos enteros (mayor a 0).'
		);
		expect(goalFromForm('entradas', '0').error).toBe(
			'Meta: escribí cuántas entradas querés vender (un número entero mayor a 0).'
		);
		expect(goalFromForm('plata', String(GOAL_MAX.plata * 10)).error).toMatch(/sobra un cero/);
		expect(goalFromForm('entradas', '1000000').error).toMatch(/sobra un cero/);
	});

	it('goalToForm: los campos para una meta guardada', () => {
		expect(goalToForm('plata:250000')).toEqual({ kind: 'plata', value: '250000' });
		expect(goalToForm('roto')).toEqual({ kind: '', value: '' });
	});
});

describe('lo neto: lo cobrado menos la comisión de Mercado Pago', () => {
	it('la comisión de una orden es su recargo si pagó con Mercado Pago; si no, 0', () => {
		expect(orderMpFee({ payment_method: 'mercadopago', surcharge_amount: 360 })).toBe(360);
		for (const m of ['transferencia', 'efectivo', 'otro', 'gratis']) {
			expect(orderMpFee({ payment_method: m, surcharge_amount: 360 })).toBe(0);
		}
		expect(orderMpFee({ payment_method: 'mercadopago', surcharge_amount: null })).toBe(0);
	});

	it('el recargo es justo lo que se queda MP: lo neto de una compra con MP es la base', () => {
		// Base $ 17.600 con 2 %: el recargo ($ 360) se calcula para que, después de la comisión,
		// quede la base (docs/tickets.md, «Precio: fondo, código y recargo»).
		const surcharge = mpSurcharge(17600, 200);
		expect(surcharge).toBe(360);
		const order = { payment_method: 'mercadopago', surcharge_amount: surcharge };
		expect(netRevenue({ revenue: 17600 + surcharge, mpFee: orderMpFee(order) })).toBe(17600);
	});

	it('netRevenue: recaudado − comisión, nunca negativo', () => {
		expect(netRevenue({ revenue: 100000, mpFee: 2000 })).toBe(98000);
		expect(netRevenue({ revenue: 0, mpFee: 0 })).toBe(0);
		expect(netRevenue({ revenue: 10, mpFee: 50 })).toBe(0);
	});
});

describe('lo cobrado aparte con una diferencia (decisión 0062)', () => {
	it('orderRevenue suma `charged_amount`; paymentRevenue es solo lo del pago de la orden', () => {
		const o = { total: 10000, refunded_amount: 1500, charged_amount: 4000 };
		expect(paymentRevenue(o)).toBe(8500);
		expect(orderRevenue(o)).toBe(12500);
		expect(orderRevenue({ total: 10000 })).toBe(10000);
		// Todo devuelto del pago de la orden: queda lo cobrado aparte.
		expect(orderRevenue({ total: 5000, refunded_amount: 9000, charged_amount: 2000 })).toBe(2000);
	});

	it('orderMpFee suma la comisión de las diferencias, sea cual sea el medio de la orden', () => {
		expect(
			orderMpFee({ payment_method: 'transferencia', surcharge_amount: 0, charged_fee_amount: 300 })
		).toBe(300);
		expect(
			orderMpFee({
				payment_method: 'mercadopago',
				surcharge_amount: 360,
				mp_fee_amount: 350,
				charged_fee_amount: 150
			})
		).toBe(500);
	});

	it('paymentMpFee es solo la del pago de la orden (real o, si no la informó, el recargo)', () => {
		const o = {
			payment_method: 'mercadopago',
			surcharge_amount: 360,
			mp_fee_amount: 350,
			charged_fee_amount: 150
		};
		expect(paymentMpFee(o)).toBe(350);
		expect(paymentMpFee({ ...o, mp_fee_amount: null })).toBe(360);
		expect(paymentMpFee({ ...o, payment_method: 'transferencia' })).toBe(0);
		expect(orderMpFee(o)).toBe(paymentMpFee(o) + 150);
	});
});

describe('goalProgress', () => {
	it('plata: lo NETO (recaudado − comisión de MP) contra la meta, con el porcentaje', () => {
		const p = goalProgress('plata:250000', { sold: 23, revenue: 183600, mpFee: 3600 });
		expect(p).toEqual({
			kind: 'plata',
			current: 180000,
			target: 250000,
			pct: 72,
			reached: false,
			text: `${formatARS(180000)} netos de ${formatARS(250000)} (72 %)`,
			// Sin `mpFeeEstimated`, nada es estimado (la comisión es la que informó MP).
			estimate: null,
			estimateText: ''
		});
	});

	it('plata: la comisión puede ser lo que falta para llegar', () => {
		expect(goalProgress('plata:100000', { sold: 10, revenue: 100000, mpFee: 0 })?.reached).toBe(
			true
		);
		const p = goalProgress('plata:100000', { sold: 10, revenue: 100000, mpFee: 1500 });
		expect(p).toMatchObject({ current: 98500, pct: 99, reached: false });
	});

	it('entradas: «23 de 30 entradas» (la comisión no cuenta)', () => {
		const p = goalProgress({ kind: 'entradas', value: 30 }, { sold: 23, revenue: 999, mpFee: 50 });
		expect(p?.text).toBe('23 de 30 entradas');
		expect(p?.pct).toBe(77);
		expect(p?.reached).toBe(false);
		expect(goalProgress('entradas:1', { sold: 0, revenue: 0, mpFee: 0 })?.text).toBe(
			'0 de 1 entrada'
		);
	});

	it('pasarse de la meta: más de 100 % y cumplida', () => {
		const p = goalProgress('entradas:20', { sold: 25, revenue: 0, mpFee: 0 });
		expect(p?.pct).toBe(125);
		expect(p?.reached).toBe(true);
	});

	it('sin meta (o rota): null, para mostrar el cupo como siempre', () => {
		const totals = { sold: 3, revenue: 100, mpFee: 0 };
		expect(goalProgress(null, totals)).toBeNull();
		expect(goalProgress('', totals)).toBeNull();
		expect(goalProgress('plata:0', totals)).toBeNull();
	});
});

describe('meta de ganancia', () => {
	const totals = { sold: 10, revenue: 200000, mpFee: 4000 };
	it('se guarda y se lee como las otras (sin migración: es texto)', () => {
		expect(parseSalesGoal('ganancia:150000')).toEqual({ kind: 'ganancia', value: 150000 });
		expect(storedSalesGoal({ kind: 'ganancia', value: 150000 })).toBe('ganancia:150000');
		expect(describeSalesGoal({ kind: 'ganancia', value: 150000 })).toBe(
			`${formatARS(150000)} de ganancia`
		);
		expect(goalFromForm('ganancia', '').error).toBe(
			'Meta: escribí cuánta ganancia querés, en pesos enteros (mayor a 0).'
		);
	});

	it('estimada mientras la cuenta está abierta; con pérdida, la barra en 0', () => {
		const p = goalProgress('ganancia:150000', {
			...totals,
			profit: { amount: 80000, closed: false, noExpenses: false }
		});
		expect(p).toMatchObject({ kind: 'ganancia', current: 80000, pct: 53, estimate: 'all' });
		expect(p?.text).toBe(`${formatARS(80000)} de ganancia estimada de ${formatARS(150000)} (53 %)`);
		expect(p?.estimateText).toMatch(/gastos cargados/);
		const loss = goalProgress('ganancia:150000', {
			...totals,
			profit: { amount: -5000, closed: false, noExpenses: false }
		});
		expect(loss?.pct).toBe(0);
		expect(loss?.text.startsWith('−')).toBe(true);
	});

	it('sin la cuenta guardada: lo que cobra el lugar con su regla por defecto', () => {
		const p = goalProgress('ganancia:150000', {
			...totals,
			profit: { amount: 70000, closed: false, noExpenses: false, venueDefault: true }
		});
		expect(p?.estimateText).toMatch(/regla por defecto/);
	});

	it('cerrada: la ganancia del cierre, sin «estimada»', () => {
		const p = goalProgress('ganancia:150000', {
			...totals,
			profit: { amount: 160000, closed: true, noExpenses: false }
		});
		expect(p).toMatchObject({ reached: true, estimate: null, estimateText: '' });
		expect(p?.text).toBe(`${formatARS(160000)} de ganancia de ${formatARS(150000)} (107 %)`);
	});

	it('sin la ganancia (Gastos y reparto apagado): null, como sin meta', () => {
		expect(goalProgress('ganancia:150000', totals)).toBeNull();
	});
});
