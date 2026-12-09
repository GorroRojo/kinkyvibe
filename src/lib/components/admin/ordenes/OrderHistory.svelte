<script>
	/**
	 * Lo que se cambió con «Editar» en una compra (Ventas › Órdenes): «Editado por X el dd/mm» y,
	 * al abrirlo, cada cambio (quién, cuándo, cada dato: antes → después) con «Deshacer» en los que
	 * todavía no se deshicieron (`undoEdit`, $lib/server/admin/orderEdits.js). «Pasar la entrada»
	 * (`passed`) queda con sus datos y la marca «entrada pasada», sin «Deshacer».
	 *
	 * Un pase a otro evento («Pasar a otro evento…», orderMove.js) también se deshace acá: vuelve al
	 * evento de antes con los mismos controles; si pasa un límite, pregunta con `dialog` (el
	 * OverrideDialog de la página) y, si salió, va a Órdenes de ese evento.
	 *
	 * Props: `orderId`, `edits` (del más nuevo al más viejo) y `dialog`.
	 */
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { announceResult } from '$lib/admin/announce.js';
	import { orderMoved } from '$lib/admin/orderMoved.js';
	import { shortTime } from '$lib/admin/orderFormat.js';
	import { argDayMonth } from '$lib/utils/dates.js';
	import { showAnswer } from '$lib/utils/questions.js';

	export let orderId = '';
	/** @type {import('$lib/server/admin/orderEdits.js').OrderEdit[]} */
	export let edits = [];
	/** @type {import('$lib/components/admin/panel/OverrideDialog.svelte').default | undefined} */
	export let dialog = undefined;

	$: last = edits[0];
	/** «Dato:» (como AnswerList: «¿Qué comida?» no lleva los dos puntos). @param {string} label */
	const withColon = (label) => (/[?:]$/.test(label) ? label : `${label}:`);
	/** Un valor como se lee (un número con coma, una fecha dd/mm/aaaa); vacío, «—». */
	const shown = (/** @type {{ kind?: string }} */ c, /** @type {string} */ v) =>
		v ? showAnswer(c.kind, v) : '—';

	/** @type {import('@sveltejs/kit').SubmitFunction} */
	const undo =
		({ formElement }) =>
		async ({ result, update }) => {
			// La clave de los límites vale para un solo envío.
			formElement.querySelector('input[name=override]')?.remove();
			const data = /** @type {any} */ (
				result.type === 'success' || result.type === 'failure' ? result.data : null
			)?.orderEdit;
			if (data?.needsConfirmation && dialog) {
				const key = await dialog.ask(data.needsConfirmation, {
					title: 'No hay lugar para volver al evento de antes'
				});
				if (!key) return;
				const input = document.createElement('input');
				input.type = 'hidden';
				input.name = 'override';
				input.value = key;
				formElement.append(input);
				formElement.requestSubmit();
				return;
			}
			if (data?.ok && data.href) {
				announceResult(result, 'orderEdit');
				orderMoved.set({ slug: data.slug, message: data.message });
				await goto(data.href, { invalidateAll: true });
				return;
			}
			await update();
			announceResult(result, 'orderEdit');
		};
</script>

{#if last}
	<details class="history">
		<summary>Editado por {last.by} el {argDayMonth(last.at)}</summary>
		<ol>
			{#each edits as e (e.id)}
				<li class:undone={e.undone}>
					<div class="when">
						{shortTime(e.at)} · {e.by}{#if e.undoes}{' '}· deshizo un cambio{/if}
						{#if e.passed}
							<!-- «Pasar la entrada» no se deshace (pass.js). -->
							<span class="tag">entrada pasada</span>
						{:else if e.undone}
							<span class="tag">deshecho</span>
						{:else if e.changes.some((c) => c.key === 'move.refund' || c.key === 'move.refund_only')}
							<span class="tag">se devolvió plata: no se deshace</span>
						{:else if e.changes.some((c) => c.key === 'move.charge' || c.key === 'move.charge_paid')}
							<span class="tag">se cobra una diferencia: no se deshace</span>
						{:else if e.changes.some((c) => c.key === 'move.charge_cancelled')}
							<span class="tag">anuló una diferencia sin pagar: no se deshace</span>
						{:else}
							<form method="POST" action="?/undoEdit" use:enhance={undo}>
								<input type="hidden" name="order" value={orderId} />
								<input type="hidden" name="edit" value={e.id} />
								<button type="submit" class="link">Deshacer</button>
							</form>
						{/if}
					</div>
					<ul>
						{#each e.changes.filter((c) => !c.key.startsWith('pass.')) as c (c.key)}
							<li>
								<span class="label">{withColon(c.label)}</span>
								<del>{shown(c, c.before)}</del> → <ins>{shown(c, c.after)}</ins>
							</li>
						{/each}
					</ul>
				</li>
			{/each}
		</ol>
	</details>
{/if}

<style>
	.history {
		font-size: var(--text-sm);
	}
	summary {
		cursor: pointer;
		color: var(--muted);
	}
	ol {
		list-style: none;
		margin: var(--space-3xs) 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2xs);
	}
	ol > li {
		padding: var(--space-3xs) var(--space-2xs);
		border-left: 3px solid var(--line);
	}
	.undone {
		opacity: 0.65;
	}
	.when {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-2xs);
		color: var(--muted);
		font-size: var(--text-xs);
	}
	.when form {
		display: inline;
	}
	.link {
		font: inherit;
		background: none;
		border: 0;
		padding: 0;
		color: var(--link);
		text-decoration: underline;
		cursor: pointer;
	}
	.tag {
		font-style: italic;
	}
	ul {
		margin: 0.2rem 0 0;
		padding-left: 1rem;
		overflow-wrap: anywhere;
	}
	.label {
		color: var(--muted);
	}
	del {
		color: var(--muted);
	}
	ins {
		text-decoration: none;
		font-weight: 700;
	}
</style>
