/**
 * Tablas que se desplazan de costado, alcanzables con el teclado (WCAG 2.1.1; auditoría de
 * accesibilidad de diciembre, B8). En el celu, una tabla ancha del panel se mueve adentro de su
 * `.kv-table-wrap` (panel.scss); sin foco, quien usa teclado no la podía mover (axe
 * `scrollable-region-focusable`).
 *
 * `use:scrollableTables` en la raíz del panel mira cada `.kv-table-wrap` (las de ahora y las que
 * aparecen al navegar) y, solo mientras no entra en el ancho, la vuelve una región con nombre que
 * recibe el foco (`tabindex="0"`, `role="region"`, `aria-label`): con el foco adentro, ← y → la
 * mueven. Si entra, no le agrega nada (no suma una parada de Tab de más).
 */

const MARK = 'data-kv-scroll';

/**
 * El nombre de la región: el `<caption>` de la tabla o, si no tiene, el título más cercano de su
 * tarjeta o sección.
 *
 * @param {HTMLElement} wrap
 * @returns {string}
 */
export function tableLabel(wrap) {
	const caption = wrap.querySelector('caption')?.textContent?.trim();
	if (caption) return `Tabla: ${caption}`;
	const heading = wrap
		.closest('section, article, .kv-card, details')
		?.querySelector('h2, h3, h4, summary')
		?.textContent?.trim()
		.replace(/\s+/g, ' ');
	return heading ? `Tabla: ${heading}` : 'Tabla';
}

/**
 * Pone o saca los atributos según si la tabla se desplaza. No toca un `tabindex`/`role` que la
 * página haya puesto a propósito.
 *
 * @param {HTMLElement} wrap
 */
export function syncScrollable(wrap) {
	const scrolls = wrap.scrollWidth > wrap.clientWidth + 1;
	const ours = wrap.hasAttribute(MARK);
	if (scrolls && !ours && !wrap.hasAttribute('tabindex')) {
		wrap.setAttribute(MARK, '');
		wrap.setAttribute('tabindex', '0');
		wrap.setAttribute('role', 'region');
		wrap.setAttribute('aria-label', tableLabel(wrap));
	} else if (scrolls && ours) {
		wrap.setAttribute('aria-label', tableLabel(wrap));
	} else if (!scrolls && ours) {
		for (const a of [MARK, 'tabindex', 'role', 'aria-label']) wrap.removeAttribute(a);
	}
}

/**
 * Svelte action.
 *
 * @param {HTMLElement} root
 */
export function scrollableTables(root) {
	if (typeof window === 'undefined') return {};
	/** @type {Set<HTMLElement>} */
	const seen = new Set();
	const ro =
		typeof ResizeObserver === 'function'
			? new ResizeObserver((entries) => {
					for (const e of entries) syncScrollable(/** @type {HTMLElement} */ (e.target));
				})
			: null;

	function scan() {
		for (const wrap of /** @type {NodeListOf<HTMLElement>} */ (
			root.querySelectorAll('.kv-table-wrap')
		)) {
			if (!seen.has(wrap)) {
				seen.add(wrap);
				ro?.observe(wrap);
			}
			syncScrollable(wrap);
		}
		for (const wrap of seen) {
			if (!wrap.isConnected) {
				ro?.unobserve(wrap);
				seen.delete(wrap);
			}
		}
	}

	/** @type {number | undefined} */
	let queued;
	const queue = () => {
		if (queued === undefined) queued = requestAnimationFrame(() => ((queued = undefined), scan()));
	};
	const mo = new MutationObserver(queue);
	mo.observe(root, { childList: true, subtree: true });
	window.addEventListener('resize', queue);
	scan();

	return {
		destroy() {
			mo.disconnect();
			ro?.disconnect();
			window.removeEventListener('resize', queue);
			if (queued !== undefined) cancelAnimationFrame(queued);
		}
	};
}
