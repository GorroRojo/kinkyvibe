/**
 * «¿Queda grabado?» (`grabado:`): el select de «Lugar» en Editar y en Crear / Duplicar, solo si el
 * evento es online con la regla de la página, y la línea abajo de «Online» en la página del evento
 * (CuandoDonde). Datos inventados.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import { readable } from 'svelte/store';

vi.mock('$app/stores', () => ({
	page: readable({ url: new URL('http://localhost/admin/eventos/charla-de-prueba/editar') })
}));

const { default: PlaceSection } = await import('./PlaceSection.svelte');
const { default: PostEditor } = await import('$lib/components/admin/PostEditor.svelte');
const { default: NewEvent } =
	await import('../../../../routes/(authed)/admin/eventos/nuevo/+page.svelte');
const { default: CuandoDonde } = await import('$lib/components/evento/CuandoDonde.svelte');

/** @param {string[]} extra líneas del frontmatter */
const eventMd = (extra) =>
	[
		'---',
		'title: Charla de prueba',
		'summary: Una charla inventada para las pruebas',
		'published_date: 2031-09-01Z-03:00',
		'category: calendario',
		'layout: calendario',
		'status: abierto',
		'start: 2031-12-19T20:00-03:00',
		'end: 2031-12-19T22:00-03:00',
		...extra,
		'---',
		'',
		'Texto de prueba.',
		''
	].join('\n');

const ONLINE = ['tags:', '  - español', '  - Online'];
const common = { tagUsage: {}, profiles: [], authorUsage: {}, maxImageBytes: 5 * 1024 * 1024 };

/** @param {string} body @param {string} id */
const selectHtml = (body, id) => body.match(new RegExp(`<select id="${id}"[^]*?</select>`))?.[0];
/** @param {string | undefined} select */
const selected = (select) =>
	select?.match(/<option value="([^"]*)" selected/)?.[1] ??
	select?.match(/<option selected="" value="([^"]*)"/)?.[1];

/** @param {string} raw */
const editor = (raw) =>
	render(PostEditor, {
		props: {
			data: {
				...common,
				post: { raw, sha: 'sha-de-prueba', path: 'src/lib/posts/calendario/charla.md' },
				image: null,
				sales: null,
				venuePicker: null
			},
			form: null,
			category: 'calendario',
			postID: 'charla-de-prueba',
			embedded: true
		}
	}).body;

/** @param {string} raw */
const duplicate = (raw) =>
	render(NewEvent, {
		props: {
			data: /** @type {any} */ ({
				...common,
				source: { slug: 'charla-de-prueba', raw, title: 'Charla de prueba' },
				seriesPrompt: null,
				template: raw,
				today: '2031-10-02',
				prefill: { date: '', startTime: '', endTime: '' },
				duplicables: [],
				takenSlugs: [],
				mock: false,
				venuePicker: null
			}),
			form: null
		}
	}).body;

describe('PlaceSection: «¿Queda grabado?»', () => {
	it('solo si el evento es online', () => {
		const props = { fields: [], values: {}, idPrefix: 'ev', recorded: 'no' };
		expect(render(PlaceSection, { props }).body).not.toContain('id="ev-grabado"');
		const body = render(PlaceSection, { props: { ...props, online: true } }).body;
		const select = selectHtml(body, 'ev-grabado');
		expect(select).toContain('>Sin decir<');
		expect(select).toContain('>Sí, queda grabado<');
		expect(select).toContain('>No queda grabado<');
		expect(selected(select)).toBe('no');
		expect(body).toContain('¿Queda grabado?');
	});
});

describe('Editar: «¿Queda grabado?»', () => {
	it('online (etiqueta Online, sin «Dónde»): el select con lo que dice el archivo', () => {
		const body = editor(eventMd([...ONLINE, 'grabado: false']));
		expect(selected(selectHtml(body, 'edit-grabado'))).toBe('no');
		// Va en «Lugar».
		expect(body.indexOf('id="edit-grabado"')).toBeGreaterThan(body.indexOf('id="sec-lugar"'));
		expect(selected(selectHtml(editor(eventMd(ONLINE)), 'edit-grabado'))).toBe('');
	});

	it('presencial («Dónde» con dirección): sin el select', () => {
		const body = editor(
			eventMd(['tags:', '  - español', '  - AMBA', 'location: Calle Falsa 123', 'grabado: true'])
		);
		expect(body).not.toContain('id="edit-grabado"');
	});
});

describe('Duplicar: «¿Queda grabado?»', () => {
	it('se copia del evento original', () => {
		const body = duplicate(eventMd([...ONLINE, 'grabado: true']));
		expect(selected(selectHtml(body, 'ev-grabado'))).toBe('si');
	});
});

describe('página del evento: la línea abajo de «Online»', () => {
	/** @param {Record<string, unknown>} meta */
	const page = (meta) =>
		render(CuandoDonde, {
			props: {
				meta: {
					start: '2031-12-19T20:00-03:00',
					end: '2031-12-19T22:00-03:00',
					tags: ['Online'],
					...meta
				}
			}
		}).body;

	it('«Queda grabado» / «No queda grabado» abajo de «Online»', () => {
		const yes = page({ grabado: true });
		expect(yes).toContain('Queda grabado');
		expect(yes.indexOf('Queda grabado')).toBeGreaterThan(yes.indexOf('>Online<'));
		expect(page({ grabado: false })).toContain('No queda grabado');
		expect(page({ grabado: 'sí' })).toContain('Queda grabado');
	});

	it('sin decir, o un evento presencial: sin la línea', () => {
		expect(page({})).not.toContain('id="evento-grabado"');
		expect(page({ grabado: true, location: 'Calle Falsa 123', tags: [] })).not.toContain(
			'id="evento-grabado"'
		);
	});
});
