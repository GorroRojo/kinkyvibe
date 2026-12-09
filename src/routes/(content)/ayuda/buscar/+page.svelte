<script>
	/**
	 * /ayuda/buscar: «¿Cómo buscar?» del buscador del sitio en una página, para poder mandar el link
	 * (docs/buscar.md, «La guía visible»). Las líneas y las frases salen del registro
	 * ($lib/utils/searchSyntax.js: `searchHelp('sitio')` y `SEARCH_GUIDE_TEXT`); acá no se escribe
	 * ninguna. Tocar un ejemplo abre el buscador con ese ejemplo escrito.
	 */
	import SearchGuideRows from '$lib/components/SearchGuideRows.svelte';
	import { SEARCH_GUIDE_TEXT, searchHelp } from '$lib/utils/searchSyntax.js';
	import { searchOpen, searchPrefill } from '$lib/utils/stores';

	const rows = searchHelp('sitio');
	const text = SEARCH_GUIDE_TEXT;

	/** @param {string} [example] */
	function openSearch(example = '') {
		searchPrefill.set(example);
		searchOpen.set(true);
	}
</script>

<svelte:head>
	<title>{text.title} · Kinky Vibe</title>
	<meta name="description" content={text.pagina.description} />
</svelte:head>

<section class="guia surface-card" aria-labelledby="guia-title">
	<h1 id="guia-title">{text.title}</h1>
	<p>{text.pagina.lead}</p>
	<p>{text.sitio.intro}</p>
	<SearchGuideRows {rows} on:try={(e) => openSearch(e.detail)} />
	<p class="abrir">
		<button type="button" on:click={() => openSearch()}>{text.pagina.open}</button>
	</p>
</section>

<style>
	.guia {
		max-width: 46em;
		margin: 1em auto;
		padding: 1em 1.2em;
	}
	h1 {
		margin-top: 0;
		color: var(--1-dark);
	}
	.abrir {
		margin: 1em 0 0;
	}
	.abrir button {
		font: inherit;
		border: 1px solid var(--1);
		background: var(--1);
		color: white;
		border-radius: var(--radius-m);
		padding: 0.4em 1em;
		cursor: pointer;
	}
</style>
