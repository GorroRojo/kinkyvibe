/**
 * El nombre de un perfil no se sale de la pantalla en el celu (auditoría de accesibilidad de
 * diciembre, B5; WCAG 1.4.10). Con `grid-template-columns: 4em 1fr` la columna del nombre no bajaba
 * del ancho de su palabra más larga: a 390 px «DemonWeb» cortaba la foto a la izquierda y el
 * nombre a la derecha.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileString } from 'sass';

const source = readFileSync(new URL('./ProfileHeader.svelte', import.meta.url), 'utf8');
const css = compileString(source.match(/<style lang="scss">([\s\S]*)<\/style>/)?.[1] ?? '').css;
/** El cuerpo de la primera regla con exactamente ese selector. */
const rule = (/** @type {string} */ selector) =>
	[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[1].trim() === selector)?.[2] ?? '';

describe('ProfileHeader en pantallas angostas', () => {
	it('la columna del nombre puede ser más angosta que su palabra más larga', () => {
		expect(rule('.profile-header')).toMatch(/grid-template-columns: 4em minmax\(0, 1fr\)/);
	});

	it('el nombre se corta dentro de la palabra solo si no entra', () => {
		expect(rule('.profile-name')).toMatch(/overflow-wrap: anywhere/);
	});
});
