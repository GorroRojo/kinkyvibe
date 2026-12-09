<script>
	/**
	 * Botón «Aa» con los ajustes de lectura (prototipo, interruptor `lectura_ajustes`; docs/estilo.md,
	 * «Ajustes de lectura»): tamaño de la letra y tema, guardados en el navegador.
	 */
	import { onDestroy, onMount } from 'svelte';
	import Segmented from '$lib/components/ui/Segmented.svelte';
	import { TAMANOS, TEMAS, applyLectura, loadLectura, saveLectura } from '$lib/utils/lectura.js';

	let open = false;
	let tamano = 'normal';
	let tema = 'claro';
	let ready = false;
	/** @type {HTMLElement} */
	let box;

	onMount(() => {
		({ tamano, tema } = loadLectura());
		ready = true;
	});
	// Al apagarse el interruptor (o salir del sitio público) no queda nada puesto.
	onDestroy(() => applyLectura(null));

	$: if (ready) {
		applyLectura({ tamano, tema });
		saveLectura({ tamano, tema });
	}

	/** @param {MouseEvent} e */
	function outside(e) {
		if (open && box && !box.contains(/** @type {Node} */ (e.target))) open = false;
	}
	/** @param {KeyboardEvent} e */
	function key(e) {
		if (open && e.key === 'Escape') open = false;
	}
</script>

<svelte:window on:click={outside} on:keydown={key} />

<div class="lectura" bind:this={box}>
	<button
		type="button"
		class="aa"
		aria-expanded={open}
		aria-controls="lectura-ajustes"
		title="Ajustes de lectura"
		on:click={() => (open = !open)}
		><span aria-hidden="true">Aa</span><span class="visually-hidden">Ajustes de lectura</span
		></button
	>
	{#if open}
		<div id="lectura-ajustes" class="panel" role="group" aria-label="Ajustes de lectura">
			<p class="titulo">Tamaño de la letra</p>
			<Segmented options={TAMANOS} bind:value={tamano} label="Tamaño de la letra" />
			<p class="titulo">Tema</p>
			<Segmented options={TEMAS} bind:value={tema} label="Tema" />
			<p class="nota">Se guarda en este navegador.</p>
		</div>
	{/if}
</div>

<style>
	.lectura {
		position: absolute;
		right: var(--space-xs);
		top: 50%;
		transform: translateY(-50%);
	}
	.aa {
		min-width: var(--tap);
		min-height: var(--tap);
		border: 1px solid var(--line);
		border-radius: var(--radius-pill);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 700;
		cursor: pointer;
	}
	.aa:hover,
	.aa[aria-expanded='true'] {
		background: var(--hover);
	}
	.panel {
		position: absolute;
		right: 0;
		top: calc(100% + var(--space-2xs));
		z-index: 20;
		display: grid;
		gap: var(--space-2xs);
		padding: var(--space-s);
		border-radius: var(--radius-m);
		background: var(--surface);
		color: var(--ink);
		box-shadow: var(--shadow-2);
		width: max-content;
		max-width: calc(100vw - 2 * var(--space-xs));
	}
	.titulo {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
	}
	.nota {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--muted);
	}
</style>
