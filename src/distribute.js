// Verteilung der Wunschzettel.
//
// Eingabe: Personen mit ihren Zettel-IDs, z. B. [{ id: "p1", slips: ["s1", "s2"] }, ...]
// Ausgabe: eine Zuteilung pro Zettel: [{ slip, author, recipient }, ...]
//
// Regeln, nach Wichtigkeit:
//   1. Niemand bekommt einen eigenen Zettel (harte Regel).
//   2. Alle bekommen etwa gleich viele Zettel (Unterschied höchstens 1, wo möglich).
//   3. Zettel derselben Person gehen möglichst an verschiedene Personen.
//   4. Gegenseitige Paare (A erfüllt Wünsche von B und B von A) werden vermieden.
//
// Verfahren: zufällige Greedy-Zuteilung (Zettel von Personen mit vielen Zetteln
// zuerst, jeweils an die bisher am wenigsten belastete passende Person),
// mehrfach wiederholt; die Zuteilung mit der besten Bewertung gewinnt.

export function distribute(people, { tries = 400, random = Math.random } = {}) {
  const ids = people.map((p) => p.id);
  if (ids.length < 2) throw new Error("Mindestens zwei Personen nötig");
  const count = Object.fromEntries(people.map((p) => [p.id, p.slips.length]));
  const slips = people.flatMap((p) => p.slips.map((slip) => ({ slip, author: p.id })));

  let best = null;
  let bestScore = Infinity;

  for (let t = 0; t < tries; t++) {
    const order = slips
      .map((s) => ({ ...s, k: random() }))
      .sort((a, b) => count[b.author] - count[a.author] || a.k - b.k);

    const load = Object.fromEntries(ids.map((i) => [i, 0]));
    const pair = {};
    const out = [];

    for (const s of order) {
      const candidates = ids
        .filter((i) => i !== s.author)
        .map((i) => ({
          i,
          load: load[i],
          dup: pair[s.author + ">" + i] || 0,
          mutual: pair[i + ">" + s.author] ? 1 : 0,
          r: random(),
        }))
        .sort((a, b) => a.load - b.load || a.dup - b.dup || a.mutual - b.mutual || a.r - b.r);

      const recipient = candidates[0].i;
      load[recipient]++;
      pair[s.author + ">" + recipient] = (pair[s.author + ">" + recipient] || 0) + 1;
      out.push({ slip: s.slip, author: s.author, recipient });
    }

    const loads = Object.values(load);
    const spread = Math.max(...loads) - Math.min(...loads);
    let dup = 0;
    let mutual = 0;
    for (const key in pair) {
      dup += pair[key] - 1;
      const [a, b] = key.split(">");
      if (pair[b + ">" + a]) mutual++;
    }
    const score = spread * 10000 + dup * 100 + mutual;
    if (score < bestScore) {
      bestScore = score;
      best = out;
    }
    if (score === 0) break;
  }
  return best;
}
