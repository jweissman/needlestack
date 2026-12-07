// An eval for the library (NS-283): fixed how-to questions a person would ask, each with the document that answers
// it. The retrieval hit rate (the answering document among the passages a pal is given) is a tier-0 measure:
//   bun apps/pals/src/library-eval.ts [ROOT]      prints the rate, 0–100;  --why lists each question
// Whether a pal's answer names that source is the live half (test:pals:local).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consult, type Passage } from "./library.ts";

export interface Question {
  q: string;
  /** The documents (or "pals manual") whose passages answer it; any one is a hit. */
  source: string | string[];
}

/** Questions from this repository's docs, as a newcomer would put them. */
export const QUESTIONS: Question[] = [
  { q: "How do I adopt hs in a repository I already have?", source: "docs/adopt.md" },
  { q: "How do I put the gate in CI?", source: "docs/adopt.md" },
  { q: "How do I pin a version of hs?", source: "docs/release.md" },
  { q: "What is a ratchet?", source: "docs/ontology.md" },
  { q: "What is a pin, and how is it executable documentation?", source: ["docs/ontology.md", "docs/haystack/pins.md"] },
  { q: "What is the difference between a pilot and a runner?", source: "docs/project-faq.md" },
  { q: "Why are Haystack and Space Needle separate?", source: "docs/project-faq.md" },
  { q: "Why aren't remote Haystack commands arbitrary shell commands?", source: "docs/project-faq.md" },
  { q: "What is a receipt?", source: "docs/core-concepts.md" },
  { q: "How do I make a new pal?", source: "pals manual" },
  { q: "How do I chat with my pals in a browser?", source: "pals manual" },
  { q: "What does a pal do, at each depth?", source: "docs/pals/README.md" },
];

export interface Hit {
  q: string;
  source: string | string[];
  hit: boolean;
  got: string[];
}

/** Each question against the library over `root`, with the `most` passages a pal would be given. */
export function evaluate(root: string, questions = QUESTIONS, most = 3): { rate: number; hits: Hit[] } {
  const home = mkdtempSync(join(tmpdir(), "library-eval-"));
  try {
    const hits = questions.map(({ q, source }) => {
      const got = consult(home, [root], q, most).map((p: Passage) => p.source);
      const wants = [source].flat();
      const hit = got.some((s) => wants.some((w) => s === w || (w === "pals manual" && /manual|pals|help/i.test(s) && !s.includes("/"))));
      return { q, source, got, hit };
    });
    return { rate: Math.round((hits.filter((h) => h.hit).length / hits.length) * 100), hits };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const root = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? process.cwd();
  const { rate, hits } = evaluate(root);
  if (process.argv.includes("--why")) for (const h of hits) console.log(`${h.hit ? "✓" : "✗"} ${h.q}\n    wants ${[h.source].flat().join(" or ")}; got ${h.got.join(", ") || "nothing"}`);
  console.log(rate);
}
