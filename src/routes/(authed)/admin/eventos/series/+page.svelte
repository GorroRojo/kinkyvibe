<script>
	/**
	 * Eventos → Series: cada serie (etiqueta hija de «evento recurrente») con su imagen, la próxima
	 * edición, cuántas personas pidieron aviso (solo el número) y sus ediciones. CSV con todas las
	 * ediciones. «Crear serie»: una etiqueta nueva hija de «evento recurrente»; «Editar»: el nombre
	 * de la etiqueta (renombrar, con la misma elección que en Etiquetas; se confirma después de ver
	 * cuántas publicaciones cambian), nombre visible, ícono, imagen y descripción. Se guarda como en
	 * Etiquetas (en la base).
	 */
	import '$lib/admin/panel-forms.scss';
	import { enhance } from '$app/forms';
	import { afterNavigate } from '$app/navigation';
	import { tick } from 'svelte';
	import PublishStatus from '$lib/components/admin/PublishStatus.svelte';
	import { Pencil, Plus, Repeat, Tags } from '@lucide/svelte';
	import SeriesFields from '$lib/components/admin/series/SeriesFields.svelte';
	import ImagePicker from '$lib/components/admin/ImagePicker.svelte';
	import PageHeader from '$lib/components/admin/panel/PageHeader.svelte';
	import Card from '$lib/components/admin/panel/Card.svelte';
	import Badge from '$lib/components/admin/panel/Badge.svelte';
	import CsvButton from '$lib/components/admin/panel/CsvButton.svelte';
	import EmptyState from '$lib/components/admin/panel/EmptyState.svelte';
	import { eventPanelLink } from '$lib/admin/nav.js';
	import { typeIcon } from '$lib/admin/typeIcons.js';
	import { editionDateLabel } from '$lib/utils/series.js';
	import { filterSeries } from '$lib/utils/seriesAdmin.js';
	import { seriesAnchor } from '$lib/admin/links.js';

	export let data;
	/** @type {any} */
	export let form;
	const icon = { size: 18, 'aria-hidden': true };
	// El selector de imágenes (docs/imagenes.md): la imagen elegida va como edge `imagen` de la
	// etiqueta de la serie; al elegir o sacar una, la vieja (`image`) se vacía.
	/** @type {any} */
	let newImage = null;
	/** @type {any} */
	let editImage = null;
	let editImageTouched = false;
	/** @param {any} s */
	function startEdit(s) {
		editImage = s.libraryImage;
		editImageTouched = false;
	}

	let creating = false;
	// «+ Crear ▾ › Serie de eventos» lleva a /admin/eventos/series?crear: abre el formulario.
	afterNavigate(async ({ to }) => {
		if (!data.canCreate || !to?.url.searchParams.has('crear')) return;
		prefill = {};
		creating = true;
		await tick();
		document.getElementById('crear-serie')?.scrollIntoView({ block: 'start' });
	});
	/**
	 * Lo que se precarga en «Crear serie». Vacío = el formulario en blanco (se renueva cada vez que
	 * se abre).
	 * @type {Record<string, string>}
	 */
	let prefill = {};
	/** Las series que pueden ser madre (las de arriba: dos niveles alcanzan). */
	$: parents = data.series
		.filter((/** @type {any} */ s) => !s.parent)
		.map((/** @type {any} */ s) => ({ id: s.id, name: s.name, icon: s.icon }));
	let busy = false;
	/** El filtro de la lista (en el navegador): nombre de la etiqueta o nombre visible. */
	let query = '';
	$: shown = filterSeries(data.series, query);
	/** La serie que se está editando (su id), o ''. */
	let editing = '';
	$: if (form?.error && !form?.editing) creating = true;
	$: if (form?.editing) editing = form.editing;
	$: if (form?.edited) editing = '';
	/** Renombrar: lo que hay que confirmar (cuántas publicaciones cambian) en esa serie, o null. */
	$: confirmFor = (/** @type {string} */ id) =>
		form?.editing === id && form?.confirmRename ? form.confirmRename : null;
	/** Lo que se acaba de guardar (crear o editar), para el aviso. */
	$: done = form?.created
		? { ...form.created, verb: 'creó' }
		: form?.edited
			? { ...form.edited, verb: 'guardó' }
			: null;
	/** @type {import('@sveltejs/kit').SubmitFunction} */
	const submit = () => {
		busy = true;
		return async ({ update }) => {
			await update({ reset: false });
			busy = false;
		};
	};
</script>

<PageHeader
	title="Series"
	subtitle="Eventos que se repiten: cada serie es una etiqueta hija de «evento recurrente»."
>
	<svelte:fragment slot="actions">
		<CsvButton href="/admin/eventos/series/ediciones.csv" label="CSV de ediciones" />
		<a class="kv-btn ghost" href="/admin/etiquetas"><Tags {...icon} /> Etiquetas</a>
		{#if data.canCreate}
			<button
				type="button"
				class="kv-btn"
				aria-expanded={creating}
				aria-controls="crear-serie"
				on:click={() => {
					prefill = {};
					creating = !creating;
				}}><Plus {...icon} /> Crear serie</button
			>
		{/if}
	</svelte:fragment>
</PageHeader>

{#if done}
	<p class="kv-flash" role="status">
		Listo: se {done.verb} la serie «{done.name}»{#if done.renamedFrom}
			(antes «{done.renamedFrom}»){/if}.
		{#if done.db}
			Ya está en la base: en menos de un minuto se ve en el sitio.
			{#if done.posts}
				También se cambi{done.posts === 1 ? 'ó' : 'aron'}
				{done.posts} publicaci{done.posts === 1 ? 'ón' : 'ones'} (en la base).
			{/if}
		{:else}
			Se ve cuando termine de publicarse el sitio.
			{#if done.publish}<PublishStatus pr={done.publish} />{:else if done.commit}<a
					href={done.commit}
					target="_blank"
					rel="noreferrer">Ver el commit</a
				>{/if}
		{/if}
		{#if done.verb === 'creó'}Ponele la etiqueta a sus eventos.{/if}
	</p>
{/if}
{#if form?.warning}<p class="kv-flash bad" role="alert">{form.warning}</p>{/if}

{#if data.canCreate && creating}
	<Card>
		<form id="crear-serie" class="kv-form" method="POST" action="?/crear" use:enhance={submit}>
			<h2 class="form-title">Crear serie</h2>
			<p class="muted small">
				Una serie es una etiqueta hija de «evento recurrente» (o de otra serie): después, ponésela a
				cada edición.
			</p>
			{#key prefill}
				<SeriesFields
					mode="create"
					id="crear"
					values={form?.editing ? {} : (form?.values ?? prefill)}
					assets={data.assets}
					{parents}
					library
				/>
			{/key}
			<ImagePicker
				bind:value={newImage}
				idPrefix="crear-imagen"
				sectionId="sec-crear-imagen"
				legend="Imagen (opcional)"
				canDelete
			/>
			{#if form?.error && !form?.editing}<p class="kv-flash bad" role="alert">{form.error}</p>{/if}
			<div class="kv-row">
				<button class="kv-btn" type="submit" disabled={busy}
					>{busy ? 'Creando…' : 'Crear serie'}</button
				>
				<button type="button" class="kv-btn ghost" on:click={() => (creating = false)}
					>Cancelar</button
				>
			</div>
		</form>
	</Card>
{/if}

{#if data.series.length === 0}
	<Card>
		<EmptyState
			icon={Repeat}
			title="Todavía no hay series"
			text="Creá una etiqueta hija de «evento recurrente» en Etiquetas y ponésela a los eventos."
		/>
	</Card>
{:else}
	<div class="filters">
		<label class="kv-field grow">
			<span>Buscar</span>
			<input
				type="search"
				bind:value={query}
				placeholder="Nombre de la serie"
				autocomplete="off"
				on:keydown={(e) => e.key === 'Enter' && e.preventDefault()}
			/>
		</label>
	</div>
	{#if shown.length === 0}
		<p class="muted small">Ninguna serie coincide con «{query.trim()}».</p>
	{/if}
	<div class="list">
		{#each shown as s (s.id)}
			<!-- Adonde lleva la paleta del panel a esta serie (seriesHref); marca la tarjeta que sigue. -->
			<span class="anchor" id={seriesAnchor(s.id)}></span>
			<Card>
				<div class="head">
					{#if s.image}<img
							src={s.image}
							alt=""
							width="96"
							height="96"
							title={s.imageFromEdition ? 'Sin imagen propia: la de su última edición' : undefined}
						/>{:else}<div class="type-icon" aria-hidden="true">
							<svelte:component this={typeIcon('serie')} size={40} strokeWidth={1.75} />
						</div>{/if}
					<div class="info">
						<h2>
							{s.icon}
							<a href={s.href} target="_blank" rel="noopener">{s.name}</a>
						</h2>
						{#if s.parent}
							<p class="small"><Badge tone="info">Dentro de «{s.parent}»</Badge></p>
						{/if}
						<p class="muted small">
							{s.total}
							{s.total === 1 ? 'edición' : 'ediciones'} · {s.upcoming}
							{s.upcoming === 1 ? 'próxima' : 'próximas'}
						</p>
						<p class="small">
							{#if s.next}
								Próxima: <a href={eventPanelLink(s.next.slug)}>#{s.next.number} {s.next.title}</a>
								· {editionDateLabel(s.next.start)}
							{:else if s.last}
								Sin próxima anunciada. Última: #{s.last.number} · {editionDateLabel(s.last.start)}
							{/if}
						</p>
						<p class="small">
							<Badge tone={s.subscribers.confirmed ? 'info' : 'neutral'}
								>{s.subscribers.confirmed} con aviso</Badge
							>
							{#if s.subscribers.pending}<Badge tone="neutral"
									>{s.subscribers.pending} sin confirmar</Badge
								>{/if}
						</p>
					</div>
					<div class="kv-row">
						{#if data.canCreate}
							<button
								type="button"
								class="kv-btn ghost small"
								aria-expanded={editing === s.id}
								on:click={() => {
									editing = editing === s.id ? '' : s.id;
									startEdit(s);
								}}><Pencil size={16} aria-hidden="true" /> Editar</button
							>
						{/if}
						<CsvButton
							href="/admin/eventos/series/ediciones.csv?serie={encodeURIComponent(s.id)}"
							label="CSV"
						/>
					</div>
				</div>
				{#if s.description && editing !== s.id}<p class="small description">{s.description}</p>{/if}
				{#if data.canCreate && editing === s.id}
					<form class="kv-form edit" method="POST" action="?/editar" use:enhance={submit}>
						<input type="hidden" name="id" value={s.id} />
						{#key form}
							<SeriesFields
								mode="edit"
								id="editar-{s.edit.id}"
								values={form?.editing === s.id && form?.values
									? { ...s.edit, ...form.values }
									: s.edit}
								dbMode={data.dbMode}
								assets={data.assets}
								library
								clearLegacy={editImageTouched}
							/>
						{/key}
						<ImagePicker
							bind:value={editImage}
							legacyUrl={s.libraryImage || s.imageFromEdition ? null : s.image}
							target="etiqueta:{s.id}"
							contextLabel="De esta serie"
							idPrefix="editar-imagen-{s.edit.id}"
							sectionId="sec-editar-imagen-{s.edit.id}"
							legend="Imagen (opcional)"
							canDelete
							on:change={() => (editImageTouched = true)}
						/>
						{#if form?.editing === s.id && form?.error}<p class="kv-flash bad" role="alert">
								{form.error}
							</p>{/if}
						{#if confirmFor(s.id)}
							{@const confirm = confirmFor(s.id)}
							<div class="kv-flash" role="status">
								<p>
									Vas a renombrar «{confirm.from}» a «{confirm.to}».
									{#if confirm.db && confirm.keepAlias === '1'}
										No cambia ninguna publicación: «{confirm.from}» queda como alias.
									{:else if confirm.posts}
										Cambia{confirm.posts === 1 ? '' : 'n'}
										<strong>{confirm.posts} publicaci{confirm.posts === 1 ? 'ón' : 'ones'}</strong>
										(eventos y material, en la base){#if confirm.db}, y «{confirm.from}» deja de
											existir{/if}.
									{:else}
										Ninguna publicación usa «{confirm.from}»: no hace falta cambiar ninguna.
									{/if}
								</p>
								<p>Si está bien, confirmá. Si cambiás algo, se vuelve a contar.</p>
							</div>
							<input type="hidden" name="confirmTo" value={confirm.to} />
							<input type="hidden" name="confirmAlias" value={confirm.keepAlias} />
						{/if}
						<div class="kv-row">
							<button class="kv-btn" type="submit" disabled={busy}
								>{busy
									? 'Guardando…'
									: confirmFor(s.id)
										? 'Confirmar y guardar'
										: 'Guardar'}</button
							>
							<button type="button" class="kv-btn ghost" on:click={() => (editing = '')}
								>Cancelar</button
							>
						</div>
					</form>
				{/if}
				{#if s.editions.length}
					<details>
						<summary>Ver las {s.editions.length} ediciones</summary>
						<div class="kv-table-wrap">
							<table class="kv-table">
								<thead>
									<tr>
										<th>#</th>
										<th>Edición</th>
										<th>Fecha</th>
										<th class="hide-sm">Estado</th>
									</tr>
								</thead>
								<tbody>
									{#each s.editions as e (e.slug)}
										<tr>
											<td class="small">{e.number}</td>
											<td><a href={eventPanelLink(e.slug)}>{e.title}</a></td>
											<td class="small nowrap">{editionDateLabel(e.start)}</td>
											<td class="hide-sm small">
												{#if e.upcoming}<Badge tone="ok">próxima</Badge>{/if}
												{#if e.status === 'cancelado'}<Badge tone="bad">cancelada</Badge>{/if}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</details>
				{/if}
			</Card>
		{/each}
	</div>
	<p class="kv-note">
		Los mails de quienes pidieron aviso no se muestran en ningún lado: solo cuántas personas son.
	</p>
{/if}

<style>
	.description {
		margin: 0.5rem 0 0;
		white-space: pre-line;
	}
	.edit {
		margin-top: 0.75rem;
	}
	/* Sin `gap`: el espacio entre tarjetas lo pone el ancla de cada una (abajo). */
	.list {
		display: grid;
	}
	.filters {
		display: flex;
		margin-bottom: var(--space-xs);
	}
	.grow {
		flex: 1 1 16rem;
		max-width: 28rem;
	}
	/* Al llegar desde el buscador del panel (#serie-…): la tarjeta de abajo queda marcada. */
	.anchor {
		display: block;
		height: 0;
		scroll-margin-top: var(--space-l, 1.5rem);
	}
	.anchor:not(:first-child) {
		margin-top: var(--space-xs);
	}
	.anchor:target + :global(.card) {
		outline: 2px solid var(--accent, var(--1));
		outline-offset: 2px;
	}
	.head {
		display: flex;
		gap: var(--space-xs);
		align-items: flex-start;
		flex-wrap: wrap;
	}
	.head img,
	.type-icon {
		width: 96px;
		height: 96px;
		object-fit: cover;
		border-radius: var(--radius-m);
		flex: none;
	}
	/* Sin imagen, el ícono grande del tipo (como el encabezado de un perfil o un material:
	   ui/PageHeader.svelte), rosa sobre la superficie con un borde suave. */
	.type-icon {
		display: grid;
		place-items: center;
		box-sizing: border-box;
		background: var(--surface, #fff);
		color: var(--accent, var(--1));
		border: 1px solid var(--line);
	}
	.info {
		flex: 1 1 14rem;
		min-width: 0;
		display: grid;
		gap: var(--space-3xs);
	}
	h2 {
		margin: 0;
		font-size: var(--text-base);
	}
	.form-title {
		margin-bottom: 0.3rem;
	}
	p {
		margin: 0;
	}
	.small {
		font-size: var(--text-sm);
	}
	.muted {
		color: var(--muted);
	}
	.nowrap {
		white-space: nowrap;
	}
	details {
		margin-top: 0.8rem;
	}
	summary {
		cursor: pointer;
		font-weight: 700;
		min-height: 2.5rem;
		display: flex;
		align-items: center;
	}
	@media (max-width: 640px) {
		.hide-sm {
			display: none;
		}
	}
</style>
