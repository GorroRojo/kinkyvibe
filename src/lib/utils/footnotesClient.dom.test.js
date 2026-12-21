// @vitest-environment jsdom
// The footnote numbers in the browser ($lib/utils/footnotesClient.js): on a phone, tapping the
// number opens the note right there (no jump); with the note beside the text, it only highlights it.
import { afterEach, describe, expect, it } from 'vitest';
import { onFootnoteClick } from './footnotesClient.js';

const HTML =
	'<p>Texto<sup><a href="#fn-1" id="fnref-1" data-footnote-ref="" aria-controls="fnref-1-nota">1</a></sup>' +
	'<span class="nota-al-lado" id="fnref-1-nota" role="note">1 la nota</span></p>' +
	'<p><sup><a href="#fn-2" data-footnote-ref="">2</a></sup></p>';

/** @param {Element} el @param {MouseEventInit} [init] */
const click = (el, init = {}) => {
	const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
	el.dispatchEvent(event);
	return event;
};

document.addEventListener('click', onFootnoteClick);
afterEach(() => {
	document.body.innerHTML = '';
});

describe('onFootnoteClick', () => {
	it('opens and closes the note in place, without following the link', () => {
		document.body.innerHTML = HTML;
		const link = /** @type {HTMLElement} */ (document.getElementById('fnref-1'));
		const note = /** @type {HTMLElement} */ (document.getElementById('fnref-1-nota'));
		expect(click(link).defaultPrevented).toBe(true);
		expect(note.classList.contains('nota-abierta')).toBe(true);
		expect(link.getAttribute('aria-expanded')).toBe('true');
		click(link);
		expect(note.classList.contains('nota-abierta')).toBe(false);
		expect(link.getAttribute('aria-expanded')).toBe('false');
	});

	it('only highlights the note when it is already beside the text', () => {
		document.body.innerHTML = HTML;
		const note = /** @type {HTMLElement} */ (document.getElementById('fnref-1-nota'));
		note.style.float = 'right';
		const link = /** @type {HTMLElement} */ (document.getElementById('fnref-1'));
		expect(click(link).defaultPrevented).toBe(true);
		expect(note.classList.contains('nota-resaltada')).toBe(true);
		expect(link.hasAttribute('aria-expanded')).toBe(false);
	});

	it('leaves the plain link alone: no copy, or a click with a modifier key', () => {
		document.body.innerHTML = HTML;
		const plain = /** @type {HTMLElement} */ (document.querySelector('a[href="#fn-2"]'));
		expect(click(plain).defaultPrevented).toBe(false);
		const link = /** @type {HTMLElement} */ (document.getElementById('fnref-1'));
		expect(click(link, { ctrlKey: true }).defaultPrevented).toBe(false);
		expect(link.hasAttribute('aria-expanded')).toBe(false);
	});
});
