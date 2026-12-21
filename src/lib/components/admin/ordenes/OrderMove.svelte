<script>
	/**
	 * «Pasar a otro evento…» en «Más» de una compra aprobada (solo admins; decisión 0060,
	 * $lib/server/admin/orderMove.js). Al abrirlo pide los eventos con entradas (`ordenes/mover`):
	 * se elige el evento (próximos primero, después los que ya pasaron), el tipo y el tramo.
	 * «Revisar» (`?/move` sin `confirm`) trae la confirmación: lo pagado, lo que costaría en el
	 * evento nuevo y la diferencia, los extras (cuáles pasan), el cupo y, si se pasa alguno, los
	 * límites. Si sale más barato, dos botones: «Devolver la diferencia» (`difference=refund`,
	 * decisión 0062) y «No devolver»; si sale más caro, «Cobrar la diferencia» (`difference=charge`,
	 * un link de pago por la diferencia) y «Pasar igual, sin cobrar la diferencia»; si no, uno.
	 * Confirmar reenvía con `confirm` y la clave de esos
	 * límites; si salió, va a Órdenes del evento nuevo, a la compra, con el aviso arriba
	 * (`orderMoved`).
	 *
	 * Props: `o` (la orden de la tarjeta).
	 */
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { announce } from '$lib/admin/announce.js';
	import { orderMoved } from '$lib/admin/orderMoved.js';
	import { argDayMonth } from '$lib/utils/dates.js';
	import { formatARS } from '$lib/utils/money.js';

	/** @type {any} */
	export let o;

	/**
	 * @typedef {{ slug: string, title: string, start: string, cancelled: boolean, past: boolean,
	 *   types: { id: string, name: string, price: number | null,
	 *     tiers: { id: string, name: string, price: number }[] }[] }} Target
	 */

	/** @type {Target[] | null} */
	let events = null;
	let loading = false;
	let loadFailed = false;
	let to = '';
	let type = '';
	let tier = '';
	/** @type {any} */
	let preview = null;
	let message = '';
	let busy = false;

	$: event = events?.find((e) => e.slug === to) ?? null;
	$: types = event?.types ?? [];
	$: tiers = types.find((t) => t.id === type)?.tiers ?? [];
	$: upcoming = (events ?? []).filter((e) => !e.past);
	$: past = (events ?? []).filter((e) => e.past);

	/** Los tipos del evento `slug`. @param {string} slug */
	const typesOf = (slug) => events?.find((e) => e.slug === slug)?.types ?? [];

	/**
	 * Al cambiar el evento o el tipo, lo de abajo vuelve a empezar y la confirmación se borra.
	 * @param {Event & { currentTarget: HTMLSelectElement }} ev
	 */
	function pickEvent(ev) {
		to = ev.currentTarget.value;
		const list = typesOf(to);
		type = list.length === 1 ? list[0].id : '';
		resetTier();
	}
	/** @param {Event & { currentTarget: HTMLSelectElement }} ev */
	function pickType(ev) {
		type = ev.currentTarget.value;
		resetTier();
	}
	function resetTier() {
		const list = typesOf(to).find((t) => t.id === type)?.tiers ?? [];
		tier = list.length ? list[0].id : '';
		preview = null;
		message = '';
	}

	async function load() {
		if (events || loading) return;
		loading = true;
		loadFailed = false;
		try {
			const res = await fetch(`${location.pathname.replace(/\/$/, '')}/mover`);
			if (!res.ok) throw new Error(String(res.status));
			events = (await res.json()).events ?? [];
		} catch {
			loadFailed = true;
		}
		loading = false;
	}

	/** @param {Target} e */
	const optionText = (e) =>
		`${e.title}${e.start ? ` · ${argDayMonth(e.start)}` : ''}${e.cancelled ? ' (cancelado)' : ''}`;

	/** @param {number} n */
	const signed = (n) => (n > 0 ? `+ ${formatARS(n)}` : n < 0 ? `− ${formatARS(-n)}` : formatARS(0));

	/** «General · Preventa 1». @param {{ typeName: string, tierName: string }} side */
	const typeText = (side) =>
		side.tierName ? `${side.typeName} · ${side.tierName}` : side.typeName;

	/** @type {Record<string, string>} */
	const METHOD = {
		transferencia: 'Se pagó por transferencia',
		efectivo: 'Se pagó en efectivo',
		paypal: 'Se pagó por PayPal',
		otro: 'Se pagó por otro medio',
		mercadopago: 'Es de Mercado Pago sin número de pago'
	};

	/** @param {{ quantity: number, delivered: number }} e */
	const pending = (e) => e.quantity - e.delivered;

	/** @param {number} taken @param {number} q @param {number | null} cap */
	const placeText = (taken, q, cap) =>
		cap === null ? 'sin cupo' : `${taken} / ${cap} → ${taken + q} / ${cap}`;

	/** «Revisar»: la confirmación, sin cambiar nada. @type {import('@sveltejs/kit').SubmitFunction} */
	const review = () => {
		busy = true;
		return async ({ result }) => {
			busy = false;
			const data = /** @type {any} */ (
				result.type === 'success' || result.type === 'failure' ? result.data : null
			)?.orderMove;
			preview = data?.ok ? data.preview : null;
			message = data?.ok ? '' : (data?.message ?? 'No se pudo revisar. Probá de nuevo.');
			if (message) announce(message);
		};
	};

	/** Pasar la compra. @type {import('@sveltejs/kit').SubmitFunction} */
	const confirm = () => {
		busy = true;
		return async ({ result }) => {
			busy = false;
			const data = /** @type {any} */ (
				result.type === 'success' || result.type === 'failure' ? result.data : null
			)?.orderMove;
			if (data?.ok && data.href) {
				announce(data.message);
				orderMoved.set({ slug: data.slug, message: data.message });
				await goto(data.href, { invalidateAll: true });
				return;
			}
			// Si cambió el cupo, vuelve la confirmación nueva.
			preview = data?.preview ?? null;
			message = data?.message ?? 'No se pudo pasar la compra. Probá de nuevo.';
			announce(message);
		};
	};
</script>

<details class="move" on:toggle={(ev) => ev.currentTarget.open && load()}>
	<summary>Pasar a otro evento…</summary>
	<div class="move-panel">
		{#if loading}
			<p class="note" role="status">Cargando eventos…</p>
		{:else if loadFailed}
			<p class="note bad" role="status">
				No pudimos traer los eventos.
				<button type="button" class="link" on:click={load}>Probá de nuevo</button>
			</p>
		{:else if events}
			<form method="POST" action="?/move" use:enhance={review} class="pick">
				<input type="hidden" name="order" value={o.id} />
				<label>
					<span>Evento</span>
					<select class="kv-input" name="to" value={to} on:change={pickEvent} required>
						<option value="" disabled>Elegí un evento</option>
						{#if upcoming.length}
							<optgroup label="Próximos">
								{#each upcoming as e (e.slug)}<option value={e.slug}>{optionText(e)}</option>{/each}
							</optgroup>
						{/if}
						{#if past.length}
							<optgroup label="Ya pasaron">
								{#each past as e (e.slug)}<option value={e.slug}>{optionText(e)}</option>{/each}
							</optgroup>
						{/if}
					</select>
				</label>
				{#if event}
					<label>
						<span>Tipo de entrada</span>
						<select class="kv-input" name="type" value={type} on:change={pickType} required>
							<option value="" disabled>Elegí un tipo</option>
							{#each types as t (t.id)}
								<option value={t.id}
									>{t.name}{t.price === null ? ' (a la gorra)' : ` · ${formatARS(t.price)}`}</option
								>
							{/each}
						</select>
					</label>
					{#if tiers.length}
						<label>
							<span>Tramo</span>
							<select
								class="kv-input"
								name="tier"
								value={tier}
								on:change={(ev) => {
									tier = ev.currentTarget.value;
									preview = null;
								}}
								required
							>
								{#each tiers as x (x.id)}
									<option value={x.id}>{x.name} · {formatARS(x.price)}</option>
								{/each}
							</select>
						</label>
					{:else}
						<input type="hidden" name="tier" value="" />
					{/if}
				{/if}
				<button type="submit" class="kv-btn small" disabled={busy || !to || !type}>Revisar</button>
			</form>
			{#if message}<p class="kv-flash bad" role="status">{message}</p>{/if}
			{#if preview}
				<div class="confirm-panel">
					<p>
						De <strong>«{preview.from.title}»</strong> ({typeText(preview.from)}) a
						<strong>«{preview.to.title}»</strong> ({typeText(preview.to)}),
						{preview.quantity}
						{preview.quantity === 1 ? 'entrada' : 'entradas'}.
					</p>
					<p>
						Entradas a precio de lista: {formatARS(preview.before)} →
						{#if preview.after === null}a la gorra{:else}{formatARS(preview.after)}{/if}.
					</p>
					{#if preview.extras.length}
						<ul class="extras">
							{#each preview.extras as e (e.id)}
								<li>
									{e.quantity} × {e.name}{#if e.delivered}
										({e.delivered} entregado{e.delivered === 1 ? '' : 's'}){/if}:
									{#if e.travels}pasa con la compra.{:else}se queda en «{preview.from.title}» (el
										evento nuevo no lo tiene o no le alcanza el tope){#if pending(e)}; {pending(e)}
											sin entregar ({formatARS(pending(e) * e.unit)}) entra en la diferencia{/if}.{/if}
								</li>
							{/each}
						</ul>
					{/if}
					<p>
						Se pagó {formatARS(preview.paid)}{#if preview.refunded}
							(ya se devolvieron {formatARS(preview.refunded)}){/if}.
						{#if preview.owed}
							Falta pagar una diferencia de {formatARS(preview.owed)} de un pase anterior: se anula ese
							link y la reemplaza la de este pase.
						{/if}
						{#if preview.diff === null}
							El evento nuevo es a la gorra: no hay diferencia para calcular y queda lo que se pagó.
						{:else if preview.diff === 0}
							En «{preview.to.title}» cuesta lo mismo.
						{:else}
							En «{preview.to.title}» costaría {formatARS(
								preview.paid - preview.returned + preview.diff
							)}:
							<strong>{signed(preview.diff)}</strong>.
							{#if preview.diff < 0 && !preview.refund}No queda nada para devolver.{/if}
						{/if}
						La plata pasa al evento nuevo en Gastos y reparto.
					</p>
					{#if preview.charge}
						<p>
							«Cobrar» le manda a {o.email} un link de Mercado Pago por {formatARS(preview.charge)}:
							la compra la muestra pendiente hasta que la pague y, si no la paga, no cambia nada
							más. Después ese cambio no se puede deshacer.
						</p>
					{/if}
					{#if preview.refund}
						<p>
							{#if preview.refundPending}
								Ya se le devolvieron {formatARS(preview.refundPending)} por Mercado Pago en un pase que
								no salió: «Devolver» no le devuelve de nuevo, solo lo anota en este pase.
							{:else if preview.refundVia === 'mercadopago'}
								«Devolver» le devuelve {formatARS(preview.refund)} por Mercado Pago (al mismo medio con
								el que pagó) y le avisamos por mail. Si Mercado Pago no acepta, no se pasa nada.
							{:else}
								{METHOD[preview.method] ?? 'Se pagó a mano'}: «Devolver» anota {formatARS(
									preview.refund
								)} como devuelto y vos se lo devolvés a mano.
							{/if}
							Después ese cambio no se puede deshacer.
						</p>
					{/if}
					<p>
						Cupo de «{preview.to.typeName}»: {placeText(
							preview.capacity.taken,
							preview.quantity,
							preview.capacity.capacity
						)}{#if preview.capacity.tier}; tramo «{preview.capacity.tier.name}»: {placeText(
								preview.capacity.tier.taken,
								preview.quantity,
								preview.capacity.tier.quantity
							)}{/if}.
					</p>
					{#if preview.limits.length}
						<ul class="limits">
							{#each preview.limits as l}<li>{l.message}</li>{/each}
						</ul>
					{/if}
					<p class="note">
						Las entradas mantienen su QR; si un código ya existe en el evento nuevo, se cambia.
						{#if o.checkedIn}Ya {o.checkedIn === 1
								? 'ingresó 1 entrada'
								: `ingresaron ${o.checkedIn}`}: el ingreso se borra para que pueda entrar al evento
							nuevo y queda en el historial.{/if}
						Le mandamos enseguida el mail con las entradas del evento nuevo.
					</p>
					<form method="POST" action="?/move" use:enhance={confirm}>
						<input type="hidden" name="order" value={o.id} />
						<input type="hidden" name="to" value={preview.to.slug} />
						<input type="hidden" name="type" value={preview.to.typeId} />
						<input type="hidden" name="tier" value={preview.to.tierId} />
						<input type="hidden" name="confirm" value="1" />
						<input type="hidden" name="override" value={preview.key} />
						<div class="buttons">
							{#if preview.refund}
								<button
									type="submit"
									name="difference"
									value="refund"
									class="kv-btn small"
									disabled={busy}
									aria-busy={busy}
								>
									{busy
										? 'Pasando…'
										: `Devolver la diferencia (${formatARS(preview.refund)})${preview.limits.length ? ' y pasar el límite' : ''}`}
								</button>
								<button
									type="submit"
									name="difference"
									value="none"
									class="kv-btn ghost small"
									disabled={busy}
								>
									No devolver
								</button>
							{:else if preview.charge}
								<button
									type="submit"
									name="difference"
									value="charge"
									class="kv-btn small"
									disabled={busy}
									aria-busy={busy}
								>
									{busy
										? 'Pasando…'
										: `Cobrar la diferencia (${formatARS(preview.charge)})${preview.limits.length ? ' y pasar el límite' : ''}`}
								</button>
								<button
									type="submit"
									name="difference"
									value="none"
									class="kv-btn ghost small"
									disabled={busy}
								>
									Pasar igual, sin cobrar la diferencia
								</button>
							{:else}
								<button type="submit" class="kv-btn small" disabled={busy} aria-busy={busy}>
									{busy
										? 'Pasando…'
										: preview.limits.length
											? 'Pasar igual (pasa el límite)'
											: `Pasar la compra a «${preview.to.title}»`}
								</button>
							{/if}
						</div>
					</form>
				</div>
			{/if}
		{/if}
	</div>
</details>

<style>
	.move summary {
		cursor: pointer;
		font-weight: 700;
	}
	.move-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-2xs);
		margin-top: 0.4rem;
	}
	.pick {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2xs);
		align-items: end;
	}
	.pick label {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		flex: 1 1 12rem;
		min-width: 0;
		max-width: 22rem;
	}
	.pick select {
		max-width: 100%;
	}
	.confirm-panel {
		padding: var(--space-2xs) var(--space-xs);
		border-radius: var(--radius-m);
		background: var(--warn-bg);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2xs);
	}
	.confirm-panel p,
	.extras,
	.limits {
		margin: 0.2em 0 0.5em;
	}
	.note {
		margin: 0;
		color: var(--muted);
	}
	.bad {
		color: var(--bad);
	}
	.link {
		border: 0;
		background: none;
		padding: 0;
		color: var(--link);
		text-decoration: underline;
		cursor: pointer;
		font: inherit;
	}
</style>
