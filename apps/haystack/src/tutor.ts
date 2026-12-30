// hs tutor: how to get more out of Haystack in this repository. It looks at which of Haystack's parts the
// repository already uses and teaches the next one, with a snippet made from this repository (its own test
// command, its own top-level directories), why it helps, and how to check it took. Read-only: it suggests.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { RunContext } from "./run-context.ts";
import { readAtlas } from "./facts.ts";
import type { Frame } from "./frame.ts";
import { readRegister } from "./register.ts";

export interface Lesson {
  widget: string;
  /** Already in use here. */
  learned: boolean;
  why: string;
  /** What to add, ready to paste or run. */
  try: string;
  check: string;
}

/** Top-level source directories that look like modules: candidates for a boundary. */
function moduleDirs(root: string): string[] {
  const out: string[] = [];
  for (const top of ["apps", "packages", "src", "lib"]) {
    const dir = join(root, top);
    if (!existsSync(dir)) continue;
    for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules") out.push(`${top}/${d.name}`);
  }
  return out.slice(0, 6);
}

export async function lessons(ctx: RunContext): Promise<Lesson[]> {
  const c = ctx.config;
  const { items } = await readRegister(ctx.root, c.register);
  const test = c.support?.test?.command ?? "bun test";
  const dirs = moduleDirs(ctx.root);
  const mods = dirs.map((d) => `${d.split("/").pop()} = "${d}/**"`).join(", ");
  // A provider's map and pins are a map and pins (NS-817).
  const given = Object.keys(c.provider ?? {}).length ? await readAtlas(ctx.root, c, items) : undefined;
  const hasPins = !!Object.keys(c.pin ?? {}).length || !!(c.atlas?.source && existsSync(join(ctx.root, c.atlas.source))) || !!given?.providers.some((p) => p.pins.length > 0);
  return [
    { widget: "register", learned: items.length > 0, why: "One list of what is wrong and what is wanted; every other widget reads it.", try: 'hs register add --id XX-1 --what "the first thing that is wrong" --kind defect --pri P2 --apply', check: "hs stats" },
    { widget: "support", learned: !!Object.keys(c.support ?? {}).length, why: "Your own commands by name, run the same way by you, CI and agents.", try: `[support.test]\ncommand = "${test}"\npermissions = ["repository:read"]`, check: "hs test" },
    { widget: "atlas and pins", learned: hasPins, why: "The feature map, with each claim bound to the test that proves it: the docs check themselves.", try: "## I. Product\n### A. Core\n- `core` What it does\n  - pin: does the main thing → test/core.test.ts › does the main thing", check: "hs verify" },
    { widget: "ratchet", learned: !!Object.keys(c.ratchet ?? {}).length, why: "A number that may only move one way: type errors, TODOs, file sizes. Adopt at today's value, never regress.", try: '[ratchet.todos]\ncommand = "grep -rn TODO src | wc -l"\nshell = true\nbaseline = "ratchets/todos.json"\ncompare = "nonincreasing"', check: "hs ratchets todos --update, then hs verify" },
    { widget: "measure", learned: !!Object.keys(c.measure ?? {}).length, why: "A number with history and a trend, watched and not judged.", try: '[measure.source_lines]\ncommand = "find src -name \'*.ts\' | xargs cat | wc -l"\nshell = true\nunit = "lines"', check: "hs measure" },
    {
      widget: "boundaries",
      learned: !!Object.keys(c.boundary ?? {}).length,
      why: "The architecture as a check: which parts may import which, and no cycles. Known crossings are a baseline that only shrinks.",
      try: `[boundary.architecture]\nmodules = { ${mods || 'core = "src/core/**", ui = "src/ui/**"'} }\nallow = { }   # e.g. ui = ["core"], core = []\nignore = ["**/*.test.ts"]\nbaseline = "ratchets/architecture.json"`,
      check: "hs boundaries --adopt, then hs verify",
    },
    { widget: "gate", learned: !!Object.keys(c.gate ?? {}).length, why: "A named list of requirements: what must hold before landing, the same locally and in CI.", try: '[gate.land]\nrequires = ["verify", "no open P0", "support:test"]', check: "hs gate land" },
    { widget: "streams", learned: !!Object.keys((c as { stream?: object }).stream ?? {}).length, why: "The backlog in work streams, each a selector, so sprints can be planned per stream.", try: '[stream.quality]\nwhere = "facet = defects or facet = debt"\n\n[stream.product]\nwhere = "facet = features"', check: "hs streams" },
    { widget: "sprint", learned: existsSync(join(ctx.root, (c as { sprint?: { dir?: string } }).sprint?.dir ?? "docs/sprints")), why: "Two weeks of the most severe, most widespread work per stream; hs ranks it, you edit it, hs sprint cycle closes it.", try: "hs sprint plan --apply", check: "hs sprint" },
    { widget: "readiness", learned: items.some((i) => i.kind === "debt" || (i.tags ?? []).some((t) => /debt|refactor/.test(t))), why: "Readiness says what of the feature map is ready and where debt is kept. Debt that nobody files it cannot name: file it as kind debt or #debt.", try: 'hs register add --id XX-2 --kind debt --what "the module everyone is afraid of" --apply', check: "hs readiness debt" },
  ];
}

/** The one to take up next, and how many are in use (NS-749). */
export function tutorFrame(ls: Lesson[], about: string): Frame {
  const known = ls.filter((l) => l.learned);
  const [next, ...later] = ls.filter((l) => !l.learned);
  if (!next) return { name: "TUTOR", about: `${about} · all ${ls.length} parts of hs that tutor knows are in use: nothing to take up`, aspects: [] };
  return {
    name: "TUTOR",
    about: `${about} · ${known.length} of ${ls.length} parts of hs in use`,
    aspects: [
      ...(known.length ? [{ name: "in-use", value: known.map((l) => l.widget) }] : []),
      { name: "next", value: `${next.widget}: ${next.why}`, lines: [...next.try.split("\n").map((x) => `  ${x}`), `check: ${next.check}`] },
      ...(later.length ? [{ name: "later", value: later.map((l) => l.widget) }] : []),
    ],
    after: later.length ? ["Each with what to add: hs tutor all"] : [],
  };
}

/** Every lesson not yet taken up, with what to add: hs tutor all. */
export function renderLessons(ls: Lesson[], place: string): string {
  const next = ls.filter((l) => !l.learned);
  const out = [`TUTOR all  ${place} · ${ls.length - next.length} of ${ls.length} parts of hs in use`, ""];
  for (const l of next) out.push(`  ▸ ${l.widget}: ${l.why}`, "", ...l.try.split("\n").map((x) => `      ${x}`), "", `    check: ${l.check}`, "");
  if (!next.length) out.push("  All are in use.");
  return out.join("\n").trimEnd();
}
