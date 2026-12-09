<script>
	/**
	 * Códigos de descuento: lista con usos (y CSV), alta y activar/desactivar. Como la pestaña
	 * Códigos de la ficha del evento: la lista primero y «Nuevo código» al costado en una pantalla
	 * ancha (abajo en las demás: esta tabla es más ancha), con el mismo formulario (`CodeForm`;
	 * auditoría del panel 2026-12, H4).
	 */
	import '$lib/admin/panel-forms.scss';
	import { enhance } from '$app/forms';
	import CodeForm from '$lib/components/admin/CodeForm.svelte';
	import { Plus, TicketPercent } from '@lucide/svelte';
	import { fmtDateTime } from '$lib/admin/format.js';
	import { csvFilename } from '$lib/admin/csv.js';
	import { formatARS } from '$lib/utils/money.js';
	import { plural } from '$lib/utils/plural.js';
	import CsvButton from '$lib/components/admin/panel/CsvButton.svelte';
	import { Badge, Card, EmptyState, PageHeader, Table } from '$lib/components/ui';

	export let data;
	export let form;

	/** @type {CodeForm} */
	let codeForm;
	$: titles = { ...data.titles, ...Object.fromEntries(data.events.map((e) => [e.slug, e.title])) };

	/** @param {(typeof data.codes)[number]} c */
	function codeState(c) {
		if (!c.active) return 'Apagado';
		if (c.ends_at !== null && data.now >= c.ends_at) return 'Vencido';
		if (c.starts_at !== null && data.now < c.starts_at) return 'Todavía no empieza';
		if (c.max_uses !== null && c.approved + c.held >= c.max_uses) return 'Sin usos disponibles';
		return 'Activo';
	}
	/** @param {string} s @returns {'ok' | 'warn' | 'neutral'} */
	const tone = (s) => (s === 'Activo' ? 'ok' : s === 'Apagado' ? 'neutral' : 'warn');
	/** La fila de la tabla, con su tipo. @param {any} row @returns {(typeof data.codes)[number]} */
	const asCode = (row) => row;
	/** @param {(typeof data.codes)[number]} c */
	const valueText = (c) => (c.kind === 'percent' ? `${c.value} %` : formatARS(c.value));
	/** @param {(typeof data.codes)[number]} c */
	const eventText = (c) =>
		c.event_slug ? (titles[c.event_slug] ?? c.event_slug) : 'Todos los eventos';

	// La tabla: todos los códigos ya están en la página, así que se pueden ordenar acá.
	/** @type {import('$lib/components/ui/tableSort.js').TableColumn[]} */
	const tableColumns = [
		{ key: 'code', label: 'Código', sort: 'text' },
		{ key: 'event', label: 'Evento', sort: 'text', sortValue: (c) => eventText(c) },
		{
			key: 'dates',
			label: 'Vigencia',
			class: 'small',
			sort: 'date',
			sortValue: (c) => c.ends_at ?? c.starts_at
		},
		{
			key: 'uses',
			label: 'Usos',
			align: 'right',
			class: 'small',
			nowrap: false,
			sort: 'number',
			sortValue: (c) => c.approved + c.held
		},
		{ key: 'state', label: 'Estado', sort: 'text', sortValue: (c) => codeState(c) },
		{ key: 'action', label: 'Acción', hideLabel: true }
	];

	// Las fechas como `Date`: el CSV las escribe en hora de Argentina (`2026-10-02 22:30`, csv.js).
	/** @type {import('$lib/admin/csv.js').CsvColumn<(typeof data.codes)[number]>[]} */
	const columns = [
		{ label: 'codigo', key: 'code' },
		{ label: 'tipo', value: (c) => (c.kind === 'percent' ? 'porcentaje' : 'monto fijo') },
		{ label: 'valor', key: 'value' },
		{ label: 'evento', value: (c) => c.event_slug ?? '' },
		{ label: 'desde', value: (c) => (c.starts_at ? new Date(c.starts_at) : '') },
		{ label: 'hasta', value: (c) => (c.ends_at ? new Date(c.ends_at) : '') },
		{ label: 'usos_max', value: (c) => c.max_uses ?? '' },
		{ label: 'entradas_por_compra', value: (c) => c.max_tickets ?? '' },
		{ label: 'aprobados', key: 'approved' },
		{ label: 'en_reserva', key: 'held' },
		{ label: 'descontado', key: 'discounted' },
		{ label: 'estado', value: (c) => codeState(c) },
		{ label: 'creado', value: (c) => new Date(c.created_at) },
		{ label: 'creado_por', key: 'created_by' }
	];
</script>

<PageHeader title="Códigos de descuento">
	<svelte:fragment slot="actions">
		<a
			class="kv-btn"
			href="#nuevo"
			on:click|preventDefault={() => {
				history.replaceState(history.state, '', '#nuevo');
				codeForm?.focusCode();
			}}><Plus size={16} aria-hidden="true" /> Nuevo código</a
		>
		<CsvButton rows={data.codes} {columns} filename={csvFilename('codigos')} />
	</svelte:fragment>
</PageHeader>

<div class="kv-stack">
	{#if !data.dbAvailable}
		<p class="kv-flash bad">No hay base de datos disponible.</p>
	{/if}
	{#if form?.toggle}
		<p class="kv-flash" class:bad={!form.toggle.ok} role="status">{form.toggle.message}</p>
	{/if}

	<div class="codes-layout">
		<Card title="Códigos" padded={data.codes.length === 0}>
			{#if data.codes.length === 0}
				<EmptyState
					icon={TicketPercent}
					title="Todavía no hay códigos"
					text="Creá el primero en «Nuevo código»."
				/>
			{:else}
				<div class="codes">
					<Table
						columns={tableColumns}
						rows={data.codes}
						rowKey="code"
						rowClass={(c) => (codeState(c) === 'Activo' ? 'code' : 'code inactive')}
					>
						<svelte:fragment slot="cell" let:row let:column>
							{@const c = asCode(row)}
							{#if column.key === 'code'}
								<b class="name">{c.code}</b>
								<small class="muted">{valueText(c)} de descuento</small>
							{:else if column.key === 'event'}
								{eventText(c)}
							{:else if column.key === 'dates'}
								{#if c.starts_at || c.ends_at}
									{c.starts_at ? `desde ${fmtDateTime(c.starts_at)}` : ''}
									{c.ends_at ? `hasta ${fmtDateTime(c.ends_at)}` : ''}
								{:else}
									<span class="muted">Sin fechas</span>
								{/if}
							{:else if column.key === 'uses'}
								{plural(c.approved, 'aprobado', 'aprobados')}{#if c.held}
									+ {c.held} en reserva{/if}
								{c.max_uses !== null ? `de ${c.max_uses}` : '(sin límite)'}
								{#if c.max_tickets !== null}<small class="muted"
										>hasta {plural(c.max_tickets, 'entrada')} por compra</small
									>{/if}
								{#if c.discounted}<small class="muted">descontado {formatARS(c.discounted)}</small
									>{/if}
							{:else if column.key === 'state'}
								<Badge tone={tone(codeState(c))}>{codeState(c)}</Badge>
							{:else if column.key === 'action'}
								<form method="POST" action="?/toggle" use:enhance>
									<input type="hidden" name="code" value={c.code} />
									<input type="hidden" name="active" value={c.active ? '0' : '1'} />
									<button type="submit" class="kv-btn ghost">
										{c.active ? 'Apagar' : 'Prender'}
									</button>
								</form>
							{/if}
						</svelte:fragment>
					</Table>
				</div>
			{/if}
		</Card>

		<Card title="Nuevo código">
			<span id="nuevo" class="anchor"></span>
			<CodeForm bind:this={codeForm} result={form?.create} events={data.events} />
		</Card>
	</div>
	<p class="kv-note">
		Un <strong>uso</strong> es una compra (no una entrada): cuentan las compras aprobadas y las que están
		reservadas esperando el pago; si una reserva vence o se cancela, el uso se libera. Si el descuento
		deja el total en $&nbsp;0, las entradas se emiten sin pasar por Mercado Pago.
	</p>
</div>

<style>
	.name {
		font-family: ui-monospace, monospace;
		letter-spacing: 0.04em;
	}
	.codes :global(td small) {
		display: block;
	}
	.codes :global(td.small) {
		font-size: var(--text-sm);
	}
	.codes :global(tr.inactive td:not(:last-child)) {
		opacity: 0.7;
	}
	/* La lista primero y «Nuevo código» al costado, como en la pestaña Códigos de la ficha del
	   evento. Acá la tabla tiene más columnas (Evento, Vigencia), así que el formulario va al
	   costado recién en una pantalla ancha; antes, abajo de la lista. */
	.codes-layout {
		display: grid;
		gap: var(--space-xs);
		align-items: start;
	}
	@media (min-width: 1500px) {
		.codes-layout {
			grid-template-columns: minmax(0, 1fr) minmax(18rem, 24rem);
		}
	}
	.anchor {
		position: relative;
		top: -5rem;
	}
</style>
