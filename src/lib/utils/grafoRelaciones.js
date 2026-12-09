/**
 * Las relaciones que dibuja el grafo de los objetos (prototipo `grafo_objetos`), cada una con su
 * casilla: qué `kind` de `edges` junta y si arranca prendida. Las usan la consulta
 * (src/lib/server/contenido/grafo.js) y la página (/grafo).
 *
 * - `enlaza`: lo que enlaza el texto (corchetes dobles, arroba, numeral), «Lo que enlaza acá»;
 * - `persona`: evento o material → perfil (quién organiza, participa…);
 * - `lugar`: evento → perfil de tipo lugar («Sucede en»);
 * - `partes`: evento → su parte (`parte`) y etiqueta → su madre en la Kinkipedia (`hijo_de`);
 * - `relacionada`: etiqueta ↔ etiqueta (`relacionada_con`);
 * - `etiqueta`: lo que tiene cada etiqueta. Son miles, así que arranca apagada.
 */

/** @typedef {{ id: string, kinds: string[], label: string, on: boolean }} GraphRelation */

/** @type {readonly GraphRelation[]} */
export const GRAPH_RELATIONS = Object.freeze([
	{ id: 'enlaza', kinds: ['enlaza'], label: 'Enlaces en los textos', on: true },
	{ id: 'persona', kinds: ['persona'], label: 'Quién organiza o participa', on: true },
	{ id: 'lugar', kinds: ['lugar'], label: 'Dónde es', on: true },
	{ id: 'partes', kinds: ['parte', 'hijo_de'], label: 'Partes y subtemas', on: true },
	{ id: 'relacionada', kinds: ['relacionada_con'], label: 'Temas relacionados', on: true },
	{ id: 'etiqueta', kinds: ['etiqueta'], label: 'Etiquetas', on: false }
]);
