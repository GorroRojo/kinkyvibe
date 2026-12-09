/**
 * Los íconos de los avisos (callouts.js) son los de `@lucide/svelte`, el paquete que usa el sitio:
 * si el paquete cambia un ícono, esta prueba avisa para regenerarlos.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CALLOUT_ICONS, CALLOUT_TYPE_ICONS, CALLOUT_TYPES } from './callouts.js';

/** Los nodos de un ícono tal como están en el paquete. @param {string} name */
function packageNodes(name) {
	const index = import.meta.resolve('@lucide/svelte');
	const src = readFileSync(fileURLToPath(new URL(`./icons/${name}.svelte`, index)), 'utf8');
	const m = src.match(/(?:const iconData|export const __iconData) = (\{.*?\});/s);
	if (!m) throw new Error(`sin datos para ${name}`);
	return JSON.parse(m[1]).node;
}

describe('CALLOUT_ICONS', () => {
	it.each(Object.keys(CALLOUT_ICONS))('«%s» es igual al del paquete', (name) => {
		expect(CALLOUT_ICONS[name]).toEqual(packageNodes(name));
	});

	it('cada tipo conocido tiene su ícono', () => {
		expect(Object.keys(CALLOUT_TYPE_ICONS)).toEqual(Object.keys(CALLOUT_TYPES));
		for (const name of Object.values(CALLOUT_TYPE_ICONS))
			expect(CALLOUT_ICONS).toHaveProperty([name]);
	});
});
