<script>
	import PostEditor from '$lib/components/admin/PostEditor.svelte';
	import SlugChange from '$lib/components/admin/panel/SlugChange.svelte';
	import PartesEditor from '$lib/components/admin/PartesEditor.svelte';
	import '$lib/admin/panel-editor.scss';
	import { fmtDateTime } from '$lib/admin/format.js';

	/** @type {import('./$types').PageData} */
	export let data;
	/** @type {import('./$types').ActionData} */
	export let form;
</script>

{#if data.lastEdit}
	<p class="kv-note last-edit">
		Última edición: {fmtDateTime(data.lastEdit.at)}, {data.lastEdit.by}.
	</p>
{/if}

<!-- Al guardar se vuelve a leer la página: el editor se arma de nuevo con el archivo guardado. -->
{#key data.post}
	<PostEditor {data} {form} category="calendario" postID={data.event.slug} embedded>
		<!-- Talleres en varias partes (docs/talleres-partes.md): en la columna del formulario y en
		el índice, pero se guarda por su cuenta (no manda el formulario del evento). -->
		<svelte:fragment slot="extra">
			{#if !data.organizer}<PartesEditor state={data.partes} slug={data.event.slug} />{/if}
		</svelte:fragment>
	</PostEditor>
{/key}
<!-- Cambiar la dirección (url-cambiar): con su propio formulario, fuera del editor. -->
{#await data.direccion then state}<SlugChange {state} {form} />{/await}

<style>
	.last-edit {
		margin: 0 0 var(--space-xs);
	}
</style>
