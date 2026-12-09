<script>
	/**
	 * /grafo (prototipo, interruptor `grafo_objetos`): cómo se relacionan los eventos, el material,
	 * los perfiles y la Kinkipedia. Hay dos filas de casillas: qué puntos (por tipo) y qué líneas (por
	 * relación, src/lib/utils/grafoRelaciones.js; las etiquetas arrancan apagadas). El acomodo se
	 * calcula en el navegador con las relaciones prendidas (src/lib/utils/grafoLayout.js) y se rehace
	 * al cambiarlas; cada punto lleva a su página. Pasar el mouse (o el foco) por un punto resalta sus
	 * vecinos.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { boundsOf, subLayout } from '$lib/utils/grafoLayout.js';
	import { GRAPH_RELATIONS } from '$lib/utils/grafoRelaciones.js';

	export let data;

	const TYPES = [
		{ type: 'evento', label: 'Eventos' },
		{ type: 'material', label: 'Material' },
		{ type: 'perfil', label: 'Amigues' },
		{ type: 'etiqueta', label: 'Kinkipedia' }
	];

	/** @type {Record<string, boolean>} */
	let shown = { evento: true, material: true, perfil: true, etiqueta: true };
	/** @type {Record<string, boolean>} */
	let rels = Object.fromEntries(GRAPH_RELATIONS.map((r) => [r.id, r.on]));
	let mounted = false;
	/** @type {number | null} */
	let active = null;

	$: nodes = data.graph.nodes;
	$: links = data.graph.links;
	// Solo las relaciones prendidas: definen qué puntos hay, su tamaño y el acomodo.
	$: relLinks = links.filter((l) => rels[l[2]]);
	$: degree = countDegree(nodes.length, relLinks);
	$: pos = mounted ? subLayout(nodes.length, relLinks) : null;
	$: placed = pos ? /** @type {{ x: number, y: number }[]} */ (pos.filter(Boolean)) : [];
	$: box = pos ? boundsOf(placed) : null;
	$: visibleLinks = relLinks.filter(([a, b]) => shown[nodes[a].type] && shown[nodes[b].type]);
	$: neighbors =
		active === null
			? null
			: new Set(relLinks.flatMap(([a, b]) => (a === active ? [b] : b === active ? [a] : [])));
	// Los nombres solo de los más enlazados (si no, no se lee nada); el resto, al pasar por encima.
	$: ranked = degree.filter((d) => d > 0).sort((x, y) => y - x);
	$: labelMin = ranked[Math.min(14, ranked.length - 1)] ?? 0;

	onMount(() => {
		mounted = true;
	});

	/**
	 * @param {number} n
	 * @param {[number, number, string][]} list
	 */
	function countDegree(n, list) {
		const d = new Array(n).fill(0);
		for (const [a, b] of list) {
			d[a]++;
			d[b]++;
		}
		return d;
	}

	/** @param {number} i */
	const radius = (i) => 3 + Math.sqrt(degree[i]) * 1.6;
	/** @param {number} i */
	const dim = (i) => neighbors !== null && i !== active && !neighbors.has(i);
</script>

<svelte:head>
	<title>Grafo · Kinky Vibe</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<section class="grafo">
	<h1>Cómo se enlaza todo</h1>
	<p class="intro">
		Cada punto es un evento, un material, un perfil o una entrada de la Kinkipedia; cada línea, una
		relación entre dos: un enlace en el texto, quién organiza, dónde es, de qué es parte. Tocá un
		punto para ir a su página.
	</p>
	<fieldset class="tipos">
		<legend class="visually-hidden">Qué mostrar</legend>
		{#each TYPES as t (t.type)}
			<label class="tipo t-{t.type}">
				<input type="checkbox" bind:checked={shown[t.type]} />
				<span class="punto" aria-hidden="true"></span>
				{t.label}
			</label>
		{/each}
	</fieldset>
	<fieldset class="tipos relaciones">
		<legend class="visually-hidden">Qué relaciones dibujar</legend>
		{#each GRAPH_RELATIONS as r (r.id)}
			<label class="tipo">
				<input type="checkbox" bind:checked={rels[r.id]} />
				<span class="raya r-{r.id}" aria-hidden="true"></span>
				{r.label}
			</label>
		{/each}
	</fieldset>

	{#if !nodes.length}
		<p class="vacio">Todavía no hay relaciones para mostrar.</p>
	{:else if mounted && !relLinks.length}
		<p class="vacio">Prendé alguna relación para ver el grafo.</p>
	{:else if !pos || !box}
		<p class="vacio">Acomodando…</p>
	{:else}
		<svg
			viewBox="{box.x} {box.y} {box.w} {box.h}"
			role="img"
			aria-label="Grafo de {placed.length} páginas y {relLinks.length} relaciones"
		>
			<g class="lineas">
				{#each visibleLinks as [a, b, rel]}
					{@const pa = pos[a]}
					{@const pb = pos[b]}
					<line
						x1={pa?.x}
						y1={pa?.y}
						x2={pb?.x}
						y2={pb?.y}
						class="r-{rel}"
						class:on={active === a || active === b}
						class:dim={active !== null && active !== a && active !== b}
					/>
				{/each}
			</g>
			{#each nodes as n, i (n.id)}
				{@const p = pos[i]}
				{#if p && shown[n.type]}
					<a
						href={n.path}
						class="nodo t-{n.type}"
						class:dim={dim(i)}
						on:mouseenter={() => (active = i)}
						on:mouseleave={() => (active = null)}
						on:focus={() => (active = i)}
						on:blur={() => (active = null)}
						on:click|preventDefault={() => goto(n.path)}
					>
						<title>{n.title}</title>
						<circle cx={p.x} cy={p.y} r={radius(i)} />
						{#if degree[i] >= labelMin || active === i || (neighbors && neighbors.has(i))}
							<text x={p.x} y={p.y - radius(i) - 2}>{n.title}</text>
						{/if}
					</a>
				{/if}
			{/each}
		</svg>
	{/if}
</section>

<style>
	.grafo {
		max-width: 75rem;
		margin: 0 auto;
		padding-inline: var(--space-xs);
	}
	h1 {
		text-align: center;
		margin-block: 0 var(--space-2xs);
	}
	.intro {
		text-align: center;
		color: var(--muted);
		margin: 0 auto var(--space-s);
		max-width: 40rem;
	}
	.tipos {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-xs);
		border: 0;
		padding: 0;
		margin: 0 0 var(--space-s);
	}
	.tipo {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3xs);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.relaciones {
		margin-top: calc(-1 * var(--space-2xs));
	}
	.raya {
		width: 1.4em;
		border-top: 2px solid color-mix(in srgb, var(--ink) 45%, transparent);
	}
	.raya.r-etiqueta,
	line.r-etiqueta {
		border-top-style: dotted;
		stroke-dasharray: 1.5 1.5;
	}
	.punto {
		width: 0.8em;
		height: 0.8em;
		border-radius: 50%;
		background: var(--c);
	}
	.t-evento {
		--c: var(--1);
	}
	.t-material {
		--c: var(--2);
	}
	.t-perfil {
		--c: var(--3-dark);
	}
	.t-etiqueta {
		--c: var(--4-dark);
	}
	svg {
		display: block;
		width: 100%;
		height: auto;
		max-height: 80vh;
		background: var(--surface);
		border-radius: var(--radius-l);
		box-shadow: var(--shadow-1);
	}
	line {
		stroke: color-mix(in srgb, var(--ink) 18%, transparent);
		stroke-width: 0.6;
	}
	line.on {
		stroke: var(--ink);
		stroke-width: 1;
	}
	line.dim {
		opacity: 0.25;
	}
	.nodo circle {
		fill: var(--c);
		stroke: var(--surface);
		stroke-width: 0.8;
	}
	.nodo text {
		font-size: 6px; /* token-ok: unidades del viewBox del SVG, no px de pantalla */
		text-anchor: middle;
		fill: var(--ink);
		paint-order: stroke;
		stroke: var(--surface);
		stroke-width: 2px;
		pointer-events: none;
	}
	.nodo.dim {
		opacity: 0.2;
	}
	.nodo:focus-visible circle {
		stroke: var(--ink);
		stroke-width: 2;
	}
	.vacio {
		text-align: center;
		color: var(--muted);
	}
</style>
