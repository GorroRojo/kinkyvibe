<script>
	/**
	 * Agenda impresa › Instagram: el carrusel mensual «agenda kinky» (placas de 1080 × 1350) y el
	 * texto del posteo, como los posts que publica KinkyVibe. A la izquierda se arma el post en el
	 * orden del carrusel (el mes y los eventos los pone la página en los slots `mes` y `eventos`);
	 * a la derecha, la placa elegida en grande, la tira con todas y «Ajustar esta placa», para mover
	 * cada bloque a mano (`moveBlock`, agendaInstagram.js). Cada placa es una imagen SVG con todo
	 * adentro (letras, dibujo de fondo, logo e imágenes como data: URLs); para bajarla se dibuja en
	 * un canvas y se guarda como PNG, y «Descargar todo» las junta en un ZIP. Lo armado se guarda en
	 * este navegador, por rango (agendaInstagramDraft.js). Ver docs/panel.md#instagram.
	 *
	 * Eventos: `events` (los slugs de los eventos en el orden nuevo, cuando se mueve un evento entre
	 * placas) y `reset` («Empezar de cero»: la página vuelve los eventos a como vienen).
	 */
	import {
		ArrowDown,
		ArrowLeftToLine,
		ArrowRightToLine,
		ArrowUp,
		ChevronLeft,
		ChevronRight,
		Copy,
		Download,
		EyeOff,
		FileArchive,
		RotateCcw,
		Scissors,
		Undo2
	} from '@lucide/svelte';
	import { createEventDispatcher, onMount, tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import Notice from '$lib/components/ui/Notice.svelte';
	import {
		CLOSED_STYLES,
		DEFAULT_COVER_TEXT,
		DEFAULT_INSCRIPCIONES_TEXT,
		DEFAULT_PROMO,
		SLIDE_H,
		SLIDE_W,
		VACATION_SMALL,
		VACATION_TITLE,
		blockMoves,
		buildSlides,
		hideSlide,
		instagramCaption,
		moveBlock,
		noticesTitle,
		rangeMonthName,
		resetSlide,
		slideFileName,
		slideMoved,
		slideName,
		slideSvg,
		svgDataUrl,
		vacationDates,
		visibleRows
	} from '$lib/utils/agendaInstagram.js';
	import { clearDraft, draftKey, readDraft, writeDraft } from '$lib/utils/agendaInstagramDraft.js';
	import { zipStore } from '$lib/utils/zip.js';

	/**
	 * Las filas tildadas, en orden y con lo cambiado a mano (`fondoPrices`: los precios de los
	 * eventos con el Fondo, para rehacerlos con otro porcentaje).
	 * @type {(import('$lib/utils/agendaInstagram.js').SlideRow & { fondoPrices?: unknown })[]}
	 */
	export let rows = [];
	/** @type {{ from: string, to: string }} */
	export let range;
	/** La URL del logo del sitio (la página lo importa de src/routes/logo.png). */
	export let logoUrl = '';
	/** El porcentaje del Fondo de este mes (null si no se supo). @type {number | null} */
	export let fondoPercent = null;

	const dispatch = createEventDispatcher();

	/** @typedef {import('$lib/utils/agendaInstagram.js').Notice & { id: number }} EditNotice */
	/** @typedef {import('$lib/utils/agendaInstagram.js').Slide} Slide */
	/** @typedef {import('$lib/utils/agendaInstagram.js').FlowBlock} FlowBlock */
	/** @typedef {import('$lib/utils/agendaInstagram.js').FlowSlide} FlowSlide */

	/** Todo lo armado (lo que se guarda en el navegador), como arranca para un rango. */
	const defaults = () => ({
		month: rangeMonthName(range),
		coverText: DEFAULT_COVER_TEXT,
		// Sin pie por defecto, como los posts: las inscripciones van en su propia placa al final.
		footer: '',
		showCover: true,
		showFondo: true,
		percent: fondoPercent ?? 0,
		// El porcentaje con el que están los precios de los eventos (el del servidor, o al que se
		// pasaron) y el último porcentaje para el que se dijo «Dejarlos así».
		pricesPercent: fondoPercent ?? 0,
		/** @type {number | null} */
		pricesKept: null,
		showList: false,
		showInscripciones: true,
		inscripcionesText: DEFAULT_INSCRIPCIONES_TEXT,
		/** @type {EditNotice[]} */
		notices: [],
		noticeId: 0,
		noticesTitleText: '',
		vacFrom: '',
		vacTo: '',
		/** @type {import('$lib/utils/agendaInstagram.js').ClosedStyle} */
		closedStyle: 'relleno',
		// La banda: las fechas se escriben solas con el rango de vacaciones, salvo que se cambien.
		showVacation: true,
		vacSmall: VACATION_SMALL,
		vacDates: '',
		vacTitle: VACATION_TITLE,
		vacDatesAuto: '',
		/** @type {import('$lib/utils/agendaInstagram.js').Placements} */
		placements: {},
		// El texto del posteo: se arma solo hasta que se lo toca; después manda lo escrito.
		caption: '',
		captionEdited: false
	});
	let d = defaults();

	// ---- El borrador en el navegador ----
	$: key = draftKey(range);
	let loadedKey = '';
	let ready = false;
	let saved = false;
	/** El borrador de `k` (o lo de siempre) encima de lo que arranca. @param {string} k */
	const load = (k) => ({ ...defaults(), ...readDraft(k)?.posts });
	onMount(() => {
		loadedKey = key;
		d = load(key);
		ready = true;
	});
	/** Guarda lo armado; si cambió el rango, primero carga el borrador de ese rango. */
	function persist(/** @type {string} */ k, /** @type {typeof d} */ value) {
		if (k !== loadedKey) {
			loadedKey = k;
			d = load(k);
			cur = 0;
			return;
		}
		saved = writeDraft(k, 'posts', value);
	}
	$: if (ready) persist(key, d);
	// El texto del posteo cuenta solo si se cambió a mano (si no, se arma solo).
	$: dirty =
		JSON.stringify({ ...d, caption: d.captionEdited ? d.caption : '' }) !==
		JSON.stringify(defaults());
	// Si el navegador no pudo guardar, avisar antes de irse (recargar, cerrar o pasar a Volantes).
	$: unsaved = dirty && !saved;
	const LEAVE_TEXT = 'Si salís, se pierde lo que armaste acá. ¿Salir igual?';
	beforeNavigate(({ cancel, type }) => {
		if (unsaved && type !== 'leave' && !confirm(LEAVE_TEXT)) cancel();
	});
	/** @param {BeforeUnloadEvent} e */
	function beforeUnload(e) {
		if (unsaved) e.preventDefault();
	}
	let confirmReset = false;
	function startOver() {
		clearDraft(key);
		d = defaults();
		cur = 0;
		confirmReset = false;
		dispatch('reset');
	}

	// ---- Los precios con el Fondo ----
	// Si se cambia el porcentaje, se ofrece pasar los precios de los eventos con el Fondo.
	$: fondoCount = rows.filter((r) => r.fondoPrices).length;
	$: newPercent = Number(d.percent) || 0;
	$: askPrices =
		fondoCount > 0 &&
		Number.isInteger(newPercent) &&
		newPercent >= 0 &&
		newPercent <= 100 &&
		newPercent !== d.pricesPercent &&
		newPercent !== d.pricesKept;
	function pricesToPercent() {
		dispatch('fondoprices', newPercent);
		d.pricesPercent = newPercent;
		d.pricesKept = null;
	}

	$: monthKey = range.from.slice(0, 7);
	$: vacOk = Boolean(d.vacFrom && d.vacTo && d.vacTo >= d.vacFrom);
	$: if (vacOk) {
		const auto = vacationDates(d.vacFrom, d.vacTo);
		if (auto !== d.vacDatesAuto) {
			if (!d.vacDates || d.vacDates === d.vacDatesAuto) d.vacDates = auto;
			d.vacDatesAuto = auto;
		}
	}

	const addNotice = () => {
		d.noticeId += 1;
		d.notices = [
			...d.notices,
			{ id: d.noticeId, small: '', big: '', text: '', tickets: false, promo: null }
		];
	};
	/** El código de descuento: prenderlo arranca con el del post de diciembre. @param {EditNotice} n */
	const togglePromo = (n) => {
		n.promo = n.promo ? null : { ...DEFAULT_PROMO };
		d.notices = d.notices;
	};
	/** @param {number} id */
	const removeNotice = (id) => (d.notices = d.notices.filter((n) => n.id !== id));

	// ---- Las letras, el logo y las imágenes ----
	/** @type {Omit<import('$lib/utils/agendaInstagram.js').SlideAssets, 'images'> | null} */
	let base = null;
	let loadError = '';

	/** @param {Blob} blob @returns {Promise<string>} */
	const readBlob = (blob) =>
		new Promise((resolve, reject) => {
			const r = new FileReader();
			r.onload = () => resolve(String(r.result));
			r.onerror = () => reject(r.error);
			r.readAsDataURL(blob);
		});

	/** @param {string} url */
	async function dataUrl(url) {
		const res = await fetch(url);
		if (!res.ok) throw new Error(`${url}: ${res.status}`);
		return readBlob(await res.blob());
	}

	/**
	 * El dibujo de fondo de los volantes en el lila de los posts (#8e8ed7, el del .ai).
	 * @param {string} url
	 */
	async function patternUrl(url) {
		const res = await fetch(url);
		if (!res.ok) throw new Error(`${url}: ${res.status}`);
		const svg = (await res.text()).replaceAll('#55439b', '#9898bf');
		return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	}

	/** @param {string} url */
	const fontUrl = async (url) => (await dataUrl(url)).replace(/^data:[^;,]*/, 'data:font/woff2');

	/**
	 * Una imagen del sitio, recortada al cuadrado y achicada (las placas la muestran a 310 px):
	 * así el SVG no pesa de más. Es del mismo sitio, así que el canvas no queda «manchado».
	 * @param {string} url
	 * @param {number} size
	 */
	async function squareImage(url, size = 420) {
		// Una imagen de kinkyvibe.ar con la dirección entera (las copias del modo demo) se pide
		// primero acá mismo: en el sitio es la misma, y kinkyvibe.ar no deja leerla desde otro lado.
		const local = /^https:\/\//.test(url) ? new URL(url).pathname : url;
		let res = await fetch(local).catch(() => null);
		if (!res?.ok && local !== url) res = await fetch(url);
		if (!res?.ok) throw new Error(String(res?.status));
		const bmp = await createImageBitmap(await res.blob());
		const side = Math.min(bmp.width, bmp.height);
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = size;
		const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
		const x = (bmp.width - side) / 2;
		const y = (bmp.height - side) / 2;
		ctx.drawImage(bmp, x, y, side, side, 0, 0, size, size);
		return canvas.toDataURL('image/jpeg', 0.88);
	}

	/**
	 * El logo del sitio (círculo rosa con letras blancas) en el violeta de los posts: recortado al
	 * círculo (el PNG no es cuadrado y se estiraba) y con el rosa cambiado por el violeta exacto de
	 * las placas (#6511f8). Cada píxel es una mezcla de blanco y rosa (#ff48c4): por el verde se sabe
	 * cuánto rosa tiene y se pone esa misma cantidad de violeta, así los bordes quedan suaves.
	 */
	async function purpleLogo() {
		const res = await fetch(logoUrl);
		const bmp = await createImageBitmap(await res.blob());
		const src = document.createElement('canvas');
		src.width = bmp.width;
		src.height = bmp.height;
		const sctx = /** @type {CanvasRenderingContext2D} */ (src.getContext('2d'));
		sctx.drawImage(bmp, 0, 0);
		const all = sctx.getImageData(0, 0, src.width, src.height).data;
		// La caja de lo que no es transparente: el círculo.
		let [x0, y0, x1, y1] = [src.width, src.height, -1, -1];
		for (let y = 0; y < src.height; y++)
			for (let x = 0; x < src.width; x++)
				if (all[(y * src.width + x) * 4 + 3] > 8) {
					x0 = Math.min(x0, x);
					y0 = Math.min(y0, y);
					x1 = Math.max(x1, x);
					y1 = Math.max(y1, y);
				}
		const side = Math.max(x1 - x0, y1 - y0) + 1;
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = side;
		const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
		ctx.drawImage(src, x0, y0, side, side, 0, 0, side, side);
		const img = ctx.getImageData(0, 0, side, side);
		const px = img.data;
		for (let i = 0; i < px.length; i += 4) {
			const t = Math.max(0, Math.min(1, (255 - px[i + 1]) / (255 - 72)));
			px[i] = Math.round(255 - (255 - 101) * t);
			px[i + 1] = Math.round(255 - (255 - 17) * t);
			px[i + 2] = Math.round(255 - (255 - 248) * t);
		}
		ctx.putImageData(img, 0, 0);
		return canvas.toDataURL('image/png');
	}

	/**
	 * El dibujo de «agenda kinky», calcado de la portada de octubre (las letras del .ai están en
	 * curvas). Con '' las placas lo escriben con Fredoka. Si se cambia, medir `WORDMARK_BOX` en
	 * agendaInstagram.js.
	 */
	const WORDMARK_URL = '/instagram/agenda-kinky.svg';

	onMount(async () => {
		try {
			// Las letras se cargan solo acá (ver el CSS de las placas en agendaInstagram.js).
			const [
				poster,
				medium,
				signage,
				arimo,
				arimoBold,
				arimoBoldItalic,
				fredoka,
				pattern,
				logo,
				wordmark,
				italic,
				ticket
			] = await Promise.all([
				fontUrl('/fonts/1797/1797-poster.woff2'),
				fontUrl('/fonts/1797/1797-medium.woff2'),
				fontUrl('/fonts/1797/1797-signage.woff2'),
				fontUrl('/fonts/agenda-instagram/arimo-latin-400-normal.woff2'),
				fontUrl('/fonts/agenda-instagram/arimo-latin-700-normal.woff2'),
				fontUrl('/fonts/agenda-instagram/arimo-latin-700-italic.woff2'),
				fontUrl('/fonts/share/fredoka-latin-variable.woff2'),
				patternUrl('/agenda-impresa/fondo.svg'),
				purpleLogo(),
				WORDMARK_URL ? dataUrl(WORDMARK_URL) : Promise.resolve(''),
				fontUrl('/fonts/1797/1797-italic.woff2'),
				dataUrl('/instagram/entrada.png')
			]);
			base = {
				poster,
				medium,
				signage,
				arimo,
				arimoBold,
				arimoBoldItalic,
				fredoka,
				pattern,
				logo,
				wordmark: wordmark || undefined,
				italic,
				ticket
			};
		} catch (e) {
			loadError = e instanceof Error ? e.message : String(e);
		}
	});

	// Las imágenes de los eventos, por URL (se piden una vez cada una).
	/** @type {Record<string, string>} */
	let byUrl = {};
	/** @type {Set<string>} */
	const asked = new Set();
	let imageErrors = 0;
	$: for (const r of rows) {
		const url = r.image;
		if (!url || asked.has(url)) continue;
		asked.add(url);
		squareImage(url)
			.then((src) => (byUrl = { ...byUrl, [url]: src }))
			.catch(() => (imageErrors += 1));
	}
	/** @type {Record<string, string>} */
	$: images = Object.fromEntries(
		rows.filter((r) => r.image && byUrl[r.image]).map((r) => [r.slug, byUrl[r.image]])
	);

	// ---- Las placas ----
	$: slides = buildSlides(rows, {
		month: d.month,
		monthKey,
		coverText: d.coverText,
		footer: d.footer,
		cover: d.showCover,
		fondo: d.showFondo ? Number(d.percent) || 0 : null,
		list: d.showList,
		inscripciones: d.showInscripciones ? d.inscripcionesText : null,
		notices: { items: d.notices, title: d.noticesTitleText },
		closed: vacOk ? { from: d.vacFrom, to: d.vacTo } : null,
		closedStyle: d.closedStyle,
		vacation:
			vacOk && d.showVacation ? { small: d.vacSmall, dates: d.vacDates, title: d.vacTitle } : null,
		placements: d.placements
	});
	/** Las placas del medio (las que se arman con bloques), para mover los bloques. */
	/** @type {FlowSlide[]} */
	let flows = [];
	$: flows = slides.flatMap((s) => (s.kind === 'flow' ? [s] : []));
	$: sources = base
		? slides.map((s) =>
				svgDataUrl(slideSvg(s, { .../** @type {NonNullable<typeof base>} */ (base), images }))
			)
		: [];
	$: hiddenCount = (d.placements.hidden?.length ?? 0) + (d.showCover ? 0 : 1);

	/** La placa elegida. */
	let cur = 0;
	$: if (cur > slides.length - 1) cur = Math.max(0, slides.length - 1);
	$: slide = slides[cur];
	/** @param {number} i */
	const show = (i) => (cur = (i + slides.length) % slides.length);

	/** @param {KeyboardEvent} e */
	function onKey(e) {
		const t = /** @type {HTMLElement | null} */ (e.target);
		if (
			e.altKey ||
			e.ctrlKey ||
			e.metaKey ||
			t?.closest('input, textarea, select, [contenteditable]')
		)
			return;
		if (e.key === 'ArrowLeft') show(cur - 1);
		else if (e.key === 'ArrowRight') show(cur + 1);
		else return;
		e.preventDefault();
	}

	/**
	 * Lo que dice cada bloque en «Ajustar esta placa».
	 * @param {FlowBlock} b
	 */
	function blockLabel(b) {
		if (b.type === 'event') return b.row.title;
		if (b.type === 'vacation') return 'Banda de vacaciones';
		if (b.type === 'notice') return b.notice.big || b.notice.small || 'Anuncio';
		return `Eventos amigos (${b.rows.length})`;
	}

	/**
	 * Mueve un bloque y sigue mostrando la placa donde quedó.
	 * @param {string} id
	 * @param {import('$lib/utils/agendaInstagram.js').BlockMove} how
	 */
	async function move(id, how) {
		const r = moveBlock(d.placements, flows, id, how);
		if (!r) return;
		d.placements = r.placements;
		if (r.events) dispatch('events', r.events);
		await tick();
		const at = slides.findIndex(
			(s) =>
				s.kind === 'flow' &&
				s.blocks.some((b) => b.id === id && !(b.type === 'friends' && b.part > 0))
		);
		if (at >= 0) cur = at;
	}

	/** Saca la placa elegida: las fijas se apagan; las del medio sacan sus bloques. */
	function hideCurrent() {
		if (slide.kind === 'cover') d.showCover = false;
		else if (slide.kind === 'fondo') d.showFondo = false;
		else if (slide.kind === 'list') d.showList = false;
		else if (slide.kind === 'inscripciones') d.showInscripciones = false;
		else if (slide.kind === 'flow') d.placements = hideSlide(d.placements, slide);
	}

	function unhide() {
		d.placements = { ...d.placements, hidden: [] };
		d.showCover = true;
	}

	// ---- El texto del posteo ----
	$: generated = instagramCaption(visibleRows(rows, d.placements), { month: d.month });
	$: if (!d.captionEdited && d.caption !== generated) d.caption = generated;
	let copied = false;

	async function copyCaption() {
		try {
			await navigator.clipboard.writeText(d.caption);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}

	function regenerate() {
		d.captionEdited = false;
		d.caption = generated;
	}

	// ---- Bajar ----
	let busy = false;
	let downloadError = '';

	/**
	 * La placa como PNG: la imagen SVG dibujada en un canvas del tamaño real.
	 * @param {string} src
	 * @returns {Promise<Blob>}
	 */
	async function toPng(src) {
		const img = new Image();
		img.width = SLIDE_W;
		img.height = SLIDE_H;
		img.src = src;
		await img.decode();
		const canvas = document.createElement('canvas');
		canvas.width = SLIDE_W;
		canvas.height = SLIDE_H;
		const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
		ctx.drawImage(img, 0, 0, SLIDE_W, SLIDE_H);
		// Las letras embebidas a veces llegan un instante tarde a la primera pasada: otra vez.
		await new Promise((r) => requestAnimationFrame(() => r(null)));
		ctx.clearRect(0, 0, SLIDE_W, SLIDE_H);
		ctx.drawImage(img, 0, 0, SLIDE_W, SLIDE_H);
		return new Promise((resolve, reject) =>
			canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas vacío'))), 'image/png')
		);
	}

	/** @param {Blob} blob @param {string} name */
	function save(blob, name) {
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = name;
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	/** @param {() => Promise<void>} job */
	async function run(job) {
		busy = true;
		downloadError = '';
		try {
			await job();
		} catch (e) {
			downloadError = `No se pudo armar el PNG (${e instanceof Error ? e.message : e}). Probá con Chrome o Firefox.`;
		} finally {
			busy = false;
		}
	}

	const downloadOne = () =>
		run(async () => save(await toPng(sources[cur]), slideFileName(monthKey, cur, slide)));

	const downloadAll = () =>
		run(async () => {
			/** @type {{ name: string, data: Uint8Array }[]} */
			const files = [];
			for (let i = 0; i < sources.length; i++) {
				const png = await toPng(sources[i]);
				files.push({
					name: slideFileName(monthKey, i, slides[i]),
					data: new Uint8Array(await png.arrayBuffer())
				});
			}
			save(new Blob([zipStore(files)], { type: 'application/zip' }), `${monthKey}-agenda.zip`);
		});
</script>

<svelte:window on:beforeunload={beforeUnload} on:keydown={onKey} />

<div class="instagram">
	<div class="bar">
		<p class="status">
			<strong>{slides.length} placas</strong>
			{#if ready && dirty}
				<span class="muted"
					>{saved ? 'Guardado en este navegador' : 'No se pudo guardar en este navegador'}</span
				>
			{/if}
		</p>
		<nav class="jump" aria-label="Ir a">
			<a href="#ig-armar">Armar</a>
			<a href="#ig-placas">Placas</a>
		</nav>
		<div class="actions">
			{#if confirmReset}
				<span>¿Borrar lo armado para estas fechas?</span>
				<button class="kv-btn small danger" type="button" on:click={startOver}
					>Sí, empezar de cero</button
				>
				<button class="kv-btn ghost small" type="button" on:click={() => (confirmReset = false)}
					>No</button
				>
			{:else}
				<button class="kv-btn ghost small" type="button" on:click={() => (confirmReset = true)}
					><RotateCcw size={14} aria-hidden="true" />
					<span class="lbl">Empezar de cero</span></button
				>
				<button class="kv-btn ghost" type="button" on:click={copyCaption}
					><Copy size={16} aria-hidden="true" />
					<span class="lbl">{copied ? '¡Copiado!' : 'Copiar texto del posteo'}</span></button
				>
				<button
					class="kv-btn"
					type="button"
					disabled={busy || !sources.length}
					on:click={downloadAll}
					><FileArchive size={18} aria-hidden="true" />
					<span class="lbl">{busy ? 'Armando…' : 'Descargar todo (ZIP)'}</span></button
				>
			{/if}
		</div>
	</div>

	<div class="layout">
		<div class="setup" id="ig-armar" aria-label="Armar el post" role="region">
			<section class="sec">
				<h2>1 · El mes</h2>
				<slot name="mes" />
			</section>

			<section class="sec">
				<h2>2 · Eventos</h2>
				<slot name="eventos" />
				<details>
					<summary>Más opciones</summary>
					<div class="stack">
						<label>Pie de las placas <input class="kv-input" bind:value={d.footer} /></label>
						<label class="check"
							><input type="checkbox" bind:checked={d.showList} /> Placa con la lista de actividades</label
						>
					</div>
				</details>
			</section>

			<section class="sec">
				<h2>3 · Fondo</h2>
				<label class="check"
					><input type="checkbox" bind:checked={d.showFondo} /> Placa del Fondo</label
				>
				{#if d.showFondo}
					<label
						>Porcentaje <input
							class="kv-input short"
							type="number"
							min="0"
							max="100"
							step="10"
							bind:value={d.percent}
						/></label
					>
					{#if askPrices}
						<Notice compact
							>{fondoCount === 1
								? 'El precio del evento con el Fondo está'
								: `Los precios de los ${fondoCount} eventos con el Fondo están`} con el {d.pricesPercent}
							% de descuento. ¿Los pasás al {newPercent} %? (También cambia los que escribiste a mano.)
							<span class="prices-ask"
								><button class="kv-btn small" type="button" on:click={pricesToPercent}
									>Pasar al {newPercent} %</button
								><button
									class="kv-btn ghost small"
									type="button"
									on:click={() => (d.pricesKept = newPercent)}>Dejarlos así</button
								></span
							></Notice
						>
					{/if}
					{#if fondoPercent === null}
						<Notice tone="warn"
							>No se pudo saber el porcentaje del Fondo de este mes: escribilo a mano.</Notice
						>
					{/if}
				{/if}
			</section>

			<section class="sec">
				<h2>4 · Vacaciones</h2>
				<div class="row2">
					<label>Desde <input class="kv-input" type="date" bind:value={d.vacFrom} /></label>
					<label>Hasta <input class="kv-input" type="date" bind:value={d.vacTo} /></label>
				</div>
				{#if vacOk}
					<details>
						<summary>Más opciones</summary>
						<div class="stack">
							<label
								>Días en la grilla
								<select class="kv-input" bind:value={d.closedStyle}>
									{#each Object.entries(CLOSED_STYLES) as [k, label] (k)}<option value={k}
											>{label}</option
										>{/each}
								</select></label
							>
							<label class="check"
								><input type="checkbox" bind:checked={d.showVacation} /> Banda de vacaciones</label
							>
							{#if d.showVacation}
								<label>Arriba <input class="kv-input" bind:value={d.vacSmall} /></label>
								<label>Fechas <input class="kv-input" bind:value={d.vacDates} /></label>
								<label>Título <input class="kv-input" bind:value={d.vacTitle} /></label>
							{/if}
						</div>
					</details>
				{/if}
			</section>

			<section class="sec">
				<h2>5 · Anuncios</h2>
				{#each d.notices as n, i (n.id)}
					<div class="card">
						<div class="card-head">
							<strong>Anuncio {i + 1}</strong>
							<button class="kv-btn ghost small" type="button" on:click={() => removeNotice(n.id)}
								>Sacar</button
							>
						</div>
						<label>Arriba <input class="kv-input" bind:value={n.small} /></label>
						<label>Título <input class="kv-input" bind:value={n.big} /></label>
						<label>Texto <textarea class="kv-input" rows="3" bind:value={n.text}></textarea></label>
						<label class="check"
							><input type="checkbox" bind:checked={n.tickets} /> Con dibujos de entradas</label
						>
						<label class="check"
							><input type="checkbox" checked={Boolean(n.promo)} on:change={() => togglePromo(n)} /> Con
							código de descuento</label
						>
						{#if n.promo}
							<label
								>Texto del código <textarea class="kv-input" rows="2" bind:value={n.promo.text}
								></textarea></label
							>
							<div class="row2">
								<label
									>Código <input
										class="kv-input"
										bind:value={n.promo.code}
										placeholder="VERANO"
									/></label
								>
								<label
									>Descuento <input
										class="kv-input"
										bind:value={n.promo.discount}
										placeholder="-10%"
									/></label
								>
							</div>
							<label
								>Nota al pie <textarea class="kv-input" rows="2" bind:value={n.promo.note}
								></textarea></label
							>
						{/if}
					</div>
				{/each}
				<p>
					<button class="kv-btn ghost small" type="button" on:click={addNotice}
						>Sumar un anuncio</button
					>
				</p>
			</section>

			<section class="sec">
				<h2>6 · Inscripciones</h2>
				<label class="check"
					><input type="checkbox" bind:checked={d.showInscripciones} /> Placa de inscripciones</label
				>
			</section>
		</div>

		<div class="stage" id="ig-placas" aria-label="Las placas" role="region">
			{#if loadError}
				<Notice tone="warn"
					>No se pudieron cargar las letras o el logo ({loadError}). Recargá la página.</Notice
				>
			{/if}
			{#if imageErrors}
				<Notice tone="warn"
					>{imageErrors === 1 ? 'Una imagen no se pudo' : `${imageErrors} imágenes no se pudieron`}
					cargar: esos eventos van con su título en un recuadro violeta.</Notice
				>
			{/if}
			{#if downloadError}<Notice tone="warn">{downloadError}</Notice>{/if}

			{#if slide}
				<div class="viewer">
					<div class="big">
						{#if sources[cur]}
							<img
								src={sources[cur]}
								width={SLIDE_W}
								height={SLIDE_H}
								alt="Placa {cur + 1}: {slideName(slide)}"
							/>
						{:else}
							<div class="placeholder" aria-hidden="true"></div>
						{/if}
						<div class="nav">
							<button
								class="kv-btn ghost icon small"
								type="button"
								title="Placa anterior"
								aria-label="Placa anterior"
								on:click={() => show(cur - 1)}><ChevronLeft size={18} aria-hidden="true" /></button
							>
							<span aria-live="polite">{cur + 1} de {slides.length} · {slideName(slide)}</span>
							<button
								class="kv-btn ghost icon small"
								type="button"
								title="Placa siguiente"
								aria-label="Placa siguiente"
								on:click={() => show(cur + 1)}><ChevronRight size={18} aria-hidden="true" /></button
							>
							<button
								class="kv-btn ghost small"
								type="button"
								disabled={busy || !sources[cur]}
								on:click={downloadOne}><Download size={14} aria-hidden="true" /> PNG</button
							>
						</div>
					</div>

					<section class="panel" aria-labelledby="ig-ajustar">
						<h2 id="ig-ajustar">Ajustar esta placa</h2>
						{#if slide.kind === 'flow' && slide.over}
							<p class="warn" role="status">No entra: se corta.</p>
						{/if}
						{#if slide.kind === 'cover'}
							<label>Mes <input class="kv-input" bind:value={d.month} /></label>
							<label>Bajada <input class="kv-input" bind:value={d.coverText} /></label>
						{:else if slide.kind === 'fondo'}
							<label
								>Porcentaje <input
									class="kv-input short"
									type="number"
									min="0"
									max="100"
									step="10"
									bind:value={d.percent}
								/></label
							>
							{#if askPrices}
								<Notice compact
									>{fondoCount === 1
										? 'El precio del evento con el Fondo está'
										: `Los precios de los ${fondoCount} eventos con el Fondo están`} con el {d.pricesPercent}
									% de descuento. ¿Los pasás al {newPercent} %? (También cambia los que escribiste a mano.)
									<span class="prices-ask"
										><button class="kv-btn small" type="button" on:click={pricesToPercent}
											>Pasar al {newPercent} %</button
										><button
											class="kv-btn ghost small"
											type="button"
											on:click={() => (d.pricesKept = newPercent)}>Dejarlos así</button
										></span
									></Notice
								>
							{/if}
						{:else if slide.kind === 'inscripciones'}
							<label
								>Texto <textarea class="kv-input" rows="7" bind:value={d.inscripcionesText}
								></textarea></label
							>
						{:else if slide.kind === 'flow'}
							{@const current = slide}
							<ol class="blocks">
								{#each current.blocks as b (`${b.id}/${b.type === 'friends' ? b.part : 0}`)}
									{@const can = blockMoves(flows, b.id, d.placements)}
									{@const label = blockLabel(b)}
									<li>
										<span class="block-name">{label}</span>
										{#if !(b.type === 'friends' && b.part > 0)}
											<span class="tools">
												<button
													class="kv-btn ghost small"
													type="button"
													title="Subir"
													aria-label="Subir {label}"
													disabled={!can.up}
													on:click={() => move(b.id, 'up')}
													><ArrowUp size={14} aria-hidden="true" /> Subir</button
												>
												<button
													class="kv-btn ghost small"
													type="button"
													title="Bajar"
													aria-label="Bajar {label}"
													disabled={!can.down}
													on:click={() => move(b.id, 'down')}
													><ArrowDown size={14} aria-hidden="true" /> Bajar</button
												>
												<button
													class="kv-btn ghost small"
													type="button"
													title="A la placa anterior"
													aria-label="{label} a la placa anterior"
													disabled={!can.prev}
													on:click={() => move(b.id, 'prev')}
													><ArrowLeftToLine size={14} aria-hidden="true" /> Placa anterior</button
												>
												<button
													class="kv-btn ghost small"
													type="button"
													title="A la placa siguiente"
													aria-label="{label} a la placa siguiente"
													disabled={!can.next}
													on:click={() => move(b.id, 'next')}
													><ArrowRightToLine size={14} aria-hidden="true" /> Placa siguiente</button
												>
												{#if can.break}
													<button
														class="kv-btn ghost small"
														type="button"
														on:click={() => move(b.id, 'break')}
														><Scissors size={14} aria-hidden="true" /> Placa nueva desde acá</button
													>
												{:else if can.join}
													<button
														class="kv-btn ghost small"
														type="button"
														on:click={() => move(b.id, 'join')}
														><Undo2 size={14} aria-hidden="true" /> Juntar con la anterior</button
													>
												{/if}
											</span>
										{/if}
									</li>
								{/each}
							</ol>
							{#if current.blocks.every((b) => b.type === 'notice')}
								<label
									>Título de la placa <input
										class="kv-input"
										bind:value={d.noticesTitleText}
										placeholder={noticesTitle(current.blocks.length)}
									/></label
								>
							{/if}
							{#if slideMoved(d.placements, current)}
								<button
									class="kv-btn ghost small"
									type="button"
									on:click={() => (d.placements = resetSlide(d.placements, current))}
									><RotateCcw size={14} aria-hidden="true" /> Volver a lo automático</button
								>
							{/if}
						{/if}
						<button class="kv-btn ghost small" type="button" on:click={hideCurrent}
							><EyeOff size={14} aria-hidden="true" /> Sacar esta placa</button
						>
					</section>
				</div>
			{/if}

			<ol class="strip" aria-label="Placas del carrusel">
				{#each slides as s, i (i)}
					<li>
						<button
							class="thumb"
							type="button"
							aria-current={i === cur ? 'true' : undefined}
							on:click={() => (cur = i)}
						>
							{#if sources[i]}
								<img src={sources[i]} alt="" width="108" height="135" />
							{:else}
								<span class="placeholder" aria-hidden="true"></span>
							{/if}
							<span class:over={s.kind === 'flow' && s.over}>{i + 1} · {slideName(s)}</span>
						</button>
					</li>
				{/each}
			</ol>
			{#if hiddenCount}
				<p>
					<button class="kv-btn ghost small" type="button" on:click={unhide}
						>Volver a poner lo que sacaste ({hiddenCount})</button
					>
				</p>
			{/if}

			<section class="caption" aria-label="Texto del posteo">
				<label for="ig-caption"><strong>Texto del posteo</strong></label>
				<textarea
					id="ig-caption"
					class="kv-input"
					rows="12"
					bind:value={d.caption}
					on:input={() => (d.captionEdited = true)}></textarea>
				<div class="actions">
					{#if d.captionEdited}
						<button class="kv-btn ghost small" type="button" on:click={regenerate}
							><RotateCcw size={14} aria-hidden="true" /> Volver a armarlo con los eventos</button
						>
					{/if}
					<span class="muted">{d.caption.length} / 2200 caracteres</span>
				</div>
				{#if d.caption.length > 2200}
					<Notice tone="warn">Instagram corta el texto en 2200 caracteres: acortalo un poco.</Notice
					>
				{/if}
			</section>
		</div>
	</div>
</div>

<style>
	.instagram {
		font-size: var(--text-sm);
		display: grid;
		gap: var(--space-s);
	}
	.bar {
		position: sticky;
		top: 0;
		z-index: 5;
		background: var(--bg);
		border-bottom: 1px solid var(--line);
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2xs) var(--space-s);
		align-items: center;
		justify-content: space-between;
		padding-block: var(--space-2xs);
	}
	.status {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-xs);
		align-items: baseline;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2xs);
		align-items: center;
	}
	.jump {
		display: none;
		gap: var(--space-xs);
	}
	.jump a {
		color: var(--link);
		font-weight: 700;
		min-height: var(--tap);
		display: inline-flex;
		align-items: center;
	}
	.muted {
		color: var(--muted);
		margin: 0;
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 24rem) minmax(0, 1fr);
		gap: var(--space-m);
		align-items: start;
	}
	.setup,
	.stage {
		display: grid;
		gap: var(--space-s);
		min-width: 0;
		scroll-margin-top: 4.5rem;
	}
	.sec {
		display: grid;
		gap: var(--space-2xs);
		background: var(--surface);
		border-radius: var(--radius-m);
		box-shadow: var(--shadow-1);
		padding: var(--space-xs);
	}
	.sec h2,
	.panel h2 {
		margin: 0;
		font-size: var(--text-sm);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--muted);
	}
	.sec p {
		margin: 0;
	}
	label {
		display: grid;
		gap: 0.2em;
		font-weight: 700;
	}
	label.check {
		display: flex;
		align-items: center;
		gap: var(--space-2xs);
		font-weight: 400;
		min-height: var(--tap);
	}
	.short {
		max-width: 7rem;
	}
	.row2 {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-2xs);
	}
	.stack {
		display: grid;
		gap: var(--space-2xs);
		padding-top: var(--space-2xs);
	}
	details summary {
		cursor: pointer;
		color: var(--link);
		font-weight: 700;
		min-height: 2rem;
		display: flex;
		align-items: center;
	}
	.card {
		display: grid;
		gap: var(--space-2xs);
		border: 1px dashed var(--line);
		border-radius: var(--radius-m);
		padding: var(--space-xs);
	}
	.card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2xs);
	}
	.viewer {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 20rem);
		gap: var(--space-s);
		align-items: start;
		background: var(--surface);
		border-radius: var(--radius-m);
		box-shadow: var(--shadow-1);
		padding: var(--space-xs);
	}
	.big img,
	.big .placeholder {
		display: block;
		width: 100%;
		max-width: 34rem;
		height: auto;
		aspect-ratio: 4 / 5;
		background: #fff;
		box-shadow: var(--shadow-1);
		border-radius: var(--radius-s, 4px);
	}
	.nav {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2xs);
		margin-top: var(--space-2xs);
		font-variant-numeric: tabular-nums;
	}
	.panel {
		display: grid;
		gap: var(--space-2xs);
		align-content: start;
	}
	.panel > .kv-btn {
		justify-self: start;
	}
	.warn {
		margin: 0;
		padding: var(--space-3xs) var(--space-2xs);
		border-radius: var(--radius-s, 4px);
		background: var(--warn-bg);
		color: var(--text);
		border: 1px solid var(--warn);
		font-weight: 700;
	}
	.blocks {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--space-2xs);
	}
	.blocks li {
		display: grid;
		gap: var(--space-3xs);
		padding-bottom: var(--space-2xs);
		border-bottom: 1px solid var(--line);
	}
	.block-name {
		font-weight: 700;
		overflow-wrap: anywhere;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3xs);
	}
	.strip {
		list-style: none;
		margin: 0;
		padding: 0 0 var(--space-2xs);
		display: flex;
		gap: var(--space-2xs);
		overflow-x: auto;
		scroll-snap-type: x proximity;
	}
	.strip li {
		flex: none;
		scroll-snap-align: start;
	}
	.thumb {
		width: 7.5rem;
		display: grid;
		gap: var(--space-3xs);
		padding: 3px;
		border: 2px solid transparent;
		border-radius: var(--radius-s, 4px);
		background: var(--surface);
		color: var(--muted);
		font: inherit;
		font-size: var(--text-xs, 0.8rem);
		font-weight: 700;
		cursor: pointer;
		text-align: center;
	}
	.thumb[aria-current='true'] {
		border-color: var(--link);
		color: var(--text);
	}
	.thumb img,
	.thumb .placeholder {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 4 / 5;
		background: #fff;
	}
	.thumb .over {
		color: var(--warn);
	}
	.caption {
		display: grid;
		gap: var(--space-2xs);
	}
	.caption textarea {
		font-family: inherit;
		width: 100%;
	}
	/* En pantallas anchas, la placa queda a la vista mientras se arma a la izquierda. */
	@media (min-width: 901px) {
		.stage {
			position: sticky;
			top: 4.25rem;
			max-height: calc(100vh - 4.5rem);
			overflow-y: auto;
			overscroll-behavior: contain;
		}
	}
	@media (max-width: 75rem) {
		.viewer {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	@media (max-width: 900px) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
		}
		.jump {
			display: flex;
		}
		/* En el celu, la barra en una sola línea: los botones solo con su ícono (el nombre queda para
		   lectores de pantalla) y sin el «Guardado». */
		.bar {
			flex-wrap: nowrap;
			gap: var(--space-2xs);
			padding-inline: var(--space-xs);
		}
		.status .muted {
			display: none;
		}
		.actions {
			flex-wrap: nowrap;
		}
		.actions .lbl {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		.actions:has(.lbl) .kv-btn {
			padding-inline: 0.7em;
		}
	}
	.prices-ask {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-xs);
		margin-top: var(--space-xs);
	}
</style>
