<script>
	/**
	 * Ventas › Tienda › Archivos: los links de Drive de cada producto digital (docs/tienda.md,
	 * «Archivos digitales»).
	 */
	import '$lib/admin/panel-forms.scss';
	import { enhance } from '$app/forms';
	import { ArrowDown, ArrowUp, Plus, Trash2 } from '@lucide/svelte';
	import { Badge, Card, EmptyState, PageHeader } from '$lib/components/ui';

	export let data;
	export let form;

	$: selected = data.selected;
	/** @param {number | null} id */
	const variantName = (id) =>
		id === null
			? 'Todas las variantes'
			: (selected?.variants.find((v) => v.id === id)?.name ?? `Variante ${id}`);
</script>

<PageHeader
	title="Archivos digitales"
	subtitle="Los links de Google Drive de cada producto. Cuando se paga una orden, le llegan por mail a quien compró."
/>

<div class="kv-stack">
	<p>
		<a href="/admin/ventas/tienda">← Tienda</a> ·
		<a href="/admin/ventas/tienda/envios">Envíos digitales</a>
	</p>
	{#if !data.enabled}
		<p class="kv-flash warn">
			El interruptor «Tienda: archivos digitales» está apagado: podés cargar los links, pero no sale
			ningún mail. Se prende en <a href="/admin/ajustes/interruptores">Ajustes › Interruptores</a>.
		</p>
	{/if}
	{#if data.missingTable}
		<p class="kv-flash bad">Falta aplicar la migración 0093 (archivos de la tienda).</p>
	{:else if !data.dbAvailable}
		<p class="kv-flash bad">No hay base de datos disponible.</p>
	{/if}
	{#if form?.message}
		<p class="kv-flash" class:bad={!form.ok} role="status">{form.message}</p>
	{/if}

	{#if selected}
		<Card title={selected.name}>
			<p>
				<a href={selected.url} rel="noopener" target="_blank">Ver en la tienda ↗</a>
				{#if selected.requires_shipping === 0}<Badge tone="ok">digital</Badge>
				{:else if selected.requires_shipping === 1}<Badge tone="warn">físico</Badge>
				{/if}
			</p>
			{#if selected.files.length}
				<ol class="links">
					{#each selected.files as f, i (f.id)}
						<li>
							<span class="link">
								<strong>{f.label || 'Descargar'}</strong>
								{#if selected.variants.length}<span class="small">
										· {variantName(f.variant_id)}</span
									>{/if}
								<a class="small url" href={f.url} rel="noopener" target="_blank">{f.url}</a>
							</span>
							<span class="botones">
								<form method="POST" action="?/mover" use:enhance>
									<input type="hidden" name="id" value={f.id} />
									<input type="hidden" name="dir" value="up" />
									<button
										class="kv-btn ghost small"
										type="submit"
										disabled={i === 0}
										aria-label="Subir"
									>
										<ArrowUp size={16} aria-hidden="true" />
									</button>
								</form>
								<form method="POST" action="?/mover" use:enhance>
									<input type="hidden" name="id" value={f.id} />
									<input type="hidden" name="dir" value="down" />
									<button
										class="kv-btn ghost small"
										type="submit"
										disabled={i === selected.files.length - 1}
										aria-label="Bajar"
									>
										<ArrowDown size={16} aria-hidden="true" />
									</button>
								</form>
								<form method="POST" action="?/borrar" use:enhance>
									<input type="hidden" name="id" value={f.id} />
									<button class="kv-btn ghost small" type="submit" aria-label="Sacar el link">
										<Trash2 size={16} aria-hidden="true" />
									</button>
								</form>
							</span>
						</li>
					{/each}
				</ol>
			{:else}
				<p>Este producto todavía no tiene links: no sale ningún mail cuando se compra.</p>
			{/if}

			<form class="kv-form" method="POST" action="?/agregar" use:enhance>
				<input type="hidden" name="product_id" value={selected.id} />
				<div class="kv-grid-2">
					<label class="kv-field">
						<span>Link de Google Drive</span>
						<input
							name="url"
							type="url"
							required
							maxlength={data.limits.url}
							placeholder="https://drive.google.com/…"
							autocomplete="off"
						/>
						<small>Que se pueda abrir con el link (sin pedir acceso).</small>
					</label>
					<label class="kv-field">
						<span>Nombre del link</span>
						<input
							name="label"
							maxlength={data.limits.label}
							placeholder="Ej.: Fanzine en PDF"
							autocomplete="off"
						/>
						<small>Lo que se lee en el mail. Vacío: «Descargar».</small>
					</label>
				</div>
				{#if selected.variants.length}
					<label class="kv-field">
						<span>Para qué variante</span>
						<select name="variant_id">
							<option value="">Todas las variantes</option>
							{#each selected.variants as v (v.id)}
								<option value={v.id}>{v.name}</option>
							{/each}
						</select>
					</label>
				{/if}
				<div>
					<button class="kv-btn" type="submit">
						<Plus size={16} aria-hidden="true" /> Sumar el link
					</button>
				</div>
			</form>

			<form class="kv-form nota" method="POST" action="?/nota" use:enhance>
				<input type="hidden" name="product_id" value={selected.id} />
				<label class="kv-field">
					<span>Nota para el mail (opcional)</span>
					<input
						name="note"
						maxlength={data.limits.note}
						value={selected.note}
						placeholder="Ej.: El fanzine impreso sale a fines de enero."
						autocomplete="off"
					/>
					<small>Va abajo de los links de este producto.</small>
				</label>
				<label class="kv-check">
					<input type="checkbox" name="physical" checked={selected.physical} />
					Además tiene una parte física (por ejemplo, el impreso de una preventa)
				</label>
				<p class="small">
					Una orden se marca entregada en la tienda solo si todo lo que tiene es digital: sin parte
					física y con «digital» en la tienda.
				</p>
				<div>
					<button class="kv-btn ghost" type="submit">Guardar la nota</button>
				</div>
			</form>
		</Card>
	{/if}

	<Card title="Productos">
		<form method="GET" class="buscar">
			<label class="kv-field">
				<span>Buscar en la tienda</span>
				<input name="q" value={data.q} maxlength="100" placeholder="Nombre del producto" />
			</label>
			<button class="kv-btn ghost" type="submit">Buscar</button>
		</form>
		{#if !data.q}
			<p class="small">Sin buscar: los productos con links y los que en la tienda son digitales.</p>
		{/if}
		{#if data.products.length}
			<div class="kv-table-wrap">
				<table class="kv-table">
					<thead>
						<tr>
							<th>Producto</th>
							<th>Tipo</th>
							<th class="num">Links</th>
						</tr>
					</thead>
					<tbody>
						{#each data.products as p (p.id)}
							<tr class:digital={p.requires_shipping === 0}>
								<td>
									<a href="?producto={p.id}{data.q ? `&q=${encodeURIComponent(data.q)}` : ''}"
										>{p.name}</a
									>
									{#if !p.published}<Badge>no publicado</Badge>{/if}
								</td>
								<td>
									{#if p.requires_shipping === 0}<Badge tone="ok">digital</Badge>
									{:else if p.requires_shipping === 1}<Badge>físico</Badge>
									{:else}—{/if}
								</td>
								<td class="num">{p.files}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else if !data.missingTable}
			<EmptyState
				emoji="📁"
				title="No hay productos para mostrar"
				text="Buscá un producto por su nombre. Si no aparece, sincronizá la tienda desde Ventas › Tienda."
			/>
		{/if}
	</Card>
</div>

<style>
	.links {
		margin: 0 0 var(--space-s);
		padding-left: var(--space-m);
	}
	.links li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-xs);
		padding: var(--space-3xs) 0;
	}
	.link {
		min-width: 0;
		flex: 1 1 16rem;
	}
	.url {
		display: block;
		overflow-wrap: anywhere;
	}
	.botones {
		display: flex;
		gap: var(--space-3xs);
	}
	.nota {
		margin-top: var(--space-m);
	}
	.buscar {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: var(--space-xs);
	}
	.digital td:first-child {
		font-weight: 600;
	}
	.num {
		text-align: right;
		white-space: nowrap;
	}
</style>
