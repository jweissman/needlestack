import { basename } from "node:path";
import { tell } from "../../envelope.ts";
import { one, verdictsOf } from "../kit.ts";
import type { Call, Command } from "../registry.ts";
import type { Checked, Claim, Did } from "../../check.ts";

/** What hs verify, or the repository's own check task, found: its word, what it judged (a gate of the repository's own can leave out a ratchet), and what broke. */
async function gadget(ctx: Awaited<ReturnType<Call["context"]>>, name: string, capability: string): Promise<Checked["gadgets"][number]> {
  const { execute, terminalWords } = await import("../../execute.ts");
  const { failureLines, failuresOf } = await import("../../anatomy.ts");
  const run = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const r = await execute(ctx, terminalWords({ run, capability, inputs: {}, args: [], origin: "direct" }), () => {});
  const verdicts = verdictsOf(r);
  const failures = failuresOf(verdicts.filter((v) => v.outcome !== "holds"));
  // Nothing is said of a kind of check that nothing here declares.
  const has = (r.outputs ?? {}) as { pins?: unknown[]; ratchets?: unknown[] };
  const none: Record<string, boolean> = { pins: !has.pins?.length, ratchets: !has.ratchets?.length, boundaries: !Object.keys(ctx.config.boundary ?? {}).length };
  const judged = [...new Set(verdicts.filter((v) => v.outcome === "holds" && !none[v.rule]).map((v) => v.rule))].join(" · ");
  const ok = r.status === "passed";
  const lines = failures.length ? failureLines(failures).map((l) => l.replace(/^ {2}/, "")) : [];
  return { name, ok, says: ok ? [capability !== "verify" ? "the repository's own check passed" : judged ? `holds: ${judged}` : "passed, and judged nothing"] : [`${failures.length || "something"} no longer ${failures.length === 1 ? "holds" : "hold"}: hs ${capability}`, ...lines] };
}

/** Each of these specs with the tests that promises name in it. */
const testsBySpec = (claims: readonly Claim[], specs: readonly string[]): Map<string, string[]> =>
  new Map(specs.map((s) => [s, claims.flatMap((c) => c.proofs.filter((p) => p.file === s).map((p) => p.test))]));

async function checkRun(call: Call): Promise<number | undefined> {
  const { o, json, root } = call;
  const about = o.words[1];
  if (o.words.length > 2) return undefined;
  const changed = o.flags.has("changed");
  if (changed && about) return console.error("hs check: --changed is about your change, so it takes no name"), 2;
  const within = one(o, "within");
  if (within !== undefined && !(Number(within) > 0)) return console.error("hs check: --within takes a number of seconds"), 2;
  const C = await import("../../check.ts");
  const { KNOWN } = await import("../../assess.ts");
  const ctx = await call.context();
  const say = (s: string) => json || console.error(s);
  const gadgets: Checked["gadgets"] = [];
  // --all runs every spec, whatever a suite's report says (NS-841).
  if (!o.flags.has("all")) ctx.reports = [];
  if (!about && !changed) {
    say("  › verify");
    gadgets.push(await gadget(ctx, "verify", "verify"));
    // A repository that has its own `check` task meant it by this name: it is one of the parts, not hidden by this command.
    if (ctx.config.support?.check) say("  › repo:check"), gadgets.push(await gadget(ctx, "repo:check", "repo:check"));
  }
  // Read after verify: what a provider gives is current once verify has judged it.
  const { readRegister } = await import("../../register.ts");
  const { readAtlas } = await import("../../facts.ts");
  const { allPins, pinsFor } = await import("../../pins.ts");
  const items = (await readRegister(root, ctx.config.register)).items;
  const { atlas } = await readAtlas(root, ctx.config, items);
  const only = about ? pinsFor(atlas, about, items) : () => true;
  if (typeof only === "string") return console.error(`hs check: ${only}`), 2;
  // What the change reaches, as hs assess has it: those still proved by what their specs read are not run again.
  const change = changed ? await (await import("../../assess.ts")).gather(ctx, { base: one(o, "base") }) : undefined;
  if (change?.unread) return console.error(`hs check: what the change reaches is not known: ${change.unread.join("; ")}`), 1;
  const reached = change && new Set(change.affected.map((x) => x.id));
  const claims: Claim[] = allPins(atlas).filter(({ capability, pin }) => pin.proofs.length && only(capability, pin) && (!reached || reached.has(pin.id))).map(({ capability, pin }) => ({ capability, id: pin.id, claim: pin.claim, proofs: pin.proofs }));
  if (about && !claims.length) return console.error(`hs check: no test proves anything about ${about}: hs atlas ${about} shows what is claimed`), 1;

  const proofs = await import("../../proofs.ts");
  const { there, gone, notOurs } = C.sorted(root, C.specsOf(claims));
  const known = (await proofs.lookup(root, there)).specs;
  const skip = change ? there.filter((s) => !change.must_run.includes(s)) : o.flags.has("all") || proofs.notEarned(root) ? [] : known.filter((k) => k.state === "proved").map((k) => k.spec);
  const wanted = there.filter((s) => !skip.includes(s));
  const reported = ctx.reports?.length ? (await import("../../spec-report.ts")).settle(root, ctx.reports, testsBySpec(claims, wanted)) : undefined;
  const due = wanted.filter((s) => !reported?.passed.has(s));
  const workers = C.workersHere();
  const ms = new Map(known.flatMap((k) => (k.last?.ms ? [[k.spec, k.last.ms] as const] : [])));
  if (ctx.config.assess?.timings) for (const [s, sec] of (await (await import("../../lint.ts")).readTimings(root, ctx.config.assess.timings)).seconds) if (!ms.has(s)) ms.set(s, sec * 1000);
  const { run, left } = within ? C.fitting(due, ms, new Set(known.filter((k) => k.last?.ended === "failed").map((k) => k.spec)), Number(within), workers) : { run: due, left: [] };
  const slots = await import("../../slots.ts");
  const expected = Math.max(run.reduce((n, s) => n + (ms.get(s) ?? 0), 0) / workers, ...run.map((s) => ms.get(s) ?? 0)) / 1000;
  const untimed = run.some((s) => !ms.has(s));
  if (run.length) say(`  › ${run.length} spec${run.length === 1 ? "" : "s"} the feature map names${expected ? `, about ${Math.max(1, Math.round(expected))} s` : ""}`);
  const go = (slot?: string) => proofs.run(root, run, ctx.revision, { slot, workers });
  // A long run waits for the machine's one heavy slot, as a suite does; half a minute of one part does not wait minutes behind a suite.
  const long = untimed ? run.length > 10 : expected > 30;
  const ran = !run.length ? undefined : long && !slots.slotsOff()
    ? await slots.withSlot({ dir: slots.slotsDir(ctx.config.machine, root), slots: slots.slotCount(ctx.config.machine), task: "check", root }, go)
    : await go();
  const { tests } = await proofs.lookup(root, there);
  const failed = new Set(ran?.failed);
  const did = new Map<string, Did>([...[...(reported?.passed.keys() ?? [])].map((s) => [s, "passed"] as const), ...run.map((s) => [s, failed.has(s) ? "failed" : "passed"] as const), ...skip.map((s) => [s, "proved"] as const), ...left.map((s) => [s, "left"] as const), ...gone.map((s) => [s, "gone"] as const), ...notOurs.map((s) => [s, "not ours"] as const)]);
  const { failedTests } = await import("../../flakes.ts");
  const red = (ran?.said ?? []).flatMap((t) => failedTests(t) ?? []);
  const { plainName } = await import("../../pins.ts");
  const why = Object.fromEntries(red.flatMap((f) => (f.why ? [[`${f.file} › ${plainName(f.test)}`, f.why]] : [])));
  const found: Checked = {
    about: change ? `${basename(root)} · ${change.changed.length} file${change.changed.length === 1 ? "" : "s"} changed` : about ? `${basename(root)} · ${about}` : basename(root),
    ...(change?.changed.length ? { rests: KNOWN(change.known) } : {}),
    gadgets, seconds: Math.round((ran?.ms ?? 0) / 100) / 10,
    parts: C.byCapability(claims, (s) => did.get(s) ?? "gone", (s, t) => proofs.endOf(reported?.passed.get(s) ?? tests(s), t) ?? "absent", (s, t) => why[`${s} › ${plainName(t)}`]),
    specs: { run: run.length, failed: [...failed], red: red.map((f) => ({ spec: f.file, test: f.test, ...(f.why ? { why: f.why } : {}) })), proved: skip.length, left, elsewhere: notOurs.length, ...(reported ? { reported: { specs: reported.passed.size, by: reported.by, unread: reported.unread, ...(reported.misread.length ? { misread: reported.misread } : {}) } } : {}) },
  };
  const code = C.broken(found) || (C.partial(found) && !within) ? 1 : 0;
  tell({ verdict: C.broken(found) ? "fails" : C.partial(found) ? "unknown" : "holds" });
  if (json) console.log(JSON.stringify({ schema: 1, holds: !C.broken(found) && !C.partial(found), ...found }, null, 2));
  else console.log((await import("../../frame.ts")).draw(C.checkFrame(found, `hs check${about ? ` ${about}` : changed ? " --changed" : ""}`), command));
  return code;
}

export const command: Command = {
  name: "check",
  group: "core",
  family: "proof",
  order: 15,
  mode: "check",
  summary: "is everything we promise true? verify, then every spec the feature map names, said by capability",
  booleans: ["all", "changed"],
  usage: [
    "check [--within SECONDS] [--json]     what hs verify judges, your own check task if you have one, then the specs the feature map's pins name",
    "check ITEM|CAPABILITY|ASPECT          the specs of that part alone",
    "check --changed [--base REF]          the specs that what you changed can reach, by what each read when it last ran, and by imports where that is not recorded",
    "    --within SECONDS                  those that failed last, then the cheapest, that fit; what did not is said, and never called a pass",
    "    --all                             also what is proved: once ten full runs here have been right, a spec whose inputs are unchanged is not run again",
  ],
  reads: ["pins", "verify"],
  acts: ["run what .haystack declares"],
  examples: ["check", "check --changed", "check --within 60"],
  see: ["verify", "assess", "proofs"],
  run: checkRun,
};
