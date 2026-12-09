<script>
	/**
	 * Formulario del panel para un perfil guardado en la base (persona, proyecto o lugar). Guarda al
	 * toque (sin PRs). Si alguien guardó mientras se editaba, el servidor no guarda nada y devuelve
	 * `conflict`: acá se muestra qué cambió, con lo escrito intacto en el formulario y la versión
	 * nueva, para guardar encima a propósito.
	 *
	 * Props: `values` (ProfileFormValues de src/lib/server/amigues/editor.js), `errors` (por campo),
	 * `conflict` ({ version, changes: [{ field, label, theirs }] }), `action` (form action),
	 * `submitLabel`, `kinds` (tipos que se pueden elegir), `image` (la imagen del perfil para el
	 * selector de la biblioteca, docs/imagenes.md: `{ current, legacyUrl, target }`; sin pasar, un
	 * perfil nuevo, que elige su imagen después de crearse), `draftKey` (el borrador local de
	 * UnsavedChanges; vacío, sin borrador) y `saved` (se acaba de guardar bien).
	 *
	 * Cambios sin guardar: UnsavedChanges guarda un borrador en este navegador mientras se escribe
	 * y pregunta antes de salir. «Sin cambios» es lo que llegó del servidor la última vez que se
	 * guardó bien (o al abrir): si guardar falla, lo escrito sigue contando como cambio.
	 */
	import { enhance } from '$app/forms';
	import { KIND_LABELS, VISIBILITY_OPTIONS } from '$lib/utils/perfiles.js';
	import { VENUE_PRIVACY_LABELS, VENUE_PRIVACY_UNSET_LABEL } from '$lib/utils/venues.js';
	import VenueCoordinates from '$lib/components/amigues/VenueCoordinates.svelte';
	import VenueGeocoder from '$lib/components/amigues/VenueGeocoder.svelte';
	import ImagePicker from '$lib/components/admin/ImagePicker.svelte';
	import UnsavedChanges from '$lib/components/admin/panel/UnsavedChanges.svelte';
	import { clearDraft } from '$lib/admin/draft.js';

	/** @type {import('$lib/server/amigues/editor.js').ProfileFormValues} */
	export let values;
	/** @type {Record<string, string>} */
	export let errors = {};
	/** @type {{ version: number, changes: { field: string, label: string, theirs: string }[] } | null} */
	export let conflict = null;
	export let action = '?/guardar';
	export let submitLabel = 'Guardar';
	/** @type {Record<string, string>} */
	export let kinds = KIND_LABELS;
	/** @type {{ current: import('$lib/server/media/library.js').PublicImage | null, legacyUrl: string | null, target: string } | null} */
	export let image = null;

	/** La imagen elegida en el selector (va en el campo oculto `imageId`). */
	let avatar = image?.current ?? null;

	let busy = false;
	$: kind = values.kind;
	$: version = conflict ? conflict.version : values.version;

	export let draftKey = '';
	export let saved = false;
	/** Trayectoria (prototipo, interruptor `perfil_cv`): apagado, sus campos van ocultos. */
	export let cv = false;

	/** @param {string} key */
	const err = (key) => errors?.[key];

	/** @returns {Storage | null} */
	function storage() {
		try {
			return typeof localStorage === 'undefined' ? null : localStorage;
		} catch {
			return null;
		}
	}

	/** @type {typeof values | null} */
	let lastValues = null;
	let pristine = '';
	// El padre arma `values` de nuevo con cada respuesta del servidor; las ediciones lo mutan.
	$: if (values !== lastValues) {
		if (!lastValues || saved) pristine = JSON.stringify(values);
		lastValues = values;
	}
	$: dirty = JSON.stringify(values) !== pristine;
	/** @param {any} d */
	function restore(d) {
		if (d && typeof d === 'object') values = { ...values, ...d, version: values.version };
	}
</script>

{#if conflict}
	<div class="kv-flash warn conflict" role="alert">
		<p>
			Alguien más guardó cambios mientras editabas, así que no guardamos los tuyos. Tus cambios
			siguen abajo. Si querés quedarte con tu versión, revisá esto y volvé a guardar.
		</p>
		{#if conflict.changes.length}
			<ul>
				{#each conflict.changes as c (c.field)}
					<li><strong>{c.label}</strong>: ahora dice <q>{c.theirs || '(vacío)'}</q></li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}

<UnsavedChanges
	{draftKey}
	base={String(values.version ?? '')}
	{dirty}
	snapshot={values}
	{restore}
	{saved}
	saving={busy}
/>

<form
	method="POST"
	{action}
	class="kv-form"
	use:enhance={() => {
		busy = true;
		return async ({ result, update }) => {
			// Crear lleva al editor del perfil nuevo: el borrador de «Perfil nuevo» ya no hace falta.
			if (result.type === 'redirect') clearDraft(storage(), draftKey);
			await update({ reset: false });
			busy = false;
		};
	}}
>
	<input type="hidden" name="version" value={version} />

	<div class="kv-grid-2">
		<label class="kv-field">
			<span>Nombre</span>
			<input
				name="title"
				required
				maxlength="200"
				bind:value={values.title}
				aria-invalid={Boolean(err('title'))}
			/>
			{#if err('title')}<small class="kv-error">{err('title')}</small>{/if}
		</label>
		<label class="kv-field">
			<span>Tipo</span>
			<select name="kind" bind:value={values.kind} aria-invalid={Boolean(err('kind'))}>
				{#each Object.entries(kinds) as [value, label] (value)}
					<option {value}>{label}</option>
				{/each}
			</select>
			{#if err('kind')}<small class="kv-error">{err('kind')}</small>{/if}
		</label>
	</div>

	{#if image}
		<ImagePicker
			bind:value={avatar}
			legacyUrl={image.legacyUrl}
			target={image.target}
			contextLabel="De este perfil"
			legend="Imagen del perfil"
			idPrefix="perfil-imagen"
			sectionId="sec-perfil-imagen"
			canDelete
		/>
	{/if}

	<fieldset class="kv-field choices">
		<span>Quién lo puede ver</span>
		{#each VISIBILITY_OPTIONS as o (o.value)}
			<label class="kv-choice">
				<input type="radio" name="visibility" value={o.value} bind:group={values.visibility} />
				<span><strong>{o.label}</strong> <small>{o.hint}</small></span>
			</label>
		{/each}
	</fieldset>

	<label class="kv-field">
		<span>Presentación (resumen)</span>
		<textarea name="bio" rows="3" maxlength="1000" bind:value={values.text.bio}></textarea>
		{#if err('bio')}<small class="kv-error">{err('bio')}</small>{/if}
	</label>

	<div class="kv-grid-2">
		<label class="kv-field">
			<span>Pronombres</span>
			<input
				name="pronouns"
				maxlength="40"
				bind:value={values.text.pronouns}
				placeholder="Ej.: elle/ella"
			/>
			{#if err('pronouns')}<small class="kv-error">{err('pronouns')}</small>{/if}
		</label>
		<label class="kv-field">
			<span>Link de pronombres</span>
			<input
				name="pronouns_url"
				bind:value={values.text.pronouns_url}
				placeholder="Ej.: https://pronombr.es/elle"
			/>
			{#if err('pronouns_url')}<small class="kv-error">{err('pronouns_url')}</small>{/if}
		</label>
	</div>

	<div class="kv-grid-2">
		<label class="kv-field">
			<span>Links (uno por línea; el primero es el botón)</span>
			<textarea name="links" rows="3" bind:value={values.lists.links}></textarea>
			{#if err('links')}<small class="kv-error">{err('links')}</small>{/if}
		</label>
		<label class="kv-field">
			<span>Texto del botón</span>
			<input
				name="link_text"
				maxlength="80"
				bind:value={values.text.link_text}
				placeholder="Ej.: Ir a su página"
			/>
		</label>
	</div>

	<div class="kv-grid-2">
		<label class="kv-field">
			<span>Etiquetas (una por línea o separadas por comas)</span>
			<textarea name="tags" rows="3" bind:value={values.lists.tags}></textarea>
			{#if err('tags')}<small class="kv-error">{err('tags')}</small>{/if}
		</label>
		<label class="kv-field">
			<span>Autores (una por línea)</span>
			<textarea name="authors" rows="3" bind:value={values.lists.authors}></textarea>
		</label>
	</div>

	<label class="kv-field">
		<span>Texto de la página</span>
		<textarea name="body" rows="12" class="mono" bind:value={values.text.body}></textarea>
		<small
			>Markdown, como en las fichas: **negrita**, [links](https://…), @menciones y [[wiki]]. HTML
			permitido: una lista corta (sin estilos ni scripts).</small
		>
		{#if err('body')}<small class="kv-error">{err('body')}</small>{/if}
	</label>

	{#if kind === 'proyecto'}
		<label class="kv-check">
			<input type="checkbox" name="show_members" bind:checked={values.show_members} />
			Mostrar integrantes (solo quienes aceptaron y se pueden ver)
		</label>
	{/if}

	{#if kind === 'lugar'}
		<fieldset class="venue">
			<legend>Lugar</legend>
			<div class="kv-grid-2">
				<label class="kv-field">
					<span>Dirección</span>
					<input name="address" maxlength="300" bind:value={values.text.address} />
					{#if err('address')}<small class="kv-error">{err('address')}</small>{/if}
				</label>
				<label class="kv-field">
					<span>Barrio</span>
					<input name="area" maxlength="100" bind:value={values.text.area} />
				</label>
				<label class="kv-field">
					<span>Ciudad</span>
					<input name="city" maxlength="100" bind:value={values.text.city} />
				</label>
				<label class="kv-field">
					<span>Qué se muestra de la dirección (por defecto)</span>
					<select name="venue_privacy" bind:value={values.venue_privacy}>
						<option value="">{VENUE_PRIVACY_UNSET_LABEL}</option>
						{#each Object.entries(VENUE_PRIVACY_LABELS) as [value, label] (value)}
							<option {value}>{label}</option>
						{/each}
					</select>
					<small
						>Si no elegís, se muestra la dirección completa. Cada evento la puede cambiar. Quien
						compra entrada recibe siempre la dirección.</small
					>
				</label>
			</div>
			<VenueGeocoder
				endpoint="/admin/geocodificar"
				address={values.text.address}
				area={values.text.area}
				city={values.text.city}
				bind:lat={values.lat}
				bind:lng={values.lng}
			/>
			<VenueCoordinates
				bind:lat={values.lat}
				bind:lng={values.lng}
				{errors}
				geocoder
				gridClass="kv-grid-2"
				fieldClass="kv-field"
				errorClass="kv-error"
				noteClass="kv-note"
			/>
			<label class="kv-field">
				<span>Cómo llegar</span>
				<textarea name="how_to_get_there" rows="3" bind:value={values.text.how_to_get_there}
				></textarea>
			</label>
			<label class="kv-field">
				<span>Accesibilidad</span>
				<textarea name="accessibility" rows="3" bind:value={values.text.accessibility}></textarea>
			</label>
		</fieldset>
	{/if}

	<details class="contact">
		<summary>Contacto y otros datos de la ficha</summary>
		<p class="kv-note">
			Se muestran en el sitio: el mail y el teléfono (en la página del perfil, en «Guardar en tus
			contactos» y en los datos para buscadores) y la ocupación (en la lista de Amigues). No se
			muestran: el cumpleaños y la identidad de género.
		</p>
		<div class="kv-grid-2">
			<label class="kv-field"
				><span>Mail</span><input name="email" bind:value={values.text.email} /></label
			>
			<label class="kv-field"
				><span>Teléfono</span><input name="tel" bind:value={values.text.tel} /></label
			>
			<label class="kv-field"
				><span>Cumpleaños</span><input name="bday" bind:value={values.text.bday} /></label
			>
			<label class="kv-field"
				><span>Identidad de género</span><input
					name="gender_identity"
					bind:value={values.text.gender_identity}
				/></label
			>
			<label class="kv-field"
				><span>Ocupación</span><input name="job_title" bind:value={values.text.job_title} /></label
			>
		</div>
	</details>

	{#if cv}
		<details class="contact" open>
			<summary>Trayectoria (prototipo)</summary>
			<p class="kv-note">
				Se muestra en la página del perfil, en «Trayectoria». Una cosa por línea (salvo la
				afiliación).
			</p>
			<label class="kv-field"
				><span>Afiliación</span><input
					name="affiliation"
					bind:value={values.text.affiliation}
				/></label
			>
			<label class="kv-field"
				><span>Formación</span><textarea
					name="education"
					rows="3"
					bind:value={values.text.education}></textarea></label
			>
			<label class="kv-field"
				><span>Experiencia</span><textarea
					name="experience"
					rows="3"
					bind:value={values.text.experience}></textarea></label
			>
			<label class="kv-field"
				><span>Habilidades</span><textarea name="skills" rows="3" bind:value={values.text.skills}
				></textarea></label
			>
		</details>
	{:else}
		<!-- Apagado: lo ya cargado viaja igual, así guardar no lo borra. -->
		{#each ['affiliation', 'education', 'experience', 'skills'] as key (key)}
			<input type="hidden" name={key} value={values.text[key] ?? ''} />
		{/each}
	{/if}

	<label class="kv-check">
		<input type="checkbox" name="unlisted" bind:checked={values.unlisted} />
		No listar en /amigues (se puede abrir con el link)
	</label>

	{#if kind === 'persona'}
		<label class="kv-check">
			<input type="checkbox" name="noindex" bind:checked={values.noindex} />
			No aparecer en buscadores (sigue en /amigues y se abre con el link)
		</label>
		<p class="kv-note">
			Lo eligen quienes gestionan el perfil desde Mi rincón (apagado por defecto). Prendido: la
			página lleva <code>noindex</code>, sale del sitemap y de IndexNow, va sin datos estructurados
			y la vista previa al compartir no lleva la foto ni la presentación. No borra lo que Google u
			otros sitios ya guardaron: Google tarda en sacarlo.
		</p>
	{/if}

	{#if err('form')}<p class="kv-flash bad">{err('form')}</p>{/if}

	<div class="kv-row">
		<button class="kv-btn" type="submit" disabled={busy}>{busy ? 'Guardando…' : submitLabel}</button
		>
		<slot name="actions" />
	</div>
</form>

<style>
	.conflict ul {
		margin: 0.4rem 0 0;
		padding-left: var(--space-s);
		font-weight: 400;
	}
	.conflict p {
		margin: 0;
	}
	fieldset {
		border: 0;
		padding: 0;
		margin: 0;
	}
	.kv-field.choices {
		gap: var(--space-2xs);
	}
	.venue {
		border: 1px solid var(--field);
		border-radius: var(--radius-m);
		padding: var(--space-xs);
		display: grid;
		gap: var(--space-xs);
	}
	.venue legend {
		font-weight: 700;
		padding: 0 0.4rem;
	}
	.mono {
		font-family: ui-monospace, monospace;
		font-size: var(--text-sm);
	}
	.contact summary {
		cursor: pointer;
		font-weight: 700;
	}
	.contact[open] {
		display: grid;
		gap: var(--space-xs);
	}
</style>
