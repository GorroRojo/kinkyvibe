/**
 * El cron de mails (`POST /api/cron/recordatorios`) con la conciliación con Mercado Pago que
 * falla: la corrida sigue y termina bien (los demás mails salen igual), pero si la conciliación
 * tiró o se cortó por fallas seguidas, sale el aviso «Fallas en compras» (`conciliacion`). Si no,
 * nadie se enteraba: el cron respondía 200 y la vigilancia de las tareas lo veía andar.
 * D1 de miniflare; nada de compras de verdad.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const envVars = vi.hoisted(() => /** @type {Record<string, string>} */ ({}));
const mocks = vi.hoisted(() => ({
	/** @type {() => Promise<unknown>} */
	reconcile: async () => ({ skipped: 'sin-mp' }),
	/** @type {any[]} */
	reports: []
}));

vi.mock('$env/dynamic/private', () => ({ env: envVars }));
vi.mock('$lib/server/series/web.js', () => ({ runSeriesCron: async () => null }));
vi.mock('$lib/server/sigo/cron.js', () => ({ runSigoCron: async () => null }));
vi.mock('$lib/server/telegram/commandsSync.js', () => ({ syncBotCommands: async () => 'skip' }));
vi.mock('$lib/server/tickets/reconcile.js', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	reconcilePendingPayments: () => mocks.reconcile()
}));
vi.mock('$lib/server/telegram/purchaseAlerts.js', async (importOriginal) => ({
	.../** @type {object} */ (await importOriginal()),
	reportPurchaseFailure: async (/** @type {any} */ input) => {
		mocks.reports.push(input.code);
	}
}));

import { createTestDB, resetDB } from '$lib/server/db/testing.js';
import { clearFlagCache } from '$lib/server/flags.js';
import { reconcileFailed } from '$lib/server/tickets/reconcile.js';
import { POST } from './+server.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

/** @type {Awaited<ReturnType<typeof createTestDB>>} */
let t;
beforeAll(async () => {
	t = await createTestDB();
});
afterAll(async () => {
	await t?.dispose();
});

const SECRET = 'secreto-de-prueba-inventado-123';

beforeEach(async () => {
	await resetDB(t.db);
	clearFlagCache();
	mocks.reports = [];
	for (const k of Object.keys(envVars)) delete envVars[k];
	Object.assign(envVars, { CRON_SECRET: SECRET });
	for (const level of /** @type {const} */ (['log', 'warn', 'error'])) {
		const spy = vi.spyOn(console, level).mockImplementation(() => {});
		onTestFinished(() => spy.mockRestore());
	}
});

async function run() {
	const res = await POST(
		/** @type {any} */ ({
			request: new Request('https://kinkyvibe.ar/api/cron/recordatorios', {
				method: 'POST',
				headers: { 'x-cron-secret': SECRET }
			}),
			platform: t.platform,
			url: new URL('https://kinkyvibe.ar/api/cron/recordatorios'),
			fetch: async () => {
				throw new Error('sin red en la prueba');
			}
		})
	);
	return res.status;
}

describe('reconcileFailed', () => {
	it('avisa si tiró o si se cortó por fallas seguidas', () => {
		expect(reconcileFailed(new Error('D1_ERROR'))).toBe(true);
		expect(reconcileFailed({ checked: 3, approved: 0, updated: 0, failed: 3, stopped: true })).toBe(
			true
		);
	});
	it('no avisa por una orden suelta, sin MP o sin nada para mirar', () => {
		expect(reconcileFailed({ checked: 4, approved: 1, updated: 0, failed: 1 })).toBe(false);
		expect(reconcileFailed({ skipped: 'sin-mp' })).toBe(false);
		expect(reconcileFailed(undefined)).toBe(false);
	});
});

describe('el cron con la conciliación', () => {
	it('si la conciliación tira, la corrida termina bien y sale el aviso', async () => {
		mocks.reconcile = async () => {
			throw new Error('D1_ERROR: inventado');
		};
		expect(await run()).toBe(200);
		expect(mocks.reports).toEqual(['conciliacion']);
	});

	it('si se corta por fallas seguidas con MP, también avisa', async () => {
		mocks.reconcile = async () => ({
			checked: 3,
			approved: 0,
			updated: 0,
			failed: 3,
			stopped: true
		});
		expect(await run()).toBe(200);
		expect(mocks.reports).toEqual(['conciliacion']);
	});

	it('una corrida normal no avisa', async () => {
		mocks.reconcile = async () => ({ checked: 2, approved: 1, updated: 0, failed: 0 });
		expect(await run()).toBe(200);
		expect(mocks.reports).toEqual([]);
	});
});
