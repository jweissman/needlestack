// Genes: named fragments of an agent's brief. hs evolve breeds them; hs work puts the promoted ones
// ([work] genes in .haystack) at the top of every brief it writes.

/** The gene pool: each a short instruction a small model can follow. Names are stable; texts may be refined. */
export const GENES: Record<string, string> = {
  "test-first": "Start by writing a failing test in the nearest existing *.test.ts file that shows the problem. Then change the code until it passes.",
  small: "Change as little as possible: usually one source file and one test file. Do not refactor or rename anything you were not asked to.",
  "verify-loop": "Before you finish, run `bun test` on the test files you touched and `bun check`, and fix anything they report. Repeat until both pass.",
  locate: "Before editing, find the function the item is about with grep (rg) and read it and its existing tests completely.",
  "done-when": "You are done only when: a test covers the change, the tests you touched pass, and `bun check` passes. Then stop and summarize in two lines.",
  examples: "Write at least two test cases: the case from the item, and one existing behaviour that must not change.",
  terse: "Do not explain at length. Make the change, run the checks, and summarize in at most three lines.",
  restate: "Before changing anything, write one sentence saying what behaviour must change and one saying what must stay the same, from the item's own words. Do exactly that, and not the opposite.",
  "read-pointers": "The brief lists files to look at. Open each of them first; they were chosen for this item.",
};

export const goalWith = (genes: string[], brief: string) =>
  genes.length ? `How to work (follow these):\n${genes.map((g) => `- ${GENES[g] ?? g}`).join("\n")}\n\n${brief}` : brief;

