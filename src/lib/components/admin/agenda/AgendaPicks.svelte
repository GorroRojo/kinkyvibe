<script>
	/**
	 * Agenda impresa: la lista de eventos del rango para elegir cuáles van (tilde), en qué orden
	 * (↑ ↓) y qué dice cada uno (lo cambiado a mano). La usan los volantes y, en su columna para
	 * armar el post, Instagram (`instagram`: suma el texto, la segunda línea del lugar, quién
	 * organiza, la estrella «Nuevo» y tildar o destildar todos). Ver docs/panel.md#agenda-impresa.
	 */
	import { ArrowDown, ArrowUp, RotateCcw } from '@lucide/svelte';
	import { ICON_CHOICES } from '$lib/utils/agendaImpresa.js';
	import { argDateList } from '$lib/utils/dates.js';
	import { ONLINE_PLACE_TEXT } from '$lib/utils/eventPlace.js';

	/**
	 * @typedef {{ icon: string, subtitle: string, place: string, price: string, summary: string,
	 *   place2: string, organizer: string, nuevo: boolean }} Edit
	 * @typedef {{ slug: string, title: string, start: string, series?: string | null,
	 *   kinkyvibe?: boolean }} PickEvent
	 */

	/** El orden de la lista (todos los eventos del rango). @type {string[]} */
	export let order = [];
	/** Los tildados. @type {Set<string>} */
	export let checked = new Set();
	/** Lo que se ve de cada evento. @type {Record<string, Edit>} */
	export let edits = {};
	/** @type {Map<string, PickEvent>} */
	export let bySlug = new Map();
	/**
	 * Lo de los datos de un evento, para «Volver a lo de los datos».
	 * @type {(slug: string) => Edit | null}
	 */
	export let original = () => null;
	export let instagram = false;

	/** @param {string} slug */
	function toggle(slug) {
		const next = new Set(checked);
		if (next.has(slug)) next.delete(slug);
		else next.add(slug);
		checked = next;
	}

	/** @param {number} i @param {number} delta */
	function move(i, delta) {
		const j = i + delta;
		if (j < 0 || j >= order.length) return;
		const next = [...order];
		[next[i], next[j]] = [next[j], next[i]];
		order = next;
	}

	/** @param {string} slug */
	function reset(slug) {
		const x = original(slug);
		if (x) edits = { ...edits, [slug]: x };
	}

	/** @param {string} slug */
	const changed = (slug) => {
		const x = original(slug);
		return Boolean(x && edits[slug]) && JSON.stringify(x) !== JSON.stringify(edits[slug]);
	};
</script>

<ol class="events">
	{#each order as slug, i (slug)}
		{@const e = bySlug.get(slug)}
		{#if e && edits[slug]}
			<li class:off={!checked.has(slug)}>
				<div class="row">
					<label class="pick">
						<input type="checkbox" checked={checked.has(slug)} on:change={() => toggle(slug)} />
						<span class="emoji" aria-hidden="true">{edits[slug].icon}</span>
						<span>
							<strong>{e.title}</strong>
							<small
								>{argDateList(e.start)}{e.series ? ` · ${e.series}` : ''}{instagram && !e.kinkyvibe
									? ' · evento amigo'
									: ''}</small
							>
						</span>
					</label>
					<span class="moves">
						<button
							class="kv-btn ghost icon small"
							type="button"
							aria-label="Subir {e.title}"
							disabled={i === 0}
							on:click={() => move(i, -1)}><ArrowUp size={16} aria-hidden="true" /></button
						>
						<button
							class="kv-btn ghost icon small"
							type="button"
							aria-label="Bajar {e.title}"
							disabled={i === order.length - 1}
							on:click={() => move(i, 1)}><ArrowDown size={16} aria-hidden="true" /></button
						>
					</span>
				</div>
				<details>
					<summary>Cambiar lo que dice{changed(slug) ? ' (cambiado)' : ''}</summary>
					<div class="fields">
						<label
							>Ícono <input
								class="kv-input icon-input"
								list="agenda-iconos"
								bind:value={edits[slug].icon}
							/></label
						>
						{#if !instagram}
							<label
								>Subtítulo <input
									class="kv-input"
									bind:value={edits[slug].subtitle}
									placeholder="Sin subtítulo"
								/></label
							>
						{/if}
						<label
							>Lugar <input
								class="kv-input"
								bind:value={edits[slug].place}
								placeholder="Sin lugar"
							/></label
						>
						<label
							>Precio <input
								class="kv-input"
								bind:value={edits[slug].price}
								placeholder="Sin precio"
							/></label
						>
						{#if instagram}
							{#if e.kinkyvibe}
								<label
									>Lugar, segunda línea <input
										class="kv-input"
										bind:value={edits[slug].place2}
										placeholder={edits[slug].place.trim() === ONLINE_PLACE_TEXT
											? 'Queda grabado / No queda grabado'
											: 'Nombre del lugar (si es público)'}
									/></label
								>
								<label
									>Texto <textarea
										class="kv-input"
										rows="3"
										bind:value={edits[slug].summary}
										placeholder="Sin texto"></textarea></label
								>
								<label class="check"
									><input type="checkbox" bind:checked={edits[slug].nuevo} /> Estrella «Nuevo»</label
								>
							{:else}
								<label
									>Quién organiza <input
										class="kv-input"
										bind:value={edits[slug].organizer}
										placeholder="Sin nombre"
									/></label
								>
							{/if}
						{/if}
						<button class="kv-btn ghost small" type="button" on:click={() => reset(slug)}
							><RotateCcw size={14} aria-hidden="true" /> Volver a lo de los datos</button
						>
					</div>
				</details>
			</li>
		{/if}
	{/each}
</ol>
<datalist id="agenda-iconos">
	{#each ICON_CHOICES as icon (icon)}<option value={icon}></option>{/each}
</datalist>
{#if instagram}
	<p class="bulk">
		<button class="kv-btn ghost small" type="button" on:click={() => (checked = new Set(order))}
			>Tildar todos</button
		>
		<button class="kv-btn ghost small" type="button" on:click={() => (checked = new Set())}
			>Destildar todos</button
		>
	</p>
{/if}

<style>
	.bulk {
		display: flex;
		gap: var(--space-2xs);
		margin: 0;
	}
	.events {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--space-2xs);
	}
	.events li {
		background: var(--surface);
		border-radius: var(--radius-m);
		box-shadow: var(--shadow-1);
		padding: var(--space-2xs) var(--space-xs);
	}
	.events li.off {
		opacity: 0.65;
	}
	.row {
		display: flex;
		gap: var(--space-2xs);
		align-items: center;
		justify-content: space-between;
	}
	.pick {
		display: flex;
		gap: var(--space-2xs);
		align-items: center;
		min-height: var(--tap);
		cursor: pointer;
	}
	.pick small {
		display: block;
		color: var(--muted);
	}
	.pick .emoji {
		font-size: 1.4em;
	}
	.moves {
		display: flex;
		gap: var(--space-3xs);
		flex: none;
	}
	details summary {
		cursor: pointer;
		color: var(--link);
		min-height: 2rem;
		display: flex;
		align-items: center;
	}
	.fields label {
		display: grid;
		gap: 0.2em;
		font-weight: 700;
	}
	.fields {
		display: grid;
		gap: var(--space-2xs);
		padding-block: var(--space-2xs);
	}
	.icon-input {
		max-width: 6rem;
	}
	.fields label.check {
		display: flex;
		align-items: center;
		gap: var(--space-2xs);
		font-weight: 400;
	}
	.fields .kv-btn {
		justify-self: start;
	}
</style>
