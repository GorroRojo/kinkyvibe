<script>
	/**
	 * Ventas › Tienda › Envíos digitales: los mails con archivos de la tienda (docs/tienda.md,
	 * «Archivos digitales»).
	 */
	import '$lib/admin/panel-forms.scss';
	import { enhance } from '$app/forms';
	import { Mail, RotateCcw } from '@lucide/svelte';
	import { fmtDateTime } from '$lib/admin/format.js';
	import { Badge, Card, EmptyState, PageHeader } from '$lib/components/ui';

	export let data;
	export let form;

	/** @type {Record<string, { text: string, tone: 'ok' | 'warn' | 'bad' | 'neutral' }>} */
	const STATUS = {
		pending: { text: 'por salir', tone: 'warn' },
		sent: { text: 'enviado', tone: 'ok' },
		failed: { text: 'no salió', tone: 'bad' },
		cancelled: { text: 'orden cancelada', tone: 'neutral' }
	};

	/** El que tiene abierto «Cambiar el mail». @type {number | null} */
	let editing = null;
	let busy = 0;
	/** @param {number} id @returns {import('@sveltejs/kit').SubmitFunction} */
	const running = (id) => () => {
		busy = id;
		return async ({ update }) => {
			await update();
			busy = 0;
			editing = null;
		};
	};
</script>

<PageHeader
	title="Envíos digitales"
	subtitle="Los mails con los archivos de cada orden pagada de la tienda. Sale uno por orden."
/>

<div class="kv-stack">
	<p>
		<a href="/admin/ventas/tienda">← Tienda</a> ·
		<a href="/admin/ventas/tienda/archivos">Archivos</a>
	</p>
	{#if !data.enabled}
		<p class="kv-flash warn">
			El interruptor «Tienda: archivos digitales» está apagado: no sale ningún mail. Se prende en <a
				href="/admin/ajustes/interruptores">Ajustes › Interruptores</a
			>.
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

	{#if data.deliveries.length}
		<Card title="Últimos envíos">
			<p class="small">
				«Reenviar» manda el mail otra vez con los links de ahora (si arreglaste un link, va el
				nuevo). Una orden cancelada o reembolsada no se manda más; los links ya enviados no se
				pueden sacar.
			</p>
			<div class="kv-table-wrap">
				<table class="kv-table">
					<thead>
						<tr>
							<th>Orden</th>
							<th>Quien compró</th>
							<th>Productos</th>
							<th>Estado</th>
							<th><span class="visually-hidden">Acciones</span></th>
						</tr>
					</thead>
					<tbody>
						{#each data.deliveries as d (d.order_id)}
							<tr>
								<td>
									<strong>#{d.order_number}</strong>
									<span class="small block">{fmtDateTime(d.created_at)}</span>
								</td>
								<td>
									{d.name || '—'}
									<span class="small block mail">{d.email || 'sin mail'}</span>
								</td>
								<td>
									{#each d.products as p, i (i)}<span class="block">{p}</span>{/each}
								</td>
								<td>
									<Badge tone={STATUS[d.status]?.tone ?? 'neutral'}
										>{STATUS[d.status]?.text ?? d.status}</Badge
									>
									{#if d.sent_at}<span class="small block">Salió: {fmtDateTime(d.sent_at)}</span
										>{/if}
									{#if d.delivered_marked_at}
										<span class="small block">Entregada en la tienda</span>
									{:else if d.status === 'sent' && !d.all_digital}
										<span class="small block">No se marca entregada: tiene una parte física</span>
									{/if}
									{#if d.attempts > 1}<span class="small block">{d.attempts} intentos</span>{/if}
									{#if d.last_error}<span class="small block error">{d.last_error}</span>{/if}
								</td>
								<td>
									{#if d.status !== 'cancelled'}
										<div class="acciones">
											<form method="POST" action="?/reenviar" use:enhance={running(d.order_id)}>
												<input type="hidden" name="order_id" value={d.order_id} />
												<button class="kv-btn ghost" type="submit" disabled={busy !== 0}>
													<RotateCcw size={16} aria-hidden="true" />
													{busy === d.order_id ? 'Mandando…' : 'Reenviar'}
												</button>
											</form>
											{#if editing === d.order_id}
												<form
													class="cambiar"
													method="POST"
													action="?/mail"
													use:enhance={running(d.order_id)}
												>
													<input type="hidden" name="order_id" value={d.order_id} />
													<label class="kv-field">
														<span>Mail nuevo</span>
														<input
															name="email"
															type="email"
															required
															maxlength="254"
															value={d.email}
														/>
														<small>Se guarda y el mail sale otra vez a esta dirección.</small>
													</label>
													<button class="kv-btn" type="submit" disabled={busy !== 0}>
														<Mail size={16} aria-hidden="true" /> Guardar y mandar
													</button>
												</form>
											{:else}
												<button
													class="kv-btn ghost"
													type="button"
													on:click={() => (editing = d.order_id)}
												>
													Cambiar el mail
												</button>
											{/if}
										</div>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</Card>
	{:else if !data.missingTable}
		<EmptyState
			emoji="📬"
			title="Todavía no salió ningún mail con archivos"
			text="Cuando se pague una orden con productos que tienen links en Archivos, aparece acá."
		/>
	{/if}
</div>

<style>
	.block {
		display: block;
	}
	.mail {
		overflow-wrap: anywhere;
	}
	.error {
		color: var(--color-bad, inherit);
		overflow-wrap: anywhere;
	}
	.acciones {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-3xs);
	}
	.cambiar {
		display: flex;
		flex-direction: column;
		gap: var(--space-3xs);
	}
</style>
