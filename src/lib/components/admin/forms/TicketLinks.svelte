<script>
	/**
	 * «Links por entrada» en el editor de un formulario «quienes tenían entrada» (docs/formularios.md,
	 * «El link personal»): cada compra confirmada del evento, con cada entrada, su titular, si ya
	 * respondió y «Copiar link» (para pasarle el suyo a mano a alguien). Las compras que todavía no
	 * recibieron el mail dicen «Sin mandar» y tienen «Mandar ahora» (ese mail, ya; mismo envío que
	 * el cron, no sale dos veces); su «Copiar link» primero anota el link en el servidor (así sirve
	 * desde ya; el mail sigue pendiente). Cerrado por defecto. Si el navegador no deja copiar, el
	 * link queda en un campo, seleccionado, para copiarlo a mano. Los POST van con `use:enhance` o
	 * `fetch` (el panel usa `Referrer-Policy: no-referrer`).
	 */
	import { tick } from 'svelte';
	import { applyAction, deserialize, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { Copy, Send } from '@lucide/svelte';
	import { Badge, Button, Field, Notice } from '$lib/components/ui';

	/**
	 * @type {{ key: string, orderId: string, order: string, ticket: number, holderName: string,
	 *   used: boolean, state: 'sent' | 'failed' | 'pending', url: string }[]}
	 */
	export let links;
	/** Si se puede «Mandar ahora» (formulario abierto, con preguntas). */
	export let canSend = true;

	/** La entrada que se copió recién (o la que quedó en el campo para copiar a mano). */
	let copied = '';
	let manual = '';
	/** El mensaje de la última acción sobre una compra. */
	/** @type {{ order: string, ok: boolean, message: string } | null} */
	let notice = null;
	/** La compra que se está mandando. */
	let sending = '';
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;

	$: orders = group(links);
	$: pending = orders.filter((o) => o.state === 'pending').length;

	/** @param {typeof links} list */
	function group(list) {
		/** @type {Map<string, { orderId: string, order: string, state: string, tickets: typeof links }>} */
		const out = new Map();
		for (const l of list) {
			const o = out.get(l.orderId) ?? {
				orderId: l.orderId,
				order: l.order,
				state: l.state,
				tickets: []
			};
			o.tickets.push(l);
			out.set(l.orderId, o);
		}
		return [...out.values()];
	}

	/**
	 * Anota en el servidor el link de una compra sin mail (para que sirva). `false` si no se pudo.
	 * @param {string} orderId
	 */
	async function register(orderId) {
		const body = new FormData();
		body.set('order', orderId);
		try {
			const r = await fetch('?/copyLink', {
				method: 'POST',
				body,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			const action = deserialize(await r.text());
			if (action.type === 'success') return true;
			/** @type {{ message?: string } | null} */
			const data = action.type === 'failure' ? (action.data?.copyLink ?? null) : null;
			notice = {
				order: orderId,
				ok: false,
				message: data?.message ?? 'No se pudo anotar el link. Probá de nuevo.'
			};
			if (action.type !== 'failure') await applyAction(action);
		} catch {
			notice = { order: orderId, ok: false, message: 'Revisá tu conexión y probá de nuevo.' };
		}
		return false;
	}

	/** @param {(typeof links)[number]} link */
	async function copy(link) {
		// Primero el portapapeles (mientras dura el toque), después se anota.
		let ok = true;
		try {
			await navigator.clipboard.writeText(link.url);
		} catch {
			ok = false;
		}
		if (link.state === 'pending' && !(await register(link.orderId))) {
			copied = '';
			return;
		}
		if (ok) {
			manual = '';
			copied = link.key;
			clearTimeout(timer);
			timer = setTimeout(() => (copied = ''), 2500);
			return;
		}
		copied = '';
		manual = link.key;
		await tick();
		const input = /** @type {HTMLInputElement | null} */ (
			document.getElementById(`link-entrada-${link.key}`)
		);
		input?.focus();
		input?.select();
	}
</script>

<details class="ticket-links">
	<summary>
		Links por entrada ({links.length}){#if pending}{` · ${pending} sin mandar`}{/if}
	</summary>
	<ul class="orders">
		{#each orders as o (o.orderId)}
			<li class="order">
				<div class="head">
					<small class="kv-note">{o.order}</small>
					{#if o.state === 'pending'}
						<Badge tone="warn">Sin mandar</Badge>
						{#if canSend}
							<form
								method="POST"
								action="?/sendOrder"
								use:enhance={() => {
									sending = o.orderId;
									notice = null;
									return async ({ result, update }) => {
										sending = '';
										/** @type {{ ok: boolean, message: string } | null} */
										const data =
											result.type === 'success' || result.type === 'failure'
												? /** @type {{ ok: boolean, message: string } | null} */ (
														result.data?.sendOrder ?? null
													)
												: null;
										if (data) notice = { order: o.orderId, ok: data.ok, message: data.message };
										if (result.type === 'success') await invalidateAll();
										else await update({ reset: false, invalidateAll: false });
									};
								}}
							>
								<input type="hidden" name="order" value={o.orderId} />
								<Button
									type="submit"
									variant="secondary"
									size="small"
									icon={Send}
									busy={sending === o.orderId}>Mandar ahora</Button
								>
							</form>
						{/if}
					{:else if o.state === 'failed'}
						<Badge tone="bad">No salió</Badge>
					{/if}
				</div>
				{#if notice?.order === o.orderId}
					<Notice tone={notice.ok ? 'ok' : 'error'} compact>{notice.message}</Notice>
				{/if}
				<ul>
					{#each o.tickets as l (l.key)}
						<li>
							<div class="who">
								<strong>{l.holderName || `Entrada ${l.ticket}`}</strong>
								{#if o.tickets.length > 1}<small class="kv-note">Entrada {l.ticket}</small>{/if}
							</div>
							{#if l.used}<Badge tone="ok">Respondió</Badge>{/if}
							<Button variant="secondary" size="small" icon={Copy} on:click={() => copy(l)}
								>{copied === l.key ? 'Copiado' : 'Copiar link'}</Button
							>
							{#if manual === l.key}
								<div class="manual">
									<Field label="Link" id="link-entrada-{l.key}" value={l.url} />
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			</li>
		{/each}
	</ul>
</details>

<style>
	.ticket-links summary {
		cursor: pointer;
		font-weight: 700;
	}
	ul {
		list-style: none;
		margin: var(--space-2xs) 0 0;
		padding: 0;
		display: grid;
		gap: var(--space-2xs);
	}
	.orders {
		gap: var(--space-s);
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2xs) var(--space-s);
	}
	.head .kv-note {
		margin: 0;
	}
	.head form {
		display: contents;
	}
	li li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2xs) var(--space-s);
	}
	.who {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1 1 12rem;
		overflow-wrap: anywhere;
	}
	.who .kv-note {
		margin: 0;
	}
	.manual {
		flex-basis: 100%;
	}
</style>
