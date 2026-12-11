// hs tutor: how to get more out of Haystack in this repository. It looks at which of Haystack's widgets the
// repository already uses and teaches the next one, with a snippet made from this repository (its own test
// command, its own top-level directories), why it helps, and how to check it took. Read-only: it suggests.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { RunContext } from "./execute.ts";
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

/** Has this repository put its sheets on the pals' shelf? */
function publishes(ctx: RunContext): boolean {
  try {
    const { Postbox } = require("../../../packages/postbox/src/postbox.ts") as typeof import("../../../packages/postbox/src/postbox.ts");
    // Each sheet says which repository it came from.
    return new Postbox().shelf("haystack/*").some((d) => (d as { source?: string }).source === ctx.root);
  } catch {
    return false;
  }
}

export async function lessons(ctx: RunContext): Promise<Lesson[]> {
  const c = ctx.config;
  const { items } = await readRegister(ctx.root, c.register);
  const test = c.support?.test?.command ?? "bun test";
  const dirs = moduleDirs(ctx.root);
  const mods = dirs.map((d) => `${d.split("/").pop()} = "${d}/**"`).join(", ");
  const hasPins = !!Object.keys(c.pin ?? {}).length || !!(c.atlas?.source && existsSync(join(ctx.root, c.atlas.source)));
  return [
    { widget: "register", learned: items.length > 0, why: "One list of what is wrong and what is wanted; every other widget reads it.", try: 'hs register add --id XX-1 --what "the first thing that is wrong" --kind defect --pri P2 --apply', check: "hs stats" },
    { widget: "support", learned: !!Object.keys(c.support ?? {}).length, why: "Your own commands by name, run the same way by you, CI and agents.", try: `[support.test]\ncommand = "${test}"\npermissions = ["repository:read"]`, check: "hs test" },
    { widget: "atlas and pins", learned: hasPins, why: "The feature map, with each claim bound to the test that proves it: the docs check themselves.", try: "## I. Product\n### A. Core\n- `core` What it does\n  - pin: does the main thing → test/core.test.ts › does the main thing", check: "hs verify" },
    { widget: "ratchet", learned: !!Object.keys(c.ratchet ?? {}).length, why: "A number that may only move one way: type errors, TODOs, file sizes. Adopt at today's value, never regress.", try: '[ratchet.todos]\ncommand = "grep -rn TODO src | wc -l"\nshell = true\nbaseline = "ratchets/todos.json"\ncompare = "nonincreasing"', check: "hs ratchet todos --update, then hs verify" },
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
    { widget: "health", learned: items.some((i) => i.kind === "debt" || (i.tags ?? []).some((t) => /debt|refactor/.test(t))), why: "The meter reads defects, features and debt. Debt it cannot see is debt it cannot weigh: file it as kind debt or #debt.", try: 'hs register add --id XX-2 --kind debt --what "the module everyone is afraid of" --apply', check: "hs health" },
    { widget: "pals", learned: publishes(ctx), why: "Haystack's sheets on the shelf: the pals read the meter and the backlog, and may nominate what is ready.", try: "hs publish", check: "pals read haystack" },
  ];
}

export function renderLessons(ls: Lesson[], all = false): string {
  const known = ls.filter((l) => l.learned).length;
  const next = ls.filter((l) => !l.learned);
  const out = [`TUTOR  this repository uses ${known} of ${ls.length} of Haystack's widgets: ${ls.filter((l) => l.learned).map((l) => l.widget).join(", ") || "none yet"}`, ""];
  for (const l of all ? next : next.slice(0, 2)) {
    out.push(`  ▸ ${l.widget}: ${l.why}`, "", ...l.try.split("\n").map((x) => `      ${x}`), "", `    check: ${l.check}`, "");
  }
  if (!next.length) out.push("  Every widget is in use. hs doctor keeps an eye on them; hs academy (soon) teaches the rest.");
  else if (!all && next.length > 2) out.push(`  ${next.length - 2} more: hs tutor all`);
  return out.join("\n");
}
