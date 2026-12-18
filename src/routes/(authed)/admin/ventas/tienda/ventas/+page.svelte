<script>
	/**
	 * Ventas › Tienda › Ventas: lo vendido en la tienda (docs/tienda.md «Pedidos»). Solo lectura;
	 * «Traer pedidos» copia las órdenes de la tienda al sitio.
	 */
	import '$lib/admin/panel-forms.scss';
	import { enhance } from '$app/forms';
	import { Download } from '@lucide/svelte';
	import Chart from '$lib/components/admin/charts/Chart.svelte';
	import { fmtDateTime } from '$lib/admin/format.js';
	import { formatARS } from '$lib/utils/money.js';
	import { plural } from '$lib/utils/plural.js';
	import { Card, EmptyState, PageHeader } from '$lib/components/ui';

	export let data;
	export let form;

	let busy = false;
	/** @type {import('@sveltejs/kit').SubmitFunction} */
	const running = () => {
		busy = true;
		return async ({ update }) => {
			await update();
			busy = false;
		};
	};

	$: canRun = data.enabled && data.configured && data.dbAvailable && !data.missingTable;
	$: sales = data.sales;
</script>

<PageHeader
	title="Ventas de la tienda"
	subtitle="Lo que se vendió en la tienda online, de la copia de las órdenes que guarda el sitio. Cuentan solo las órdenes pagadas: las canceladas, reembolsadas o con el pago anulado quedan afuera."
	back={{ href: '/admin/ventas/tienda', label: 'Tienda' }}
/>

<div class="kv-stack">
	{#if !data.enabled}
		<p class="kv-flash warn">
			El interruptor «Tienda: espejo de productos» está apagado: no se copian órdenes. Se prende en <a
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
		<p class="kv-flash bad">Falta aplicar la migración 0095 (tienda_pedidos).</p>
	{:else if !data.dbAvailable}
		<p class="kv-flash bad">No hay base de datos disponible.</p>
	{/if}

	<Card title="Pedidos copiados">
		<p>
			{#if data.mirror.count}
				{plural(data.mirror.count, 'orden copiada', 'órdenes copiadas')}; la última vez, {fmtDateTime(
					data.mirror.lastSync
				)}.
			{:else}
				Todavía no se copió ninguna orden.
			{/if}
			Cada orden nueva o que cambia llega sola con los avisos de la tienda, y todas las noches se vuelven
			a mirar las de los últimos 30 días. «Traer pedidos» copia todas las órdenes de una vez: hace falta
			la primera vez.
		</p>
		{#if form?.message}
			<p class="kv-flash" class:bad={!form.ok} role="status">{form.message}</p>
		{/if}
		<form method="POST" action="?/traer" use:enhance={running}>
			<button class="kv-btn" type="submit" disabled={!canRun || busy}>
				<Download size={16} aria-hidden="true" />
				{busy ? 'Trayendo pedidos…' : 'Traer pedidos'}
			</button>
		</form>
	</Card>

	{#if sales && sales.total}
		<nav class="periodos" aria-label="Período">
			{#each sales.periods as p (p.key)}
				<a
					href="?periodo={p.key}"
					aria-current={p.key === sales.period.key ? 'page' : undefined}
					data-sveltekit-noscroll>{p.label}</a
				>
			{/each}
		</nav>

		<p>
			{sales.period.label}: {plural(sales.totals.orders, 'orden pagada', 'órdenes pagadas')} por
			{formatARS(sales.totals.total)}.
			{#if sales.totals.reversals}
				Quedaron afuera {plural(sales.totals.reversals, 'baja', 'bajas')} (canceladas, reembolsadas o
				con el pago anulado) por {formatARS(sales.totals.reversalsTotal)}.
			{/if}
			{#if sales.partialRefunds}
				{plural(
					sales.partialRefunds,
					'orden tiene un reembolso parcial y cuenta entera',
					'órdenes tienen un reembolso parcial y cuentan enteras'
				)}: la tienda no dice cuánto se devolvió.
			{/if}
		</p>

		<Card title="Por mes">
			<Chart
				title="Ventas de la tienda por mes"
				rows={sales.months}
				x={{ key: 'label', label: 'mes' }}
				series={[{ key: 'total', label: 'Vendido' }]}
				format={formatARS}
				csv="tienda-ventas-por-mes"
				csvColumns={[
					{ label: 'Órdenes', value: (r) => r.orders },
					{ label: 'Bajas', value: (r) => r.reversals },
					{ label: 'Total de las bajas', value: (r) => r.reversalsTotal }
				]}
			/>
			<div class="kv-table-wrap">
				<table class="kv-table">
					<thead>
						<tr>
							<th>Mes</th>
							<th class="num">Órdenes</th>
							<th class="num">Vendido</th>
							<th class="num">Bajas</th>
						</tr>
					</thead>
					<tbody>
						{#each [...sales.months].reverse() as m (m.month)}
							<tr>
								<td>{m.label}</td>
								<td class="num">{m.orders}</td>
								<td class="num">{formatARS(m.total)}</td>
								<td class="num">
									{#if m.reversals}{m.reversals} ({formatARS(m.reversalsTotal)}){:else}—{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</Card>

		<Card title="Productos más vendidos">
			<p class="small">
				Por lo que suman sus precios en las órdenes pagadas (sin descuentos ni envío).
			</p>
			{#if sales.products.length}
				<div class="kv-table-wrap">
					<table class="kv-table">
						<thead>
							<tr>
								<th>Producto</th>
								<th class="num">Unidades</th>
								<th class="num">Órdenes</th>
								<th class="num">Total</th>
							</tr>
						</thead>
						<tbody>
							{#each sales.products as p, i (i)}
								<tr>
									<td>
										{#if p.url}<a href={p.url} rel="noopener" target="_blank">{p.name}</a
											>{:else}{p.name || '—'}{/if}
									</td>
									<td class="num">{p.units}</td>
									<td class="num">{p.orders}</td>
									<td class="num">{formatARS(p.amount)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<EmptyState title="No hay ventas en este período." />
			{/if}
		</Card>

		<Card title="Marcas más vendidas">
			<p class="small">
				La marca sale de la copia de los productos: un producto que ya no está en la tienda cuenta
				como «Sin marca».
			</p>
			{#if sales.brands.length}
				<div class="kv-table-wrap">
					<table class="kv-table">
						<thead>
							<tr>
								<th>Marca</th>
								<th class="num">Unidades</th>
								<th class="num">Órdenes</th>
								<th class="num">Total</th>
							</tr>
						</thead>
						<tbody>
							{#each sales.brands as b (b.key)}
								<tr>
									<td>{b.key ? b.brand : 'Sin marca'}</td>
									<td class="num">{b.units}</td>
									<td class="num">{b.orders}</td>
									<td class="num">{formatARS(b.amount)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<EmptyState title="No hay ventas en este período." />
			{/if}
		</Card>
	{/if}
</div>

<style>
	.periodos {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2, 0.5rem) var(--space-3, 0.75rem);
	}
	.periodos a {
		display: inline-flex;
		align-items: center;
		min-height: 24px;
	}
	.periodos a[aria-current='page'] {
		font-weight: 700;
		text-decoration: none;
	}
</style>
