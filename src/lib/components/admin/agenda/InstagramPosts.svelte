<script>
	/**
	 * Agenda impresa › Instagram: el carrusel mensual «agenda kinky» (placas de 1080 × 1350) y el
	 * texto del posteo, como los posts que publica KinkyVibe. Cada placa es una imagen SVG con todo
	 * adentro (letras, dibujo de fondo, logo e imágenes de los eventos como data: URLs); la vista
	 * previa es esa misma imagen y para bajarla se dibuja en un canvas y se guarda como PNG. Nada
	 * se guarda en el sitio. Ver docs/panel.md#instagram.
	 */
	import { Copy, Download, RotateCcw } from '@lucide/svelte';
	import { onMount } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import Notice from '$lib/components/ui/Notice.svelte';
	import {
		DEFAULT_COVER_TEXT,
		DEFAULT_PER_SLIDE,
		CLOSED_STYLES,
		DEFAULT_INSCRIPCIONES_TEXT,
		DEFAULT_PROMO,
		NOTICES_WHERE,
		PER_SLIDE_CHOICES,
		SLIDE_H,
		SLIDE_W,
		buildSlides,
		instagramCaption,
		noticesTitle,
		rangeMonthName,
		slideFileName,
		slideSvg,
		svgDataUrl,
		VACATION_SMALL,
		VACATION_TITLE,
		vacationDates
	} from '$lib/utils/agendaInstagram.js';

	/** Las filas tildadas, en orden y con lo cambiado a mano. @type {import('$lib/utils/agendaInstagram.js').SlideRow[]} */
	export let rows = [];
	/** @type {{ from: string, to: string }} */
	export let range;
	/** La URL del logo del sitio (la página lo importa de src/routes/logo.png). */
	export let logoUrl = '';
	/** El porcentaje del Fondo de este mes (null si no se supo). @type {number | null} */
	export let fondoPercent = null;

	let month = rangeMonthName(range);
	let lastRange = `${range.from}/${range.to}`;
	$: if (`${range.from}/${range.to}` !== lastRange) {
		lastRange = `${range.from}/${range.to}`;
		month = rangeMonthName(range);
	}
	$: monthKey = range.from.slice(0, 7);
	let coverText = DEFAULT_COVER_TEXT;
	// Sin pie por defecto, como los posts: las inscripciones van en su propia placa al final.
	let footer = '';
	let perSlide = DEFAULT_PER_SLIDE;
	let showFondo = true;
	let showList = false;
	let showInscripciones = true;
	let inscripcionesText = DEFAULT_INSCRIPCIONES_TEXT;
	// Anuncios (como en los posts: la línea chica, el título y el texto) y vacaciones.
	/** @typedef {import('$lib/utils/agendaInstagram.js').Notice & { id: number }} EditNotice */
	/** @type {EditNotice[]} */
	let notices = [];
	/** @type {import('$lib/utils/agendaInstagram.js').ClosedStyle} */
	let closedStyle = 'relleno';
	let noticeId = 0;
	/** @type {import('$lib/utils/agendaInstagram.js').NoticesWhere} */
	let noticesWhere = 'abajo';
	let noticesTitleText = '';
	let vacFrom = '';
	let vacTo = '';
	// La banda de vacaciones: las fechas se escriben solas con el rango, salvo que se cambien a mano.
	let showVacation = true;
	let vacSmall = VACATION_SMALL;
	let vacDates = '';
	let vacTitle = VACATION_TITLE;
	let vacDatesAuto = '';
	$: vacOk = Boolean(vacFrom && vacTo && vacTo >= vacFrom);
	$: if (vacOk) {
		const auto = vacationDates(vacFrom, vacTo);
		if (!vacDates || vacDates === vacDatesAuto) vacDates = auto;
		vacDatesAuto = auto;
	}
	const addNotice = () =>
		(notices = [
			...notices,
			{ id: ++noticeId, small: '', big: '', text: '', tickets: false, promo: null }
		]);
	/** El código de descuento: prenderlo arranca con el del post de diciembre. @param {EditNotice} n */
	const togglePromo = (n) => {
		n.promo = n.promo ? null : { ...DEFAULT_PROMO };
		notices = notices;
	};
	/** @param {number} id */
	const removeNotice = (id) => (notices = notices.filter((n) => n.id !== id));
	$: filledNotices = notices.filter((n) => n.small.trim() || n.big.trim() || n.text.trim());
	// Nada se guarda: si hay algo armado, avisar antes de irse (recargar, cerrar o pasar a Volantes).
	$: dirty =
		filledNotices.length > 0 ||
		Boolean(vacFrom || vacTo) ||
		coverText !== DEFAULT_COVER_TEXT ||
		footer !== '' ||
		inscripcionesText !== DEFAULT_INSCRIPCIONES_TEXT;
	const LEAVE_TEXT = 'Si salís, se pierde lo que armaste acá. ¿Salir igual?';
	beforeNavigate(({ cancel, type }) => {
		if (dirty && type !== 'leave' && !confirm(LEAVE_TEXT)) cancel();
	});
	/** @param {BeforeUnloadEvent} e */
	function beforeUnload(e) {
		if (dirty) e.preventDefault();
	}
	let percent = fondoPercent ?? 0;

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
		const d = img.data;
		for (let i = 0; i < d.length; i += 4) {
			const t = Math.max(0, Math.min(1, (255 - d[i + 1]) / (255 - 72)));
			d[i] = Math.round(255 - (255 - 101) * t);
			d[i + 1] = Math.round(255 - (255 - 17) * t);
			d[i + 2] = Math.round(255 - (255 - 248) * t);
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

	$: slides = buildSlides(rows, {
		month,
		monthKey,
		perSlide,
		coverText,
		footer,
		fondo: showFondo ? Number(percent) || 0 : null,
		list: showList,
		inscripciones: showInscripciones ? inscripcionesText : null,
		notices: { items: notices, title: noticesTitleText, where: noticesWhere },
		closed: vacOk ? { from: vacFrom, to: vacTo } : null,
		closedStyle,
		vacation: vacOk && showVacation ? { small: vacSmall, dates: vacDates, title: vacTitle } : null
	});
	$: sources = base
		? slides.map((s) =>
				svgDataUrl(slideSvg(s, { .../** @type {NonNullable<typeof base>} */ (base), images }))
			)
		: [];

	/** @param {import('$lib/utils/agendaInstagram.js').Slide} s @param {number} i */
	function slideLabel(s, i) {
		if (s.kind === 'cover') return 'portada';
		if (s.kind === 'fondo') return 'placa del Fondo';
		if (s.kind === 'list') return 'lista de actividades';
		if (s.kind === 'inscripciones') return 'placa de inscripciones';
		if (s.kind === 'notices') return 'placa de anuncios';
		if (s.kind === 'vacation') return 'placa de vacaciones';
		return `placa ${i + 1}`;
	}

	// El texto del posteo: se arma solo hasta que se lo toca; después manda lo escrito.
	let caption = '';
	let captionEdited = false;
	$: generated = instagramCaption(rows, { month });
	$: if (!captionEdited) caption = generated;
	let copied = false;

	async function copyCaption() {
		try {
			await navigator.clipboard.writeText(caption);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}

	function regenerate() {
		captionEdited = false;
		caption = generated;
	}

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

	/** @param {number} i */
	async function download(i) {
		const blob = await toPng(sources[i]);
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = slideFileName(month, i);
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	/** @param {number[]} which */
	async function run(which) {
		busy = true;
		downloadError = '';
		try {
			for (const i of which) {
				await download(i);
				// Un respiro entre bajadas: algunos navegadores frenan varias seguidas.
				if (which.length > 1) await new Promise((r) => setTimeout(r, 400));
			}
		} catch (e) {
			downloadError = `No se pudo armar el PNG (${e instanceof Error ? e.message : e}). Probá con Chrome o Firefox.`;
		} finally {
			busy = false;
		}
	}
</script>

<svelte:window on:beforeunload={beforeUnload} />

<div class="instagram">
	<fieldset class="options">
		<legend>Las placas</legend>
		<label>Mes (portada) <input class="kv-input" bind:value={month} /></label>
		<label>Bajada de la portada <input class="kv-input" bind:value={coverText} /></label>
		<label>Pie <input class="kv-input" bind:value={footer} /></label>
		<label
			>Eventos por placa
			<select class="kv-input" bind:value={perSlide}>
				{#each PER_SLIDE_CHOICES as n (n)}<option value={n}>{n}</option>{/each}
			</select></label
		>
		<label class="check"><input type="checkbox" bind:checked={showFondo} /> Placa del Fondo</label>
		<label class="check"
			><input type="checkbox" bind:checked={showList} /> Placa con la lista de actividades</label
		>
		<label class="check"
			><input type="checkbox" bind:checked={showInscripciones} /> Placa de inscripciones</label
		>
		{#if showInscripciones}
			<label class="wide"
				>Texto de inscripciones <textarea class="kv-input" rows="5" bind:value={inscripcionesText}
				></textarea></label
			>
		{/if}
		{#if showFondo}
			<label
				>Porcentaje del Fondo <input
					class="kv-input"
					type="number"
					min="0"
					max="100"
					step="10"
					bind:value={percent}
				/></label
			>
		{/if}
	</fieldset>
	<fieldset class="options">
		<legend>Vacaciones</legend>
		<label>Desde <input class="kv-input" type="date" bind:value={vacFrom} /></label>
		<label>Hasta <input class="kv-input" type="date" bind:value={vacTo} /></label>
		{#if vacOk}
			<label
				>Días en la grilla
				<select class="kv-input" bind:value={closedStyle}>
					{#each Object.entries(CLOSED_STYLES) as [key, label] (key)}<option value={key}
							>{label}</option
						>{/each}
				</select></label
			>
			<label class="check wide"
				><input type="checkbox" bind:checked={showVacation} /> Banda de vacaciones</label
			>
			{#if showVacation}
				<div class="wide row3">
					<label>Arriba <input class="kv-input" bind:value={vacSmall} /></label>
					<label>Fechas <input class="kv-input" bind:value={vacDates} /></label>
					<label>Título <input class="kv-input" bind:value={vacTitle} /></label>
				</div>
			{/if}
		{/if}
	</fieldset>
	<fieldset class="options">
		<legend>Anuncios</legend>
		{#if notices.length}
			<label
				>Dónde van
				<select class="kv-input" bind:value={noticesWhere}>
					{#each Object.entries(NOTICES_WHERE) as [key, label] (key)}<option value={key}
							>{label}</option
						>{/each}
				</select></label
			>
			<label
				>Título de la placa <input
					class="kv-input"
					bind:value={noticesTitleText}
					placeholder={noticesTitle(filledNotices.length || 1)}
				/></label
			>
		{/if}
		{#each notices as n, i (n.id)}
			<div class="wide notice-edit">
				<div class="notice-head">
					<strong>Anuncio {i + 1}</strong>
					<button class="kv-btn ghost small" type="button" on:click={() => removeNotice(n.id)}
						>Sacar</button
					>
				</div>
				<div class="row-title">
					<label>Arriba <input class="kv-input" bind:value={n.small} /></label>
					<label>Título <input class="kv-input" bind:value={n.big} /></label>
				</div>
				<label>Texto <textarea class="kv-input" rows="3" bind:value={n.text}></textarea></label>
				<div class="checks">
					<label class="check"
						><input type="checkbox" bind:checked={n.tickets} /> Con dibujos de entradas</label
					>
					<label class="check"
						><input type="checkbox" checked={Boolean(n.promo)} on:change={() => togglePromo(n)} /> Con
						código de descuento</label
					>
				</div>
				{#if n.promo}
					<div class="row3">
						<label
							>Texto del código <textarea class="kv-input" rows="2" bind:value={n.promo.text}
							></textarea></label
						>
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
		<p class="wide">
			<button class="kv-btn ghost small" type="button" on:click={() => addNotice()}
				>Sumar un anuncio</button
			>
		</p>
	</fieldset>
	{#if showFondo && fondoPercent === null}
		<Notice tone="warn"
			>No se pudo saber el porcentaje del Fondo de este mes: escribilo a mano.</Notice
		>
	{/if}

	<div class="actions">
		<button
			class="kv-btn"
			type="button"
			disabled={busy || !sources.length}
			on:click={() => run(sources.map((_, i) => i))}
			><Download size={18} aria-hidden="true" /> Descargar todas ({sources.length})</button
		>
		<span class="muted">PNG de {SLIDE_W} × {SLIDE_H} (4:5), una por placa.</span>
	</div>
	{#if loadError}
		<Notice tone="warn"
			>No se pudieron cargar las letras o el logo ({loadError}). Recargá la página.</Notice
		>
	{/if}
	{#if imageErrors}
		<Notice tone="warn"
			>{imageErrors === 1 ? 'Una imagen no se pudo' : `${imageErrors} imágenes no se pudieron`} cargar:
			esos eventos van con su título en un recuadro violeta.</Notice
		>
	{/if}
	{#if downloadError}<Notice tone="warn">{downloadError}</Notice>{/if}

	<ol class="slides" aria-label="Placas del carrusel">
		{#each slides as slide, i (i)}
			<li>
				{#if sources[i]}
					<img
						src={sources[i]}
						width={SLIDE_W}
						height={SLIDE_H}
						alt="Vista previa: {slideLabel(slide, i)}"
					/>
				{:else}
					<div class="placeholder" aria-hidden="true"></div>
				{/if}
				<button
					class="kv-btn ghost small"
					type="button"
					disabled={busy || !sources[i]}
					on:click={() => run([i])}
					><Download size={14} aria-hidden="true" /> Descargar {slideLabel(slide, i)}</button
				>
			</li>
		{/each}
	</ol>

	<section class="caption" aria-label="Texto del posteo">
		<label for="ig-caption"><strong>Texto del posteo</strong></label>
		<p class="muted">
			Se arma con los eventos de las placas; cambialo antes de copiarlo si querés.
		</p>
		<textarea
			id="ig-caption"
			class="kv-input"
			rows="16"
			bind:value={caption}
			on:input={() => (captionEdited = true)}></textarea>
		<div class="actions">
			<button class="kv-btn" type="button" on:click={copyCaption}
				><Copy size={16} aria-hidden="true" /> {copied ? '¡Copiado!' : 'Copiar texto'}</button
			>
			{#if captionEdited}
				<button class="kv-btn ghost small" type="button" on:click={regenerate}
					><RotateCcw size={14} aria-hidden="true" /> Volver a armarlo con los eventos</button
				>
			{/if}
			<span class="muted">{caption.length} / 2200 caracteres</span>
		</div>
		{#if caption.length > 2200}
			<Notice tone="warn">Instagram corta el texto en 2200 caracteres: acortalo un poco.</Notice>
		{/if}
	</section>
</div>

<style>
	.instagram {
		display: grid;
		gap: var(--space-s);
		font-size: var(--text-sm);
	}
	.options {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
		gap: var(--space-2xs);
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: var(--space-xs);
		margin: 0;
	}
	.options legend {
		font-weight: 700;
	}
	.options label {
		display: grid;
		gap: 0.2em;
		font-weight: 700;
	}
	.options .wide {
		grid-column: 1 / -1;
	}
	.options p {
		margin: 0;
	}
	.options p.hint {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2xs);
	}
	.notice-edit {
		display: grid;
		gap: var(--space-2xs);
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: var(--space-xs);
	}
	.notice-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2xs);
	}
	.row3 {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
		gap: var(--space-2xs);
	}
	.row-title {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
		gap: var(--space-2xs);
	}
	@media (max-width: 40rem) {
		.row-title {
			grid-template-columns: 1fr;
		}
	}
	.notice-edit label,
	.row3 label {
		display: grid;
		gap: 0.2em;
		font-weight: 700;
	}
	.checks {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-xs);
	}
	.checks label.check {
		display: flex;
		align-items: center;
		gap: var(--space-2xs);
		font-weight: 400;
		min-height: var(--tap);
	}
	.options label.check {
		display: flex;
		align-items: center;
		gap: var(--space-2xs);
		font-weight: 400;
		min-height: var(--tap);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2xs);
		align-items: center;
	}
	.muted {
		color: var(--muted);
		margin: 0;
	}
	.slides {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
		gap: var(--space-s);
	}
	.slides li {
		display: grid;
		gap: var(--space-2xs);
		justify-items: start;
	}
	.slides img,
	.placeholder {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 4 / 5;
		background: #fff;
		box-shadow: var(--shadow-1);
		border-radius: var(--radius-s, 4px);
	}
	.caption {
		display: grid;
		gap: var(--space-2xs);
	}
	.caption textarea {
		font-family: inherit;
		width: 100%;
	}
</style>
