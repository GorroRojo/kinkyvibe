<script>
	//@ts-nocheck
	import Card from './Card.svelte';
	import { fly } from 'svelte/transition';
	import { prefersReducedMotion } from 'svelte/motion';
	export let title = '';
	export let items = [];
	export let id = undefined;
	export let href = undefined;
	export let index = undefined;
	export let setId = true;
	/** Cuántas tarjetas del principio cargan su imagen enseguida (la primera con imagen, con
	 * prioridad: es el LCP). */
	export let eager = 0;
	/** @param {any} post */
	const hasCover = (post) => {
		const src = post?.meta?.featured;
		return Boolean(src) && src !== 'undefined';
	};
	// La primera tarjeta CON imagen lleva la prioridad (y carga enseguida aunque esté más allá de
	// las `eager`): una tarjeta sin imagen no tiene nada que apurar.
	$: priorityIndex = eager > 0 ? items.findIndex(hasCover) : -1;
	// Without an index the old offset evaluated to NaN (i.e. no vertical movement); keep that
	// explicitly, since Svelte 5's Web Animations based transitions warn about NaN keyframes.
	$: flyY = index === undefined ? 0 : ((index % 2) - 0.5) * 2 * 200;
	// Con «reducir movimiento» la fila aparece sin desplazarse (las transiciones de Svelte no
	// respetan el CSS de prefers-reduced-motion: van por Web Animations).
</script>

<div
	{id}
	in:fly={{ y: prefersReducedMotion.current ? 0 : flyY, duration: 300, delay: 300 }}
	out:fly={{ y: prefersReducedMotion.current ? 0 : -flyY, duration: 300 }}
	class="cardrowcontainer"
>
	{#if title}
		<h2 class="cardrow_title">
			{title}
		</h2>
	{/if}
	<ul class="cardrow">
		{#each items as post, i}
			<li class="cardcontainer">
				<Card
					{setId}
					{post}
					eager={i < eager || i === priorityIndex}
					priority={i === priorityIndex}
				/>
			</li>
		{/each}
	</ul>
	<!-- Un link ya es enfocable (sin tabindex); con nombre propio, porque en la portada hay tres. -->
	{#if href}<a class="btn-more" {href} aria-label={title ? `Ver más de ${title}` : undefined}
			>...ver más</a
		>{/if}
</div>

<style lang="scss">
	:root {
		--card-width: 13rem;
	}
	.cardrowcontainer {
		background: var(--color-1, var(--2));
		padding: 1em;
		border-radius: var(--round);
		position: relative;
		margin: 0em 0 1em 0;
	}

	.cardrow {
		display: flex;
		gap: 1em;
		padding: 2em;
		overflow-x: scroll;
		overflow-y: visible;
		margin: 0;
		width: 100%;
	}
	.cardcontainer {
		width: var(--card-width);
		flex: 1;
		display: flex;
		justify-content: center;
		padding-bottom: 1em;
		position: relative;
		overflow: visible;
	}

	ul::after {
		content: '';
		display: block;
		position: absolute;
		right: 0;
		height: 100%;
		background: var(--color-1, var(--2));
		width: 20%;
		mask-image: linear-gradient(to right, rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.8));
		pointer-events: none;
		transition: 300ms;
		top: 0;
		border-radius: 0 var(--round) var(--round) 0;
	}
	.cardrowcontainer:has(+ a:hover)::after {
		width: 40%;
	}

	.cardrow_title {
		display: block;
		margin: 0em;
		padding: var(--space-2xs) var(--space-xs);
		/* height: em; */

		position: absolute;
		top: -1.2em;

		font-size: 1.2em;

		overflow: visible;

		/* `--cardrow-title`: el color del título si el fondo de la fila es pálido (la portada con
		   el interruptor `jerarquia_nav`); si no, el de la fila. */
		color: var(--cardrow-title, var(--color-1, var(--2)));
		background: white;
		border: 3px var(--cardrow-title, var(--color-1, var(--2))) solid;
		border-radius: var(--radius-m);
	}
	/* same pill as the site's buttons; inside the row (a negative `right` used to push the
	   page 8 px sideways on phones) */
	.btn-more {
		display: flex;
		align-items: center;
		position: absolute;
		right: 0.5rem;
		top: calc(50% - 1.4em);
		min-height: var(--tap);

		padding: 0.5em 1.1em;
		outline: 3px var(--color-1, var(--2)) solid;
		outline-offset: 0;
		border: 0;
		border-radius: var(--round-pill);
		background: var(--color-2, var(--1));
		color: white;
		font-weight: 700;
		font-size: 1.1em;
		cursor: pointer;
		transition: 100ms;
		box-shadow: var(--shadow-lift);

		text-decoration: none;
	}
	.btn-more:hover,
	.btn-more:focus-visible {
		transform: scale(105%) translateX(-0.2em);
		color: white;
	}
	.btn-more:focus-visible {
		outline: 3px solid white;
	}
	.btn-more:active {
		filter: brightness(90%);
		background: var(--1);
	}
	.cardrow::-webkit-scrollbar {
		display: none;
		opacity: 0;
		transition: 500ms;
	}
	.cardrow {
		--scrollbar-width: calc(var(--step--1) * 0.6);
		scrollbar-width: thin;
		scrollbar-color: var(--color-2, var(--1)) transparent;
		margin-bottom: calc(var(--scrollbar-width) * -1);

		/* Chrome, Edge and Safari */
		&::-webkit-scrollbar {
			opacity: 1;
			display: unset;
			width: var(--scrollbar-width);
			height: var(--scrollbar-width);
		}
		&::-webkit-scrollbar-track {
			border-radius: 0px;
			background-color: transparent;
		}

		&::-webkit-scrollbar-thumb {
			border-radius: var(--radius-m);
			background-color: var(--color-2, var(--2));
			cursor: ew-resize;
		}
	}
</style>
