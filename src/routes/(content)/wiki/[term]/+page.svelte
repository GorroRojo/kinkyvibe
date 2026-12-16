<script>
	import GlosarioItem from '$lib/components/GlosarioItem.svelte';
	import PostList from '$lib/components/PostList.svelte';
	import SeriesTagBlock from '$lib/components/series/SeriesTagBlock.svelte';
	import FollowButton from '$lib/components/FollowButton.svelte';
	import ContentParts from '$lib/components/ContentParts.svelte';
	import LDTag from '$lib/components/LDTag.svelte';
	import {
		plainTagDescription,
		seriesSchema,
		tagTermSchema,
		wikiTermSchema
	} from '$lib/utils/jsonLd.js';
	import FeedLinks from '$lib/components/FeedLinks.svelte';
	import LoQueEnlaza from '$lib/components/LoQueEnlaza.svelte';
	import EnLaTienda from '$lib/components/tienda/EnLaTienda.svelte';
	import TipBlock from '$lib/components/propinas/TipBlock.svelte';
	import { tagSlug } from '$lib/utils/tagSlug.js';
	import { tagManager, userConfig } from '$lib/utils/stores.js';
	import { pastPostsLoader } from '$lib/utils/allPosts';
	import { page } from '$app/stores';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import ReadingTime from '$lib/components/ReadingTime.svelte';
	import ReadingProgress from '$lib/components/ReadingProgress.svelte';
	import { readingTimeLabel, showsReadingProgress } from '$lib/utils/readingTime.js';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { cardImage, linkPreviewOf, seriesDescription, tagDescription } from '$lib/utils/seo.js';
	/** Sin imagen propia, la tarjeta de la Kinkipedia. */
	$: KINKIPEDIA_CARD = cardImage('wiki', linkPreviewOf($page.data));
	/** @type {any} La página de la wiki (de la base) o la etiqueta sola (+page.js). */
	export let data;
	// «X min de lectura» (del texto guardado; '' si es corto): src/lib/utils/readingTime.js.
	$: readingTime = data.html ? readingTimeLabel(data.readingMinutes) : '';
	// La barra de progreso de lectura, solo en los textos largos (ReadingProgress.svelte).
	$: longText = Boolean(data.html) && showsReadingProgress(data.readingMinutes);
	/** @type {HTMLElement | undefined} */
	let articleEl;
	/** @type {HTMLElement | undefined} */
	let textEl;
	// Los estilos propios del texto (ya limitados al texto en el servidor). La etiqueta se arma por
	// partes para que el preprocesador de Svelte no la tome como el bloque de estilos del componente.
	const STYLE_TAG = 'style';
	$: ownStyle = data.css ? `<${STYLE_TAG}>${data.css}</${STYLE_TAG}>` : '';

	let haswiki = (/**@type string*/ n) =>
		true || data.wiki?.some((/** @type {ProcessedPost} */ e) => e.meta.wiki == n);
	// `path`: las de esta rama, para no volver a abrir una si los datos traen un ciclo de madres.
	/**@type {(termino:string, path?: string[])=>{name:string, disabled?: boolean}[][]}*/
	function getAscendance(termino, path = [termino]) {
		/**@type {{name:string, disabled?: boolean}[][]}*/
		let branches = [];
		let tagParents = $tagManager.get(termino)?.parents?.filter((p) => p != 'root') ?? [];
		for (let p of tagParents) {
			if (path.includes(p)) continue;
			let subbranch = [];
			let grandparents = getAscendance(p, [...path, p]);
			if (grandparents.length > 0) {
				for (let g of grandparents) {
					subbranch.push([...g, { name: p, disabled: !haswiki(p) }]);
				}
			} else {
				subbranch.push([{ name: p, disabled: !haswiki(p) }]);
			}
			branches.push(...subbranch);
		}
		return branches.filter((branch) => branch.some((i) => !i.disabled));
	}

	/**@type {(termino:string, path?: string[])=>{name:string,disabled?:boolean}[][]}*/
	function getDescendance(termino, path = [termino]) {
		/**@type {{name:string, disabled?: boolean}[][]}*/
		let branches = [];
		let tagChildren = $tagManager.get(termino)?.children ?? [];
		for (let c of tagChildren) {
			if (path.includes(c)) continue;
			let grandchildren = getDescendance(c, [...path, c]);
			if (grandchildren.length > 0) {
				for (let g of grandchildren) {
					branches.push([{ name: c, disabled: !haswiki(c) }, ...g]);
				}
			} else {
				branches.push([{ name: c, disabled: !haswiki(c) }]);
			}
		}
		return branches.filter((branch) => branch.some((i) => !i.disabled));
	}
	const guessedTitle =
		data?.tag?.id ?? decodeURIComponent($page.url.pathname.slice(6)).replaceAll('-', ' ');
	/** El título de la entrada o, sin entrada, el nombre de la etiqueta con mayúscula inicial (como
	 * el h1 de GlosarioItem). */
	$: pageTitle = data?.meta?.title ?? upperFirst(data?.tag?.visible_name ?? guessedTitle);
	/** @param {string} s */
	const upperFirst = (s) => (s ? s[0].toLocaleUpperCase() + s.slice(1) : s);
	const ascendance = getAscendance(data?.meta?.wiki ?? guessedTitle ?? 'BDSM');
	const descendance = getDescendance(data?.meta?.wiki ?? guessedTitle ?? 'inglés');
	// const descendance = [[{ name: 'Shibari' }], [{ name: 'Momificación' }]];

	const style = `
	scale: .8;
	translate: 0 .5em;
	color: var(--1);
	`;

	/** @param {ProcessedPost} p */
	const isRelated = (p) => {
		if (p.meta.tags.includes(data?.meta?.wiki ?? data?.tag?.id ?? '')) return true;
		let children = $tagManager.get(data?.meta?.wiki ?? '')?.getAllChildren() ?? [];
		for (const c of children) {
			if (p.meta.tags.includes(c)) return true;
		}
		return false;
	};
	// the server sends no past events; fetch them when the viewer chooses to see them
	let relatedPosts = data.relatedPosts;
	const loadPast = pastPostsLoader((posts) => (relatedPosts = posts.filter(isRelated)));
	$: if ($userConfig.show_past_events && data.relatedPastCount > 0) loadPast();
	// La entrada como término definido (schema.org, jsonLd.js); sin entrada, la etiqueta si tiene
	// descripción (docs/seo.md); si no, nada.
	// Una serie (con ediciones que ve cualquiera): su descripción y sus datos estructurados.
	$: series = data.seriesInfo?.series ?? null;
	$: seriesLd = series ? seriesSchema(series) : null;
	$: termSchema = data?.meta
		? wikiTermSchema({
				title: data.meta.title,
				summary: data.meta.summary,
				path: data.path,
				aka: $tagManager.get(data.meta.wiki)?.aka,
				updatedAt: data.updatedAt
			})
		: data?.tag
			? tagTermSchema({
					title: pageTitle,
					description: data.tag.description,
					path: $page.url.pathname,
					aka: data.tag.aka
				})
			: null;
</script>

{#if termSchema}<LDTag schema={termSchema} />{/if}
<!-- Una serie: `EventSeries` con sus ediciones (solo nombre, página, fecha y estado; nunca el lugar). -->
{#if seriesLd}<LDTag schema={seriesLd} />{/if}
<svelte:head>
	<title>{pageTitle} · Kinky Vibe</title>
</svelte:head>
<!-- La vista previa al compartir (docs/compartir.md): la entrada de la Kinkipedia o, sin entrada,
     la etiqueta (o la serie) con su descripción en texto o, sin descripción, una genérica; sin
     imagen, la tarjeta dibujada de la entrada (`ogCard`) o, sin entrada, la de la Kinkipedia. -->
<SeoHead
	title={pageTitle}
	description={data?.meta?.summary ||
		plainTagDescription(data?.tag?.description) ||
		(series?.total ? seriesDescription(series) : tagDescription(pageTitle))}
	image={data?.meta?.featured}
	card={data?.ogCard ?? KINKIPEDIA_CARD}
	imageAlt={pageTitle}
	type={data?.meta ? 'article' : 'website'}
	canonical={data.canonicalPath}
/>

{#if longText}
	<ReadingProgress from={articleEl} text={textEl} />
{/if}
<article class="h-entry wiki" id="title" bind:this={articleEl}>
	<div class="content">
		<!-- GlosarioItem es un grupo `dt`/`dd`: suelto tiene que ir dentro de un <dl> (como en el
		     árbol de la Kinkipedia), si no el título y la descripción no quedan unidos (WCAG 1.3.1). -->
		<dl class="term">
			<GlosarioItem item={data?.tag?.id ?? data?.meta?.wiki} single title />
		</dl>
		{#if readingTime}
			<p class="reading-time">
				<ReadingTime minutes={data.readingMinutes} words={data.readingWords} />
			</p>
		{/if}
		{#if data.html}
			<!-- El texto de la wiki, de la base (src/lib/server/contenido/render.js): HTML libre con sus
			     estilos solo adentro, o la lista corta de HTML. -->
			<div class="kv-texto-libre" bind:this={textEl}>
				<!-- eslint-disable-next-line svelte/no-at-html-tags -->
				{@html ownStyle}
				{#if data.parts}
					<ContentParts parts={data.parts} />
				{:else}
					<!-- eslint-disable-next-line svelte/no-at-html-tags -->
					{@html data.html}
				{/if}
			</div>
		{/if}
	</div>
	<!-- «Lo que sigo» (interruptor `lo_que_sigo`): apagado, `data.follow` es null y no se ve.
	     Viene con la página (+page.server.js), así no se mueve cuando llega. -->
	<FollowButton
		kind="etiqueta"
		key={data?.tag?.id ?? data?.meta?.wiki ?? ''}
		name={data?.tag?.visible_name ?? data?.tag?.id ?? data?.meta?.wiki ?? ''}
		info={data.follow}
		path={$page.url.pathname + $page.url.search}
	/>
	<!-- sin nada de series para esta etiqueta, `data.seriesInfo` es null y no se muestra nada -->
	<SeriesTagBlock
		tag={data?.tag?.id ?? data?.meta?.wiki ?? ''}
		info={data.seriesInfo}
		path={$page.url.pathname}
		origin={$page.url.origin}
	/>
	<!-- La propina, solo en las páginas con texto de la Kinkipedia (todas son de KinkyVibe). -->
	{#if data.html}
		<TipBlock category="wiki" slug={tagSlug(data?.tag?.id ?? data?.meta?.wiki ?? '')} />
	{/if}
	<hr />
	<div class="lineage">
		<div class="ascendance">
			{#each ascendance as line}
				<div>
					{#each line as { name, disabled = false }}
						<span class="line">
							{#if disabled}
								<ChevronLeft {style} /><span class="familiar-name">{name}</span>
							{:else}
								<ChevronLeft {style} /><a
									class="familiar-name"
									href={'/wiki/' + encodeURIComponent(name.replaceAll(' ', '-'))}>{name}</a
								>
							{/if}
						</span>
					{/each}
				</div>
			{/each}
		</div>
		<div class="descendance">
			{#each descendance as line}
				<div>
					{#each line as { name, disabled = false }}
						<span class="line">
							{#if disabled}
								<span class="familiar-name">{name}</span>
								<ChevronRight {style} />
							{:else}
								<a
									class="familiar-name"
									href={'/wiki/' + encodeURIComponent(name.replaceAll(' ', '-'))}>{name}</a
								>
								<ChevronRight {style} />
							{/if}
						</span>
					{/each}
				</div>
			{/each}
		</div>
	</div>
</article>
<!-- «En la tienda» (interruptor `tienda`): productos con stock de sus categorías; sin nada, no se ve. -->
<EnLaTienda showcase={data.tienda} />
<!-- «Lo que enlaza acá» (interruptor `lo_que_enlaza`): apagado o sin nada, `null` o vacío y no se ve. -->
<LoQueEnlaza links={data.linksHere} />
{#if relatedPosts.length > 0 || data.relatedPastCount > 0}
	<!-- Los feeds de la etiqueta (eventos y material; wiki/[term]/feed.atom y feed.json). -->
	<FeedLinks
		base={$page.url.pathname}
		title="{data?.meta?.title ?? data?.tag?.visible_name ?? guessedTitle} · Kinky Vibe"
	/>
	<!-- De a 20 con «Ver más», como el inicio (docs/seo.md, opción 2a): los datos llegan enteros y
	     una búsqueda o un filtro por etiqueta mira la lista entera, no solo las 20 que se ven. -->
	<PostList posts={relatedPosts} limit={20}>
		<hr />
		<h2>Materiales, amigues y eventos relevantes</h2>
	</PostList>
{/if}

<style>
	.reading-time {
		margin-block: var(--space-2xs);
		font-size: var(--text-sm);
		color: var(--muted);
	}
	h2 {
		text-align: center;
		width: 100%;
		font-size: var(--step-3);
	}

	.lineage {
		max-width: 45rem;
		width: 100%;
		margin-inline: auto;
		display: flex;
		justify-content: space-between;
		margin-top: 1em;
	}
	.ascendance,
	.descendance {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5em;
		flex-direction: column;
	}
	.ascendance div > *,
	.descendance div > * {
		position: relative;
	}
	.lineage a {
		background: white;
		padding: 0.2em 0.5em;
		border-radius: var(--round);
		text-decoration: none;
	}
	.ascendance div,
	.descendance div {
		display: flex;
		gap: 0.5em;
	}
	/* El <dl> que envuelve al término no cambia cómo se ve: sin margen arriba y abajo, y sin la
	   rayita y la sangría de los hijos del árbol (style.scss, `dl div dd`), que acá no van. */
	.term {
		margin-block: 0;
	}
	.term :global(dd) {
		border-left: 0;
		padding-left: 0;
		translate: none;
	}
	.term :global(dd)::before {
		content: none;
	}
</style>
