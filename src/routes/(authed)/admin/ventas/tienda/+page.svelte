<script>
	/**
	 * Ventas › Tienda: el informe del espejo de la tienda (docs/tienda.md). Solo lectura.
	 */
	import '$lib/admin/panel-forms.scss';
	import { enhance } from '$app/forms';
	import { RefreshCw, Webhook } from '@lucide/svelte';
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
	$: report = data.report;

	/** @param {number | null} stock */
	const stockText = (stock) =>
		stock === null ? 'Sin límite' : stock > 0 ? String(stock) : 'Sin stock';
	/** @param {number | null} price */
	const priceText = (price) => (price === null ? '—' : formatARS(price));
</script>

<PageHeader
	title="Tienda"
	subtitle="Los productos de la tienda online (Tiendanube), copiados al sitio para mirarlos acá. Solo lectura: nada de esto cambia la tienda."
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

		<Card title="Marcas">
			{#if form?.link}
				<p class="kv-flash" class:bad={!form.link.ok} role="status">{form.link.message}</p>
			{/if}
			<p>
				{plural(report.totals.brands, 'marca', 'marcas')}:
				{plural(
					report.totals.duplicated,
					'escrita de más de una forma',
					'escritas de más de una forma'
				)} y {report.totals.withoutProfile} sin perfil en Amigues. Se juntan las que se escriben casi
				igual (sin mirar mayúsculas, tildes, espacios ni signos).
			</p>
			<div class="kv-table-wrap">
				<table class="kv-table">
					<thead>
						<tr>
							<th>Marca</th>
							<th class="num">Productos</th>
							<th class="num">Con stock</th>
							<th>Perfil</th>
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
											{#if p.linked}
												<Badge tone="ok">vinculado</Badge>
											{:else}
												<form method="POST" action="?/vincular" class="vincular" use:enhance>
													<input type="hidden" name="perfil" value={p.slug} />
													<input type="hidden" name="marca" value={b.label} />
													<button
														class="kv-btn ghost small"
														type="submit"
														title="Su página muestra «En la tienda» con los productos de «{b.label}»"
														>Vincular</button
													>
												</form>
											{/if}
										{/each}
									{:else}
										<Badge>sin perfil</Badge>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</Card>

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
	.vincular {
		display: inline;
	}
	.enlace {
		display: block;
		overflow-wrap: anywhere;
	}
</style>
