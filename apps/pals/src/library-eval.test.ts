// NS-283: the library's retrieval, measured on fixed how-to questions from this repository's docs.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { evaluate, QUESTIONS } from "./library-eval.ts";

const REPO = join(import.meta.dir, "../../..");

test("fixed how-to questions find the document that answers them; the hit rate holds its floor (NS-283)", () => {
  // Every question names a source that exists, so the eval cannot rot into asking about deleted docs.
  for (const { source } of QUESTIONS) for (const s of [source].flat()) if (s !== "pals manual") expect(existsSync(join(REPO, s))).toBe(true);
  const { rate, hits } = evaluate(REPO);
  const missed = hits.filter((h) => !h.hit).map((h) => `${h.q} → ${h.got.join(", ") || "nothing"}`);
  expect(missed).toEqual([]);
  expect(rate).toBe(100);
  // Words that frame a question ("the difference between") do not drown its subject.
  expect(hits.find((h) => h.q.includes("pilot and a runner"))?.got[0]).toBe("docs/project-faq.md");
});
