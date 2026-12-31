// NS-1070: what is read out of every item's text is found by less work, and is the same.
import { expect, test } from "bun:test";
import { namesIn } from "./current.ts";
import { citedPaths } from "./domains.ts";

/** Texts of pieces that meet in every way: ids beside letters, dashes and dots, and paths that begin, end and break off. */
function texts(pieces: string[], many: number): string[] {
  let seed = 11;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  return Array.from({ length: many }, () => Array.from({ length: 1 + pick(9) }, () => pieces[pick(pieces.length)]).join(""));
}

test("the items a text names are its words that are ids, however the ids are written", () => {
  const plain = ["NS-3", "NS-36", "T2-1", "C1", "C10", "a-lamp", "NS-3-b", "ns-3"];
  const names = namesIn([...plain, "v1.2"]);
  for (const t of texts([...plain, "v1.2", " ", " ", "-", "x", "_", "(", ".", "6", "é"], 20_000)) {
    const said = [...new Set([...(t.match(/[\w-]+/g) ?? []).filter((w) => plain.includes(w)), ...(/(?<![\w-])v1\.2(?![\w-])/.test(t) ? ["v1.2"] : [])])];
    expect([t, names({ id: "", what: t })]).toEqual([t, said.join(" ")]);
  }
  expect(names({ id: "NS-3", what: "NS-3 needs C10, not NS-366 nor C100" })).toBe("C10");
  // Many ids of a repository's own spelling: each word is looked at, as it was.
  const slugs = Array.from({ length: 300 }, (_, n) => `lamp-${n}-x`);
  expect(namesIn(slugs)({ id: "", what: "after lamp-7-x and lamp-7-xy, lamp-299-x" })).toBe("lamp-7-x lamp-299-x");
});

test("ids of more than one word are found where a pattern for each would find them, and thousands take no longer than the text (NS-1090)", () => {
  const odd = ["fights/a-thief", "fights/a-thief-wins", "fights", "a/b", "a/b/c", "v1.2", "1.2", "The lamp", ".hidden", "(x)", "b/c", "fights/a-thief.2"];
  const names = namesIn(odd);
  const by = odd.filter((id) => !/^[\w-]+$/.test(id)).map((id) => [id, new RegExp(`(?<![\\w-])${RegExp.escape(id)}(?![\\w-])`)] as const);
  for (const t of texts([...odd, "/", " ", " ", "-", "x", ".", "é", "lamp", "thief"], 20_000)) {
    const words = [...new Set((t.match(/[\w-]+/g) ?? []).filter((w) => w === "fights"))];
    expect([t, names({ id: "", what: t })]).toEqual([t, [...words, ...by.filter(([, it]) => it.test(t)).map(([id]) => id)].join(" ")]);
  }
  const many = namesIn(Array.from({ length: 3_000 }, (_, n) => `part-${n % 300}/what-it-does-${n}`));
  const began = performance.now();
  for (let k = 0; k < 3_000; k++) many({ id: "", what: `after part-${k % 300}/what-it-does-${k}, ${"the lamp is lit and nobody looks. ".repeat(8)}` });
  expect(performance.now() - began).toBeLessThan(1_000); // it was some 3 s
});

test("a text is said to have a path wherever the pattern finds one, and nowhere else", () => {
  const PATHS = /[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@*-]+)+\/?|[A-Za-z0-9_-]+\.(?:ts|tsx|js|mjs|py|md|toml|json)\b/;
  const found = [0, 0];
  for (const t of texts(["a", "B7", "_", "-", ".", "/", "@", "*", " ", ".ts", ".tsx", ".js", ".json", ".md", ":", "é", "//", "./"], 40_000)) {
    // What is only dots and slashes is no path when it is tidied, whoever finds it.
    const has = PATHS.exec(t)?.[0].replace(/\/+$/, "").replace(/^\.\//, "");
    if (has === "") continue;
    found[has ? 1 : 0]!++;
    expect([t, citedPaths(t).length > 0]).toEqual([t, !!has]);
  }
  expect(Math.min(...found)).toBeGreaterThan(5_000);
  expect(citedPaths("see src/a.ts:12, README.md and docs/x/")).toEqual(["src/a.ts", "README.md", "docs/x"]);
});
