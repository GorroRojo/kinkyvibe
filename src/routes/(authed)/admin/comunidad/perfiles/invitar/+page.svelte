<script>
	import { enhance } from '$app/forms';
	/**
	 * «Invitar en tanda»: la lista para revisar (cada perfil con su mail, todos marcados salvo los de
	 * mail no válido), desmarcar los que no van y «Mandar». Ver +page.server.js.
	 */
	import '$lib/admin/panel-forms.scss';
	import { MailPlus } from '@lucide/svelte';
	import { KIND_LABELS } from '$lib/utils/perfiles.js';
	import PageHeader from '$lib/components/admin/panel/PageHeader.svelte';
	import Card from '$lib/components/admin/panel/Card.svelte';
	import Badge from '$lib/components/admin/panel/Badge.svelte';
	import EmptyState from '$lib/components/admin/panel/EmptyState.svelte';

	/** @type {any} */
	export let data;
	/** @type {any} */
	export let form;

	/** Los marcados (ids). Con cada lista nueva, vuelven a estar todos los que se pueden mandar. */
	/** @type {number[]} */
	let selected = [];
	$: selected = data.candidates
		.filter((/** @type {any} */ c) => c.valid)
		.map((/** @type {any} */ c) => c.id);
</script>

<PageHeader
	title="Invitar en tanda"
	subtitle="Los perfiles de Amigues que tienen mail y que nadie maneja. A cada uno le llega la invitación a manejar su perfil; vence en 30 días."
	back={{ href: '/admin/comunidad/perfiles', label: 'Perfiles' }}
/>

{#if form?.batch}
	<p class="kv-flash" class:bad={!form.batch.ok} role="status">{form.batch.message}</p>
{/if}

<Card>
	{#if data.candidates.length === 0}
		<EmptyState icon={MailPlus} title="No hay perfiles para invitar" />
	{:else}
		<p class="kv-note">
			Revisá cada mail y desmarcá los que no van. No sale nada hasta que tocás «Mandar».
		</p>
		<form method="POST" action="?/mandar" use:enhance>
			<div class="kv-table-wrap">
				<table class="kv-table">
					<thead>
						<tr>
							<th><span class="visually-hidden">Mandar</span></th>
							<th>Perfil</th>
							<th>Mail</th>
						</tr>
					</thead>
					<tbody>
						{#each data.candidates as c (c.id)}
							<tr>
								<td>
									<input
										id="perfil-{c.id}"
										type="checkbox"
										name="perfil"
										value={c.id}
										bind:group={selected}
										disabled={!c.valid}
									/>
								</td>
								<td>
									<label for="perfil-{c.id}"><strong>{c.title}</strong></label>
									<small class="muted block">{KIND_LABELS[c.kind] ?? c.kind}</small>
								</td>
								<td class="mail">
									{c.email}
									{#if !c.valid}<Badge tone="bad">mail no válido</Badge>{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<button class="kv-btn send" type="submit" disabled={selected.length === 0}>
				Mandar ({selected.length})
			</button>
		</form>
	{/if}
</Card>

<style>
	.block {
		display: block;
	}
	.mail {
		overflow-wrap: anywhere;
	}
	.send {
		margin-top: 1rem;
	}
</style>
