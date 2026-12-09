<script>
	/**
	 * Pestaña Códigos de la ficha del evento: los códigos propios del evento (y los de todos los
	 * eventos que también valen), «Nuevo código para este evento» al costado en la compu (abajo en
	 * el celu, con el mismo formulario que Ventas › Códigos: `CodeForm`) y los combos.
	 */
	import '$lib/admin/panel-forms.scss';
	import { enhance } from '$app/forms';
	import CodeForm from '$lib/components/admin/CodeForm.svelte';
	import { TicketPercent } from '@lucide/svelte';
	import { Badge, Card, EmptyState } from '$lib/components/ui';
	import CsvButton from '$lib/components/admin/panel/CsvButton.svelte';
	import ComboCodes from '$lib/components/admin/ComboCodes.svelte';
	import { shortTime } from '$lib/admin/orderFormat.js';
	import { formatARS } from '$lib/utils/money.js';
	import { entradas } from '$lib/utils/plural.js';

	/** @type {import('./$types').PageData} */
	export let data;
	/** @type {import('./$types').ActionData} */
	export let form;

	$: e = data.event;
	/** @typedef {(typeof data.codes)[number]} Code */
	/** @param {Code} c */
	function codeState(c) {
		if (!c.active) return 'Apagado';
		if (c.ends_at !== null && data.now >= c.ends_at) return 'Vencido';
		if (c.starts_at !== null && data.now < c.starts_at) return 'Todavía no empieza';
		if (c.max_uses !== null && c.approved + c.held >= c.max_uses) return 'Sin usos disponibles';
		return 'Activo';
	}
	/** @param {Code} c */
	const discount = (c) => (c.kind === 'percent' ? `${c.value} %` : formatARS(c.value));

	/** @type {import('$lib/admin/csv.js').CsvColumn<Code>[]} */
	const columns = [
		{ label: 'código', key: 'code' },
		{ label: 'descuento', value: discount },
		{ label: 'estado', value: codeState },
		{ label: 'aprobados', key: 'approved' },
		{ label: 'en reserva', key: 'held' },
		{ label: 'máximo', value: (c) => c.max_uses ?? '' },
		{ label: 'entradas por compra', value: (c) => c.max_tickets ?? '' },
		{ label: 'descontado', key: 'discounted' },
		{ label: 'creado por', key: 'created_by' }
	];
</script>

<svelte:head><title>Códigos · {e.title} · Panel</title></svelte:head>

{#if !data.dbAvailable}
	<p class="kv-flash bad">No hay base de datos disponible.</p>
{/if}
{#if form?.toggle}
	<p class="kv-flash" class:bad={!form.toggle.ok} role="status">{form.toggle.message}</p>
{/if}

<div class="codes-layout">
	<Card title="Códigos de este evento">
		<svelte:fragment slot="actions">
			<CsvButton rows={data.codes} {columns} filename="codigos-{e.slug}.csv" />
		</svelte:fragment>
		{#if data.codes.length === 0}
			<EmptyState
				icon={TicketPercent}
				title="Este evento no tiene códigos propios"
				text="Creá uno en «Nuevo código para este evento»."
			/>
		{:else}
			<div class="kv-table-wrap">
				<table class="kv-table">
					<thead>
						<tr><th>Código</th><th>Descuento</th><th class="r">Usos</th><th>Estado</th><th></th></tr
						>
					</thead>
					<tbody>
						{#each data.codes as c (c.code)}
							<tr>
								<td>
									<strong>{c.code}</strong>
									<small class="muted block"
										>{shortTime(c.created_at)} · {c.created_by}{#if c.ends_at}
											· hasta {shortTime(c.ends_at)}{/if}</small
									>
								</td>
								<td
									>{discount(c)}{#if c.max_tickets !== null}<small class="muted block"
											>hasta {entradas(c.max_tickets)}</small
										>{/if}</td
								>
								<td class="r num"
									>{c.approved}{#if c.held}+{c.held}{/if}{c.max_uses !== null
										? ` / ${c.max_uses}`
										: ''}</td
								>
								<td>
									<Badge tone={codeState(c) === 'Activo' ? 'ok' : 'neutral'}>{codeState(c)}</Badge>
								</td>
								<td class="r">
									<form method="POST" action="?/toggle" use:enhance>
										<input type="hidden" name="code" value={c.code} />
										<input type="hidden" name="active" value={c.active ? '0' : '1'} />
										<button type="submit" class="kv-btn ghost small">
											{c.active ? 'Apagar' : 'Prender'}
										</button>
									</form>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
		{#if data.global.length}
			<p class="muted small">
				También valen acá los códigos para todos los eventos:
				{data.global
					.map((c) => `${c.code} (${discount(c)}, ${codeState(c).toLowerCase()})`)
					.join(', ')}. Se manejan en <a href="/admin/ventas/codigos">Ventas › Códigos</a>.
			</p>
		{/if}
	</Card>

	<Card title="Nuevo código para este evento">
		<CodeForm result={form?.create} />
	</Card>
</div>

{#if data.combos}
	<ComboCodes
		eventTitle={e.title}
		combos={data.combos}
		targets={data.comboTargets}
		result={form?.combo}
		toggleResult={form?.comboToggle}
	/>
{/if}

<style>
	/* La lista primero y «Nuevo código…» al costado en la compu (abajo en el celu), como en Ventas
	   › Códigos. */
	.codes-layout {
		display: grid;
		gap: var(--space-xs);
		align-items: start;
		margin-bottom: var(--space-xs);
	}
	@media (min-width: 1100px) {
		.codes-layout {
			grid-template-columns: minmax(0, 1fr) minmax(18rem, 24rem);
		}
	}
	.kv-flash {
		margin: 0 0 var(--space-xs);
	}
	.small {
		font-size: var(--text-xs);
		margin: 0;
	}
	.block {
		display: block;
	}
	button.small {
		padding: var(--space-3xs) var(--space-2xs);
		font-size: var(--text-xs);
	}
</style>
