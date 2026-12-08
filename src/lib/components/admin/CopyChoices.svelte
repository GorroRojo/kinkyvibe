<script>
	/**
	 * «También copiar»: lo atado al evento original en la base, una casilla por cosa y solo lo que
	 * tiene (`copyOptions` de $lib/server/eventos/duplicar.js). Lo usan Duplicar y la carga rápida
	 * de la agenda, así que las dos muestran lo mismo, con lo mismo tildado. Manda `copiar` (una vez
	 * por casilla tildada) y `copiarElegido` (la elección llegó, aunque no se tilde nada), que lee
	 * `readCopyChoice`.
	 * Props: `options`, `compact` (sin tarjeta, para la hoja de la agenda), `disabled`, `id`.
	 */

	/** @type {import('$lib/server/eventos/duplicar.js').CopyOption[]} */
	export let options = [];
	export let compact = false;
	export let disabled = false;
	/** @type {string | undefined} */
	export let id = undefined;
</script>

{#if options.length}
	<input type="hidden" name="copiarElegido" value="1" />
	<fieldset class="copiar" class:card={!compact} class:compact {id} {disabled}>
		<legend>También copiar</legend>
		{#each options as option (option.kind)}
			<label class="check">
				<input type="checkbox" name="copiar" value={option.kind} checked={option.checked} />
				{option.label}
			</label>
			{#if option.hint}<p class="hint sub">{option.hint}</p>{/if}
		{/each}
		<p class="hint">Nunca se copian respuestas ni compras.</p>
	</fieldset>
{/if}

<style>
	.copiar {
		margin: 0 0 var(--space-s);
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.5em;
	}
	.check input {
		accent-color: var(--1);
		width: 1.2em;
		height: 1.2em;
		flex: none;
	}
	.hint {
		font-size: var(--step--1);
		opacity: 0.75;
		margin: 0;
	}
	/* `.copiar` le gana a `.kv-admin .hint` (admin.scss) en Duplicar */
	.copiar .sub {
		margin: -0.3rem 0 0.2rem 1.7rem;
	}
	.compact {
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		padding: var(--space-2xs) var(--space-xs);
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-width: 0;
	}
	.compact legend {
		font-size: var(--text-xs);
		color: var(--muted);
		padding: 0 0.25rem;
	}
</style>
