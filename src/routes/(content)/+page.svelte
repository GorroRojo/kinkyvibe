<script>
	import CardRow from '$lib/components/CardRow.svelte';
	import { parseSiteDate } from '$lib/utils/dates.js';
	import FeedLinks from '$lib/components/FeedLinks.svelte';
	import Carrousel from '$lib/components/Carrousel.svelte';
	import LDTag from '$lib/components/LDTag.svelte';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { linkPreviewOf } from '$lib/utils/seo.js';
	import PostList from '$lib/components/PostList.svelte';
	import { page } from '$app/stores';
	export let data;
	import { userConfig } from '$lib/utils/stores';
	import { pastPostsLoader } from '$lib/utils/allPosts';
	import { organizationSchema, websiteSchema } from '$lib/utils/jsonLd.js';
	// the server only sends upcoming events; load the rest if past events are shown
	let allPosts = data.posts;
	const loadPast = pastPostsLoader((posts) => (allPosts = posts));
	$: if ($userConfig.show_past_events) loadPast();

	// Los eventos que todavía no empezaron: la fila del calendario.
	$: upcomingEvents = allPosts.filter(
		(/** @type {{ meta: AnyPostData; }} */ p) =>
			p.meta.category == 'calendario' && parseSiteDate(p.meta.start).getTime() > Date.now()
	);

	// El carrusel de arriba (interruptor `carrusel_portada`): las diapositivas ya vienen del
	// servidor, con su estilo y sus colores (src/lib/server/carrusel.js); apagado, ninguna.
	$: carrusel = data.carrusel ?? [];

	// Interruptor `jerarquia_nav` (docs/estilo.md, «Jerarquía del menú»): la fila del calendario
	// (lo más visitado) queda fuerte; Material y Amigues, en violeta pálido. El «ver más» de todas,
	// rosa (es un botón). Apagado, las filas alternan violeta y rosa como siempre.
	$: jerarquia = Boolean(data.jerarquiaNav);
	$: quietRow = jerarquia ? 'var(--2-tint)' : undefined;

	// Los textos de la vista previa (los del panel; docs/compartir.md).
	$: previewTexts = linkPreviewOf($page.data).texts;
	// La organización (schema.org, jsonLd.js): nombre, logo, contacto público y redes oficiales; y
	// el sitio (WebSite), con el nombre que muestran los buscadores.
	const organizationLd = /** @type {any} */ (organizationSchema());
	const websiteLd = /** @type {any} */ (websiteSchema());
</script>

<svelte:head>
	<title>{previewTexts['home.title']}</title>
	<link rel="icon" href="/favicon-32x32.png" />
	<meta name="theme-color" content="hsl(319, 90%, 60%)" />
</svelte:head>
<!-- La vista previa al compartir (docs/compartir.md): la tarjeta por defecto y los textos del panel
     (`home.title`, `home.description`: por defecto «Kinky Vibe» y la frase oficial del sitio). -->
<SeoHead
	title={previewTexts['home.title']}
	description={previewTexts['home.description']}
	canonical="/"
/>

<LDTag schema={websiteLd} />
<LDTag schema={organizationLd} />
<div class="profile-header h-card p-contact hidden">
	<a rel="me" href="https://web.brid.gy/r/https://kinkyvibe.ar/">fed bridgy</a>
	<a class="u-url u-uid" href="https://kinkyvibe.ar/">https://kinkyvibe.ar/</a>
	<!-- Una dirección que no cambia con cada deploy: Bridgy Fed la toma como avatar (docs/seo.md).
	     `loading="lazy"`: la h-card no se ve (display: none) y así el navegador no baja los 100 KB
	     del PNG; Bridgy Fed y los lectores de microformats leen el `src` igual. -->
	<img class="profile-pic u-photo" src="/android-chrome-512x512.png" alt="" loading="lazy" />
	<p class="profile-name p-name">Kinky Vibe</p>
	<a
		target="_blank"
		class="u-pronouns"
		href={'https://pronombr.es/elles,les,les,unes,elles,les,unos,les,es,co,'}
	>
		elles
	</a>
	<p class="p-note">
		Un proyecto de divulgación y acompañamiento disidente. Contamos con una tienda erótica y de
		cuidados, pro-sexo y kinky y trabajamos priorizando la educación sexual y los cuidados éticos
		comunitarios
	</p>
</div>
<!-- No es un <main>: el layout ya pone uno (un solo main por página). -->
<div class="inicio">
	<!-- El logo del encabezado es la presentación (decisión de gorrite, 5/10): el h1 queda solo
	     para lectores de pantalla y buscadores. -->
	<h1 class="visually-hidden">Kinky Vibe</h1>
	<!-- Sin eventos que entren no hay carrusel: el componente necesita al menos una diapositiva. -->
	{#if carrusel.length > 0}
		<Carrousel posts={carrusel} ticketStates={data.ticketStates ?? null} />
	{/if}
	<div class="cardrow">
		<CardRow
			index="0"
			id="calendario"
			title="Talleres y eventos"
			eager={4}
			items={[...upcomingEvents].sort((a, b) => (a.meta.start > b.meta.start ? 1 : -1)).slice(0, 9)}
			--color-1="var(--2-dark)"
			--color-2="var(--1)"
			href="/calendario"
		/>
	</div>
	<div class="cardrow">
		<CardRow
			index="0"
			id="informacion"
			title="Artículos, links y descargables"
			items={allPosts
				.filter(
					(/** @type {{ meta: { category: string; }; }} */ p) => p.meta.category == 'material'
				)
				.slice(0, 9)}
			--color-1={quietRow ?? 'var(--1)'}
			--color-2={jerarquia ? 'var(--1)' : 'var(--2-dark)'}
			--cardrow-title={jerarquia ? 'var(--2-dark)' : 'var(--1)'}
			href="/material"
		/>
	</div>
	<div class="cardrow">
		<CardRow
			index="1"
			id="amigues"
			title="Profesionales y emprendimientos"
			items={allPosts
				.filter((/** @type {{ meta: { category: string; }; }} */ p) => p.meta.category == 'amigues')
				.slice(0, 9)}
			--color-1={quietRow ?? 'var(--2-dark)'}
			--color-2="var(--1)"
			--cardrow-title="var(--2-dark)"
			href="/amigues"
		/>
	</div>
	<div id="lista"></div>
	<!-- el feed largo de a 20: así el pie de página queda a mano -->
	<PostList heading="Lo último publicado" posts={allPosts} limit={20} />
</div>
<!-- Los feeds del calendario, también desde el inicio (docs/seo.md); /rss lo anuncia app.html. -->
<FeedLinks base="/calendario" title="Calendario · Kinky Vibe" />

<style>
	.hidden {
		display: none !important;
	}
	#lista {
		display: none;
	}
	/* div:where(): la misma especificidad que tenía cuando era `main`. */
	div:where(.inicio) {
		/* width: 100%; */
		/* max-width: 50rem; */
		margin: auto;
		display: grid;
		gap: var(--space-xl);
		padding-top: var(--space-s);
	}
	.cardrow {
		width: 100%;
		max-width: 50rem;
		margin-inline: auto;
	}
	div:where(.inicio) > * {
		min-width: 0;
		min-height: 0;
	}
</style>
