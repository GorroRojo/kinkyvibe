<script>
	//@ts-nocheck
	import { page } from '$app/stores';
	import SearchButton from './SearchButton.svelte';
	import { isSectionActive } from '$lib/utils/navigation.js';
	export let links;
	/** El interruptor `jerarquia_nav`: cada link trae su `tier` (src/lib/utils/siteNav.js). */
	export let jerarquia = false;
</script>

<nav aria-label="Secciones del sitio" class:jerarquia>
	<ul>
		{#each links as { icon, name, sub, href, target = undefined, tier = 'normal' }}
			<li
				class:current={isSectionActive($page.url.pathname, href)}
				class:principal={jerarquia && tier === 'principal'}
				class:secundaria={jerarquia && tier === 'secundaria'}
			>
				<a {href} {target}>
					<span>
						<span><svelte:component this={icon} size="1em" /></span>
						{name}
					</span>
					<small>{sub}</small>
				</a>
			</li>
		{/each}
	</ul>
	<SearchButton variant="fab" />
</nav>

<style lang="scss">
	nav {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 1em;
		margin-inline: auto;
		padding-inline: 1em;
		max-width: calc(1000px + 7em);
	}
	nav ul {
		padding: 0;
		display: flex;
		row-gap: 0.4em;
		justify-content: center;
		margin-inline: 0;
		flex: 1 1 auto;
		min-width: 0;
		max-width: 1000px;
	}

	nav li {
		list-style: none;
		max-width: 11em;
		/* padding-block: 0.4em; */
		width: 100%;
		height: 4em;
	}
	nav a {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		font-weight: bold;
		color: var(--1);
		font-size: 1.2em;
		flex: 1;
		/* border: 2px solid var(--1); */
		/* border-radius: 1em; */
		background: transparent;
		height: 100%;
		text-decoration: none;
		/* box-shadow: 0 0 .2em rgba(1,1,1,.3); */
		transition: 200ms;
		max-width: 20vw;
		overflow-x: visible;
		border-radius: var(--radius-m);

		/* el ícono y el nombre siempre en una línea (entre 1380 y 1470px el menú se angosta) */
		& > span {
			white-space: nowrap;
		}
		& > span > span {
			position: relative;
			top: 0.2em;
			margin-right: 0.3em;
		}
	}

	/* «Estás acá»: tarjeta blanca con sombra y texto violeta, como antes (pedido de gorrite,
	   5/10; el panel sigue con violeta sobre lila). */
	.current span {
		color: var(--2);
		--color: var(--2);
	}
	.current a {
		background: var(--surface);
		box-shadow: var(--shadow);
	}
	nav a span {
		--color: var(--1);
		color: var(--color);
		translate: 0 0.3em;
		transition: 100ms;
		text-decoration: none;
	}

	nav li:hover span,
	nav a:focus span {
		translate: 0 0;
	}
	/* El anillo de foco del sitio (style.scss), solo con teclado. Antes era
	   `2px solid var(--color)`, pero `--color` está en el <span> y no en el <a>: el contorno
	   quedaba inválido y el foco no se veía (WCAG 2.4.7). */
	nav a:focus {
		border: 0;
	}
	nav a:focus-visible {
		outline: var(--focus-ring);
		outline-offset: 2px;
	}

	nav li small {
		display: block;
		font-size: 0.6em;
		color: gray;
		scale: 0;
		transition: 100ms;
		white-space: nowrap;
	}
	nav li:hover small,
	nav a:focus small {
		scale: 1;
	}
	/* Interruptor `jerarquia_nav` (docs/estilo.md, «Jerarquía del menú»): el peso sigue a las
	   visitas. Los links del menú van en violeta (violeta = ir; el rosa queda para los botones);
	   «estás acá» sigue siendo la tarjeta blanca. Principal (Calendario): más grande y con su
	   subtítulo siempre a la vista. Secundarias (Kinkipedia, Tienda): más chicas, grises y sin
	   negrita, al final. */
	nav.jerarquia li:not(.current) a span {
		--color: var(--2-dark);
	}
	nav.jerarquia li.secundaria:not(.current) a span {
		--color: var(--muted);
	}
	nav.jerarquia li.principal a {
		font-size: 1.35em;
	}
	nav.jerarquia li.principal a > span {
		translate: 0 0;
	}
	nav.jerarquia li.principal small {
		scale: 1;
	}
	nav.jerarquia li.secundaria {
		max-width: 8em;
	}
	nav.jerarquia li.secundaria a {
		font-size: 1em;
		font-weight: normal;
	}
	nav.jerarquia li:not(.secundaria) + li.secundaria {
		margin-inline-start: var(--space-s);
	}
	/* 681–1024px: menú más compacto para que ninguna etiqueta se parta en dos líneas */
	@media screen and (min-width: 681px) and (max-width: 1024px) {
		nav {
			gap: 0.5em;
			padding-inline: 0.5em;
		}
		nav a {
			font-size: clamp(0.95em, 0.55em + 0.9vw, 1.2em);
			max-width: none;
			white-space: nowrap;
		}
	}
	@media screen and (max-width: 680px) {
		nav {
			position: fixed;
			bottom: 0;
			left: 0;
			right: 0;
			/* los 5 ítems reparten el ancho (el buscador es un FAB aparte, ver SearchButton) */
			gap: 0.25em;
			max-width: none;
			padding-inline: 0.5em max(0.5em, env(safe-area-inset-right));
			z-index: 2;
			background: var(--surface);
			/* lugar para la barra de gestos del celu */
			padding-bottom: env(safe-area-inset-bottom, 0px);
			font-size: 1em;
			ul {
				flex-wrap: nowrap;
				gap: 0.25em;
				li {
					flex: 1 1 0;
					min-width: 0;
					width: auto;
					height: 4em;
					&:hover span,
					a:hover span,
					a:focus {
						span {
							translate: 0 0.3em;
						}
					}
					/* &.current, */
					&.current {
						a {
							box-shadow: none;
						}
						span span {
							scale: 2;
							translate: 0 0.2em;
						}
					}
					a {
						border: 0;
						span {
							display: flex;
							flex-direction: column;
							/* width: 100%; */
							justify-items: center;
							align-items: center;
							font-size: 0.8em;

							span {
								color: var(--color);
								font-size: 1.2em;
								scale: 1.5;
								top: -1rem;
								margin-right: 0;
							}
						}
						small {
							display: none;
						}
					}
				}
			}
		}
	}
	@media screen and (max-width: 680px) {
		/* En la barra de abajo, el mismo tamaño para todas (cada una necesita su zona de toque):
		   la principal en negrita y con el ícono más grande, las secundarias en gris y sin negrita. */
		nav.jerarquia li.principal a,
		nav.jerarquia li.secundaria a {
			font-size: inherit;
		}
		nav.jerarquia li.principal a > span {
			translate: 0 0.3em;
		}
		nav.jerarquia li.principal:not(.current) a > span > span {
			scale: 1.8;
		}
		nav.jerarquia li:not(.principal) a > span {
			font-weight: normal;
		}
		nav.jerarquia li.secundaria {
			max-width: none;
		}
		nav.jerarquia li:not(.secundaria) + li.secundaria {
			margin-inline-start: 0;
		}
	}
	/* 341–400px: etiquetas un poco más chicas para que entren junto al botón de búsqueda */
	@media screen and (max-width: 400px) {
		nav ul li a > span {
			font-size: 0.7em;
			letter-spacing: -0.01em;
			& > span {
				font-size: 1.37em;
			}
		}
	}
	@media screen and (max-width: 340px) {
		nav ul li a span {
			color: transparent;
		}
		nav ul li a span span {
			top: -0.3em;
			scale: 2;
		}
		.current span span {
			top: -0.7em;
		}
		.current span,
		nav a:focus span,
		nav li:hover span {
			translate: 0 0.4em;
		}
	}
</style>
