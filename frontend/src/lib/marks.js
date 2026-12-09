/**
 * Map verified claims back onto the response text so they can be marked inline.
 * Claims are rewritten by the analyzer (atomic, pronouns resolved), so we match
 * each claim to the sentence with the highest word overlap.
 */

const STOP = new Set(
  "the a an is are was were of to in and or for on at by with from as that this it its be been has have had which who what when where how than then".split(" "),
);
const SEVERITY = { contradicted: 3, unclear: 2, recent: 1.5, supported: 1 };

function words(text) {
  return (String(text).toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => w.length > 1 && !STOP.has(w));
}

export function splitSentences(text) {
  const out = [];
  const re = /[^.!?]+(?:[.!?]+(?=\s|$)|$)\s*/g;
  let m;
  while ((m = re.exec(text)) && m[0]) {
    out.push({ text: m[0], start: m.index });
    if (re.lastIndex === m.index) re.lastIndex++;
  }
  return out.length ? out : [{ text, start: 0 }];
}

/** Returns [{ text, refs: [claimIndex], verdict }] covering the whole response, plus unplaced claim indexes. */
export function markResponse(response, claims) {
  const sentences = splitSentences(response).map((s) => ({ ...s, refs: [], verdict: null }));
  const unplaced = [];

  claims.forEach((claim, i) => {
    const cw = new Set(words(claim.claim));
    if (!cw.size) return unplaced.push(i);
    let best = -1;
    let bestScore = 0;
    sentences.forEach((s, j) => {
      const sw = new Set(words(s.text));
      let hit = 0;
      cw.forEach((w) => sw.has(w) && hit++);
      const score = hit / cw.size;
      if (score > bestScore) {
        bestScore = score;
        best = j;
      }
    });
    if (best < 0 || bestScore < 0.34) return unplaced.push(i);
    const s = sentences[best];
    s.refs.push(i);
    const v = claim.too_recent ? "recent" : claim.verdict; // too recent: its own neutral mark
    if (!s.verdict || SEVERITY[v] > SEVERITY[s.verdict]) s.verdict = v;
  });

  return { sentences, unplaced };
}
