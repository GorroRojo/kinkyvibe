<script>
	/**
	 * Las preguntas de inscripción de una entrada que te pasaron (+page.server.js): las mismas
	 * preguntas y campos que la compra (SignupFieldInputs). Con `use:enhance` (ver el servidor).
	 */
	import { enhance } from '$app/forms';
	import SignupFieldInputs from '$lib/components/SignupFieldInputs.svelte';

	/** @type {any} */
	export let data;
	/** @type {any} */
	export let form;

	$: values = form?.values ?? data.values;
	/** @type {Record<string, string>} */
	$: errors = form?.errors ?? {};
	$: asked = data.orderFields.length + data.ticketFields.length > 0;
	let saving = false;

	/** @type {import('@sveltejs/kit').SubmitFunction} */
	const submit = () => {
		saving = true;
		return async ({ update }) => {
			await update({ reset: false });
			saving = false;
		};
	};
</script>

<svelte:head><title>Preguntas · {data.event.title}</title></svelte:head>

<h1>Preguntas de inscripción</h1>
<p class="who"><strong>{data.event.title}</strong> · entrada de {data.holder}</p>

{#if !asked}
	<p>Este evento no tiene preguntas para tu entrada.</p>
{:else}
	<form method="POST" use:enhance={submit} novalidate>
		<SignupFieldInputs
			fields={data.orderFields}
			{values}
			{errors}
			idPrefix="preguntas-campo"
			legend=""
		/>
		<SignupFieldInputs
			fields={data.ticketFields}
			{values}
			{errors}
			idPrefix="preguntas-campo"
			ticket={data.index}
			legend=""
			hint={!data.orderFields.length}
		/>
		{#if form?.ok}
			<p class="done" role="status">Listo, guardamos tus respuestas.</p>
		{:else if form && !form.ok}
			<p class="error" role="alert">Revisá lo marcado.</p>
		{/if}
		<button class="pill-btn" type="submit" disabled={saving} aria-busy={saving}
			>{saving ? 'Guardando…' : 'Guardar'}</button
		>
	</form>
{/if}

<style>
	h1 {
		font-size: var(--step-2);
		margin: 0 0 0.3em;
	}
	.who {
		margin: 0 0 1em;
	}
	form {
		display: flex;
		flex-direction: column;
		gap: 1em;
		align-items: flex-start;
	}
	form > :global(*) {
		width: 100%;
	}
	form > button {
		width: auto;
	}
	.done {
		margin: 0;
		font-weight: 700;
		color: var(--ok, var(--3-ink));
	}
	.error {
		margin: 0;
		font-weight: 700;
		color: var(--bad, var(--error));
	}
</style>
