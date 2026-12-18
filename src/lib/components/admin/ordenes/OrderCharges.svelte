<script>
	/**
	 * Las diferencias a cobrar de una compra que se pasó a un evento más caro («Cobrar la
	 * diferencia», decisión 0062, $lib/server/tickets/charges.js): pendiente (con «Copiar link» y
	 * «Reenviar link», `?/chargeLink`) o cobrada. Si no se paga, la compra no cambia.
	 *
	 * Props: `o` (la orden, con `charges`), `form` (el de la página, para el mensaje de
	 * «Reenviar link»).
	 */
	import { enhance } from '$app/forms';
	import { announceResult } from '$lib/admin/announce.js';
	import { shortTime } from '$lib/admin/orderFormat.js';
	import { formatARS } from '$lib/utils/money.js';

	/** @type {any} */
	export let o;
	/** @type {any} */
	export let form = null;

	$: done = form?.chargeLink?.order === o.id ? form.chargeLink : null;
	let busy = false;
	let copied = '';

	/** @param {string} url @param {string} id */
	async function copy(url, id) {
		try {
			await navigator.clipboard.writeText(url);
			copied = id;
		} catch {
			copied = '';
		}
	}

	/** @type {import('@sveltejs/kit').SubmitFunction} */
	const resend = () => {
		busy = true;
		return async ({ result, update }) => {
			busy = false;
			await update();
			announceResult(result, 'chargeLink');
		};
	};
</script>

{#each o.charges ?? [] as c (c.id)}
	<div class="charge admin-note">
		{#if c.status === 'approved'}
			Diferencia cobrada: {formatARS(c.amount)} ({shortTime(c.approvedAt)}, Mercado Pago){#if c.refundedAmount};
				se devolvieron {formatARS(c.refundedAmount)} en Mercado Pago{/if}.
		{:else if c.status === 'refunded'}
			Diferencia cobrada y reembolsada: {formatARS(c.amount)}.
		{:else if c.status === 'cancelled'}
			Diferencia a cobrar anulada: {formatARS(c.amount)} (la compra se reembolsó).
		{:else}
			<span>
				Diferencia a cobrar: <strong>{formatARS(c.amount)}</strong>, pendiente{#if c.status === 'rejected'}
					(un intento de pago fue rechazado){/if}.
				{#if c.expiresAt < Date.now()}El link venció: «Reenviar link» manda uno nuevo.{:else if c.payUrl}El
					link vence {shortTime(c.expiresAt)}.{:else}El link no se pudo crear: «Reenviar link» lo
					intenta de nuevo.{/if}
			</span>
			<span class="actions">
				{#if c.payUrl && c.expiresAt >= Date.now()}
					<button type="button" class="kv-btn ghost small" on:click={() => copy(c.payUrl, c.id)}>
						{copied === c.id ? 'Link copiado' : 'Copiar link'}
					</button>
				{/if}
				<form method="POST" action="?/chargeLink" use:enhance={resend}>
					<input type="hidden" name="order" value={o.id} />
					<input type="hidden" name="charge" value={c.id} />
					<button type="submit" class="kv-btn ghost small" disabled={busy} aria-busy={busy}>
						{busy ? 'Mandando…' : 'Reenviar link'}
					</button>
				</form>
			</span>
		{/if}
	</div>
{/each}
{#if done?.message}<p class="kv-flash" class:bad={!done.ok} role="status">{done.message}</p>{/if}

<style>
	.charge {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2xs);
		align-items: center;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2xs);
	}
	.bad {
		color: var(--bad);
	}
</style>
