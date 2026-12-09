<script>
	/**
	 * «Nuevo código» de descuento: el mismo formulario en Ventas › Códigos y en la ficha del evento
	 * › Códigos (auditoría del panel 2026-12, H4 y H5), con las piezas del panel (`.kv-field`,
	 * panel-forms.scss) y los campos en el mismo orden. Con `events`, suma «Evento» (Ventas); sin,
	 * el código queda para el evento de la página (lo pone la action de la ficha).
	 *
	 * Lo escrito vive en `draft` y `kind` (con `bind:`) y vuelve a lo que devolvió la action solo
	 * cuando vuelve el formulario: vacío si se creó, lo que se mandó si hubo un error. Con
	 * `value={values.x}`, cambiar «Tipo de descuento» borraba lo ya escrito en la página hidratada, y
	 * el `form.reset()` de `enhance` dejaba los dos tipos sin marcar (tests/tickets/codigos-tipo.spec.js).
	 *
	 * Si la página se abre con `#nuevo` (el «+ Nuevo código» del encabezado, «+ Crear» o la paleta),
	 * el cursor queda en «Código»; `focusCode()` hace lo mismo desde un botón de la página.
	 */
	import '$lib/admin/panel-forms.scss';
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import { page } from '$app/stores';
	import { enhance } from '$app/forms';

	/** Lo que devolvió la action `create` (`form?.create`). @type {any} */
	export let result = null;
	/** Eventos para elegir; vacío: sin el campo «Evento». @type {{ slug: string, title: string }[]} */
	export let events = [];
	/** El texto de «Evento» sin elegir ninguno. */
	export let allEventsLabel = 'Todos los eventos';

	const BLANK = {
		code: '',
		event_slug: '',
		value: '',
		starts_at: '',
		ends_at: '',
		max_uses: '',
		max_tickets: ''
	};
	/** @type {Record<string, string>} */
	$: values = result && 'values' in result ? (result.values ?? {}) : {};
	/** @type {Record<string, string>} */
	$: errors = result && 'errors' in result ? (result.errors ?? {}) : {};
	/** @type {Record<string, string>} */
	let draft = { ...BLANK };
	$: draft = { ...BLANK, ...values };
	let kind = 'percent';
	$: kind = values.kind === 'fixed' ? 'fixed' : 'percent';
	/** Sin `form.reset()`: lo vacía `draft`. @type {import('@sveltejs/kit').SubmitFunction} */
	const keepForm =
		() =>
		async ({ update }) =>
			update({ reset: false });

	/** @type {HTMLInputElement | undefined} */
	let codeInput;
	/** Lleva el cursor a «Código» (y el formulario a la vista). */
	export function focusCode() {
		codeInput?.scrollIntoView({ block: 'center' });
		codeInput?.focus({ preventScroll: true });
	}
	onMount(() => {
		// Al llegar navegando (sin recargar), `location` puede seguir con la dirección de antes.
		if ((get(page).url.hash || location.hash) === '#nuevo') focusCode();
	});
</script>

{#if result && 'ok' in result}
	<p class="kv-flash" role="status">{result.message}</p>
{:else if result && 'error' in result}
	<p class="kv-flash bad" role="alert">{result.error}</p>
{/if}
<form class="kv-form" method="POST" action="?/create" use:enhance={keepForm}>
	<div class="kv-grid-2">
		<label class="kv-field">
			<span>Código</span>
			<input
				bind:this={codeInput}
				name="code"
				required
				maxlength="32"
				autocomplete="off"
				autocapitalize="characters"
				placeholder="Ej.: AMIGUES20"
				bind:value={draft.code}
				aria-invalid={errors.code ? 'true' : undefined}
			/>
			<small>3 a 32 letras, números, - o _. No distingue mayúsculas.</small>
			{#if errors.code}<small class="kv-error">{errors.code}</small>{/if}
		</label>
		{#if events.length}
			<label class="kv-field">
				<span>Evento</span>
				<select name="event_slug" bind:value={draft.event_slug}>
					<option value="">{allEventsLabel}</option>
					{#each events as e (e.slug)}
						<option value={e.slug}>{e.title}</option>
					{/each}
				</select>
				{#if errors.event_slug}<small class="kv-error">{errors.event_slug}</small>{/if}
			</label>
		{/if}
	</div>

	<fieldset class="kv-field plain">
		<legend>Tipo de descuento</legend>
		<label class="kv-check">
			<input type="radio" name="kind" value="percent" bind:group={kind} />
			Porcentaje del total
		</label>
		<label class="kv-check">
			<input type="radio" name="kind" value="fixed" bind:group={kind} />
			Monto fijo en pesos (por compra)
		</label>
		{#if errors.kind}<small class="kv-error">{errors.kind}</small>{/if}
	</fieldset>

	<div class="kv-grid-2">
		<label class="kv-field">
			<span>{kind === 'percent' ? 'Porcentaje (1 a 100)' : 'Monto a descontar ($)'}</span>
			<input
				name="value"
				type="number"
				required
				min="1"
				max={kind === 'percent' ? 100 : undefined}
				step="1"
				inputmode="numeric"
				bind:value={draft.value}
				aria-invalid={errors.value ? 'true' : undefined}
			/>
			{#if kind === 'percent'}<small
					>100 = compra sin cargo (todas las entradas de esa compra).</small
				>{/if}
			{#if errors.value}<small class="kv-error">{errors.value}</small>{/if}
		</label>
		<label class="kv-field">
			<span>Usos máximos (opcional)</span>
			<input
				name="max_uses"
				type="number"
				min="1"
				step="1"
				inputmode="numeric"
				bind:value={draft.max_uses}
				aria-invalid={errors.max_uses ? 'true' : undefined}
			/>
			<small>Cantidad de compras (no de entradas) que pueden usarlo. Vacío: sin límite.</small>
			{#if errors.max_uses}<small class="kv-error">{errors.max_uses}</small>{/if}
		</label>
		<label class="kv-field">
			<span>Entradas por compra (opcional)</span>
			<input
				name="max_tickets"
				type="number"
				min="1"
				step="1"
				inputmode="numeric"
				bind:value={draft.max_tickets}
				aria-invalid={errors.max_tickets ? 'true' : undefined}
			/>
			<small>Cuántas entradas puede cubrir el código en una compra. Vacío: sin límite.</small>
			{#if errors.max_tickets}<small class="kv-error">{errors.max_tickets}</small>{/if}
		</label>
		<label class="kv-field">
			<span>Válido desde (opcional)</span>
			<input name="starts_at" type="datetime-local" bind:value={draft.starts_at} />
			{#if errors.starts_at}<small class="kv-error">{errors.starts_at}</small>{/if}
		</label>
		<label class="kv-field">
			<span>Válido hasta (opcional)</span>
			<input name="ends_at" type="datetime-local" bind:value={draft.ends_at} />
			<small>Hora de Argentina. Vacío: sin límite de fecha.</small>
			{#if errors.ends_at}<small class="kv-error">{errors.ends_at}</small>{/if}
		</label>
	</div>

	<div><button class="kv-btn" type="submit">Crear código</button></div>
</form>

<style>
	.plain {
		border: 0;
		margin: 0;
		padding: 0;
	}
	.plain legend {
		font-weight: 700;
		font-size: var(--text-sm);
		padding: 0;
		margin-bottom: 0.2rem;
	}
</style>
