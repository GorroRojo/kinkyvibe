<script>
	import '$lib/admin/panel-forms.scss';
	import { enhance } from '$app/forms';
	import { askConfirm } from '$lib/admin/confirm.js';
	import { fmtDateTime } from '$lib/admin/format.js';
	import { Badge, Card, PageHeader } from '$lib/components/ui';
	import CsvButton from '$lib/components/admin/panel/CsvButton.svelte';
	import SignupQuestionsEditor from '$lib/components/admin/forms/SignupQuestionsEditor.svelte';
	import { FIELD_CSV_COLUMNS, MAX_GENERAL_FIELDS } from '$lib/utils/signupFields.js';
	import { ROLE_MAX } from '$lib/utils/personas.js';

	/** @type {import('./$types').PageData} */
	export let data;
	/** @type {import('./$types').ActionData} */
	export let form;

	/** @type {import('$lib/admin/csv.js').CsvColumn<(typeof data.roles)[number]>[]} */
	const roleColumns = [
		{ key: 'name', label: 'rol' },
		{ label: 'tipo', value: (r) => (r.fixed ? 'fijo' : 'agregado') },
		{ label: 'agregado', value: (r) => (r.createdAt ? new Date(r.createdAt) : '') },
		{ key: 'createdBy', label: 'por' }
	];
</script>

<PageHeader
	title="Roles y preguntas"
	subtitle="Roles de las personas en eventos y preguntas extra al comprar o inscribirse."
/>

<div class="kv-stack settings">
	<Card title="Roles">
		<svelte:fragment slot="actions">
			<CsvButton rows={data.roles} columns={roleColumns} filename="roles.csv" />
		</svelte:fragment>
		<p class="kv-note">
			Los eventos y el material listan personas con un rol («Organiza: …»). Los fijos vienen con el
			sitio; acá podés sumar otros. Sacar un rol no lo borra de las publicaciones que ya lo usan, y
			lo podés recuperar desde Actividad.
		</p>
		{#if form?.role}
			<p class="kv-flash" class:bad={!form.role.ok} role="status">{form.role.message}</p>
		{/if}
		<ul class="roles">
			{#each data.roles as r (r.name)}
				<li>
					<span class="name">{r.name}</span>
					{#if r.fixed}
						<Badge tone="neutral">fijo</Badge>
					{:else}
						<small class="kv-note">{r.createdBy} · {fmtDateTime(r.createdAt ?? 0)}</small>
						<form
							method="POST"
							action="?/removeRole"
							use:enhance={async ({ cancel }) => {
								const ok = await askConfirm({
									title: `¿Sacar el rol «${r.name}»?`,
									text: 'Las publicaciones que ya lo usan lo siguen mostrando. Si te equivocás, lo recuperás desde Ajustes › Actividad.',
									confirmLabel: 'Sacar',
									tone: 'danger'
								});
								if (!ok) cancel();
							}}
						>
							<input type="hidden" name="name" value={r.name} />
							<button class="kv-btn ghost small" type="submit"
								>Sacar<span class="visually-hidden"> el rol {r.name}</span></button
							>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
		<form id="nuevo-rol" class="kv-row add-role" method="POST" action="?/addRole" use:enhance>
			<label class="kv-field">
				<span>Rol nuevo</span>
				<input
					name="name"
					maxlength={ROLE_MAX}
					required
					placeholder="Ej.: Cuida la puerta"
					value={form?.role && !form.role.ok && 'name' in form.role ? form.role.name : ''}
				/>
			</label>
			<button class="kv-btn" type="submit">Agregar rol</button>
		</form>
	</Card>

	<Card title="Preguntas generales">
		<svelte:fragment slot="actions">
			{#if data.fields.length}
				<CsvButton
					rows={data.fields}
					columns={FIELD_CSV_COLUMNS}
					filename="preguntas-generales.csv"
				/>
			{/if}
		</svelte:fragment>
		<p class="kv-note">
			Se definen una vez y cada evento elige cuáles usa (pestaña Preguntas de su ficha). Las
			respuestas son datos de quien compra: se ven solo en Órdenes y en su CSV.
		</p>
		<p class="kv-note">
			Las que tienen «Usar en los eventos nuevos» se eligen solas, para todas las entradas, en cada
			evento que se crea (también al duplicar uno). Después, cada evento las puede sacar.
		</p>
		<SignupQuestionsEditor
			fields={data.fields}
			{form}
			idPrefix="general"
			general
			max={MAX_GENERAL_FIELDS}
		/>
	</Card>
</div>

<style>
	.settings {
		max-width: 80rem;
	}
	.roles {
		list-style: none;
		margin: 0.6rem 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}
	.roles li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2xs);
		padding: 0.45rem 0;
		border-top: 1px solid var(--line);
	}
	.name {
		font-weight: 700;
		margin-right: auto;
	}
	.add-role {
		align-items: flex-end;
	}
	.add-role .kv-field {
		flex: 1 1 14rem;
	}
	h3 {
		margin: 1.2rem 0 0.5rem;
		font-size: var(--text-sm);
	}
</style>
