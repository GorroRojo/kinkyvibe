<script>
	/**
	 * «ART» al lado de una hora y, con `local`, la hora en la zona de quien mira si es otra
	 * (prototipo, interruptor `hora_con_zona`; src/lib/utils/horaZona.js). Apagado, no dibuja nada.
	 * Props: `start` (la fecha de la hora que acompaña), `local` (sumar «en tu zona»).
	 */
	import { onMount } from 'svelte';
	import { ARG_ABBR, ARG_TITLE, browserZone, horaConZona, zoneTime } from '$lib/utils/horaZona.js';

	/** @type {string | number | Date} */
	export let start;
	export let local = false;

	/** @type {string} */
	let zone = '';
	onMount(() => (zone = browserZone()));
	$: other = $horaConZona && local && zone ? zoneTime(start, zone) : null;
</script>

{#if $horaConZona}<span class="zona">&nbsp;<abbr title={ARG_TITLE}>{ARG_ABBR}</abbr></span
	>{#if other}<span class="tu-zona">({other.when} en tu zona, {other.place})</span>{/if}{/if}

<style>
	.zona abbr {
		font-size: 0.8em;
		font-weight: 400;
		color: var(--muted);
		text-decoration: none;
		letter-spacing: 0.04em;
	}
	.tu-zona {
		display: block;
		font-size: var(--text-sm);
		font-weight: 400;
		color: var(--muted);
	}
</style>
