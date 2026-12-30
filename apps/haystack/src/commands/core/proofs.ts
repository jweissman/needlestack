import { dayOf } from "../../calendar.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { one } from "../kit.ts";
import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";

const SHOWN = 6;

/** hs proofs blame: which commit of the stack turned each failing test (NS-1013). */
async function blameRun(call: Call): Promise<Report | number | undefined> {
  const { isSpec, workersHere } = await import("../../check.ts");
  const { blame, blameJson, blameLines, stackOf } = await import("../../culprit.ts");
  const { gitText } = await import("../../git.ts");
  const { trunkTip } = await import("../../git-trunk.ts");
  const ctx = await call.context();
  const specs = [...new Set(call.o.words.slice(2).map((w) => w.replace(/^\.\//, "")))];
  if (!specs.length) return undefined;
  const refuse = (why: string) => (console.error(`hs proofs blame: ${why}`), 2);
  const bad = specs.filter((s) => !isSpec(s) || /^(\.\.)?\//.test(s));
  if (bad.length) return refuse(`not a spec file under the root that bun can run: ${bad.slice(0, 3).join(", ")}`);
  const sha = (ref: string) => gitText(ctx.root, "rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`);
  const [asked, from] = [one(call.o, "tip") ?? "HEAD", one(call.o, "base") ?? trunkTip(ctx.root, ctx.config.land?.trunk)];
  const [tip, trunk] = [sha(asked), sha(from)];
  if (!tip || !trunk) return refuse(`no commit ${tip ? from : asked} here; git fetch brings a branch in`);
  const base = gitText(ctx.root, "merge-base", trunk, tip);
  if (!base) return refuse(`${asked} and ${from} have no commit in common here`);
  const commits = stackOf(ctx.root, base, tip);
  if (!commits.length) return refuse(`${asked} has no commit that ${from} lacks: --base REF says where the stack begins`);
  const none = specs.filter((s) => gitText(ctx.root, "cat-file", "-e", `${tip}:${s}`) === undefined);
  if (none.length) return refuse(`no such file at ${asked}: ${none.slice(0, 3).join(", ")}`);
  const { land, adopt } = ctx.config;
  const own = land?.link || land?.setup ? { setup: land, section: "land" } : { setup: adopt, section: "adopt" };
  const workers = Math.min(4, workersHere());
  const found = await blame(ctx.root, base, commits, specs, { workers, setup: { link: own.setup?.link, setup: own.setup?.setup }, section: own.section, say: (l) => process.stderr.isTTY && process.stderr.write(`  ${l}\n`) });
  return { data: blameJson(found), page: blameLines(found).join("\n"), exit: found.failures.length ? 1 : 0 };
}

async function proofsRun(call: Call): Promise<Report | number | undefined> {
  if (call.action === "blame") return blameRun(call);
  const { lookup, predictions, run } = await import("../../proofs.ts");
  const { isSpec, never } = await import("../../check.ts");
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
  const specsOf = (ps: Awaited<ReturnType<typeof pins>>) => [...new Set(ps.flatMap((p) => p.proofs.map((x) => x.file)).filter(isSpec))];
  // A path as typed from the root, ./ or not.
  const named = (words: string[]) => words.map((w) => w.replace(/^\.\//, ""));

  if (call.action === "run" || call.action === "due") {
    const words = named(call.o.words.slice(2));
    if (!words.length) return undefined;
    const specs = words.length === 1 && words[0] === "all" ? specsOf(await pins()) : words;
    const there = specs.filter((s) => !/^(\.\.)?\//.test(s) && existsSync(join(ctx.root, s)));
    const bad = specs.filter((s) => !isSpec(s) || (words[0] !== "all" && !there.includes(s)));
    if (bad.length) {
      console.error(`hs proofs run: not a spec file under the root that bun can run: ${bad.slice(0, 3).join(", ")}`);
      return 2;
    }
    const shared = call.o.flags.has("shared");
    if (shared && call.action === "run") return console.error("hs proofs run: a record is made isolated; --shared is for hs proofs due"), 2;
    if (call.action === "due" && process.env.CI) return console.error("hs proofs due: CI runs every spec: hs proofs run"), 1;
    const slots = await import("../../slots.ts");
    const workers = one(call.o, "workers");
    if (workers !== undefined && !/^[1-9]\d?$/.test(workers)) return console.error("hs proofs: --workers takes a number, 1 to 99"), 2;
    const o = workers ? { workers: Number(workers) } : {};
    /** A few specs take no slot: they are done before a suite that holds it would be. */
    const inSlot = <T>(n: number, go: (slot?: string) => Promise<T>): Promise<T> => (n > 10 && !slots.slotsOff()
      ? slots.withSlot({ dir: slots.slotsDir(ctx.config.machine, ctx.root), slots: slots.slotCount(ctx.config.machine), task: "proofs", root: ctx.root }, go)
      : go());
    const before = dirtyProofInputs(ctx.root, ctx.revision);
    if (call.action === "due") {
      const { due, dueLines } = await import("../../proofs-due.ts");
      const said = (lines: string[]) => call.json || console.log(lines.join("\n"));
      const so = await due(ctx.root, there, ctx.revision, { ...o, shared, inSlot, say: (first) => said(dueLines(first)) });
      await remember(so.rest ? there : so.due, before);
      if (call.json) console.log(JSON.stringify({ schema: 1, ran: so.due.length + so.rest, proved: so.proved, ...(so.earning ? { earning: so.earning } : {}), failed: so.failed, wrong: so.wrong, ms: so.ms }, null, 2));
      else said(dueLines(so));
      return so.failed.length ? 1 : 0;
    }
    const r = there.length ? await inSlot(there.length, (slot) => run(ctx.root, there, ctx.revision, { ...o, slot })) : { failed: [], skipped: 0, skippedMs: 0, wrong: [], ms: 0, output: "" };
    await remember(there, before);
    if (call.json) console.log(JSON.stringify({ schema: 1, ran: there.length, failed: r.failed, skippable: r.skipped, wrong: r.wrong, ms: r.ms }, null, 2));
    else {
      const { ranLines } = await import("../../proofs-due.ts");
      console.log(ranLines(there.length, r).join("\n"));
      console.log(`  a lookup would have skipped ${r.skipped} (${(r.skippedMs / 1000).toFixed(1)} s of spec time)${r.wrong.length ? `, and been wrong about ${r.wrong.length}: ${r.wrong.join(", ")}` : r.skipped ? ", and been right about each" : ""}`);
    }
    return r.failed.length ? 1 : 0;
  }

  const words = named(call.o.words.slice(1));
  const absent = words.filter((w) => !existsSync(join(ctx.root, w)));
  if (absent.length) return console.error(`hs proofs: no file ${absent.slice(0, 3).join(", ")} here; hs proofs alone lists the specs`), 2;
  const all = words.length ? [] : await pins();
  const found = await lookup(ctx.root, words.length ? words : undefined, specsOf(all));
  const list = found.specs;
  // As hs pins has it: every test it names passed, on the files as they are.
  const claims = all.filter((p) => p.proofs.length && p.proofs.every((x) => isSpec(x.file)));
  // With no claim to answer for, git is not asked for the revision (NS-970).
  const ending = claims.length ? await endings(ctx.root, ctx.revision, claims.flatMap((p) => p.proofs), found) : undefined;
  const proved = ending ? claims.filter((p) => p.proofs.every((x) => passedNow(ending(x)))) : [];
  const said = predictions(ctx.root);
  const count = (s: string) => list.filter((k) => k.state === s);
  if (call.json) {
    console.log(JSON.stringify({ schema: 1, specs: list, pins: { claims: claims.length, proved: proved.length }, predictions: said }, null, 2));
    return 0;
  }
  const must = count("must run");
  console.log(`${list.length} specs: ${count("proved").length} proved at these inputs, ${count("failed").length} failed at them, ${must.length} must run`);
  if (claims.length) console.log(`${claims.length} pins proved by specs: ${proved.length} proved at these inputs`);
  const day = (k: (typeof list)[number]) => (k.last ? `  (last ${k.last.ended} ${dayOf(k.last.at)} at ${k.last.revision})` : "");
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
    "proofs due SPEC ...|all [--json]      run those not proved, for a person's inner loop, never in CI; the others run after them until 10 such",
    "                                      runs here have all been right, and from then on are left out (one wrong: 30 days more)",
    "proofs blame SPEC ... [--base REF] [--tip REF] [--json]   which commit of a stack turned their failing tests red: run in throwaway worktrees at the",
    "                                      tip, at the base (where it left the trunk), then between them by halves",
    "    --shared [--workers N]            in a few processes the specs share, not one each: for a suite that is run so (bun test --no-isolate)",
  ],
  reads: ["pins"],
  facts: ["spec", "reads", "changed"],
  acts: ["run what .haystack declares", "make worktrees"],
  examples: ["proofs", "proofs run all", "proofs blame src/lamp.test.ts --base main"],
  see: ["pins", "validate", "verify"],
  run: proofsRun,
};
