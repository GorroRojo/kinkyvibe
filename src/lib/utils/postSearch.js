/**
 * Pure helpers for the PostList search (tag picker + free text).
 * Kept free of Svelte/SvelteKit imports so they can be unit tested.
 */
import { foldText as normalizeText } from './text.js';

/** Lowercases and strips diacritics so "Córdoba" matches "cordoba" (foldText in text.js). */
export { normalizeText };

/**
 * Resolves an alias (or unknown id) to its canonical tag id.
 * @param {TagManager} tm
 * @param {string} id
 * @returns {string}
 */
export function canonicalTag(tm, id) {
	return tm.get(id)?.id ?? id;
}

/**
 * Canonical ids of a post's tags plus all their ancestors.
 * @param {TagManager} tm
 * @param {string[]} tags
 * @returns {Set<string>}
 */
export function expandTags(tm, tags = []) {
	const res = new Set();
	for (const t of tags) {
		const tag = tm.get(t);
		const id = tag?.id ?? t;
		res.add(id);
		for (const p of tag?.getAllParents?.() ?? []) res.add(canonicalTag(tm, p));
	}
	res.delete('root');
	return res;
}

/**
 * Per-TagManager memo of what the search derives from each post, so typing or
 * picking a tag doesn't re-expand every post's tag ancestry and re-normalize every
 * title/summary on each keystroke. Keyed by the post's `meta` object (posts and tag
 * managers are never mutated after they're built; new ones get new entries and the
 * old ones are garbage collected with their keys).
 * @type {WeakMap<object, {tags: WeakMap<object, Set<string>>, hay: WeakMap<object, string>, norm: Map<string, string>}>}
 */
const memo = new WeakMap();
/** @param {TagManager} tm */
function memoFor(tm) {
	let m = memo.get(tm);
	if (!m) memo.set(tm, (m = { tags: new WeakMap(), hay: new WeakMap(), norm: new Map() }));
	return m;
}

/**
 * `expandTags` of a post's tags, memoized.
 * @param {TagManager} tm
 * @param {*} post
 * @returns {Set<string>}
 */
function postTags(tm, post) {
	const meta = post?.meta;
	if (!meta || typeof meta != 'object') return expandTags(tm, meta?.tags);
	const m = memoFor(tm).tags;
	let res = m.get(meta);
	if (!res) m.set(meta, (res = expandTags(tm, meta.tags)));
	return res;
}

/**
 * `normalizeText` for tag names/aliases, memoized (a few hundred distinct strings).
 * @param {TagManager} tm
 * @param {string} s
 */
function normName(tm, s) {
	const m = memoFor(tm).norm;
	let res = m.get(s);
	if (res === undefined) m.set(s, (res = normalizeText(s)));
	return res;
}

/**
 * @param {TagManager} tm
 * @param {*} post
 * @returns {string}
 */
function haystack(tm, post) {
	const meta = post?.meta;
	if (!meta || typeof meta != 'object') return buildHaystack(tm, meta);
	const m = memoFor(tm).hay;
	let res = m.get(meta);
	if (res === undefined) m.set(meta, (res = buildHaystack(tm, meta)));
	return res;
}

/**
 * @param {TagManager} tm
 * @param {*} meta
 * @returns {string}
 */
function buildHaystack(tm, meta = {}) {
	meta = meta ?? {};
	return normalizeText(
		[
			meta.title,
			meta.summary,
			...(meta.authors ?? []),
			...(meta.tags ?? []).map((/**@type string*/ t) => tm.get(t)?.visible_name ?? t)
		].join(' ')
	);
}

/**
 * How many of `posts` each tag (canonical id) would keep if it were added to the filter: the post
 * has it or one of its descendants, as `filterPosts` filters. A tag kept by every post wouldn't
 * change the results.
 * @param {Array<{meta: {tags?: string[]}}>} posts
 * @param {TagManager} tm
 * @returns {Map<string, number>}
 */
export function tagCoverage(posts, tm) {
	/** @type {Map<string, number>} */
	const res = new Map();
	for (const post of posts) {
		for (const t of postTags(tm, post)) res.set(t, (res.get(t) ?? 0) + 1);
	}
	return res;
}

/**
 * Las etiquetas (ids del árbol, madres incluidas) que tienen todas las publicaciones, ellas o una
 * hija: sumarlas al filtro no cambiaría nada. Vacío sin publicaciones.
 * @param {{ meta: { tags?: string[] } }[]} posts
 * @param {TagManager} tm
 * @returns {Set<string>}
 */
export function tagsWithoutEffect(posts, tm) {
	const res = new Set();
	if (posts.length == 0) return res;
	for (const [tag, n] of tagCoverage(posts, tm)) if (n >= posts.length) res.add(tag);
	return res;
}

/**
 * Filters posts by selected tags (AND, hierarchy-aware, alias-aware) and
 * free text (every word must appear in title, summary, authors or tag names).
 * @template {{meta: {tags?: string[], title?: string, summary?: string, authors?: string[]}}} P
 * @param {P[]} posts
 * @param {{tags?: string[], text?: string}} search
 * @param {TagManager} tm
 * @returns {P[]}
 */
export function filterPosts(posts, { tags = [], text = '' }, tm) {
	const wanted = [...new Set(tags.map((t) => canonicalTag(tm, t)))];
	const words = normalizeText(text).split(/\s+/).filter(Boolean);
	if (wanted.length == 0 && words.length == 0) return posts;
	return posts.filter((post) => {
		if (wanted.length > 0) {
			const expanded = postTags(tm, post);
			if (!wanted.every((t) => expanded.has(t))) return false;
		}
		if (words.length > 0) {
			const hay = haystack(tm, post);
			if (!words.every((w) => hay.includes(w))) return false;
		}
		return true;
	});
}

/**
 * Map of canonical tag id -> alias names (from `aka` and `aliasOf` entries).
 * @param {TagManager} tm
 * @returns {Map<string, string[]>}
 */
export function aliasIndex(tm) {
	/** @type {Map<string, string[]>} */
	const res = new Map();
	const add = (/**@type string*/ id, /**@type string*/ alias) => {
		const list = res.get(id) ?? [];
		if (alias != id && !list.includes(alias)) list.push(alias);
		res.set(id, list);
	};
	for (const [id, tag] of tm.entries()) {
		if (tag?.aliasOf) add(tag.aliasOf, id);
		for (const a of tag?.aka ?? []) add(id, a);
	}
	return res;
}

/**
 * @typedef {Object} TagSuggestion
 * @prop {string} id canonical tag id
 * @prop {string} name visible name
 * @prop {number} count posts (among the current tag-filtered ones) that would remain
 * @prop {string} [alias] alias that matched the query, when it wasn't the name
 * @prop {number} score lower is better
 */

/**
 * Tags present in `posts` (including ancestors of their tags), with counts,
 * matching `text` by name or alias, ordered by relevance.
 * `posts` should already be filtered by the currently selected tags.
 * @param {Array<{meta: {tags?: string[]}}>} posts
 * @param {{selected?: string[], text?: string, limit?: number, aliases?: Map<string,string[]>}} opts
 * @param {TagManager} tm
 * @returns {TagSuggestion[]}
 */
export function suggestTags(posts, { selected = [], text = '', limit = 12, aliases }, tm) {
	const sel = new Set(selected.map((t) => canonicalTag(tm, t)));
	/** @type {Map<string, number>} */
	const counts = new Map();
	for (const post of posts) {
		for (const id of postTags(tm, post)) {
			counts.set(id, (counts.get(id) ?? 0) + 1);
		}
	}
	const q = normalizeText(text);
	const aliasMap = aliases ?? aliasIndex(tm);
	/** @type {TagSuggestion[]} */
	const res = [];
	for (const [id, count] of counts) {
		if (sel.has(id)) continue;
		// A tag every post already has would not narrow anything down.
		if (posts.length > 1 && count == posts.length) continue;
		const name = tm.get(id)?.visible_name ?? id;
		if (q == '') {
			// Without a query, specific tags go first and broad groups
			// (lugar, idioma, tipo de material...) last.
			const tag = tm.get(id);
			const score = tag?.parents?.includes('root') ? 1 : tag?.children?.length ? 0.5 : 0;
			res.push({ id, name, count, score });
			continue;
		}
		let best = Infinity;
		/** @type {string|undefined} */
		let alias;
		for (const candidate of [name, id, ...(aliasMap.get(id) ?? [])]) {
			const n = normName(tm, candidate);
			let score = Infinity;
			if (n == q) score = 0;
			else if (n.startsWith(q)) score = 1;
			else if (n.split(/[\s/-]+/).some((w) => w.startsWith(q))) score = 2;
			else if (n.includes(q)) score = 3;
			// aliases rank slightly below the tag's own name
			if (candidate != name && candidate != id) score += 0.5;
			if (score < best) {
				best = score;
				alias = candidate != name && candidate != id ? candidate : undefined;
			}
		}
		if (best < Infinity) res.push({ id, name, count, alias, score: best });
	}
	res.sort((a, b) => a.score - b.score || b.count - a.count || a.name.localeCompare(b.name, 'es'));
	return res.slice(0, limit);
}

/**
 * Reads `?tags=a,b&q=texto` (param names configurable) from a URL.
 * @param {URL} url
 * @param {{tags?: string, q?: string}} [names]
 * @returns {{tags: string[], text: string}}
 */
export function readSearchParams(url, names = {}) {
	const { tags = 'tags', q = 'q' } = names;
	return {
		tags: (url.searchParams.get(tags) ?? '')
			.split(',')
			.map((t) => t.trim())
			.filter(Boolean),
		text: url.searchParams.get(q) ?? ''
	};
}

/**
 * Returns a copy of `url` with the search state written into it
 * (empty values remove the param).
 * @param {URL} url
 * @param {{tags: string[], text: string}} state
 * @param {{tags?: string, q?: string}} [names]
 * @returns {URL}
 */
export function writeSearchParams(url, { tags, text }, names = {}) {
	const { tags: tagsName = 'tags', q = 'q' } = names;
	const next = new URL(url);
	if (tags.length > 0) next.searchParams.set(tagsName, tags.join(','));
	else next.searchParams.delete(tagsName);
	if (text.trim() != '') next.searchParams.set(q, text);
	else next.searchParams.delete(q);
	// keep the list readable: ?tags=a,b instead of ?tags=a%2Cb
	next.search = next.search.replace(/%2C/gi, ',');
	return next;
}
