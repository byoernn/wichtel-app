import { test } from "node:test";
import assert from "node:assert/strict";
import { distribute } from "../src/distribute.js";

const make = (counts) => counts.map((n, i) => ({ id: "p" + i, slips: Array.from({ length: n }, (_, k) => `p${i}-${k}`) }));

for (const counts of [[1, 1], [3, 3, 3, 3], [2, 1, 3, 1, 2, 1], [5, 1, 1], Array(25).fill(2)]) {
  test(`Verteilung ${counts.join(",")}`, () => {
    for (let run = 0; run < 50; run++) {
      const people = make(counts);
      const out = distribute(people);
      const total = counts.reduce((a, b) => a + b, 0);
      assert.equal(out.length, total, "jeder Zettel genau einmal");
      assert.equal(new Set(out.map((a) => a.slip)).size, total);
      for (const a of out) assert.notEqual(a.author, a.recipient, "nie der eigene Zettel");
      const load = {};
      for (const p of people) load[p.id] = 0;
      for (const a of out) load[a.recipient]++;
      const L = Object.values(load);
      // gleichmäßig, außer wenn eine Person so viele Zettel hat, dass es nicht geht
      if (Math.max(...counts) <= total / counts.length + 1) assert.ok(Math.max(...L) - Math.min(...L) <= 1, JSON.stringify(load));
    }
  });
}

test("weniger als zwei Personen", () => {
  assert.throws(() => distribute(make([3])));
});
