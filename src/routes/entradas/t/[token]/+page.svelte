<script>
	import { argDateLog } from '$lib/utils/dates.js';
	import { enhance } from '$app/forms';
	import { eventHref } from '$lib/admin/eventHref.js';
	import Notice from '$lib/components/ui/Notice.svelte';
	import { formatARS } from '$lib/utils/money.js';

	let { data, form } = $props();

	const stateText = {
		valid: 'Válida',
		used: 'Ya se usó para ingresar',
		void: 'Anulada',
		refunded: 'Reembolsada (ya no es válida)',
		donated: 'Donada al Fondo (ya no es válida)'
	};

	// «No puedo ir: donala al Fondo»: mientras se pide, el botón queda apagado.
	let donating = $state(false);

	// La hora del ingreso llega solo para admins (+page.server.js).
	const usedAt = $derived(data.ticket.state === 'used' ? data.ticket.checkedInAt : null);

	/** @param {number | null | undefined} ms */
	function time(ms) {
		return ms ? argDateLog(ms) : '';
	}

	// «Con la entrada abierta ahora» en la Puerta ($lib/server/tickets/presence.js): mientras la
	// página está a la vista, avisa al servidor cada minuto (PRESENCE_PING_MS); oculta, no. El
	// servidor decide si esta entrada se anota (`data.presence`); con 404 o 410 deja de avisar.
	$effect(() => {
		if (!data.presence) return;
		const url = `${location.pathname.replace(/\/$/, '')}/visto`;
		/** @type {ReturnType<typeof setInterval> | undefined} */
		let timer;
		let done = false;
		const stop = () => {
			clearInterval(timer);
			timer = undefined;
		};
		const ping = async () => {
			try {
				const res = await fetch(url, { method: 'POST', cache: 'no-store' });
				if (res.status === 404 || res.status === 410) {
					done = true;
					stop();
				}
			} catch {
				// sin red: prueba en el próximo
			}
		};
		const onVisibility = () => {
			if (done || document.visibilityState !== 'visible') return stop();
			if (timer) return;
			ping();
			timer = setInterval(ping, 60_000);
		};
		onVisibility();
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			stop();
			document.removeEventListener('visibilitychange', onVisibility);
		};
	});
</script>

<svelte:head>
	<title>Entrada · {data.event.title} · Kinky Vibe</title>
</svelte:head>

<article class="ticket ticket-{data.ticket.state}">
	<h1>{data.event.title}</h1>
	{#if data.event.when}<p class="when">{data.event.when}</p>{/if}
	{#if data.event.where}<p class="where">{data.event.where}</p>{/if}
	{#if data.event.parts?.lines.length}
		<section class="parts" aria-labelledby="parts-title">
			<h2 id="parts-title">{data.event.parts.title}</h2>
			<ul>
				{#each data.event.parts.lines as line, i (i)}
					<li>{line}</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.event.online}
		<div class="stream">
			{#if data.streamLink}
				<p class="stream-title">Link de la transmisión</p>
				<a class="stream-link" href={data.streamLink} target="_blank" rel="noopener noreferrer"
					>Entrar a la transmisión</a
				>
				<p class="stream-url">{data.streamLink}</p>
			{:else if data.ticket.state === 'valid' || data.ticket.state === 'used'}
				<p class="stream-title">Evento online</p>
				<p>
					Todavía no está el link de la transmisión. Te lo mandamos por mail antes del evento y
					también va a aparecer acá.
				</p>
			{/if}
		</div>
	{:else}
		<div class="qr-row">
			<div class="qr" role="img" aria-label="Código QR de la entrada">
				<!-- SVG generado en el servidor a partir de la URL de esta entrada. -->
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- SVG del QR armado en el servidor -->
				{@html data.qr}
			</div>
			{#if data.ticket.code}
				<div class="code">
					<span class="code-label">Código</span>
					<strong class="code-value"
						>{data.ticket.code.slice(0, 3)}<span class="code-gap"></span>{data.ticket.code.slice(
							3
						)}</strong
					>
					<span class="code-hint">si el QR no se puede escanear</span>
				</div>
			{/if}
		</div>
	{/if}

	<dl>
		<dt>Nombre</dt>
		<dd>{data.ticket.holder}</dd>
		{#if data.ticket.pronouns}
			<dt>Pronombres</dt>
			<dd>{data.ticket.pronouns}</dd>
		{/if}
		<dt>Entrada</dt>
		<dd>{data.ticket.type}</dd>
		{#if data.ticket.extras}
			<dt>Extras de la compra</dt>
			<dd>{data.ticket.extras}</dd>
		{/if}
		<dt>Estado</dt>
		<dd class="state">
			<!-- {' '}: Svelte saca el espacio del borde del {#if} y salía «ingresar(2/10/26, 13:14)». -->
			{stateText[data.ticket.state]}{#if usedAt}{' '}({time(usedAt)}){/if}
		</dd>
	</dl>
	{#if !data.event.online}
		<p class="hint">
			Mostrá este QR en la puerta (o dictá el código). Sirve para una sola persona y un solo
			ingreso: no lo compartas.
		</p>
	{/if}

	{#if form?.donate}
		<Notice surface="sitio" tone={form.donate.ok ? 'ok' : 'error'} role="status">
			{form.donate.ok
				? 'Listo: donaste tu compra al Fondo. ¡Gracias! Te mandamos un mail.'
				: 'No pudimos donarla. Escribinos y lo vemos.'}
		</Notice>
	{/if}
	{#if data.donate}
		<!-- Paso de confirmación: se abre, se lee y recién ahí se dona (decisión 0071). -->
		<details class="donate">
			<summary>No puedo ir: donala al Fondo</summary>
			<div class="donate-panel">
				<p>
					<strong>{formatARS(data.donate.amount)}</strong> van al Fondo Kinky Vibe en vez de
					devolvértelos.
					{data.donate.quantity === 1
						? 'La entrada queda anulada'
						: `Las ${data.donate.quantity} entradas de tu compra quedan anuladas`} y no se puede deshacer.
				</p>
				<form
					method="POST"
					action="?/donate"
					use:enhance={() => {
						donating = true;
						return async ({ update }) => {
							await update();
							donating = false;
						};
					}}
				>
					<button type="submit" disabled={donating} aria-busy={donating}
						>Sí, donar {formatARS(data.donate.amount)} al Fondo</button
					>
				</form>
			</div>
		</details>
	{/if}

	{#if data.isAdmin && !data.event.online}
		<form method="POST" action="?/checkin" use:enhance class="admin">
			<p><strong>Admin:</strong> marcar ingreso de esta entrada</p>
			<!-- Aviso de puerta (decisión 0053): el texto llega del servidor solo para admins. -->
			{#if data.adminNotice || form?.checkin?.notice}
				<p class="door-notice" role="alert">⚠️ {form?.checkin?.notice ?? data.adminNotice}</p>
			{/if}
			<button type="submit">Marcar ingreso</button>
			{#if form?.checkin}
				{@const r = form.checkin}
				<Notice
					surface="sitio"
					tone={r.result === 'ok' ? 'ok' : r.result === 'already' ? 'warn' : 'error'}
					role="alert"
				>
					{#if r.result === 'ok'}Ingreso registrado.
					{:else if r.result === 'already'}Ya ingresó ({time(r.at)}, por {r.by}).
					{:else if r.result === 'void'}Entrada anulada.
					{:else}Entrada inválida.{/if}
				</Notice>
			{/if}
			<a href={eventHref(data.event.slug, 'ingreso')}>Ir a Puerta</a>
		</form>
	{/if}
</article>

<style>
	.door-notice {
		margin: 0;
		padding: 0.6em 0.8em;
		background: #fff1c2;
		color: #2e2600;
		border: 3px solid #2e2600;
		border-radius: var(--radius-m);
		font-weight: 700;
	}
	.ticket {
		background: white;
		border-radius: var(--radius-m);
		padding: 1.2em;
		outline: 3px dashed var(--1);
		text-align: center;
	}
	.ticket {
		box-shadow: var(--shadow);
	}
	.ticket-used,
	.ticket-void,
	.ticket-refunded,
	.ticket-donated {
		outline-color: var(--muted);
	}
	h1 {
		font-size: var(--step-2);
		margin: 0 0 0.3em;
	}
	.when,
	.where {
		margin: 0.2em 0;
	}
	.parts {
		margin: 0.8em 0;
		padding: 0.6em 1em;
		border-radius: var(--round);
		background: var(--2-tint);
		text-align: left;
	}
	.parts h2 {
		font-size: var(--step-0);
		margin: 0 0 0.3em;
	}
	.parts ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.parts li {
		margin: 0.15em 0;
	}
	.qr-row {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 1em;
		margin: 1em auto;
	}
	.qr {
		flex: 0 1 16rem;
		min-width: 0;
	}
	.code {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.2em;
		flex-shrink: 0;
	}
	.code-label {
		font-size: var(--step--1);
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.1em;
	}
	.code-value {
		font-family: ui-monospace, 'Courier New', monospace;
		font-size: clamp(1.8rem, 7vw, 2.8rem);
		letter-spacing: 0.08em;
		line-height: 1;
		white-space: nowrap;
		user-select: all;
	}
	.code-gap {
		display: inline-block;
		width: 0.3em;
	}
	.code-hint {
		font-size: var(--step--2);
		color: var(--muted);
		max-width: 8em;
	}
	@media (max-width: 420px) {
		.qr-row {
			flex-direction: column;
			gap: 0.5em;
		}
		.qr {
			flex-basis: auto;
			width: 100%;
			max-width: 16rem;
		}
		.code-hint {
			max-width: none;
		}
	}
	.stream {
		margin: 1em 0;
		padding: 1em;
		border-radius: var(--round);
		background: var(--2-tint);
	}
	.stream-title {
		font-weight: bold;
		margin: 0 0 0.5em;
	}
	.stream-link {
		display: block;
		padding: 0.8em 1em;
		border-radius: var(--round-pill);
		background: var(--2);
		color: white;
		font-weight: bold;
		text-decoration: none;
	}
	.stream-url {
		font-size: var(--step--1);
		overflow-wrap: anywhere;
		margin: 0.5em 0 0;
	}
	.qr :global(svg) {
		width: 100%;
		height: auto;
		display: block;
	}
	.ticket-void .qr-row,
	.ticket-refunded .qr-row,
	.ticket-donated .qr-row,
	.ticket-used .qr-row {
		opacity: 0.35;
	}
	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.3em 1em;
		text-align: left;
	}
	dt {
		font-weight: bold;
	}
	dd {
		margin: 0;
	}
	.ticket-valid .state {
		color: var(--3-ink);
		font-weight: bold;
	}
	.hint {
		font-size: var(--step--1);
		color: var(--muted);
	}
	.donate {
		margin-top: 1em;
		text-align: left;
	}
	.donate summary {
		cursor: pointer;
		font-weight: bold;
		color: var(--2-dark);
	}
	.donate-panel {
		margin-top: 0.5em;
		padding: 0.8em 1em;
		border-radius: var(--round);
		background: var(--2-tint);
	}
	.donate-panel p {
		margin: 0 0 0.8em;
	}
	.donate button {
		font: inherit;
		font-weight: bold;
		width: 100%;
		min-height: 3em;
		border: 0;
		border-radius: var(--round-pill);
		background: var(--2-dark);
		color: white;
		cursor: pointer;
	}
	.donate button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.admin {
		margin-top: 1em;
		padding-top: 1em;
		border-top: 2px solid var(--line);
	}
	/* el resultado de «Marcar ingreso»: separado del botón y del link, y alineado a la izquierda
	   como su ícono (la entrada centra el resto del texto) */
	.admin :global(.kv-notice) {
		margin-block: var(--space-xs);
		text-align: left;
	}
	.admin button {
		font: inherit;
		font-weight: bold;
		width: 100%;
		min-height: 3.5em;
		border: 0;
		border-radius: var(--round-pill);
		background: var(--3-ink);
		color: white;
		cursor: pointer;
	}
</style>
