/**
 * Las notas al pie de Markdown en el navegador (docs/enlaces.md): el número de una nota
 * (`<a data-footnote-ref aria-controls="…">`) tiene al lado una copia de la nota
 * (`.nota-al-lado`, $lib/utils/markdownExtras.js).
 *
 * - Si la nota se ve al costado (pantalla ancha), tocar el número no salta al final: la resalta.
 * - Si no (el celu), la abre ahí mismo, debajo de la línea, y otro toque la cierra
 *   (`aria-expanded` en el número).
 * - Sin JS (o con Ctrl/Cmd/Shift o la rueda), el número sigue siendo el link a la lista del final.
 *
 * Va una sola vez para todo el sitio, en el `click` del documento (src/routes/+layout.svelte).
 *
 * @param {MouseEvent} event
 */
export function onFootnoteClick(event) {
	if (event.defaultPrevented || event.button !== 0) return;
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	const target = /** @type {Element | null} */ (event.target);
	const link = target?.closest?.('a[data-footnote-ref][aria-controls]');
	if (!link) return;
	const note = document.getElementById(link.getAttribute('aria-controls') ?? '');
	if (!note?.classList.contains('nota-al-lado')) return;
	event.preventDefault();
	if (getComputedStyle(note).float !== 'none') {
		// Al costado ya se ve: un resaltado corto para encontrarla (de nuevo si ya estaba).
		note.classList.remove('nota-resaltada');
		void note.offsetWidth;
		note.classList.add('nota-resaltada');
		return;
	}
	const open = !note.classList.contains('nota-abierta');
	note.classList.toggle('nota-abierta', open);
	link.setAttribute('aria-expanded', String(open));
}
