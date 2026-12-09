import { linkPreviewData } from '$lib/server/linkPreview.js';
import { publicBot } from '$lib/server/telegram/web.js';
import { lecturaAjustesEnabled } from '$lib/server/flags.js';

/**
 * La vista previa al compartir de las páginas públicas (docs/compartir.md): los textos del panel y
 * la dirección de cada tarjeta dibujada con las portadas. Recordado unos segundos por isolate
 * (src/lib/server/linkPreview.js). No lee `url`: si lo leyera, se volvería a correr con cada
 * cambio de filtros de las listas. `bot`: el bot de Telegram para el pie y el calendario
 * (`publicBot`), o `null` con el bot apagado. `lecturaAjustes`: el interruptor del prototipo de
 * ajustes de lectura (docs/estilo.md).
 * @type {import('./$types').LayoutServerLoad}
 */
export async function load({ platform }) {
	const [linkPreview, bot, lecturaAjustes] = await Promise.all([
		linkPreviewData(platform),
		publicBot(platform),
		lecturaAjustesEnabled(platform)
	]);
	return { linkPreview, bot, lecturaAjustes };
}
