<script>
	/**
	 * Ventas › Tienda: el informe del espejo de la tienda (docs/tienda.md). Lo único que cambia la
	 * tienda son las marcas: «Unificar», «Renombrar» y «Deshacer» (./CambioMarcas.svelte).
	 */
	import '$lib/admin/panel-forms.scss';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { RefreshCw, Webhook } from '@lucide/svelte';
	import CambioMarcas from './CambioMarcas.svelte';
	import { fmtDateTime } from '$lib/admin/format.js';
	import { formatARS } from '$lib/utils/money.js';
	import { plural } from '$lib/utils/plural.js';
	import { Badge, Card, EmptyState, PageHeader } from '$lib/components/ui';

	export let data;
	export let form;

	let busy = '';
	/** @param {string} which @returns {import('@sveltejs/kit').SubmitFunction} */
	const running = (which) => () => {
		busy = which;
		return async ({ update }) => {
			await update();
			busy = '';
		};
	};

	$: canRun = data.enabled && data.configured && data.dbAvailable && !data.missingTable;
	$: canChange = canRun && !data.missingChangesTable;

	/** Lo que se está cambiando: las escrituras de una marca, o la tanda que se deshace. */
	/** @type {{ key: string, spellings?: { brand: string, count: number }[], undoBatch?: string } | null} */
	let editing = null;

	/** @param {CustomEvent<{ changed: boolean }>} e */
	async function closeEditing(e) {
		editing = null;
		if (e.detail?.changed) await invalidateAll();
	}

	/** @param {string[]} list */
	const quoted = (list) => list.map((b) => `«${b}»`).join(', ');
	$: report = data.report;

	/** @param {number | null} stock */
	const stockText = (stock) =>
		stock === null ? 'Sin límite' : stock > 0 ? String(stock) : 'Sin stock';
	/** @param {number | null} price */
	const priceText = (price) => (price === null ? '—' : formatARS(price));
</script>

<PageHeader
	title="Tienda"
	subtitle="Los productos de la tienda online (Tiendanube), copiados al sitio para mirarlos acá. Lo único que cambia la tienda es unificar o renombrar marcas, con vista previa."
/>

<div class="kv-stack">
	{#if !data.enabled}
		<p class="kv-flash warn">
			El interruptor «Tienda: espejo de productos» está apagado: no se sincroniza nada. Se prende en <a
				href="/admin/ajustes/interruptores">Ajustes › Interruptores</a
			>.
		</p>
	{/if}
	{#if !data.configured}
		<p class="kv-flash warn">
			Falta {#each data.missingVars as name, i (name)}{i ? ' y ' : ''}<code>{name}</code>{/each} en las
			variables del Worker en Cloudflare: sin eso no se puede leer la tienda.
		</p>
	{/if}
	{#if data.missingTable}
		<p class="kv-flash bad">Falta aplicar la migración 0092 (tienda_productos).</p>
	{:else if !data.dbAvailable}
		<p class="kv-flash bad">No hay base de datos disponible.</p>
	{/if}

	<p>
		<a href="/admin/ventas/tienda/ventas">Ventas de la tienda</a>: lo vendido por mes y los
		productos y las marcas que más se venden.
	</p>

	<Card title="Sincronización">
		<p>
			{#if data.lastSync}
				Última sincronización: {fmtDateTime(data.lastSync)}.
			{:else}
				Todavía no se sincronizó nunca.
			{/if}
			Se sincroniza sola todas las noches y, con los avisos conectados, cada vez que se crea, cambia o
			borra un producto en la tienda. Los avisos de órdenes mandan por Telegram «Ventas de la tienda»
			a les admins que lo prendieron en «🔔 Mis avisos».
		</p>
		{#if form?.sync}
			<p class="kv-flash" class:bad={!form.sync.ok} role="status">{form.sync.message}</p>
		{/if}
		{#if form?.connect}
			<p class="kv-flash" class:bad={!form.connect.ok} role="status">{form.connect.message}</p>
		{/if}
		<div class="acciones">
			<form method="POST" action="?/sincronizar" use:enhance={running('sync')}>
				<button class="kv-btn" type="submit" disabled={!canRun || busy !== ''}>
					<RefreshCw size={16} aria-hidden="true" />
					{busy === 'sync' ? 'Sincronizando…' : 'Sincronizar ahora'}
				</button>
			</form>
			<form method="POST" action="?/conectar" use:enhance={running('connect')}>
				<button
					class="kv-btn ghost"
					type="submit"
					disabled={!canRun || !data.canConnect || busy !== ''}
				>
					<Webhook size={16} aria-hidden="true" />
					{busy === 'connect' ? 'Conectando…' : 'Conectar avisos de la tienda'}
				</button>
			</form>
		</div>
		{#if !data.canConnect}
			<p class="small">Los avisos se conectan solo desde kinkyvibe.ar, no desde un preview.</p>
		{/if}
	</Card>

	{#if report && report.totals.products}
		<p>
			{plural(report.totals.products, 'producto', 'productos')} · {report.totals.inStock} con stock ·
			{plural(report.totals.published, 'publicado', 'publicados')} ·
			{report.totals.withoutBrand} sin marca
		</p>

		{#if editing}
			{#key editing.key}
				<CambioMarcas
					spellings={editing.spellings ?? []}
					undoBatch={editing.undoBatch ?? null}
					canWrite={data.canWrite}
					on:close={closeEditing}
				/>
			{/key}
		{/if}

		<Card title="Marcas">
			<p>
				{plural(report.totals.brands, 'marca', 'marcas')}:
				{plural(
					report.totals.duplicated,
					'escrita de más de una forma',
					'escritas de más de una forma'
				)} y {report.totals.withoutProfile} sin perfil en Amigues. Se juntan las que se escriben casi
				igual (sin mirar mayúsculas, tildes, espacios ni signos). «Unificar» deja una sola forma de escribirla
				en la tienda, y «Renombrar» le cambia el nombre; las dos muestran antes cada producto que cambia.
			</p>
			{#if data.missingChangesTable}
				<p class="kv-flash warn">
					Para unificar o renombrar marcas falta aplicar la migración 0094 (tienda_marcas_cambios).
				</p>
			{/if}
			<div class="kv-table-wrap">
				<table class="kv-table">
					<thead>
						<tr>
							<th>Marca</th>
							<th class="num">Productos</th>
							<th class="num">Con stock</th>
							<th>Perfil</th>
							<th><span class="sr-only">Cambiar</span></th>
						</tr>
					</thead>
					<tbody>
						{#each report.brands as b (b.keys.join(' '))}
							<tr>
								<td>
									<strong>{b.label}</strong>
									{#if b.spellings.length > 1}
										<Badge tone="warn">repetida</Badge>
										<ul class="escrituras small">
											{#each b.spellings as s (s.brand)}
												<li>«{s.brand}»: {s.count}</li>
											{/each}
										</ul>
									{/if}
								</td>
								<td class="num">{b.count}</td>
								<td class="num">{b.inStock}</td>
								<td>
									{#if b.profiles.length}
										<Badge tone="ok">tiene perfil</Badge>
										{#each b.profiles as p, i (p.slug)}
											{i ? ', ' : ' '}<a
												href="/admin/comunidad/perfiles/{encodeURIComponent(p.slug)}">{p.title}</a
											>{#if p.via === 'link'}<span class="small"> (por un link)</span>{/if}
										{/each}
									{:else}
										<Badge>sin perfil</Badge>
									{/if}
								</td>
								<td>
									<button
										class="kv-btn ghost small"
										type="button"
										disabled={!canChange}
										on:click={() =>
											(editing = {
												key: 'marca:' + b.keys.join(' '),
												spellings: b.spellings.map((s) => ({ brand: s.brand, count: s.count }))
											})}
									>
										{b.spellings.length > 1 ? 'Unificar' : 'Renombrar'}
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</Card>

		{#if data.batches.length}
			<Card title="Cambios de marca">
				<p>
					Los últimos cambios de marca hechos desde acá. «Deshacer» vuelve cada producto a la marca
					que tenía, si nadie la cambió después.
				</p>
				<div class="kv-table-wrap">
					<table class="kv-table">
						<thead>
							<tr>
								<th>Cuándo</th>
								<th>Quién</th>
								<th>Cambio</th>
								<th class="num">Productos</th>
								<th><span class="sr-only">Deshacer</span></th>
							</tr>
						</thead>
						<tbody>
							{#each data.batches as t (t.batch)}
								<tr>
									<td>{fmtDateTime(t.at)}</td>
									<td>{t.actor}</td>
									<td>
										{#if t.undoOf}<Badge>deshace otro</Badge>{/if}
										{quoted(t.from)} → {quoted(t.to)}
									</td>
									<td class="num">
										{t.count}{#if t.undone}<span class="small">
												({t.undone} {t.undone === 1 ? 'deshecho' : 'deshechos'})</span
											>{/if}
									</td>
									<td>
										{#if t.undone < t.count}
											<button
												class="kv-btn ghost small"
												type="button"
												disabled={!canChange}
												on:click={() =>
													(editing = { key: 'deshacer:' + t.batch, undoBatch: t.batch })}
											>
												Deshacer
											</button>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</Card>
		{/if}

		<Card title="Material que enlaza a la tienda">
			{#if report.links.length}
				<div class="kv-table-wrap">
					<table class="kv-table">
						<thead>
							<tr>
								<th>Material</th>
								<th>Producto</th>
								<th class="num">Stock</th>
								<th class="num">Precio</th>
							</tr>
						</thead>
						<tbody>
							{#each report.links as l (l.material.slug + l.href)}
								<tr>
									<td>
										<a href="/admin/contenido/material/{encodeURIComponent(l.material.slug)}"
											>{l.material.title}</a
										>
									</td>
									<td>
										{#if l.product}
											<a href={l.product.url} rel="noopener" target="_blank">{l.product.name}</a>
											{#if !l.product.published}<Badge tone="warn">no publicado</Badge>{/if}
										{:else}
											<Badge tone="bad">no es un producto de la tienda</Badge>
											<span class="small enlace">{l.href}</span>
										{/if}
									</td>
									<td class="num">
										{#if l.product}
											{#if l.product.inStock}{stockText(l.product.stock)}{:else}<Badge tone="bad"
													>sin stock</Badge
												>{/if}
										{:else}—{/if}
									</td>
									<td class="num">{l.product ? priceText(l.product.price) : '—'}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<p>Ningún material enlaza a productos de la tienda.</p>
			{/if}
		</Card>
	{:else if !data.missingTable}
		<EmptyState
			emoji="🛍️"
			title="Todavía no hay productos copiados"
			text="Cuando se sincronice, acá aparecen las marcas y el material que enlaza a la tienda."
		/>
	{/if}
</div>

<style>
	.acciones {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-xs);
	}
	.escrituras {
		margin: var(--space-3xs) 0 0;
		padding-left: var(--space-m);
	}
	.num {
		text-align: right;
		white-space: nowrap;
	}
	.enlace {
		display: block;
		overflow-wrap: anywhere;
	}
</style>
