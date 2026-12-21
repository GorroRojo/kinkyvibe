<script>
	import { tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { Trash2 } from '@lucide/svelte';
	import HelpToggle from '$lib/components/ui/HelpToggle.svelte';
	import { formatARS } from '$lib/utils/money.js';
	import { argDateList, argDateLong } from '$lib/utils/dates.js';
	import { lastSeenText, loginMethodText } from '$lib/utils/sessionInfo.js';
	import {
		READING_SPEEDS,
		READING_SPEED_MAX,
		READING_SPEED_MIN,
		WORDS_PER_MINUTE
	} from '$lib/utils/readingTime.js';

	export let data;
	export let form;

	/** @type {Record<string, string>} */
	const STATUS = {
		approved: 'Confirmada',
		awaiting_transfer: 'Esperando la transferencia',
		refunded: 'Reembolsada',
		donated: 'Donada al Fondo'
	};

	/** El estado de un pedido «¿Es tu perfil?». @type {Record<string, string>} */
	const CLAIM_STATUS = {
		pending: 'Pendiente',
		approved: 'Aprobado',
		rejected: 'No aprobado'
	};

	let confirmDelete = '';

	// «Mis datos»: el DNI entero solo llega con «Mostrar» (la respuesta de ?/mostrarDni).
	let hideDni = false;
	$: (form, (hideDni = false));
	$: shownDni = !hideDni && form?.action === 'datos' && form.dni ? String(form.dni) : '';
	$: savedEmpty = !data.saved.name && !data.saved.pronouns && !data.saved.hasDni;
	/** @type {Record<string, string>} */
	$: datosErrors = (form?.action === 'datos' && form.errors) || {};

	// «Velocidad de lectura»: la de la cuenta (null: la de siempre). Si no es una de las tres, «Otro».
	$: speed = data.readingSpeed ?? WORDS_PER_MINUTE;
	$: speedChoice = READING_SPEEDS.find((s) => s.wpm === speed)?.id ?? 'otro';

	/** Las respuestas de las actions quedan en `form` sin vaciar los otros campos. */
	/** @type {import('@sveltejs/kit').SubmitFunction} */
	const keep =
		() =>
		async ({ update }) =>
			update({ reset: false });

	/** @type {HTMLInputElement | undefined} */
	let pwCode;
	/** @type {HTMLInputElement | undefined} */
	let deleteCode;
	/**
	 * «Mandame un código»: al volver, el foco va al campo del código (si no, cae en el body y un
	 * lector de pantalla no se entera de que ahora hay que escribirlo).
	 * @type {import('@sveltejs/kit').SubmitFunction}
	 */
	const sendCode =
		() =>
		async ({ update }) => {
			await update({ reset: false });
			await tick();
			if (form?.codeSentFor === 'password') pwCode?.focus();
			else if (form?.codeSentFor === 'delete') deleteCode?.focus();
		};
</script>

<svelte:head>
	<title>Mi rincón · Kinky Vibe</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="rincon">
	<h1>Mi rincón</h1>

	<section class="surface-card" aria-labelledby="compras-title">
		<HelpToggle id="compras-ayuda" label="tus compras">
			<svelte:fragment slot="title"
				><h2 id="compras-title">Tus compras y entradas</h2></svelte:fragment
			>
			Acá aparecen las compras hechas con tu mail, también las de antes de tener cuenta. Las entradas
			gratis pedidas sin entrar a tu cuenta te las preguntamos antes.
		</HelpToggle>
		{#if form?.action === 'elegirOrden'}
			{#if form.error}
				<p class="error" role="alert">{form.error}</p>
			{:else if form.message}
				<p class="ok" role="status">{form.message}</p>
			{/if}
		{/if}
		{#if !data.ordersError && data.unconfirmed?.length}
			<!-- «No fui yo», parte 2: entradas gratis pedidas con este mail sin tu sesión. -->
			<div class="unconfirmed" role="group" aria-labelledby="son-tuyas-title">
				<h3 id="son-tuyas-title">¿Son tuyas?</h3>
				<p class="hint">
					Alguien pidió estas entradas gratis con tu mail sin entrar a tu cuenta. Si las pediste
					vos, las sumamos a tu lista; si no, no te las mostramos más.
				</p>
				<ul class="orders">
					{#each data.unconfirmed as o (o.id)}
						<li>
							<strong>{o.event}</strong>
							<span>
								{o.quantity === 1 ? '1 entrada gratis' : `${o.quantity} entradas gratis`}
								{#if o.eventStart}· {argDateList(o.eventStart)}{/if}
							</span>
							<span class="hint">Pedido {o.reference}, del {argDateLong(o.createdAt)}</span>
							<form method="POST" action="?/elegirOrden" class="choices" use:enhance={keep}>
								<input type="hidden" name="orden" value={o.id} />
								<button class="pill-btn" type="submit" name="mine" value="1">Sí, son mías</button>
								<button class="pill-btn ghost" type="submit" name="mine" value="0">No es mía</button
								>
							</form>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
		{#if data.ordersError}
			<p class="error" role="alert">No pudimos cargar tus compras. Probá de nuevo en un rato.</p>
		{:else if data.orders.length === 0}
			<p class="hint">Todavía no hay compras con este mail.</p>
		{:else}
			<ul class="orders">
				{#each data.orders as o (o.id)}
					<li>
						<a href="/entradas/{o.id}/estado">
							<strong>{o.event}</strong>
							{#if o.eventStart}<span class="hint">{argDateList(o.eventStart)}</span>{/if}
						</a>
						<span>
							{o.quantity === 1 ? '1 entrada' : `${o.quantity} entradas`} · {formatARS(o.total)} · {STATUS[
								o.status
							] ?? o.status}
						</span>
						<span class="hint">Compra {o.reference}, del {argDateLong(o.createdAt)}</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	{#if data.sigoOn}
		<!-- «Lo que sigo» y el calendario personal son una sola cosa: una tarjeta, una página. -->
		<section class="surface-card" aria-labelledby="sigo-title">
			<HelpToggle id="sigo-ayuda" label="lo que seguís">
				<svelte:fragment slot="title"
					><h2 id="sigo-title">Lo que seguís y tu calendario</h2></svelte:fragment
				>
				Etiquetas, series, perfiles y lugares que seguís y de qué te escribimos. Y tu calendario personal:
				lo que seguís, tus entradas y donde participás, en tu app de calendario.
			</HelpToggle>
			<a class="pill-btn ghost start" href="/mi-rincon/sigo">Ver lo que seguís</a>
		</section>
	{:else}
		<section class="surface-card" aria-labelledby="calendario-title">
			<h2 id="calendario-title">Tu calendario</h2>
			<p class="hint">Tus eventos en tu calendario y los avisos de series que pediste.</p>
			<a class="pill-btn ghost start" href="/mi-rincon/calendario">Ver tu calendario</a>
		</section>
	{/if}

	{#if data.manageInvites?.length}
		<!-- Las invitaciones de les admins a manejar un perfil (con o sin el permiso de perfiles). -->
		<section class="surface-card" aria-labelledby="manejar-title">
			<h2 id="manejar-title">Te invitamos a manejar un perfil</h2>
			{#if form?.action === 'manejarPerfil' && form.error}
				<p class="error" role="alert">{form.error}</p>
			{:else if form?.action === 'manejarPerfil' && form.message}
				<p class="ok" role="status">{form.message}</p>
			{/if}
			<p class="hint">Si aceptás, el perfil queda a tu cargo: lo editás vos desde Tus perfiles.</p>
			<ul class="orders">
				{#each data.manageInvites as inv (inv.id)}
					<li>
						<strong>{inv.title}</strong>
						<span class="hint">La invitación vence el {argDateLong(inv.expiresAt)}.</span>
						<form method="POST" action="?/manejarPerfil" class="choices">
							<input type="hidden" name="invitacion" value={inv.id} />
							<button class="pill-btn" type="submit" name="respuesta" value="aceptar"
								>Aceptar</button
							>
							<button class="pill-btn ghost" type="submit" name="respuesta" value="no"
								>No, gracias</button
							>
						</form>
					</li>
				{/each}
			</ul>
		</section>
	{:else if form?.action === 'manejarPerfil' && form.message}
		<p class="ok" role="status">{form.message}</p>
	{/if}

	{#if data.canHaveProfiles}
		<section class="surface-card" aria-labelledby="perfiles-title">
			<h2 id="perfiles-title">Tus perfiles</h2>
			<p class="hint">Los tuyos y los de proyectos que gestionás.</p>
			<a class="pill-btn ghost start" href="/mi-rincon/perfiles">Ver y crear perfiles</a>
		</section>
	{:else}
		<!-- Sin el permiso de perfiles: reclamar uno que ya existe sí se puede (lo revisa el equipo). -->
		<section class="surface-card" aria-labelledby="amigues-title">
			<h2 id="amigues-title">¿Ya estás en Amigues?</h2>
			<p class="hint">
				Si ya hay un perfil tuyo (o de tu proyecto o lugar) en Amigues, abrilo y tocá «¿Es tu
				perfil?». Lo revisa el equipo a mano y, si lo aprobamos, lo vas a poder editar desde acá.
			</p>
			<a class="pill-btn ghost start" href="/amigues">Ir a Amigues</a>
		</section>
	{/if}

	{#if data.claims?.length}
		<!-- Los pedidos «¿Es tu perfil?» de la cuenta: solo los suyos, con su estado. -->
		<section class="surface-card" aria-labelledby="pedidos-title">
			<h2 id="pedidos-title">Tus pedidos de perfiles</h2>
			<ul class="orders">
				{#each data.claims as c (c.id)}
					<li>
						{#if c.href}<a href={c.href}><strong>{c.profileTitle}</strong></a>{:else}<strong
								>{c.profileTitle}</strong
							>{/if}
						<span>{CLAIM_STATUS[c.status] ?? c.status}</span>
						<span class="hint"
							>Pedido el {argDateLong(c.createdAt)}{#if c.decidedAt}, resuelto el {argDateLong(
									c.decidedAt
								)}{/if}</span
						>
					</li>
				{/each}
			</ul>
			<p class="hint">
				Los perfiles que pediste con «¿Es tu perfil?». Lo revisa el equipo a mano; si lo aprobamos,
				lo editás desde Tus perfiles.
			</p>
		</section>
	{/if}

	<section class="surface-card" id="mis-datos" aria-labelledby="datos-title">
		<h2 id="datos-title">Mis datos</h2>
		<p class="hint">
			Los usamos solo para completarte el formulario cuando comprás entradas con tu cuenta. Los ves
			solo vos.
		</p>
		{#if form?.action === 'datos'}
			{#if form.error}
				<p class="error" role="alert">{form.error}</p>
			{:else if form.message}
				<p class="ok" role="status">{form.message}</p>
			{/if}
		{/if}
		{#if data.savedError}
			<p class="error" role="alert">No pudimos cargar tus datos. Probá de nuevo en un rato.</p>
		{:else}
			{#if savedEmpty}
				<p class="hint">
					Todavía no guardaste nada. Se guardan al comprar, si marcás «Guardar mis datos para la
					próxima» o «Recordar mi DNI», o acá abajo.
				</p>
			{:else}
				<dl class="saved">
					{#if data.saved.name}
						<div>
							<dt>Nombre</dt>
							<dd>{data.saved.name}</dd>
							<dd class="actions">
								<form method="POST" action="?/borrarDato" use:enhance={keep}>
									<input type="hidden" name="campo" value="name" />
									<button class="link" type="submit" aria-label="Borrar tu nombre">Borrar</button>
								</form>
							</dd>
						</div>
					{/if}
					{#if data.saved.pronouns}
						<div>
							<dt>Pronombres</dt>
							<dd>{data.saved.pronouns}</dd>
							<dd class="actions">
								<form method="POST" action="?/borrarDato" use:enhance={keep}>
									<input type="hidden" name="campo" value="pronouns" />
									<button class="link" type="submit" aria-label="Borrar tus pronombres"
										>Borrar</button
									>
								</form>
							</dd>
						</div>
					{/if}
					{#if data.saved.hasDni}
						<div>
							<dt>DNI</dt>
							<dd class="dni">{shownDni || data.saved.dniMasked}</dd>
							<dd class="actions">
								{#if shownDni}
									<button class="link" type="button" on:click={() => (hideDni = true)}
										>Ocultar</button
									>
								{:else}
									<form method="POST" action="?/mostrarDni" use:enhance={keep}>
										<button class="link" type="submit" aria-label="Mostrar tu DNI completo"
											>Mostrar</button
										>
									</form>
								{/if}
								<form method="POST" action="?/borrarDato" use:enhance={keep}>
									<input type="hidden" name="campo" value="dni" />
									<button class="link" type="submit" aria-label="Borrar tu DNI">Borrar</button>
								</form>
							</dd>
						</div>
					{/if}
				</dl>
			{/if}
			<details open={Object.keys(datosErrors).length > 0}>
				<summary>{savedEmpty ? 'Guardar mis datos' : 'Cambiar mis datos'}</summary>
				<form method="POST" action="?/datos" use:enhance={keep}>
					<label>
						<span id="datos-name-label">Tu nombre</span>
						<input
							name="name"
							type="text"
							autocomplete="name"
							maxlength="80"
							value={form?.action === 'datos' && form.values ? form.values.name : data.saved.name}
							aria-labelledby="datos-name-label"
							aria-describedby={datosErrors.name ? 'datos-name-error' : undefined}
							aria-invalid={datosErrors.name ? 'true' : undefined}
						/>
						{#if datosErrors.name}<span id="datos-name-error" class="field-error"
								>{datosErrors.name}</span
							>{/if}
					</label>
					<label>
						<span id="datos-pronouns-label">Tus pronombres</span>
						<input
							name="pronouns"
							type="text"
							autocomplete="off"
							maxlength="40"
							placeholder="ella, él, elle…"
							value={form?.action === 'datos' && form.values
								? form.values.pronouns
								: data.saved.pronouns}
							aria-labelledby="datos-pronouns-label"
							aria-describedby={datosErrors.pronouns ? 'datos-pronouns-error' : undefined}
							aria-invalid={datosErrors.pronouns ? 'true' : undefined}
						/>
						{#if datosErrors.pronouns}<span id="datos-pronouns-error" class="field-error"
								>{datosErrors.pronouns}</span
							>{/if}
					</label>
					<label>
						<span id="datos-dni-label">{data.saved.hasDni ? 'DNI nuevo' : 'DNI'}</span>
						<input
							name="dni"
							type="text"
							inputmode="numeric"
							autocomplete="off"
							maxlength="12"
							placeholder="Ej.: 12.345.678"
							aria-labelledby="datos-dni-label"
							aria-describedby={datosErrors.dni ? 'datos-dni-error' : undefined}
							aria-invalid={datosErrors.dni ? 'true' : undefined}
						/>
						{#if datosErrors.dni}<span id="datos-dni-error" class="field-error"
								>{datosErrors.dni}</span
							>{/if}
					</label>
					<p class="hint">
						Si dejás el nombre o los pronombres vacíos, se borran.{#if data.saved.hasDni}
							El DNI escribilo solo si lo querés cambiar: vacío, queda el que está.{/if}
					</p>
					<button class="pill-btn" type="submit">Guardar</button>
				</form>
			</details>
			{#if !savedEmpty}
				<form method="POST" action="?/borrarDatos" use:enhance={keep}>
					<button class="pill-btn ghost" type="submit">Borrar todo</button>
				</form>
			{/if}
		{/if}
	</section>

	<section class="surface-card" id="velocidad-de-lectura" aria-labelledby="velocidad-title">
		<h2 id="velocidad-title">Velocidad de lectura</h2>
		<p class="hint">
			Con esto calculamos el «X min de lectura» de los materiales y la Kinkipedia. Vale en todos los
			dispositivos donde entres con tu cuenta. La predeterminada es de {WORDS_PER_MINUTE} palabras por
			minuto.
		</p>
		{#if form?.action === 'velocidad'}
			{#if form.error}
				<p class="error" role="alert">{form.error}</p>
			{:else if form.message}
				<p class="ok" role="status">{form.message}</p>
			{/if}
		{/if}
		<form method="POST" action="?/velocidad" use:enhance={keep}>
			<span class="kv-segmented speed-options" role="radiogroup" aria-label="Tu velocidad">
				{#each READING_SPEEDS as s (s.id)}
					<label title="{s.wpm} palabras por minuto">
						<input type="radio" name="velocidad" value={s.id} checked={speedChoice === s.id} />
						{s.label}
					</label>
				{/each}
				<label>
					<input type="radio" name="velocidad" value="otro" checked={speedChoice === 'otro'} />
					Otro
				</label>
			</span>
			<label class="speed-other">
				<span>Otro: palabras por minuto (de {READING_SPEED_MIN} a {READING_SPEED_MAX})</span>
				<input
					name="otro"
					type="number"
					inputmode="numeric"
					min={READING_SPEED_MIN}
					max={READING_SPEED_MAX}
					step="10"
					value={speedChoice === 'otro' ? speed : ''}
				/>
			</label>
			<button class="pill-btn" type="submit">Guardar</button>
		</form>
	</section>

	<section class="surface-card" aria-labelledby="pw-title">
		<h2 id="pw-title">Contraseña</h2>
		{#if form?.action === 'contrasena'}
			{#if form.error}
				<p class="error" role="alert">{form.error}</p>
			{:else if form.message}
				<p class="ok" role="status">{form.message}</p>
			{/if}
		{/if}
		<p class="hint">
			{#if data.hasPassword}
				Podés entrar con tu contraseña o con un código por mail. Si la cambiás o la sacás, se
				cierran tus otras sesiones.
			{:else}
				Es opcional: sin contraseña, entrás con un código que te mandamos por mail.
			{/if}
			Para tocarla te pedimos un código por mail, así nadie puede cambiarla con tu sesión abierta.
		</p>
		{#if form?.codeSentFor === 'password'}
			<form method="POST" action="?/contrasena" use:enhance={keep}>
				<input type="text" name="username" value={data.email} autocomplete="username" hidden />
				<label>
					<span>Código que te llegó por mail</span>
					<input
						name="code"
						type="text"
						inputmode="numeric"
						autocomplete="one-time-code"
						bind:this={pwCode}
						maxlength="9"
						required
					/>
				</label>
				<label>
					<span>{data.hasPassword ? 'Contraseña nueva' : 'Contraseña'}</span>
					<input
						name="password"
						type="password"
						autocomplete="new-password"
						minlength="10"
						maxlength="200"
						required
						aria-describedby="pw-ayuda"
					/>
				</label>
				<label>
					<span>Repetila</span>
					<input
						name="confirm"
						type="password"
						autocomplete="new-password"
						minlength="10"
						maxlength="200"
						required
						aria-describedby="pw-ayuda"
					/>
				</label>
				<p class="hint" id="pw-ayuda">
					Al menos 10 caracteres. Una frase larga es más fácil de recordar.
				</p>
				<button class="pill-btn" type="submit"
					>{data.hasPassword ? 'Cambiar contraseña' : 'Poner contraseña'}</button
				>
				{#if data.hasPassword}
					<button class="link" type="submit" formaction="?/sacarContrasena" formnovalidate
						>Sacar la contraseña (entrar solo con código)</button
					>
				{/if}
			</form>
			<form method="POST" action="?/confirmar" use:enhance={sendCode}>
				<input type="hidden" name="para" value="password" />
				<button class="link" type="submit">Mandame otro código</button>
			</form>
		{:else}
			<form method="POST" action="?/confirmar" use:enhance={sendCode}>
				<input type="hidden" name="para" value="password" />
				<button class="pill-btn ghost" type="submit"
					>{data.hasPassword ? 'Cambiar o sacar la contraseña' : 'Poner contraseña'}</button
				>
			</form>
		{/if}
	</section>

	<section class="surface-card" aria-labelledby="cuenta-title">
		<h2 id="cuenta-title">Tu cuenta</h2>
		<p>Mail: <strong>{data.email}</strong></p>
		<p class="hint">Con cuenta desde el {argDateLong(data.createdAt)}.</p>
		{#if form?.action === 'sesiones' && form.error}
			<p class="error" role="alert">{form.error}</p>
		{/if}
		<div class="row">
			<form method="POST" action="?/salir">
				<button class="pill-btn ghost" type="submit">Salir</button>
			</form>
			<form method="POST" action="?/salirTodos">
				<button class="pill-btn ghost" type="submit">Salir en todos lados</button>
			</form>
		</div>
		<p class="hint">
			"En todos lados" cierra tu sesión en este y en cualquier otro navegador o dispositivo donde
			hayas entrado, desconecta el Telegram vinculado y anula el link de tu calendario personal (si
			lo usás, después creá uno nuevo). Usalo si entraste en una compu ajena, si perdiste el celu o
			si otra persona pudo usar tu cuenta.
		</p>
	</section>

	<section class="surface-card" id="sesiones" aria-labelledby="sesiones-title">
		<h2 id="sesiones-title">Dónde tenés la sesión abierta</h2>
		{#if form?.action === 'dispositivos'}
			{#if form.error}
				<p class="error" role="alert">{form.error}</p>
			{:else if form.message}
				<p class="ok" role="status">{form.message}</p>
			{/if}
		{/if}
		{#if !data.sessions}
			<p class="error">No pudimos leer tus sesiones. Probá de nuevo en un rato.</p>
		{:else}
			<ul class="sessions">
				{#each data.sessions as s (s.id)}
					<li>
						<div>
							<strong>{s.device ?? 'Navegador sin identificar'}</strong>
							{#if s.current}<span class="this">esta</span>{/if}
							<span class="hint">
								Entraste el {argDateLong(s.createdAt)} con {loginMethodText(s.method)} · última vez: {s.current
									? 'ahora'
									: lastSeenText(s.lastSeenAt, data.now)}
							</span>
						</div>
						<form method="POST" action="?/cerrarSesion" use:enhance={keep}>
							<input type="hidden" name="sesion" value={s.id} />
							<button class="pill-btn ghost" type="submit"
								>{s.current ? 'Cerrar esta (salís acá)' : 'Cerrar esta'}</button
							>
						</form>
					</li>
				{/each}
			</ul>
			{#if data.sessions.some((s) => !s.current)}
				<form method="POST" action="?/cerrarOtras" use:enhance={keep}>
					<button class="pill-btn ghost" type="submit">Cerrar todas las demás</button>
				</form>
			{/if}
		{/if}
		<p class="hint">
			Si ves una que no reconocés, cerrala; si tenés contraseña, cambiala. La última vez es
			aproximada: la anotamos como mucho una vez por día. No guardamos tu IP ni dónde estás.
		</p>
	</section>

	<section class="surface-card danger-zone" aria-labelledby="borrar-title">
		<h2 id="borrar-title">Borrar tu cuenta</h2>
		{#if form?.action === 'borrar' && form.error}
			<p class="error" role="alert">{form.error}</p>
		{:else if form?.action === 'borrar' && form.message}
			<p class="ok" role="status">{form.message}</p>
		{/if}
		<details open={form?.action === 'borrar'}>
			<summary>Quiero borrar mi cuenta</summary>
			<p>
				Se borra tu cuenta con tu mail y tu contraseña, lo que seguís, el link de tu calendario y
				las invitaciones que te llegaron, y se cierran todas tus sesiones. Tus compras y entradas
				siguen valiendo: quedan en el sistema, sin cuenta.{#if data.canHaveProfiles}
					Tus perfiles de persona se vacían y se borran; los proyectos que gestionás con otras
					personas quedan para elles.{/if} No se puede deshacer.
			</p>
			{#if form?.codeSentFor === 'delete'}
				<form method="POST" action="?/borrar" use:enhance={keep}>
					<label>
						<span>Código que te llegó por mail</span>
						<input
							name="code"
							type="text"
							inputmode="numeric"
							autocomplete="one-time-code"
							bind:this={deleteCode}
							maxlength="9"
							required
						/>
					</label>
					<label>
						<span>Para confirmar, escribí «borrar»</span>
						<input name="confirm" type="text" autocomplete="off" bind:value={confirmDelete} />
					</label>
					<button
						class="pill-btn permanent"
						type="submit"
						disabled={confirmDelete.trim().toLowerCase() !== 'borrar'}
						><Trash2 size={18} aria-hidden="true" /> Borrar mi cuenta</button
					>
				</form>
				<form method="POST" action="?/confirmar" use:enhance={sendCode}>
					<input type="hidden" name="para" value="delete" />
					<button class="link" type="submit">Mandame otro código</button>
				</form>
			{:else}
				<form method="POST" action="?/confirmar" use:enhance={sendCode}>
					<input type="hidden" name="para" value="delete" />
					<button class="pill-btn ghost" type="submit">Mandame un código para confirmar</button>
				</form>
			{/if}
		</details>
	</section>
</div>

<style>
	.rincon {
		display: grid;
		gap: 1em;
		/* 16px a los costados en el celu, como el resto del sitio */
		width: min(40rem, calc(100% - 32px));
		margin: 1.5em auto;
	}
	h1 {
		margin: 0;
		font-size: var(--step-3);
	}
	h2 {
		margin: 0 0 0.5em;
		font-size: var(--step-1);
	}
	section {
		display: grid;
		gap: 0.6em;
	}
	p {
		margin: 0;
	}
	form {
		display: grid;
		gap: 0.6em;
		justify-items: start;
	}
	label {
		display: grid;
		gap: 0.25em;
		width: 100%;
	}
	label span {
		font-weight: 700;
	}
	input[type='text'],
	input[type='password'] {
		font-size: var(--step-0);
		padding: 0.5em 0.7em;
		border: 1px solid var(--line);
		border-radius: var(--round-sm);
		min-height: var(--tap);
	}
	.speed-options label {
		display: inline-flex;
		width: auto;
	}
	.speed-other input {
		font-size: var(--step-0);
		padding: 0.5em 0.7em;
		border: 1px solid var(--line);
		border-radius: var(--round-sm);
		min-height: var(--tap);
		max-width: 8em;
	}
	.orders {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 0.8em;
	}
	.orders li {
		display: grid;
		gap: 0.15em;
		padding-bottom: 0.8em;
		border-bottom: 1px solid var(--line);
	}
	.sessions {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 0.8em;
	}
	.sessions li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5em 1em;
		padding-bottom: 0.8em;
		border-bottom: 1px solid var(--line);
	}
	.sessions li > div {
		display: grid;
		gap: 0.15em;
		min-width: 0;
	}
	.sessions .this {
		justify-self: start;
		font-size: 0.8em;
		font-weight: 600;
		padding: 0.05em 0.6em;
		border-radius: 999px;
		border: 1px solid currentColor;
	}
	.unconfirmed {
		display: grid;
		gap: 0.5em;
		margin-bottom: 1.2em;
		padding: 0.8em;
		border: 1px solid var(--line);
		border-radius: var(--round-sm);
	}
	.unconfirmed h3 {
		margin: 0;
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5em;
		margin-top: 0.3em;
	}
	.orders a {
		display: flex;
		flex-wrap: wrap;
		gap: 0.2em 0.6em;
		align-items: baseline;
		color: var(--2-dark);
	}
	.saved {
		display: grid;
		gap: 0.2em;
		margin: 0;
	}
	.saved > div {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 0.8em;
		border-bottom: 1px solid var(--line);
	}
	.saved dt {
		font-weight: 700;
		min-width: 6.5em;
	}
	.saved dd {
		margin: 0;
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.saved .dni {
		font-variant-numeric: tabular-nums;
		letter-spacing: 0.05em;
	}
	/* Los botones van en su propio <dd> (en un <dl> solo valen dt y dd), sin caja: se acomodan
	   en la fila igual que antes. */
	.saved .actions,
	.saved form {
		display: contents;
	}
	.field-error {
		color: var(--1-ink);
		font-size: var(--step--1);
	}
	.hint {
		color: var(--muted);
		font-size: var(--step--1);
	}
	.link {
		background: none;
		border: 0;
		padding: 0;
		color: var(--2-dark);
		text-decoration: underline;
		cursor: pointer;
		font: inherit;
		min-height: var(--tap);
	}
	summary {
		cursor: pointer;
		font-weight: 700;
		min-height: var(--tap);
		display: flex;
		align-items: center;
	}
	details {
		display: grid;
		gap: 0.6em;
	}
	details p {
		margin-bottom: 0.6em;
	}
	.start {
		justify-self: start;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5em;
	}
	/* borrar la cuenta no tiene vuelta atrás: rojo (--error), como su botón .permanent */
	.danger-zone {
		border-top: 0.25rem solid var(--error);
	}
	.ok {
		color: var(--3-ink);
		background: var(--3-tint);
		padding: 0.5em 0.8em;
		border-radius: var(--round-sm);
	}
	.error {
		color: var(--1-ink);
		background: var(--1-tint);
		padding: 0.5em 0.8em;
		border-radius: var(--round-sm);
	}
</style>
