/**
 * La URL de la imagen de una serie: un archivo de src/lib/assets o la imagen de un evento
 * (`calendario:<evento>/<archivo>`), como sale en este deploy. Sobre archivos reales.
 */
import { describe, expect, it } from 'vitest';
import { seriesImageURL } from './index.js';
import { legacyAssetURL, legacyMediaURL } from '$lib/utils/legacyMedia.js';

describe('seriesImageURL', () => {
	// Las imágenes viejas ya no están en el repo: su copia en la biblioteca ($lib/utils/legacyMedia.js).
	it('un archivo de src/lib/assets', async () => {
		const url = await seriesImageURL('picantearla-miniatura.webp');
		expect(url).toMatch(/\/media\/img\/[0-9a-f]{64}\.webp$/);
		expect(url).toBe(legacyAssetURL('picantearla-miniatura.webp'));
	});
	it('la imagen de un evento, sin copiarla', async () => {
		const url = await seriesImageURL('calendario:colectiver-2026-08/1.webp');
		expect(url).toMatch(/\/media\/img\/[0-9a-f]{64}\.webp$/);
		expect(url).toBe(legacyMediaURL('calendario', 'colectiver-2026-08', '1.webp'));
	});
	it('nada, o algo que no existe: undefined', async () => {
		expect(await seriesImageURL(undefined)).toBeUndefined();
		expect(await seriesImageURL('calendario:no-existe-este-evento/1.webp')).toBeUndefined();
		expect(await seriesImageURL('no-existe-esta-imagen.webp')).toBeUndefined();
	});
});

describe('editionCover: una serie sin imagen propia usa la portada de su última edición', () => {
	const ed = (/** @type {string} */ slug, /** @type {string | undefined} */ featured) =>
		/** @type {any} */ ({
			slug,
			title: slug,
			start: '',
			status: '',
			path: '',
			number: 1,
			...(featured ? { featured } : {})
		});

	it('la más nueva que tenga portada', async () => {
		const { editionCover } = await import('./index.js');
		const a = '/media/img/' + 'a'.repeat(64) + '.webp';
		const b = '/media/img/' + 'b'.repeat(64) + '.webp';
		expect(editionCover([ed('uno', a), ed('dos', b), ed('tres')])).toBe(b);
		expect(editionCover([ed('uno'), ed('dos')])).toBeUndefined();
		expect(editionCover([])).toBeUndefined();
	});
});
