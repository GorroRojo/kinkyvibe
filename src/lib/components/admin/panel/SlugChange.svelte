<script>
	/**
	 * «Dirección de la página» en el editor de un material, un perfil o un evento (ítem
	 * `url-cambiar`): cambiarla con `?/direccion`, o por qué todavía no se puede. La vieja sigue
	 * andando (301). Props: `state` (de `slugChangeState`, o `null`: no se muestra) y `form` (lo que
	 * contestó la acción).
	 */
	import { enhance } from '$app/forms';
	import { page } from '$app/stores';

	/** @type {import('$lib/server/admin/slugChangeRoutes.js').SlugChangeState | null} */
	export let state;
	/** @type {{ direccion?: { message: string, value?: string } } | null | undefined} */
	export let form = null;

	$: answer = form?.direccion ?? null;
	$: changed = $page.url.searchParams.get('direccion') === 'cambiada';
	let busy = false;
</script>

{#if state}
	<details class="slug-change" open={Boolean(answer) || changed}>
		<summary>Dirección de la página</summary>
		{#if changed}
			<p class="ok" role="status">
				Listo: la página ahora está en <a href="{state.base}{state.slug}"
					>{state.base}{state.slug}</a
				>. La dirección vieja lleva acá.
			</p>
		{/if}
		{#if state.blocked}
			<p>{state.base}<strong>{state.slug}</strong></p>
			<p class="note">{state.blocked}</p>
		{:else}
			<form
				method="POST"
				action="?/direccion"
				use:enhance={() => {
					busy = true;
					return async ({ update }) => {
						await update({ reset: false });
						busy = false;
					};
				}}
			>
				<label for="slug-change-input">Dirección nueva</label>
				<div class="row">
					<span class="base">{state.base}</span>
					<input
						id="slug-change-input"
						class="kv-input"
						name="slug"
						value={answer?.value ?? state.slug}
						required
						maxlength="100"
						pattern="[a-z0-9]+(-[a-z0-9]+)*"
						autocomplete="off"
						spellcheck="false"
						aria-describedby="slug-change-help"
					/>
					<button class="kv-btn" disabled={busy}>Cambiar dirección</button>
				</div>
				<small id="slug-change-help">
					Solo letras minúsculas sin tildes, números y guiones. La dirección vieja sigue andando:
					lleva a la nueva. Guardá antes lo que estés editando.
				</small>
				{#if answer}<p class="bad" role="alert">{answer.message}</p>{/if}
			</form>
		{/if}
	</details>
{/if}

<style>
	.slug-change {
		margin-top: var(--space-s);
	}
	summary {
		cursor: pointer;
		font-weight: 700;
		min-height: 2.75rem;
		display: flex;
		align-items: center;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2xs);
	}
	.row input {
		flex: 1 1 12rem;
		min-width: 0;
	}
	.base {
		opacity: 0.75;
	}
	.note,
	small {
		opacity: 0.85;
	}
	.bad {
		color: var(--bad);
	}
</style>
