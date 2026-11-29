<script>
	/**
	 * Un «?» que muestra y esconde una ayuda corta (gorrite, 29/11: textos que sirven pero no
	 * hace falta leer siempre). El título va en el slot `title` (con `<svelte:fragment slot="title">`, así el `<h2>` no lleva `slot`) (el «?» queda a su lado) y la ayuda
	 * en el slot de siempre; se ve debajo, solo después de tocar el «?».
	 */
	/** id del párrafo de ayuda (único en la página) @type {string} */
	export let id;
	/** de qué es la ayuda, para lectores de pantalla («Ayuda: …») @type {string} */
	export let label;
	export let open = false;
</script>

<div class="help-head">
	<slot name="title" />
	<button
		type="button"
		class="help-toggle"
		aria-expanded={open}
		aria-controls={id}
		aria-label="Ayuda: {label}"
		on:click={() => (open = !open)}>?</button
	>
</div>
<p {id} class="help-text" hidden={!open}><slot /></p>

<style>
	.help-head {
		display: flex;
		align-items: baseline;
		gap: 0.4em;
	}
	.help-toggle {
		display: inline-grid;
		place-items: center;
		width: 1.6em;
		height: 1.6em;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 50%;
		background: none;
		color: var(--muted);
		font: inherit;
		font-size: var(--step--1);
		font-weight: 700;
		line-height: 1;
		flex: none;
		cursor: pointer;
	}
	/* Área táctil cómoda sin agrandar el círculo. */
	.help-toggle {
		position: relative;
	}
	.help-toggle::after {
		content: '';
		position: absolute;
		inset: calc((var(--tap, 44px) - 1.6em) / -2);
	}
	.help-toggle[aria-expanded='true'] {
		color: var(--fg, inherit);
		border-color: currentColor;
	}
	.help-text {
		margin: 0;
		color: var(--muted);
		font-size: var(--step--1);
	}
</style>
