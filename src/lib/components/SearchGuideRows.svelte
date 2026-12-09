<script>
	/**
	 * Las líneas de «¿Cómo buscar?» del sitio: cómo se escribe, qué hace y el ejemplo, que se toca
	 * para probarlo (evento `try` con el ejemplo). Las líneas salen del registro
	 * (`searchHelp('sitio')` de $lib/utils/searchSyntax.js; docs/buscar.md, «La guía visible»): acá
	 * no se escribe ninguna. Lo usan el buscador (SearchPalette.svelte) y /ayuda/buscar.
	 */
	import { createEventDispatcher } from 'svelte';

	/** @type {import('$lib/utils/searchSyntax.js').SearchHelpRow[]} */
	export let rows;

	const dispatch = createEventDispatcher();
</script>

<dl>
	{#each rows as row (row.id)}
		<div class="help-row">
			<dt><code>{row.label}</code></dt>
			<dd>
				{row.help}
				<button type="button" class="example" on:click={() => dispatch('try', row.example)}
					>{row.example}</button
				>
			</dd>
		</div>
	{/each}
</dl>

<style lang="scss">
	dl {
		margin: 0;
	}
	.help-row {
		display: grid;
		grid-template-columns: minmax(8em, max-content) 1fr;
		gap: 0.2em 0.8em;
		padding: 0.35em 0;
		border-top: 1px solid #eee;
	}
	dt code {
		font-weight: bold;
		color: var(--1-dark);
	}
	dd {
		margin: 0;
		font-size: 0.9em;
	}
	.example {
		border: 1px solid var(--1-light);
		background: none;
		border-radius: var(--radius-m);
		padding: 0 0.5em;
		margin-left: 0.3em;
		font: inherit;
		font-family: monospace;
		font-size: 0.95em;
		color: var(--1-dark);
		cursor: pointer;
		&:hover,
		&:focus-visible {
			background: color-mix(in srgb, var(--1) 10%, white);
		}
	}
</style>
