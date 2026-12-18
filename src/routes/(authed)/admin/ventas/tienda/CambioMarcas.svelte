<script>
	/**
	 * «Unificar», «Renombrar» y «Deshacer» las marcas de la tienda (docs/tienda.md): elegir la marca
	 * que queda, ver la vista previa (cada producto que cambia) y aplicar de a partes, con el avance,
	 * lo que falló con su motivo y «Reintentar los que fallaron».
	 *
	 * Props: `spellings` (las escrituras de la marca, con su cantidad de productos) para unificar o
	 * renombrar, o `undoBatch` (el id de la tanda) para deshacer; `canWrite` (producción).
	 * Evento: `close` (con `{ changed }` si se cambió algo).
	 */
	import { createEventDispatcher, onMount, tick } from 'svelte';
	import { deserialize } from '$app/forms';
	import { announce } from '$lib/admin/announce.js';
	import { plural } from '$lib/utils/plural.js';
	import { Card } from '$lib/components/ui';

	/** @type {{ brand: string, count: number }[]} */
	export let spellings = [];
	/** @type {string | null} */
	export let undoBatch = null;
	export let canWrite = false;

	/** El mismo tope que `CHUNK` en src/lib/server/tienda/cambios.js. */
	const CHUNK = 20;

	const dispatch = createEventDispatcher();
	const single = spellings.length === 1;

	/** @typedef {{ id: number, name: string, from: string, to: string }} Change */
	/** @typedef {{ id: number, name: string, reason: string }} Failure */

	/** 'elegir' → 'vista' → 'aplicando' → 'listo' */
	let step = undoBatch ? 'vista' : 'elegir';
	/** La escritura que queda, o '' para «Otra». */
	let target = single ? '' : (spellings[0]?.brand ?? '');
	let other = single ? (spellings[0]?.brand ?? '') : '';
	/** Las escrituras que se cambian. */
	let include = spellings.map((s) => s.brand);
	let message = '';
	let loading = false;

	/** @type {Change[]} */
	let changes = [];
	/** @type {Failure[]} */
	let skipped = [];
	/** @type {string[]} */
	let from = [];
	let to = '';

	let batch = '';
	let doneCount = 0;
	let processed = 0;
	let total = 0;
	/** @type {Failure[]} */
	let failed = [];
	/** @type {HTMLElement | undefined} */
	let root;

	$: chosen = target || other.trim();

	/** @param {string} action @param {FormData} body */
	async function post(action, body) {
		const res = await fetch(`?/${action}`, {
			method: 'POST',
			body,
			headers: { 'x-sveltekit-action': 'true' }
		});
		return /** @type {any} */ (deserialize(await res.text()));
	}

	async function preview() {
		message = '';
		const body = new FormData();
		for (const b of include) if (b !== target) body.append('from', b);
		body.set('to', chosen);
		loading = true;
		try {
			const result = await post('vistaPrevia', body);
			const data = result.data?.preview;
			if (result.type !== 'success' || !data?.ok) {
				message = data?.message ?? 'No se pudo armar la vista previa.';
				return;
			}
			changes = data.changes;
			from = data.from;
			to = data.to;
			skipped = [];
			step = 'vista';
		} catch {
			message = 'Sin conexión: probá de nuevo.';
		} finally {
			loading = false;
		}
	}

	async function undoPreview() {
		const body = new FormData();
		body.set('batch', String(undoBatch));
		loading = true;
		try {
			const result = await post('vistaDeshacer', body);
			const data = result.data?.undoPreview;
			if (result.type !== 'success' || !data?.ok) {
				message = data?.message ?? 'No se pudo armar la vista previa.';
				return;
			}
			changes = data.changes;
			skipped = data.skipped;
		} catch {
			message = 'Sin conexión: probá de nuevo.';
		} finally {
			loading = false;
		}
	}

	/** @param {Change[]} list */
	async function run(list) {
		step = 'aplicando';
		processed = 0;
		total = list.length;
		failed = [];
		const names = new Map(list.map((c) => [c.id, c.name]));
		for (let i = 0; i < list.length; i += CHUNK) {
			const part = list.slice(i, i + CHUNK);
			const body = new FormData();
			if (batch) body.set('batch', batch);
			if (undoBatch) body.set('undo', undoBatch);
			else {
				for (const b of from) body.append('from', b);
				body.set('to', to);
			}
			for (const c of part) body.append('id', String(c.id));
			/** @type {any} */
			let data = null;
			try {
				const result = await post('aplicar', body);
				data = result.data?.apply;
				if (result.type !== 'success' || !data?.ok) {
					message = data?.message ?? 'La tienda no contestó.';
					data = null;
				}
			} catch {
				message = 'Sin conexión.';
			}
			if (!data) {
				// Estos y los que faltan, sin hacer: se pueden reintentar.
				failed = [
					...failed,
					...list.slice(i).map((c) => ({ id: c.id, name: c.name, reason: 'no se llegó a hacer' }))
				];
				break;
			}
			batch = data.batch;
			doneCount += data.done.length;
			/** @param {Failure} f */
			const named = (f) => ({ ...f, name: f.name || names.get(f.id) || `#${f.id}` });
			/** @type {Failure[]} */
			const newFailed = data.failed.map(named);
			/** @type {Failure[]} */
			const newSkipped = data.skipped.map(named);
			failed = [...failed, ...newFailed];
			const seen = new Set(skipped.map((f) => f.id));
			skipped = [...skipped, ...newSkipped.filter((f) => !seen.has(f.id))];
			processed += part.length;
		}
		step = 'listo';
		announce(
			`Listo: ${plural(doneCount, 'producto cambiado', 'productos cambiados')}` +
				(failed.length ? `, ${plural(failed.length, 'falló', 'fallaron')}.` : '.')
		);
	}

	function retry() {
		const ids = new Set(failed.map((f) => f.id));
		run(changes.filter((c) => ids.has(c.id)));
	}

	function close() {
		dispatch('close', { changed: doneCount > 0 });
	}

	onMount(async () => {
		await tick();
		root?.scrollIntoView({ block: 'start', behavior: 'smooth' });
		if (undoBatch) undoPreview();
	});

	$: title = undoBatch
		? 'Deshacer un cambio de marca'
		: single
			? `Renombrar «${spellings[0]?.brand}»`
			: `Unificar «${spellings[0]?.brand}»`;
</script>

<div bind:this={root} class="cambio">
	<Card {title}>
		{#if step === 'elegir'}
			{#if single}
				<label class="kv-field">
					<span>Marca nueva</span>
					<input bind:value={other} maxlength="200" />
				</label>
			{:else}
				<p>Elegí cómo queda escrita la marca. Las escrituras marcadas pasan a esa.</p>
				<div class="kv-table-wrap">
					<table class="kv-table">
						<thead>
							<tr>
								<th>Escritura</th>
								<th class="num">Productos</th>
								<th>Queda</th>
								<th>Cambiar</th>
							</tr>
						</thead>
						<tbody>
							{#each spellings as s (s.brand)}
								<tr>
									<td>«{s.brand}»</td>
									<td class="num">{s.count}</td>
									<td>
										<label class="kv-check">
											<input type="radio" bind:group={target} value={s.brand} />
											<span class="sr-only">Queda «{s.brand}»</span>
										</label>
									</td>
									<td>
										<label class="kv-check">
											<input
												type="checkbox"
												bind:group={include}
												value={s.brand}
												disabled={s.brand === target}
											/>
											<span class="sr-only">Cambiar «{s.brand}»</span>
										</label>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<label class="kv-check">
					<input type="radio" bind:group={target} value="" /> Otra:
				</label>
				<label class="kv-field">
					<span class="sr-only">Otra marca</span>
					<input
						bind:value={other}
						maxlength="200"
						disabled={target !== ''}
						placeholder="Cómo queda escrita"
					/>
				</label>
			{/if}
			{#if message}<p class="kv-flash bad" role="status">{message}</p>{/if}
			<div class="acciones">
				<button
					class="kv-btn"
					type="button"
					on:click={preview}
					disabled={loading || !chosen || !include.some((b) => b !== target)}
				>
					{loading ? 'Armando…' : 'Ver los cambios'}
				</button>
				<button class="kv-btn ghost" type="button" on:click={close}>Cancelar</button>
			</div>
		{:else if step === 'vista'}
			{#if loading}
				<p>Armando la vista previa…</p>
			{:else}
				{#if message}<p class="kv-flash bad" role="status">{message}</p>{/if}
				{#if changes.length}
					<p>
						{undoBatch
							? `Vuelven a su marca de antes ${plural(changes.length, 'producto', 'productos')}.`
							: `Cambia la marca de ${plural(changes.length, 'producto', 'productos')} en la tienda.`}
						Se cambian de a uno; si son muchos, tarda un poco.
					</p>
					<div class="kv-table-wrap lista">
						<table class="kv-table">
							<thead>
								<tr>
									<th>Producto</th>
									<th>Marca ahora</th>
									<th>Marca nueva</th>
								</tr>
							</thead>
							<tbody>
								{#each changes as c (c.id)}
									<tr>
										<td>{c.name}</td>
										<td>«{c.from}»</td>
										<td>«{c.to}»</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{:else if !message}
					<p>No hay nada para cambiar.</p>
				{/if}
				{#if skipped.length}
					<p class="small">No se tocan:</p>
					<ul class="small">
						{#each skipped as f (f.id)}<li>{f.name}: {f.reason}</li>{/each}
					</ul>
				{/if}
				{#if !canWrite}
					<p class="kv-flash warn">
						Las marcas se cambian solo desde kinkyvibe.ar, no desde un preview ni en local.
					</p>
				{/if}
				<div class="acciones">
					<button
						class="kv-btn"
						type="button"
						on:click={() => run(changes)}
						disabled={!canWrite || !changes.length}
					>
						Aplicar
					</button>
					{#if !undoBatch}
						<button class="kv-btn ghost" type="button" on:click={() => (step = 'elegir')}>
							Volver
						</button>
					{/if}
					<button class="kv-btn ghost" type="button" on:click={close}>Cancelar</button>
				</div>
			{/if}
		{:else if step === 'aplicando'}
			<p role="status">Cambiando en la tienda… {processed} de {total}.</p>
			<progress max={total} value={processed}></progress>
		{:else}
			<p class="kv-flash" class:bad={failed.length > 0} role="status">
				Listo: {plural(doneCount, 'producto cambiado', 'productos cambiados')}{failed.length
					? `, ${plural(failed.length, 'falló', 'fallaron')}`
					: ''}.
			</p>
			{#if failed.length}
				<ul class="small">
					{#each failed as f (f.id)}<li>{f.name}: {f.reason}</li>{/each}
				</ul>
			{/if}
			{#if skipped.length}
				<p class="small">No se tocaron:</p>
				<ul class="small">
					{#each skipped as f (f.id)}<li>{f.name}: {f.reason}</li>{/each}
				</ul>
			{/if}
			<div class="acciones">
				{#if failed.length}
					<button class="kv-btn" type="button" on:click={retry}>Reintentar los que fallaron</button>
				{/if}
				<button class="kv-btn ghost" type="button" on:click={close}>Cerrar</button>
			</div>
		{/if}
	</Card>
</div>

<style>
	.cambio {
		scroll-margin-top: var(--space-l);
	}
	.acciones {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-xs);
		margin-top: var(--space-s);
	}
	.lista {
		max-height: 24rem;
		overflow-y: auto;
	}
	.num {
		text-align: right;
	}
	progress {
		width: 100%;
	}
</style>
