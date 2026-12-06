// Fund-name matching shared by the Worker (CAS, fund details) and the browser (holdings).

export const tokens = (s) => s.toLowerCase()
  .replace(/\(.*?\)/g, ' ')
  .replace(/(multi|mid|small|large|flexi)cap/g, '$1 cap')
  .replace(/[^a-z0-9 ]/g, ' ')
  .split(/\s+/)
  .filter((t) => t && !['fund', 'direct', 'plan', 'growth', 'option', 'the', 'india', 'formerly'].includes(t));

/** Best match for `name` among `candidates` (by a `key` getter), or null. */
export function matchName(name, candidates, key = (x) => x) {
  const ta = tokens(name);
  const a = new Set(ta);
  let best = null;
  for (const c of candidates) {
    const tb = tokens(key(c));
    const b = new Set(tb);
    // Same fund house (first word) and at most one word different overall:
    // keeps "Kotak Mid Cap" apart from "Kotak Multi Cap", "Axis Mid Cap" from "Nippon Growth Mid Cap".
    if (!ta.length || ta[0] !== tb[0]) continue;
    const shared = [...a].filter((t) => b.has(t)).length;
    const diff = [...b].filter((t) => !a.has(t)).length + [...a].filter((t) => !b.has(t)).length;
    if (diff > 1 && !(shared >= 3 && diff <= 2)) continue;
    const score = shared * 2 - diff;
    if (!best || score > best.score) best = { item: c, score };
  }
  return best?.item ?? null;
}
