/**
 * El texto (cuerpo) de un perfil guardado en la base → HTML seguro para la página pública.
 *
 * Reusa lo que ya existe:
 * - `renderPreviewHtml` (src/lib/utils/markdownPreview.js): el mismo markdown + GFM y los links
 *   `[[término]]` de la wiki que la vista previa del editor; saca los bloques `<script>`/`<style>`;
 * - `customRehype` (el mismo plugin que usa mdsvex): las menciones `@alguien` → link a su perfil;
 * - `rehypeProfileHtml` (./sanitize.js): `rehype-sanitize` con la lista corta de HTML, en el servidor.
 *
 * Las fichas viejas importan imágenes de su carpeta de medios con un bloque de mdsvex
 * (`<script>import foto from './media/<ficha>/5.webp'</script>` y después `src={foto}`): eso se
 * resuelve antes ({@link resolveMediaImports}) con las mismas URLs que usa el sitio hoy.
 */
import { rehype } from 'rehype';
import customRehype from '$lib/utils/customRehype.js';
import rehypeCallouts from '$lib/utils/callouts.js';
import { renderPreviewHtml } from '$lib/utils/markdownPreview.js';
import { tooDeepToRender } from '$lib/utils/htmlNesting.js';
import { rehypeProfileHtml, rehypeProfilePageHtml } from './sanitize.js';

/** `import foto from './media/Drux/1.webp'` (también con `$lib/posts/amigues/media/...`). */
const IMPORT = /import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+)['"]/g;

/**
 * El contenido de cada bloque `<script …>…</script>` del texto, buscado como texto y no con una
 * expresión regular (así no hay variantes de la etiqueta de cierre que se escapen). Solo sirve para
 * leer los imports de imágenes: el HTML que sale lo limpia igual `rehype-sanitize`.
 *
 * @param {string} body
 * @returns {string[]}
 */
export function scriptBlocks(body) {
	const lower = body.toLowerCase();
	/** @type {string[]} */
	const blocks = [];
	let at = 0;
	while ((at = lower.indexOf('<script', at)) !== -1) {
		const next = lower[at + 7];
		if (next !== undefined && !/[\s>/]/.test(next)) {
			at += 7;
			continue;
		}
		const open = lower.indexOf('>', at);
		if (open === -1) break;
		const close = lower.indexOf('</script', open);
		if (close === -1) break;
		blocks.push(body.slice(open + 1, close));
		at = close + 8;
	}
	return blocks;
}

/**
 * Los nombres que el bloque de mdsvex importa de la carpeta de medios (`foto1`) y la URL de cada
 * imagen. También para mostrar una imagen suelta del texto (`src={foto1}`), como «Fotos sin
 * descripción» del panel.
 *
 * @param {string} body
 * @param {(file: string, path: string) => string | undefined} resolveMedia
 * @returns {Map<string, string>}
 */
export function mediaImportNames(body, resolveMedia) {
	/** @type {Map<string, string>} */
	const names = new Map();
	for (const block of scriptBlocks(body)) {
		for (const m of block.matchAll(IMPORT)) {
			const file = m[2].split('/').pop() ?? '';
			if (!/\/media\//.test(m[2])) continue;
			const url = resolveMedia(file, m[2]);
			if (url) names.set(m[1], url);
		}
	}
	return names;
}

/**
 * Reemplaza `{nombre}` por la URL de la imagen que el bloque de mdsvex importa con ese nombre.
 * Las expresiones que no son una imagen importada quedan como estaban (se ven como texto).
 *
 * @param {string} body
 * @param {(file: string, path: string) => string | undefined} resolveMedia nombre de archivo (y
 *   la ruta completa del import) → URL
 * @returns {string}
 */
export function resolveMediaImports(body, resolveMedia) {
	const names = mediaImportNames(body, resolveMedia);
	if (!names.size) return body;
	// Como atributo (`src={foto}`) va entre comillas, para que el markdown lo lea como HTML.
	return body
		.replace(/=\s*\{\s*([A-Za-z_$][\w$]*)\s*\}/g, (all, name) =>
			names.has(name) ? `="${names.get(name)}"` : all
		)
		.replace(/\{\s*([A-Za-z_$][\w$]*)\s*\}/g, (all, name) => names.get(name) ?? all);
}

/**
 * Los procesadores (se arman una vez): el de los textos en general y el de la página de un perfil,
 * que pide primero la primera imagen (./sanitize.js).
 * @param {any} preset un preset de ./sanitize.js (ver el `any` ahí)
 */
const makeProcessor = (preset) =>
	rehype()
		.data('settings', { fragment: true })
		.use(preset)
		// Los avisos (`> [!aviso] Título`), sobre el árbol ya limpio: solo suma clases propias.
		.use(rehypeCallouts)
		// El plugin de mdsvex está tipado para otra versión de unified: es el mismo árbol hast.
		.use(/** @type {any} */ (customRehype))
		.freeze();
const processor = makeProcessor(rehypeProfileHtml);
const profilePageProcessor = makeProcessor(rehypeProfilePageHtml);

/**
 * @param {string | undefined | null} body markdown (con el HTML corto que usan las fichas)
 * @param {{
 *   resolveMedia?: (file: string, path: string) => string | undefined,
 *   firstImageEager?: boolean
 * }} [opts] `firstImageEager`: la página de un perfil (la primera imagen se pide primero)
 * @returns {Promise<string>} HTML limpio
 */
export async function renderProfileBody(
	body,
	{ resolveMedia = () => undefined, firstImageEager = false } = {}
) {
	const text = String(body ?? '').trim();
	if (!text) return '';
	// Las notas al pie sin prefijo en sus `id`: se lo pone la limpieza (./sanitize.js).
	const html = renderPreviewHtml(resolveMediaImports(text, resolveMedia), { clobberPrefix: '' });
	// Miles de elementos uno adentro de otro rompen rehype (se queda sin pila): vacío, no un error.
	if (tooDeepToRender(html, 'corta')) return '';
	return String(await (firstImageEager ? profilePageProcessor : processor).process(html));
}
