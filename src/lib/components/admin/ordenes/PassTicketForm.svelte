<script>
	/**
	 * «Pasar la entrada» en una entrada de Ventas › Órdenes (solo admins; `pass` en eventActions.js,
	 * src/lib/server/tickets/pass.js): nombre, pronombres y mail de la persona nueva. Antes de
	 * mandar pregunta (`askConfirm`): la entrada sale con QR nuevo, el de antes deja de andar y el
	 * mail sale en el momento. No se deshace.
	 *
	 * Nombre y pronombres con los topes de la compra (ticketBuyer.js).
	 *
	 * Props: `orderId`, `index` (la entrada, desde 0) y `form` (el de la página: el resultado y los
	 * errores de esta entrada).
	 */
	import { enhance } from '$app/forms';
	import { askConfirm } from '$lib/admin/confirm.js';
	import { announceResult } from '$lib/admin/announce.js';

	export let orderId = '';
	export let index = 0;
	/** @type {any} */
	export let form = null;

	$: mine = form?.pass?.order === orderId && form?.pass?.ticket === index ? form.pass : null;
	/** @type {Record<string, string>} */
	$: errors = mine && !mine.ok ? (mine.errors ?? {}) : {};
	$: id = `pasar-${orderId}-${index}`;
	let open = false;
	$: if (mine && !mine.ok) open = true;
	let sending = false;
	let name = '';
	let pronouns = '';
	let email = '';

	/** @type {import('@sveltejs/kit').SubmitFunction} */
	const submit = async ({ cancel }) => {
		const ok = await askConfirm({
			title: `¿Pasar la entrada ${index + 1}?`,
			text: `Queda a nombre de ${name.trim()} y le mandamos ya su entrada a ${email.trim()}, con un QR nuevo: el de antes deja de andar.`,
			confirmLabel: 'Pasar la entrada',
			tone: 'permanent'
		});
		if (!ok) return cancel();
		sending = true;
		return async ({ result, update }) => {
			await update({ reset: false });
			announceResult(result, 'pass');
			sending = false;
			if (result.type === 'success') {
				open = false;
				name = pronouns = email = '';
			}
		};
	};
</script>

<details class="pass" bind:open>
	<summary>Pasar la entrada</summary>
	<form method="POST" action="?/pass" use:enhance={submit} novalidate>
		<input type="hidden" name="order" value={orderId} />
		<input type="hidden" name="ticket" value={index} />
		<div class="row">
			<label>
				<span>Nombre</span>
				<input
					class="kv-input"
					id="{id}-name"
					name="name"
					bind:value={name}
					maxlength="80"
					autocomplete="off"
					aria-invalid={errors.name ? 'true' : undefined}
				/>
				{#if errors.name}<small class="error">{errors.name}</small>{/if}
			</label>
			<label>
				<span>Pronombres</span>
				<input
					class="kv-input"
					id="{id}-pronouns"
					name="pronouns"
					bind:value={pronouns}
					maxlength="40"
					autocomplete="off"
					aria-invalid={errors.pronouns ? 'true' : undefined}
				/>
				{#if errors.pronouns}<small class="error">{errors.pronouns}</small>{/if}
			</label>
			<label>
				<span>Mail</span>
				<input
					class="kv-input"
					id="{id}-email"
					type="email"
					name="email"
					bind:value={email}
					maxlength="254"
					autocomplete="off"
					spellcheck="false"
					aria-invalid={errors.email ? 'true' : undefined}
				/>
				{#if errors.email}<small class="error">{errors.email}</small>{/if}
			</label>
		</div>
		<button type="submit" class="kv-btn small" disabled={sending} aria-busy={sending}
			>{sending ? 'Pasando…' : 'Pasar la entrada'}</button
		>
	</form>
</details>
{#if mine}
	<p class="kv-flash flash" class:bad={!mine.ok} role="status">{mine.message}</p>
{/if}

<style>
	.pass {
		font-size: var(--text-sm);
	}
	summary {
		cursor: pointer;
		color: var(--link);
		width: fit-content;
	}
	form {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2xs);
		margin-top: var(--space-3xs);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2xs);
		width: 100%;
	}
	label {
		display: flex;
		flex-direction: column;
		gap: var(--space-3xs);
		flex: 1 1 10rem;
		min-width: 0;
	}
	label > span {
		font-weight: 700;
		font-size: var(--text-xs);
	}
	.error {
		color: var(--bad);
		font-weight: 700;
		margin: 0;
	}
	.small {
		padding: var(--space-3xs) var(--space-s);
		font-size: var(--text-xs);
		min-height: 2.25rem;
	}
	.flash {
		margin: var(--space-3xs) 0 0;
	}
</style>
