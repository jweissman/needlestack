import { basename } from "node:path";
import { tell } from "../../envelope.ts";
import { failedIn, knownOf, one, verdictsOf } from "../kit.ts";
import type { Call, Command } from "../registry.ts";
import type { Checked, Claim, Did } from "../../check.ts";
import type { Known } from "../../proofs.ts";
import { plainName, type TestEnd } from "../../test-ends.ts";

/** What hs verify, or the repository's own check task, found: its word, what it judged (a gate of the repository's own can leave out a ratchet), and what broke. */
async function gadget(ctx: Awaited<ReturnType<Call["context"]>>, name: string, capability: string): Promise<Checked["gadgets"][number] & { butForPins?: string; bare?: boolean; failed: { spec: string; test: string }[] }> {
  const { execute } = await import("../../execute.ts");
  const { terminalWords } = await import("../../capability-run.ts");
  const { failureLines, failuresOf } = await import("../../anatomy.ts");
  const run = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const r = await execute(ctx, terminalWords({ run, capability, inputs: {}, args: [], origin: "direct" }), () => {});
  const verdicts = verdictsOf(r);
  const failures = failuresOf(verdicts.filter((v) => v.outcome !== "holds"));
  // Nothing is said of a kind of check that nothing here declares.
  const has = (r.outputs ?? {}) as { pins?: unknown[]; ratchets?: { status?: string }[] };
  const none: Record<string, boolean> = { pins: !has.pins?.length, ratchets: !has.ratchets?.length, boundaries: !Object.keys(ctx.config.boundary ?? {}).length };
  const words = (vs: typeof verdicts) => [...new Set(vs.filter((v) => !none[v.rule]).map((v) => v.rule))].join(" · ");
  const judged = words(verdicts.filter((v) => v.outcome === "holds"));
  const ok = r.status === "passed";
  const lines = failures.length ? failureLines(failures).map((l) => l.replace(/^ {2}/, "")) : [];
  /** What it would say if its pins held, where they are all that does not. */
  const butForPins = !ok && verdicts.every((v) => v.outcome === "holds" || v.rule === "pins") ? `holds: ${words(verdicts)}` : undefined;
  // NS-929: the register read and nothing more. A number with nothing to hold it against is not a check of it.
  const held: typeof none = { ...none, ratchets: !has.ratchets?.some((x) => x.status !== "observed" && x.status !== "unbaselined") };
  const bare = capability === "verify" && verdicts.every((v) => v.rule === "register" || v.rule === "lint" || held[v.rule]);
  return { name, ok, bare, failed: failedIn(verdicts), ...(butForPins ? { butForPins } : {}), says: ok ? [capability !== "verify" ? "the repository's own check passed" : judged ? `holds: ${judged}` : "passed, and judged nothing"] : [`${failures.length || "something"} no longer ${failures.length === 1 ? "holds" : "hold"}: hs ${capability}`, ...lines] };
}

type Gadget = Awaited<ReturnType<typeof gadget>>;

/**
 * Keeps how the promised tests ended, for hs pins, hs verify and hs readiness to read (NS-876). What a provider vouches for is the provider's to say,
 * and is not among those `written` in the atlas. Verify, the first gadget, read how they ended the last time: where that was all it had against them, the pins are asked again.
 */
async function remember(ctx: Awaited<ReturnType<Call["context"]>>, { claims, written }: { claims: readonly Claim[]; written: Claim["proofs"] }, did: ReadonlyMap<string, Did>, ended: (spec: string, test: string) => TestEnd | undefined, before: string | undefined, red: readonly { file: string; test: string }[], gadgets: Gadget[]): Promise<void> {
  const { recordPinRuns } = await import("../../pins.ts");
  const { recordReading } = await import("../../measure.ts");
  // Every test seen to fail, whoever names it, for "failed before" (NS-1036). One time for both kinds: a pin's own failure is then one failure, not two.
  const at = new Date().toISOString();
  const vouched = claims.flatMap((c) => c.proofs).filter((p) => did.get(p.file) === "failed" && ended(p.file, p.test) === "failed");
  for (const name of new Set([...red, ...vouched].map((r) => `${r.file} › ${plainName(r.test)}`))) recordReading(ctx.root, { kind: "test", name, at, revision: ctx.revision, holds: false, cached: false });
  recordPinRuns(ctx.root, ctx.revision, before, written.flatMap((proof) => {
    const [how, end] = [did.get(proof.file), ended(proof.file, proof.test)];
    return ["passed", "failed", "proved"].includes(how ?? "") && (end === "passed" || end === "failed") ? [{ proof, ended: end, cached: how === "proved" }] : [];
  }), at);
  const old = gadgets[0]?.butForPins;
  if (old && (await gadget(ctx, "pins", "pins")).ok) gadgets[0] = { name: "verify", ok: true, failed: [], says: [old] };
}

/** The tests a run says failed, and what each said, by its spec and plain name. */
async function whatFailed(said: string[], ran: readonly string[]) {
  const { failedTests } = await import("../../flakes.ts");
  const { plainName } = await import("../../pins.ts");
  const red = said.flatMap((t) => failedTests(t, new Set(ran)) ?? []);
  const by = new Map(red.flatMap((f) => (f.why ? [[`${f.file} › ${plainName(f.test)}`, f.why] as const] : [])));
  const { unloaded } = await import("../../check.ts");
  const loads = new Map(said.flatMap((t) => [...unloaded(t, ran)]));
  return { red, why: (spec: string, test: string) => by.get(`${spec} › ${plainName(test)}`) ?? loads.get(spec) };
}

/** The proofs that bun does not run, one after another, through pytest, unittest, cargo or the provider that lists them: how the tests of each ended, or why there is nothing to say of it (NS-901). */
async function pytest(root: string, files: readonly string[], outside: Parameters<typeof import("../../pins.ts").runProof>[2], say: (s: string) => unknown) {
  const { namesOf, runProof } = await import("../../pins.ts");
  const [ends, problems, whys] = [new Map<string, Record<string, TestEnd>>(), new Map<string, string>(), new Map<string, Record<string, string>>()];
  const began = performance.now();
  if (files.length) say(`  › ${files.length} ${[...new Set(files.map((f) => outside?.get(f)?.provider ?? (f.endsWith(".rs") ? "Rust" : "Python")))].join(" and ")} file${files.length === 1 ? "" : "s"} of tests`);
  for (const file of files) {
    const { tests, whys: said, problem } = await runProof(root, file, outside);
    if (said) whys.set(file, said);
    if (tests) ends.set(file, tests);
    else problems.set(file, problem);
  }
  const red = [...ends].flatMap(([spec, tests]) => Object.entries(tests).flatMap(([test, end]) => (end === "failed" ? [{ file: spec, test, why: whys.get(spec)?.[test] }] : [])));
  const why = (spec: string, test: string) => namesOf(whys.get(spec) ?? {}, test).map((n) => whys.get(spec)![n])[0];
  return { ends, problems, red, why, failed: new Set(red.map((r) => r.file)), ms: performance.now() - began };
}

/** Each of these specs with the tests that promises name in it. */
const testsBySpec = (claims: readonly Claim[], specs: readonly string[]): Map<string, string[]> =>
  new Map(specs.map((s) => [s, claims.flatMap((c) => c.proofs.filter((p) => p.file === s).map((p) => p.test))]));

/**
 * How many workers there are, and how the run gets them. A long one waits for the machine's one heavy slot, as a suite does; half a minute of one part does
 * not. One with a budget never waits, since that is time too: it runs beside whoever holds the slot, on half the workers.
 */
async function room(ctx: Awaited<ReturnType<Call["context"]>>, within: string | undefined, say: (s: string) => unknown) {
  const { heldBy, slotCount, slotsDir, slotsOff, withSlot } = await import("../../slots.ts");
  const { workersHere } = await import("../../check.ts");
  const [dir, slots] = [slotsDir(ctx.config.machine, ctx.root), slotCount(ctx.config.machine)];
  const beside = within && !slotsOff() ? heldBy(dir, slots) : undefined;
  const workers = beside ? Math.max(1, workersHere() >> 1) : workersHere();
  if (beside) say(`  · ${beside.task} in ${beside.root} holds the machine's heavy slot: to keep to ${within} s this runs beside it, on ${workers} worker${workers === 1 ? "" : "s"}`);
  return { workers, take: <T>(long: boolean, go: (slot?: string) => Promise<T>) => (long && !beside && !slotsOff() ? withSlot({ dir, slots, task: "check", root: ctx.root }, go) : go()) };
}

/** How long each spec takes: as it last took here, else by the times the repository keeps. */
async function timesOf(root: string, known: readonly { spec: string; last?: { ms: number } }[], timings: string | undefined): Promise<Map<string, number>> {
  const ms = new Map(known.flatMap((k) => (k.last?.ms ? [[k.spec, k.last.ms] as const] : [])));
  for (const [s, sec] of (await (await import("../../lint.ts")).keptTimes(root, timings)).seconds) if (!ms.has(s)) ms.set(s, sec * 1000);
  return ms;
}

/** NS-928: nothing here can be read from a .haystack of the wrong shape: that is said, and it is all that is. */
async function unreadable(ctx: Awaited<ReturnType<Call["context"]>>, json: boolean): Promise<boolean> {
  const wrong = (await import("../../requirements.ts")).shapeProblems(ctx.config).map((p) => `${p.where}: ${p.message}`);
  if (!wrong.length) return false;
  tell({ verdict: "fails" });
  if (json) process.stdout.write(`${JSON.stringify({ schema: 1, holds: false, failures: wrong }, null, 2)}\n`);
  else console.error(`hs check: nothing was checked, .haystack cannot be read as meant (hs lint)\n  ${wrong.join("\n  ")}`);
  return true;
}

type Reds = NonNullable<Checked["reds"]>;
const WHOLE = "the file as a whole";

/** The reds of which no record says whether the change made them: their specs are run at the base, as one would by hand, for a minute at most (NS-1169). */
async function askBase(ctx: Awaited<ReturnType<Call["context"]>>, base: string, reds: Reds, absent: ReadonlySet<Reds[number]>, seconds: number): Promise<Reds> {
  const { isSpec, proofWorkers } = await import("../../check.ts");
  const ms = await timesOf(ctx.root, [], ctx.config.assess?.timings);
  const ran = new Set(reds.filter((r) => !absent.has(r)).map((r) => r.spec)); // a test that failed is asked about before a name that is wrong
  const specs = [...new Set(reds.filter((r) => r.when === "unknown" && isSpec(r.spec)).map((r) => r.spec))].sort((a, b) => Number(ran.has(b)) - Number(ran.has(a)) || (ms.get(a) ?? 0) - (ms.get(b) ?? 0));
  if (!specs.length || !seconds) return reds;
  console.error(`  › ${specs.length} spec${specs.length === 1 ? "" : "s"} that failed, as the files were before the change: ${seconds} s at most`);
  const testsIn = (s: string) => reds.filter((r) => r.spec === s && r.test !== WHOLE && !absent.has(r)).map((r) => r.test);
  const { endsAtBase } = await import("../../culprit.ts");
  const { whenOf } = await import("../../at-base.ts");
  const { land, adopt } = ctx.config;
  const [setup, section] = land?.link || land?.setup ? [land, "land"] : [adopt, "adopt"];
  // What could not be asked stays unknown, and the check has still said what it found.
  const ends = await endsAtBase(ctx.root, base, new Map(specs.map((s) => [s, testsIn(s)])), seconds * 1000, { workers: proofWorkers(), setup: { link: setup?.link, setup: setup?.setup }, section }).catch((e: Error) => void console.error(`  · not asked: ${e.message.split("\n")[0]}`));
  return reds.map((r) => {
    const then = r.when === "unknown" ? ends?.get(r.spec)?.(r.test === WHOLE ? undefined : r.test) : undefined;
    const when = then && whenOf(then, absent.has(r));
    return when && when !== "unknown" ? { ...r, when, ran: true as const } : r;
  });
}

/** Each red of a change, and whether it was there before it (NS-1032). A wrong name is as old as the map that gives it, so where that changed it is not known. */
async function redsOf(ctx: Awaited<ReturnType<Call["context"]>>, found: Checked, base: string, seconds: number): Promise<Checked["reds"]> {
  // A promise whose test did not fail, in a spec that did, names one that is not there, or the spec did not load: what the base says of the name tells which.
  const failed = new Set((found.specs.red ?? []).map((r) => `${r.spec}\0${plainName(r.test)}`));
  const broke = found.parts.flatMap((p) => p.broke.map((b) => ({ spec: b.file, test: b.test, name: !!b.absent, absent: !!b.absent || !failed.has(`${b.file}\0${plainName(b.test)}`) })));
  const all = [...new Map([...broke, ...(found.specs.red ?? []).map((r) => ({ spec: r.spec, test: r.test, name: false, absent: false }))].map((r) => [`${r.spec}\0${plainName(r.test)}`, r])).values()];
  // One that failed and names no test did not load, or was stopped.
  for (const spec of found.specs.failed) if (!all.some((r) => r.spec === spec && !r.absent)) all.push({ spec, test: WHOLE, name: false, absent: false });
  if (!all.length) return undefined;
  const { changesSince } = await import("../../git-trunk.ts");
  const changed = changesSince(ctx.root, base);
  const when = await (await import("../../at-base.ts")).redAtBase(ctx.root, base, changed, all);
  const { providersOf } = await import("../../providers.ts");
  const makes = providersOf(ctx.config).map(([, p]) => p.inputs?.map((g) => new Bun.Glob(g.replace(/^!/, ""))));
  // A provider may read every test file, to see which names are there; what it makes of one says nothing of a promise about another.
  const { isTestFile } = await import("../../source-reads.ts");
  const map = [...changed.keys()].some((f) => f === ctx.config.atlas?.source || f === ".haystack" || (!isTestFile(f) && makes.some((globs) => !globs || globs.some((g) => g.match(f)))));
  const names = new Set<Reds[number]>(); // those whose test is not there
  const reds: Reds = all.map(({ spec, test, name, absent }) => {
    const red = { spec, test, when: absent && (map || changed.has(spec)) ? "unknown" as const : when(spec, test), ...(name && !changed.has(spec) ? { name: true as const } : {}) };
    if (absent) names.add(red);
    return red;
  });
  const dark = (r: Reds[number]) => names.has(r) && (map || changed.has(r.spec));
  return [...(await askBase(ctx, base, reds.filter((r) => !dark(r)), names, seconds)), ...reds.filter(dark)];
}

/** Says what was found, with what else is known of the tests that failed (NS-942), and gives the exit code. */
async function answer(ctx: Awaited<ReturnType<Call["context"]>>, found: Checked, failed: { spec: string; test: string }[], began: string, o: { json: boolean; within?: string; again: string; base?: string }): Promise<number> {
  const C = await import("../../check.ts");
  const behind = await knownOf(ctx, failed, began, true);
  if (behind.known.length) found.behind = behind.known;
  const reds = o.base === undefined ? undefined : await redsOf(ctx, found, o.base, found.stopped ? 0 : o.within ? Math.min(60, Math.max(10, Math.round(Number(o.within) / 2))) : 60);
  if (reds) found.reds = reds;
  const { editedSince, editedWords } = await import("../../edited.ts");
  const edited = C.broken(found) ? await editedSince(ctx.root, Date.parse(began)) : [];
  if (edited.length) found.edited = edited;
  const unknown = C.partial(found) || !!found.nothing;
  tell({ verdict: C.broken(found) ? "fails" : unknown ? "unknown" : "holds" });
  if (o.json) console.log(JSON.stringify({ schema: 1, holds: !C.broken(found) && !unknown, ...found }, null, 2));
  else console.log((await import("../../frame.ts")).draw(C.checkFrame(found, o.again, [...editedWords(edited), ...behind.lines]), command));
  return C.broken(found) || found.nothing || (C.partial(found) && !o.within) ? 1 : 0;
}

/** Runs the specs that are due, in rounds where it is long, and asks again of those that failed on a busy machine. `left`: what did not fit, or was not reached. */
async function runDue(ctx: Awaited<ReturnType<Call["context"]>>, due: string[], known: readonly Known[], within: string | undefined, say: (s: string) => unknown) {
  const { fitting } = await import("../../check.ts");
  const proofs = await import("../../proofs.ts");
  const { workers, take } = await room(ctx, within, say);
  const ms = await timesOf(ctx.root, known, ctx.config.assess?.timings);
  const lately = new Set(known.filter((k) => k.last?.ended === "failed").map((k) => k.spec));
  const { run: wants, left } = within ? fitting(due, ms, lately, Number(within), workers) : { run: due, left: [] };
  const expected = Math.max(wants.reduce((n, s) => n + (ms.get(s) ?? 0), 0) / workers, ...wants.map((s) => ms.get(s) ?? 0)) / 1000;
  const untimed = wants.some((s) => !ms.has(s));
  if (wants.length) say(`  › ${wants.length} spec${wants.length === 1 ? "" : "s"}${expected ? `, about ${Math.max(1, Math.round(expected))} s` : ""}`);
  const long = untimed ? wants.length > 10 : expected > 30;
  const { inRounds, passAlone } = await import("../../rounds.ts");
  const go = (slot?: string) => inRounds(wants, (some, o) => proofs.run(ctx.root, some, ctx.revision, { slot, workers, ...o }), { long: long && !within, ms, failed: lately, workers, say });
  const before = (await import("../../worktree.ts")).dirtyProofInputs(ctx.root, ctx.revision);
  const { done: run, ran, left: cut, stopped } = wants.length ? await take(long, go) : { done: [], ran: undefined, left: [], stopped: undefined };
  left.push(...cut);
  const load = (await import("../../flakes.ts")).loadNow();
  const alone = new Set(stopped ? [] : await passAlone(ran?.failed ?? [], ms, load, (some, o) => proofs.run(ctx.root, some, ctx.revision, o), within ? Number(within) * 500 : undefined));
  return { run, ran, left, stopped, before, load, alone };
}

async function checkRun(call: Call): Promise<number | undefined> {
  const { o, json, root } = call;
  const about = o.words[1];
  if (o.words.length > 2) return undefined;
  const changed = o.flags.has("changed");
  if (!changed && one(o, "base") !== undefined) return console.error("hs check: --base goes with --changed"), 2;
  if (changed && about) return console.error("hs check: --changed is about your change, so it takes no name"), 2;
  const within = one(o, "within");
  if (within !== undefined && !(Number(within) > 0)) return console.error("hs check: --within takes a number of seconds"), 2;
  const C = await import("../../check.ts");
  const { KNOWN } = await import("../../assess.ts");
  const ctx = await call.context();
  const say = (s: string) => json || console.error(s);
  if (await unreadable(ctx, json)) return 1;
  const gadgets: Gadget[] = [];
  const began = new Date().toISOString();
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
  const { allPins, endOf, otherName, pinsFor, quarantined } = await import("../../pins.ts");
  const items = (await readRegister(root, ctx.config.register)).items;
  const { atlas } = await readAtlas(root, ctx.config, items);
  const only = about ? pinsFor(atlas, about, items) : () => true;
  if (typeof only === "string") return console.error(`hs check: ${only}`), 2;
  // What the change reaches, as hs assess has it: those still proved by what their specs read are not run again.
  const change = changed ? await (await import("../../assess.ts")).gather(ctx, { base: one(o, "base") }) : undefined;
  if (change?.unread) return console.error(`hs check: what the change reaches is not known: ${change.unread.join("; ")}`), 1;
  const reached = change && new Set(change.affected.map((x) => x.id));
  const asked = allPins(atlas).filter(({ capability, pin }) => pin.proofs.length && only(capability, pin) && (!reached || reached.has(pin.id)));
  const claims: Claim[] = asked.map(({ capability, pin }) => ({ capability, id: pin.id, claim: pin.claim, proofs: pin.proofs }));
  if (about && !claims.length) return console.error(`hs check: no test proves anything about ${about}: hs atlas ${about} shows what is claimed`), 1;

  const [unnamed, proofs] = [new Set(change?.unnamed), await import("../../proofs.ts")]; // a test that no promise names can be broken as well (NS-1174)
  const written = asked.flatMap(({ pin, provided }) => (provided ? [] : pin.proofs));
  const { there, python, gone, notOurs, out } = C.sorted(root, [...new Set([...C.specsOf(claims), ...unnamed])].sort(), await quarantined(root, ctx.config.pins?.quarantine), new Set(written.map((p) => p.file)), atlas.outside);
  const known = (await proofs.lookup(root, there)).specs;
  const proved = new Set(known.filter((k) => k.state === "proved").map((k) => k.spec));
  const skip = change ? C.standing(there, claims, proved, new Set(change.affected.flatMap((x) => (x.state === "proved" ? [x.id] : [])))) : o.flags.has("all") || proofs.notEarned(root) ? [] : [...proved];
  const wanted = there.filter((s) => !skip.includes(s));
  const reported = ctx.reports?.length ? (await import("../../spec-report.ts")).settle(root, ctx.reports, testsBySpec(claims, wanted)) : undefined;
  const due = wanted.filter((s) => !reported?.passed.has(s));
  const { run, ran, left, stopped, before, load, alone } = await runDue(ctx, due, known, within, say);
  const { specs: now, tests } = await proofs.lookup(root, there);
  const its = await pytest(root, within || stopped ? [] : python, atlas.outside, say); // a budget holds only what has a time kept, and these have none
  const failed = new Set([...(ran?.failed ?? []).filter((s) => !alone.has(s)), ...its.failed]);
  const unrun = [...notOurs, ...its.problems.keys()];
  if (within || stopped) left.push(...python);
  const did = new Map<string, Did>([...[...(reported?.passed.keys() ?? [])].map((s) => [s, "passed"] as const), ...[...run, ...its.ends.keys()].map((s) => [s, failed.has(s) ? "failed" : "passed"] as const), ...skip.map((s) => [s, "proved"] as const), ...left.map((s) => [s, "left"] as const), ...gone.map((s) => [s, "gone"] as const), ...unrun.map((s) => [s, "not ours"] as const), ...[...out.keys()].map((s) => [s, "quarantined"] as const)]);
  const testsOf = (s: string) => its.ends.get(s) ?? reported?.passed.get(s) ?? tests(s);
  const ended = (s: string, t: string) => endOf(testsOf(s), t);
  const { red: reds, why } = await whatFailed(ran?.said ?? [], run);
  const red = reds.filter((r) => !alone.has(r.file));
  await remember(ctx, { claims, written }, did, ended, before, [...red, ...its.red], gadgets);
  const found: Checked = {
    about: change ? `${basename(root)} · ${change.changed.length} file${change.changed.length === 1 ? "" : "s"} changed` : about ? `${basename(root)} · ${about}` : basename(root),
    ...(change?.changed.length ? { rests: KNOWN(change.known, true) } : {}),
    gadgets: gadgets.map(({ butForPins: _, bare: __, failed: ___, ...g }) => g), seconds: Math.round(((ran?.ms ?? 0) + its.ms) / 100) / 10,
    ...(stopped ? { stopped } : {}), ...(alone.size ? { busy: { load, specs: [...alone] } } : {}), never: C.never(now), parts: C.byCapability(claims, (s) => did.get(s) ?? "gone", (s, t) => ended(s, t) ?? "absent", (s, t) => (out.has(s) ? `its spec is quarantined${out.get(s) ? `: ${out.get(s)}` : ""}` : (why(s, t) ?? its.why(s, t))), (s, t) => otherName(Object.keys(testsOf(s) ?? {}), t)),
    specs: { run: run.length + its.ends.size, ...(run.some((s) => unnamed.has(s)) ? { unnamed: run.filter((s) => unnamed.has(s)).length } : {}), ...(change?.further ? { further: change.further } : {}), apart: C.apartIn(run, change?.apart ?? []), failed: [...failed], red: [...red, ...its.red].map((f) => ({ spec: f.file, test: f.test, ...(f.why ? { why: f.why } : {}) })), proved: skip.length, left, elsewhere: unrun.length, ...(its.problems.size ? { problems: [...its.problems.values()] } : {}), ...(reported ? { reported: { specs: reported.passed.size, by: reported.by, ...(reported.at ? { at: reported.at } : {}), unread: reported.unread, ...(reported.misread.length ? { misread: reported.misread } : {}) } } : {}) },
  };
  if (!C.broken(found) && !about && !allPins(atlas).some(({ pin }) => pin.proofs.length) && gadgets.every((g) => g.bare)) found.nothing = C.wouldCheck(changed); // NS-929: not a pass
  return answer(ctx, found, [...gadgets.flatMap((g) => g.failed), ...found.parts.flatMap((p) => p.broke.flatMap((b) => (b.absent ? [] : [{ spec: b.file, test: b.test }]))), ...(found.specs.red ?? [])], began, { json, within, base: change?.base, again: `hs check${about ? ` ${about}` : changed ? " --changed" : ""}` });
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
    "check --changed [--base REF]          the promises' specs that what you changed can reach, by what each read when it last ran or else by imports, and the tests close to it that no promise names",
    "    --within SECONDS                  those that failed last, then the cheapest, that fit; what did not is said, and never called a pass",
    "    --all                             also what is proved: once ten full runs here have been right, a spec whose inputs are unchanged is not run again",
  ],
  reads: ["pins", "verify"],
  acts: ["run what .haystack declares"],
  examples: ["check", "check --changed", "check --within 60"],
  see: ["verify", "assess", "proofs"],
  run: checkRun,
};
