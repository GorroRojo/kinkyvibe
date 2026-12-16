<script>
	/**
	 * «En la tienda» (docs/tienda.md, «En el sitio»): productos con stock de la tienda en la página
	 * de un perfil (por sus marcas) o de un término de la Kinkipedia (por sus categorías). Lo arma
	 * el servidor desde el espejo (src/lib/server/tienda/vidriera.js); sin productos o con el
	 * interruptor `tienda` apagado, `null` y no se ve. Solo links: anda sin JS.
	 *
	 * Props: `showcase` ({ products: { name, url, price, image }[], moreUrl } | null).
	 */
	import { ArrowRight, ShoppingBag } from '@lucide/svelte';
	import { formatARS } from '$lib/utils/money.js';

	/** @type {import('$lib/server/tienda/vidriera.js').Showcase | null | undefined} */
	export let showcase = null;
</script>

{#if showcase?.products.length}
	<section class="en-la-tienda content" aria-labelledby="en-la-tienda-titulo">
		<h2 class="like-h3" id="en-la-tienda-titulo">
			<ShoppingBag size="1em" aria-hidden="true" /> En la tienda
		</h2>
		<ul>
			{#each showcase.products as p (p.url)}
				<li>
					<a href={p.url} rel="noopener">
						{#if p.image}
							<img src={p.image} alt="" loading="lazy" decoding="async" width="240" height="240" />
						{:else}
							<span class="sin-foto" aria-hidden="true"><ShoppingBag size="2em" /></span>
						{/if}
						<span class="nombre">{p.name}</span>
						{#if p.price !== null}<span class="precio">{formatARS(p.price)}</span>{/if}
					</a>
				</li>
			{/each}
		</ul>
		<p class="mas">
			<a href={showcase.moreUrl} rel="noopener"
				>Ver todo en la tienda <ArrowRight size="1em" aria-hidden="true" /></a
			>
		</p>
	</section>
{/if}

<style>
	.en-la-tienda {
		margin-block: 1.5em;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: var(--space-3xs);
	}
	/* Solo el margen de arriba y abajo: el de los costados lo pone `.content` (centrado). */
	ul {
		list-style: none;
		margin-block: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(9.5em, 1fr));
		gap: var(--space-xs);
	}
	/* Sin el «+» ni el margen de los ítems del texto (`.content li`, style.scss). */
	.en-la-tienda li {
		margin: 0;
		min-width: 0;
	}
	.en-la-tienda li::before {
		content: none;
	}
	li a {
		display: flex;
		flex-direction: column;
		gap: var(--space-3xs);
		height: 100%;
		box-sizing: border-box;
		padding: var(--space-2xs);
		background: var(--surface);
		border-radius: var(--radius-l);
		box-shadow: var(--shadow-1);
		color: var(--ink);
		text-decoration: none;
	}
	li a:hover {
		box-shadow: var(--shadow-2);
	}
	li a:focus-visible {
		outline: 3px solid var(--2);
		outline-offset: 2px;
	}
	img,
	.sin-foto {
		width: 100%;
		aspect-ratio: 1;
		object-fit: cover;
		border-radius: var(--radius-m);
		background: var(--2-tint);
	}
	.sin-foto {
		display: grid;
		place-items: center;
		color: var(--2-dark);
	}
	.nombre {
		font-size: var(--text-sm);
		font-weight: 700;
		line-height: 1.25;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.precio {
		margin-top: auto;
		font-size: var(--text-sm);
		color: var(--muted);
	}
	.mas {
		margin-block: var(--space-xs) 0;
	}
	.mas a {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3xs);
		min-height: var(--tap);
		font-weight: 700;
	}
</style>
