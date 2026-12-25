import { existsSync } from "node:fs";
import { join } from "node:path";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const SHOWN = 6;

async function proofsRun(call: Call): Promise<number | undefined> {
  const { lookup, notEarned, predictions, run } = await import("../../proofs.ts");
  const ctx = await call.context();
  const { allPins, atlasPins, endings, endOf, passedNow, recordPinRuns } = await import("../../pins.ts");
  const { readRegister } = await import("../../register.ts");
  const { readAtlas } = await import("../../facts.ts");
  const { dirtyProofInputs } = await import("../../worktree.ts");
  const atlas = async () => (await readAtlas(ctx.root, ctx.config, (await readRegister(ctx.root, ctx.config.register)).items)).atlas;
  const pins = async () => allPins(await atlas()).map((p) => p.pin);
  /** Kept for hs show too, which reads the last run of each named test. Where a provider gives the map, how its claims fare is the provider's to say, and it is not started for this. */
  const remember = async (ran: string[], before: string | undefined) => {
    if (!ran.length || Object.keys(ctx.config.provider ?? {}).length) return;
    const { tests } = await lookup(ctx.root, ran);
    const named = atlasPins(await atlas()).flatMap(({ pin }) => pin.proofs).filter((p) => ran.includes(p.file));
    recordPinRuns(ctx.root, ctx.revision, before, named.flatMap((proof) => (endOf(tests(proof.file), proof.test) ? [{ proof, ended: endOf(tests(proof.file), proof.test)! }] : [])));
  };
  const isSpec = (f: string) => /\.(m?[jt]sx?|cjs|mts|cts)$/.test(f);
  const specsOf = (ps: Awaited<ReturnType<typeof pins>>) => [...new Set(ps.flatMap((p) => p.proofs.map((x) => x.file)).filter(isSpec))];
  // A path as typed from the root, ./ or not.
  const named = (words: string[]) => words.map((w) => w.replace(/^\.\//, ""));

  if (call.action === "run" || call.action === "due") {
    const words = named(call.o.words.slice(2));
    if (!words.length) return undefined;
    const specs = words.length === 1 && words[0] === "all" ? specsOf(await pins()) : words;
    let there = specs.filter((s) => !/^(\.\.)?\//.test(s) && existsSync(join(ctx.root, s)));
    const bad = specs.filter((s) => !isSpec(s) || (words[0] !== "all" && !there.includes(s)));
    if (bad.length) {
      console.error(`hs proofs run: not a spec file under the root that bun can run: ${bad.slice(0, 3).join(", ")}`);
      return 2;
    }
    const shared = call.o.flags.has("shared");
    if (shared && call.action === "run") return console.error("hs proofs run: a record is made isolated; --shared is for hs proofs due"), 2;
    let proved: string[] = [];
    if (call.action === "due") {
      const no = notEarned(ctx.root);
      if (no) return console.error(`hs proofs due: ${no}`), 1;
      proved = (await lookup(ctx.root, there)).specs.filter((k) => k.state === "proved").map((k) => k.spec);
      there = there.filter((s) => !proved.includes(s));
      if (!call.json) console.log(`${proved.length} not run: they passed, and nothing they read has changed`);
    }
    const slots = await import("../../slots.ts");
    const workers = one(call.o, "workers");
    if (workers !== undefined && !/^[1-9]\d?$/.test(workers)) return console.error("hs proofs: --workers takes a number, 1 to 99"), 2;
    const go = async (slot?: string) => {
      const o = { slot, ...(workers ? { workers: Number(workers) } : {}) };
      if (!shared) return run(ctx.root, there, ctx.revision, o);
      // A shared run adds to a record and cannot make one: a spec without one runs isolated.
      const none = (await lookup(ctx.root, there)).specs.filter((k) => !k.last).map((k) => k.spec);
      const alone = none.length ? await run(ctx.root, none, ctx.revision, o) : undefined;
      const rest = there.filter((s) => !none.includes(s));
      const together = rest.length ? await run(ctx.root, rest, ctx.revision, { ...o, shared: true }) : undefined;
      if (!alone || !together) return (alone ?? together)!;
      return { ...together, failed: [...alone.failed, ...together.failed].sort(), ms: alone.ms + together.ms, output: `${alone.output}\n${together.output}` };
    };
    const before = dirtyProofInputs(ctx.root, ctx.revision);
    const r = !there.length ? { failed: [], skipped: 0, skippedMs: 0, wrong: [], ms: 0, output: "", said: [] } : there.length > 10 && !slots.slotsOff()
      ? await slots.withSlot({ dir: slots.slotsDir(ctx.config.machine, ctx.root), slots: slots.slotCount(ctx.config.machine), task: "proofs", root: ctx.root }, go)
      : await go();
    await remember(there, before);
    if (call.json) console.log(JSON.stringify({ schema: 1, ran: there.length, ...(call.action === "due" ? { proved } : {}), failed: r.failed, skippable: r.skipped, wrong: r.wrong, ms: r.ms }, null, 2));
    else {
      if (r.failed.length) console.log(r.output.trimEnd().split("\n").filter((l) => /\(fail\)|error:/i.test(l)).slice(0, 40).join("\n"));
      console.log(`${there.length} specs run in ${(r.ms / 1000).toFixed(1)} s: ${there.length - r.failed.length} passed, ${r.failed.length} failed${r.failed.length ? `\n  ${r.failed.join("\n  ")}` : ""}`);
      if (call.action === "run") console.log(`  a lookup would have skipped ${r.skipped} (${(r.skippedMs / 1000).toFixed(1)} s of spec time)${r.wrong.length ? `, and been wrong about ${r.wrong.length}: ${r.wrong.join(", ")}` : r.skipped ? ", and been right about each" : ""}`);
    }
    return r.failed.length ? 1 : 0;
  }

  const words = named(call.o.words.slice(1));
  const absent = words.filter((w) => !existsSync(join(ctx.root, w)));
  if (absent.length) return console.error(`hs proofs: no file ${absent.slice(0, 3).join(", ")} here; hs proofs alone lists the specs`), 2;
  const all = words.length ? [] : await pins();
  const { never } = await import("../../check.ts");
  const found = await lookup(ctx.root, words.length ? words : undefined, specsOf(all));
  const list = found.specs;
  // As hs pins has it: every test it names passed, on the files as they are.
  const claims = all.filter((p) => p.proofs.length && p.proofs.every((x) => isSpec(x.file)));
  const ending = await endings(ctx.root, ctx.revision, claims.flatMap((p) => p.proofs), found);
  const proved = claims.filter((p) => p.proofs.every((x) => passedNow(ending(x))));
  const said = predictions(ctx.root);
  const count = (s: string) => list.filter((k) => k.state === s);
  if (call.json) {
    console.log(JSON.stringify({ schema: 1, specs: list, pins: { claims: claims.length, proved: proved.length }, predictions: said }, null, 2));
    return 0;
  }
  const must = count("must run");
  console.log(`${list.length} specs: ${count("proved").length} proved at these inputs, ${count("failed").length} failed at them, ${must.length} must run`);
  if (claims.length) console.log(`${claims.length} pins proved by specs: ${proved.length} proved at these inputs`);
  const day = (k: (typeof list)[number]) => (k.last ? `  (last ${k.last.ended} ${k.last.at.slice(0, 10)} at ${k.last.revision})` : "");
  for (const k of count("failed")) console.log(`  ✗ ${k.spec}${day(k)}`);
  const whole = words.length > 0;
  for (const k of whole ? list.filter((k) => k.state === "proved") : []) console.log(`  ✓ ${k.spec}${day(k)}`);
  const always = never(must);
  if (!whole && always.specs) console.log([
    `  ${always.specs} of them run every time, whatever changed, since hs cannot see all they use:`,
    ...always.reasons.slice(0, SHOWN).map((r) => `    ${String(r.specs).padStart(3)} ${(r.ms / 1000).toFixed(0).padStart(5)} s  ${r.why}`),
    ...(always.reasons.length > SHOWN ? [`    … ${always.reasons.length - SHOWN} more reasons`] : []),
  ].join("\n"));
  const rest = whole ? must : must.filter((k) => !k.open);
  const lines = (whole ? rest : rest.slice(0, SHOWN)).map((k) => `  · ${k.spec}: ${k.why}${day(k)}`);
  if (!whole && must.length > SHOWN) lines.push(`  … --json has all ${must.length} by name`);
  if (lines.length) console.log(lines.join("\n"));
  console.log(said.runs ? `  so far ${said.runs} runs would have skipped ${said.skipped} specs, ${said.wrong.length} of them wrongly${said.wrong.length ? `: ${said.wrong.slice(-3).map((w) => w.spec).join(", ")}` : ""}` : "  nothing is recorded yet: hs proofs run SPEC... or hs proofs run all");
  return 0;
}

export const command: Command = {
  name: "proofs",
  group: "core",
  family: "proof",
  order: 65,
  ids: { "": "specs.spec" },
  mode: "check",
  summary: "which specs and pins are proved at the files as they are now, and which must run, and why",
  booleans: ["shared"],
  usage: [
    "proofs [SPEC ...] [--json]            looked up, nothing runs: proved (it passed, and all it read is unchanged), failed, or must run",
    "proofs run SPEC ...|all [--json]      run them isolated and record what each read (all: every spec a pin names); it runs every one,",
    "                                      and says which a lookup would have skipped, and whether that would have been wrong",
    "proofs due SPEC ...|all [--json]      run only those not proved, for a person's inner loop: never in CI, and refused until this clone",
    "                                      has 10 full runs that would have skipped something, with none wrong in 30 days",
    "    --shared [--workers N]            in a few processes the specs share, not one each: for a suite that is run so (bun test --no-isolate)",
  ],
  reads: ["pins"],
  facts: ["spec", "reads", "changed"],
  acts: ["run what .haystack declares"],
  examples: ["proofs", "proofs run all", "proofs due all"],
  see: ["pins", "validate", "verify"],
  run: proofsRun,
};
