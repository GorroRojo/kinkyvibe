# Auditoría de dependencias, diciembre 2026

Fecha: 2026-12-09, sobre `main` en `18e9437`. GitHub avisaba 14 alertas de Dependabot (1 crítica,
4 altas, 6 moderadas, 3 bajas). La API de alertas de Dependabot no está disponible para las
sesiones (403), así que la lista sale de `npm audit` sobre el mismo `main`: 14 paquetes afectados
(1 crítico, 5 altos, 7 moderados, 1 bajo; `npm audit` cuenta por paquete, Dependabot por aviso).

Acá no van detalles de cómo aprovechar nada: el repo es público. Cada aviso tiene su enlace a
GitHub Advisories en `npm audit`.

## Resumen

| Paquete                                                          | De → a          | Severidad          | Dónde corre                         | ¿Alcanzable?                                                                   | Arreglo                                                                    |
| ---------------------------------------------------------------- | --------------- | ------------------ | ----------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `cross-spawn`                                                    | 7.0.6 → 7.1.2   | crítica, alta      | dev (lo usa `eslint` 8)             | No: solo afecta a Windows y nada del público le llega                          | #833 (solo lockfile)                                                       |
| `@sveltejs/kit`                                                  | 2.70.3 → 2.70.4 | moderada (2)       | Worker                              | Sí (uno de los dos es de adapter-node, que no usamos)                          | #819                                                                       |
| `@sveltejs/adapter-cloudflare`                                   | 7.2.9 → 7.2.10  | moderada           | build (`_redirects`)                | Poco: solo con redirecciones prerenderizadas                                   | #819                                                                       |
| `ws` (vía `miniflare` ← `wrangler`)                              | 8.21.0 → 8.23.1 | alta (×3 paquetes) | dev (`wrangler dev`, E2E)           | No: no va en el Worker                                                         | #832: `wrangler` 4.156.2 → 4.171.0 (y TypeScript 5.3.3 → 5.7.3, ver abajo) |
| `dompurify`                                                      | 3.4.17 → 3.5.1  | alta, moderada     | navegador (vista previa del editor) | No: es un modo (`SAFE_FOR_TEMPLATES`) que no usamos                            | #823                                                                       |
| `satori`                                                         | 0.32.0 → 0.33.5 | moderada           | Worker (imágenes para compartir)    | En parte: recibe texto del CMS, pero su SVG se pasa a JPEG y nunca se sirve    | #834, borrador «needs gorrite» (0.x minor = major)                         |
| `cookie` (de `@sveltejs/kit` 2)                                  | 0.6.0 → 0.7.2   | baja               | Worker                              | En la práctica no: los nombres, paths y dominios de nuestras cookies son fijos | #835, borrador «needs gorrite» (`overrides`, kit 2 no lo sube)             |
| `@sveltejs/kit`, avisos de funciones remotas                     | 2.x → >3.1.0    | alta, moderada     | Worker                              | No: no usamos funciones remotas (`*.remote.js`)                                | Sin PR: pide SvelteKit 3 (major)                                           |
| `@sveltejs/kit`, dos avisos bajos                                | 2.x → 3.0+      | baja (2)           | Worker                              | Posible: usamos `use:enhance` en muchos formularios; impacto bajo              | Sin PR: pide SvelteKit 3 (major)                                           |
| `glob`, `rimraf`, `flat-cache`, `file-entry-cache` (←`eslint` 8) | varias          | moderada (×5)      | dev (lint)                          | No: nada del público llega a la configuración de eslint                        | Sin PR propio: pide `eslint` 10 (major), ya está el #659 de Dependabot     |

## Notas

- **wrangler y TypeScript (#832).** Desde 4.171, `wrangler` pide `@cloudflare/workers-types`
  ≥ 5.20261201.1, cuyos tipos necesitan TypeScript ≥ 5.7 (con 5.3.3 svelte-check da dos errores
  dentro de `node_modules`). 5.7.3 es la menor que alcanza y suma un solo error nuestro (un `??`
  que nunca se usaba en `GlosarioItem.svelte`, arreglado sin cambiar nada visible). TypeScript 5.9
  suma 27 errores: queda para otro PR.
- **Dependabot #728** (grupo minor/patch, incluye `dompurify` y `wrangler` 4.171) tiene la CI en
  rojo; probablemente choca con lo mismo de TypeScript. #823 y #832 cubren su parte de seguridad.
- **SvelteKit 3 y eslint 10** son los dos majors que cierran lo que queda. Ninguno de esos avisos
  es alcanzable hoy, así que no apuran.
- Cada PR corrió completos `npm run lint`, `npx vitest run`, `npm run build` y
  `node scripts/svelte-check-ratchet.js` (resultados en cada PR).
