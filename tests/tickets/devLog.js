/**
 * La salida de `vite dev` de este juego, guardada en un archivo (playwright.tickets.config.js la
 * pasa por `tee`). Sin RESEND_API_KEY, en dev los mails no salen y se resumen en la consola
 * (`deliver` en src/lib/server/tickets/index.js): así una prueba lee el código para entrar, como
 * haría quien prueba en local (docs/cuentas.md).
 */
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from '@playwright/test';

export const DEV_LOG = path.join(os.tmpdir(), 'kinkyvibe-e2e-tickets-dev.log');

/** Lo que tiene el archivo ahora ('' si todavía no existe). */
export function readDevLog() {
	try {
		return readFileSync(DEV_LOG, 'utf8');
	} catch {
		return '';
	}
}

/**
 * Espera el primer código para entrar que aparezca en el log después de `from` (largo del log
 * antes de pedirlo). Las pruebas de este juego van de a una (`workers: 1`).
 *
 * @param {number} from
 * @returns {Promise<string>}
 */
export async function waitForLoginCode(from) {
	let code = '';
	await expect
		.poll(
			() => {
				code = /Código \(login\): (\d{6})/.exec(readDevLog().slice(from))?.[1] ?? '';
				return code;
			},
			{ message: 'el código para entrar en la salida de vite dev', timeout: 15_000 }
		)
		.not.toBe('');
	return code;
}
