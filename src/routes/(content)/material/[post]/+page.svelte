<script>
	import { userConfig } from '$lib/utils/stores.js';
	import { pastPostsLoader, relatedPostsFor } from '$lib/utils/allPosts';
	import { addMentionPronouns } from '$lib/utils/mentions';
	import LDTag from '$lib/components/LDTag.svelte';
	import { materialSchema } from '$lib/utils/jsonLd.js';
	import Tags from '$lib/components/Tags.svelte';
	import ContentParts from '$lib/components/ContentParts.svelte';
	import PostList from '$lib/components/PostList.svelte';
	import AuthorCallout from '$lib/components/AuthorCallout.svelte';
	import PersonasConRol from '$lib/components/PersonasConRol.svelte';
	import LoQueEnlaza from '$lib/components/LoQueEnlaza.svelte';
	import Note from '$lib/components/Note.svelte';
	import TipBlock from '$lib/components/propinas/TipBlock.svelte';
	import { isKinkyVibePost } from '$lib/utils/propinas.js';
	import { page } from '$app/stores';
	import { argDateLong, isoDateTime, isoDay } from '$lib/utils/dates.js';
	import ReadingTime from '$lib/components/ReadingTime.svelte';
	import ReadingProgress from '$lib/components/ReadingProgress.svelte';
	import { readingTimeLabel, showsReadingProgress } from '$lib/utils/readingTime.js';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { articleAuthors, updatedDay } from '$lib/utils/autoria.js';
	import { linkPreviewOf, materialDescription } from '$lib/utils/seo.js';
	import { tagManager } from '$lib/utils/stores.js';
	export let data;
	// «actualizado el …»: solo si es de un día posterior a la publicación.
	$: updated = updatedDay(data.meta.published_date, data.meta.updated_date);
	// `article:author`: la dirección del perfil de cada autore que tiene uno (el mismo link que
	// muestra la página); si no, su nombre.
	$: authorsMeta = articleAuthors(data.meta.authors, data.authorsProfiles, $page.url.origin);
	// «X min de lectura» (del texto guardado; '' si es corto): src/lib/utils/readingTime.js.
	$: readingTime = readingTimeLabel(data.readingMinutes);
	// Los materiales en inglés (etiqueta «inglés»): el título y el resumen con lang="en", así un
	// lector de pantalla los pronuncia en inglés. El resto de la página sigue en castellano.
	$: contentLang = (data.meta.tags ?? []).some((/** @type {string} */ t) => /^ingl[eé]s$/i.test(t))
		? 'en'
		: undefined;
	// La barra de progreso de lectura, solo en los textos largos (ReadingProgress.svelte).
	$: longText = showsReadingProgress(data.readingMinutes);
	/** @type {HTMLElement | undefined} */
	let articleEl;
	/** @type {HTMLElement | undefined} */
	let textEl;
	// Los estilos propios del texto de la base (ya limitados al texto con @scope en el servidor).
	// La etiqueta se arma por partes para que el preprocesador de Svelte no la tome como el
	// bloque de estilos del componente.
	const STYLE_TAG = 'style';
	$: ownStyle = data.css ? `<${STYLE_TAG}>${data.css}</${STYLE_TAG}>` : '';
	// the server sends no past events; fetch them when the viewer chooses to see them
	let relatedPosts = data.relatedPosts;
	const loadPast = pastPostsLoader((posts) => (relatedPosts = relatedPostsFor(data.meta, posts)));
	$: if ($userConfig.show_past_events && data.relatedPastCount > 0) loadPast();
</script>

<!-- Datos estructurados (schema.org): solo lo que la página muestra (jsonLd.js). -->
<LDTag schema={materialSchema(data.meta, data.authorLinks)} />
<svelte:head>
	<title>{data.meta.title} · Kinky Vibe</title>
	<link rel="icon" href="/favicon-32x32.png" />
	<meta name="theme-color" content="hsl(319, 90%, 60%)" />

	<meta property="article:published_time" content={isoDateTime(data.meta.published_date)} />
	{#if data.meta.updated_date}
		<meta property="article:modified_time" content={isoDateTime(data.meta.updated_date)} />
	{/if}
	{#each authorsMeta as author}<meta property="article:author" content={author} />{/each}
	<!-- <meta property="article:section" content="" /> -->
	<meta property="article:tag" content={data.meta.tags?.join(', ')} />
</svelte:head>
<!-- La vista previa al compartir (docs/compartir.md): «Guía descargable · resumen». -->
<SeoHead
	title={data.meta.title}
	description={materialDescription(data.meta, $tagManager, linkPreviewOf($page.data).texts)}
	image={data.meta.featured}
	imageInfo={data.cover}
	imageAlt={data.meta.title}
	card={data.ogCard}
	type="article"
	noindex={Boolean(data.meta.force_unlisted || data.meta.force_unpublished)}
	noai={data.noai}
/>
{#if longText}
	<ReadingProgress from={articleEl} text={textEl} />
{/if}
<article class="h-entry" bind:this={articleEl}>
	<a href={$page.url.href} hidden aria-hidden="true" class="u-url">Link</a>
	<h1 id="title" class="p-name" lang={contentLang}>{data.meta.title}</h1>
	{#if data.meta.authors && data.meta.authors.length > 0}
		{@const authors = data.meta.authors}
		<address>
			{#await data.authorsProfiles}
				{authors.slice(0, authors.length - 1).join(', ') + ' & ' + authors[authors.length - 1]}
			{:then authorsProfiles}
				{#each authors as author, i}
					{@const profile = authorsProfiles?.find(
						(/** @type {ProcessedPost} */ a) => a.meta.postID == author
					)}
					{#if i == authors.length - 1 && i > 0}
						&nbsp;&
					{:else if i > 0},
					{/if}
					{#if profile}
						<a rel="author" class="p-author u-url" href={profile.path}>{author}</a>
					{:else}
						<span class="p-author">{author}</span>
					{/if}
				{/each}
			{/await}
			&ThickSpace;-&ThickSpace;
			<time datetime={isoDay(data.meta.published_date)} class="dt-published">
				{argDateLong(data.meta.published_date?.toString())}
			</time>
			{#if updated}
				<span class="updated"
					>·&ThickSpace;actualizado el <time datetime={updated} class="dt-updated"
						>{argDateLong(updated)}</time
					></span
				>
			{/if}
			{#if readingTime}
				<!-- El «·» va con el texto: en el celu bajan juntos de línea. -->
				<span class="reading-time"
					>·&ThickSpace;<ReadingTime
						minutes={data.readingMinutes}
						words={data.readingWords}
					/></span
				>
			{/if}
		</address>
	{:else if readingTime}
		<address>
			<ReadingTime minutes={data.readingMinutes} words={data.readingWords} />
		</address>
	{/if}
	{#if data.meta.tags}
		<div id="tags">
			<Tags tags={data.meta.tags} wikiTags={data.wikiTags ?? []} />
		</div>
	{/if}
	{#if data.personas}
		<div class="content"><PersonasConRol groups={data.personas} /></div>
	{/if}
	{#if data.meta.summary}
		<div class="content">
			<p class="p-summary" lang={contentLang}>
				{data.meta.summary}
			</p>
		</div>
	{/if}
	{#if data.meta.original_published_date}
		<Note id="via" className="h-cite">
			Fecha de publicación original:
			<span class="dt-published">
				{argDateLong(data.meta.original_published_date?.toString())}
			</span><br />
			{#if data.meta.link}
				<a href={data.meta.link} target="_blank" class="u-url">Link al original</a>
			{/if}
		</Note>
	{/if}
	<div class="content" use:addMentionPronouns={(name) => data.pronouns[name]}>
		<!-- Texto de la base, armado en el servidor (src/lib/server/contenido/render.js): HTML libre
		     de une superadmin, con sus estilos solo adentro, o la lista corta de HTML. -->
		<div class="kv-texto-libre" bind:this={textEl}>
			<!-- eslint-disable-next-line svelte/no-at-html-tags -->
			{@html ownStyle}
			{#if data.parts}
				<!-- Con interactivos registrados (decisión 0004): ContentParts. -->
				<ContentParts parts={data.parts} />
			{:else}
				<!-- eslint-disable-next-line svelte/no-at-html-tags -->
				{@html data.html}
			{/if}
		</div>
		{#if data.noai}
			<!-- Prototipo «noai» por publicación (interruptor `noai_por_post`). -->
			<p class="noai">Pedimos que este texto y sus imágenes no se usen para entrenar IA.</p>
		{/if}
	</div>
	{#if isKinkyVibePost(data.meta)}
		<TipBlock category="material" slug={$page.params.post ?? ''} />
	{/if}
</article>

<hr />

{#if data.meta.authors.length > 0}
	{#await data.authorsProfiles then authorsData}
		{#each authorsData ?? [] as { path, meta: author }}
			<AuthorCallout
				href={path}
				image={(author.logo ?? author.photo ?? author.featured) + ''}
				title={author.title}
				summary={author.summary}
			/>
		{/each}
	{/await}
{/if}

<!-- «Lo que enlaza acá» (interruptor `lo_que_enlaza`): apagado o sin nada, `null` o vacío y no se ve. -->
<LoQueEnlaza links={data.linksHere} />

{#if relatedPosts.length > 0 || data.relatedPastCount > 0}
	<div class="content">
		<h2 class="like-h3">
			Más cosas de
			{data.meta.authors.length == 1
				? data.meta.authors[0]
				: [data.meta.authors.slice(0, -1).join(', '), data.meta.authors.slice(-1)[0]].join(' o ')}
		</h2>
	</div>
	<PostList posts={relatedPosts} />
{/if}

<style lang="scss">
	.noai {
		color: var(--muted);
		font-size: var(--text-sm);
	}
	/* «actualizado el …», como el tiempo de lectura: no se parte y va en gris */
	.reading-time,
	.updated {
		color: var(--muted);
		white-space: nowrap;
	}
	#tags {
		margin-inline: auto;
		max-width: 70rem;
		width: 100%;
		margin-top: 2em;
		justify-content: center;
	}
</style>
