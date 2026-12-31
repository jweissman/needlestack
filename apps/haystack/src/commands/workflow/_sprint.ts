// Shared by more than one hs command; a file whose name starts with _ is not itself a command.

import { dayOf } from "../../calendar.ts";
import { openWork } from "../../effective.ts";
import { appendFileSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { readRegister, type Item } from "../../register.ts";
import type { Report } from "../../report.ts";
import { counted, one } from "../kit.ts";
import type { Call } from "../registry.ts";

/** What each part of `hs sprint` is given: the call, the register, and the streams with the rule that puts an item in one. */
interface Asked {
  call: Call;
  ctx: Awaited<ReturnType<Call["context"]>>;
  S: typeof import("../../sprint.ts");
  items: Item[];
  streams: ReturnType<typeof import("../../sprint.ts").streamsOf>;
}

export async function sprintRun(call: Call): Promise<Report | number | undefined> {
  const { o, json, subject, action } = call;
  const ctx = await call.context();
  // Work streams and sprints (sprint.ts): the register by stream, a sprint by severity × prevalence.
  const S = await import("../../sprint.ts");
  const { items } = await readRegister(ctx.root, ctx.config.register);
  const streams = S.streamsOf(ctx.config);
  if (action === "retro") return retroRun(call, ctx);
  if (action === "add") return addRun(call, ctx, items);
  const listing = subject === "streams" || action === "streams";
  const hint = 'add [stream.NAME] where = "capability in (…)" to .haystack';
  // Bare `hs sprint` is an overview: with nothing declared it says how to start and is not an error (NS-498).
  if (!streams.length && subject === "sprint" && !action) return console.log(json ? JSON.stringify({ streams: [], next: hint }) : `no sprints yet: ${hint}`), 0;
  // Nothing declared is an answer, as it is for epics and initiatives; a stream asked for by name is not there.
  const named = o.words[subject === "streams" ? 1 : 2];
  if (!streams.length && listing && (!named || named === "unsorted"))
    return { page: json ? JSON.stringify({ streams: [], unsorted: [], next: hint }) : `STREAMS  none declared: ${hint}` };
  if (!streams.length) throw new Error(`no streams: ${hint}`);
  const asked: Asked = { call, ctx, S, items, streams };
  if (listing) return streamsRun(asked, named);
  if (action === "plan") return planRun(asked);
  if (action === "cycle") return cycleRun(asked);
  const sp = S.currentSprint(ctx.root, ctx.config);
  if (!sp) return console.log("no sprint running: hs sprint plan shows one, --apply starts it"), 0;
  const stream = sp.streams.find((s) => s.name === action);
  if (action && !stream) return undefined;
  return stream ? streamOfSprint(asked, sp, stream) : runningRun(asked, sp);
}

/** hs streams [NAME] [--all]: the streams and what each holds, or one stream's items. */
async function streamsRun({ call: { o }, ctx, S, items, streams }: Asked, name: string | undefined): Promise<Report> {
  const which = S.streamOf(streams, ctx.config.health);
  const open = openWork(items);
  const out = streams.map((s) => ({ ...s, open: open.filter((i) => which(i) === s.name).length }));
  const unsorted = open.filter((i) => which(i) === S.UNSORTED);
  const named = out.find((s) => s.name === name);
  if (name !== undefined && !named && name !== S.UNSORTED) throw new Error(`hs streams does not take "${name}"\n  it takes: ${[...out.map((s) => s.name), S.UNSORTED].join(" · ")}`);
  const data = { streams: name === undefined ? out : named ? [named] : [], unsorted: named ? [] : unsorted.map((i) => i.id) };
  if (name !== undefined || !o.flags.has("all")) {
    const L = await import("../../lists.ts");
    const words = [...out.map((s) => s.name), S.UNSORTED];
    const page = name === undefined ? L.streamsFrame(ctx.root, out, unsorted) : L.streamWord(ctx.root, name, named?.where, open.filter((i) => which(i) === name), o.flags.has("all"));
    return { data, page, of: { name: "streams", aspects: Object.fromEntries(words.map((w) => [w, "here"])) } };
  }
  const lines = out.map((s) => `${s.name.padEnd(14)} ${String(s.open).padStart(3)} open  ${s.about ?? ""}\n${" ".repeat(19)}where ${s.where}`);
  if (unsorted.length) lines.push(`${S.UNSORTED.padEnd(14)} ${String(unsorted.length).padStart(3)} open  ${unsorted.slice(0, 12).map((i) => i.id).join(" ")}${unsorted.length > 12 ? " …" : ""}`);
  return { data, page: lines.join("\n") };
}

/** The open items by severity × prevalence. */
async function ranked({ ctx, S, items, streams }: Asked) {
  const { readNotes } = await import("../../notes.ts");
  const { tidy } = await import("../../tidy.ts");
  const lookalikes = new Map<string, number>();
  for (const l of tidy(items).lookalikes) for (const id of [l.a, l.b]) lookalikes.set(id, (lookalikes.get(id) ?? 0) + 1);
  const notes = (await readNotes(ctx.root, ctx.config.register ?? {})).filter((n) => !n.triaged).map((n) => n.text);
  const picks = S.rank(items, streams, { lookalikes, notes }, ctx.config.health);
  // NS-706: what is planned as work is still work. Outside git there is no history to say so.
  const { asked, report } = await import("../../asking.ts");
  return S.markBegun(picks, ((await asked(ctx, report(ctx, "begun").sql))?.rows ?? []) as Parameters<typeof S.markBegun>[1]);
}

/** hs sprint plan [--stream S] [--size N] [--apply] */
async function planRun(asked: Asked): Promise<number> {
  const { call: { o, json }, ctx, S, streams } = asked;
  const size = counted(o, "size") ?? 6;
  const picks = await ranked(asked);
  const only = one(o, "stream");
  const sprint = S.planSprint(only ? picks.filter((p) => p.stream === only) : picks, streams, size);
  if (json) return console.log(JSON.stringify(Object.fromEntries(sprint), null, 2)), 0;
  const text = S.renderSprintFile("S-?", new Date(), ctx.config, streams, sprint);
  if (o.flags.has("apply")) {
    const path = S.writeSprint(ctx.root, ctx.config, text);
    console.log(`wrote ${path}: ${[...sprint.values()].flat().length} items in ${sprint.size} streams. Edit it freely; hs reads the ids. Say what it is for: hs set ${basename(path, ".md")} --goal "…" --apply`);
  } else console.log(`${text}\n(dry run: --apply writes it to ${S.sprintDir(ctx.config)}/)`);
  return 0;
}

/** NS-514: a dry run reads. It uses the last recorded verify receipt and says how old it is; only --apply runs verify, and says so first. */
async function stableNow(ctx: Asked["ctx"], apply: boolean): Promise<{ failures: string[]; known: boolean; receipt: string }> {
  if (apply) {
    const done = (await import("../../announce.ts")).announce(ctx.root, "sprint cycle", "sprint cycle --apply runs verify (the gate) before it closes the sprint");
    const { failures } = await (await import("../../verify.ts")).verify(ctx);
    done();
    return { failures, known: true, receipt: "verify run now" };
  }
  const { keptEvidence } = await import("../../facts.ts");
  const { reasons } = await import("../../evidence.ts");
  const { age } = await import("../../landing-queue.ts");
  const kept = keptEvidence(ctx.root, "verify");
  if (!kept) return { failures: [], known: false, receipt: "no verify receipt: hs verify records one; not run" };
  return { failures: reasons(kept), known: true, receipt: `last verify receipt, ${age(kept.created, new Date())} old; not run` };
}

/**
 * hs sprint cycle: the ceremony. Get to stable, close and freeze the running sprint with a review, tag it, plan the next with what carries over
 * first. A dry run unless --apply.
 */
async function cycleRun(asked: Asked): Promise<number> {
  const { call: { o, json }, ctx, S, items, streams } = asked;
  const size = counted(o, "size") ?? 6;
  const closing = S.currentSprint(ctx.root, ctx.config) ?? S.readSprints(ctx.root, ctx.config).filter((x) => !x.closed).at(-1);
  if (!closing) throw new Error("no sprint to cycle: hs sprint plan --apply starts one");
  const apply = o.flags.has("apply");
  const { failures, known, receipt } = await stableNow(ctx, apply);
  const stable = !failures.length;
  const c = S.cycle(closing, items, await ranked(asked), streams, ctx.config, { size });
  // NS-437: a sprint does not close while a standing delta is missed or unknown; --force --reason closes it, recorded.
  const I = await import("../../initiatives.ts");
  const { readings } = await import("../../measure.ts");
  const judged = I.judgeAll(ctx.config, closing, readings(ctx.root));
  const R = await import("../../sprint-retro.ts");
  const rc = R.retroConfig(ctx.config);
  const retro = R.retroState(readFileSync(join(ctx.root, closing.path), "utf8"), rc.questions);
  // NS-475: a sprint closes on a release. The tag comes from local git; its run, from the named lookup (gh), unknown when gh cannot say.
  const rel = R.releaseFacts(ctx.root, { from: R.dayStart(closing.start) });
  const relNeeded = rc.release === "required";
  if (json) return console.log(JSON.stringify({ stable: known ? stable : null, receipt, failures, release: { required: relNeeded, ...rel }, retro: !rc.required ? "not required" : retro.waived ? "waived" : retro.ok ? "answered" : "missing", initiatives: judged, done: c.done, carried: c.carried, dropped: c.dropped, next: c.next.id }, null, 2)), 0;
  console.log(`CYCLE ${closing.id} → ${c.next.id}`);
  const retroSays = !rc.required ? "not required ([sprint.retro] required = false)" : retro.waived ? "closed without a retro (recorded)" : retro.ok ? "answered" : retro.present ? `missing: ${retro.missing.length} of ${rc.questions.length} questions have no section` : "missing: hs sprint retro --apply";
  console.log(`  stable     ${!known ? `? ${receipt}` : stable ? `✓ verify passes (${receipt})` : `✗ verify fails (${failures.length}): ${failures[0]} (${receipt})`}`);
  console.log(`  retro      ${!rc.required || retro.ok ? "✓" : "✗"} ${retroSays}`);
  console.log(`  release    ${!relNeeded ? "-" : rel.proven ? "✓" : "✗"} ${R.describeRelease(rel)}${relNeeded ? "" : " (optional)"}`);
  for (const j of judged) console.log(`  initiative ${j.verdict === "met" ? "✓" : j.verdict === "missed" ? "✗" : "?"} ${I.describe(j)}`);
  console.log(`  done       ${c.done.length} of ${closing.streams.flatMap((x) => x.ids).length}: ${c.done.join(" ") || "nothing"}`);
  console.log(`  carried    ${c.carried.join(" ") || "nothing"}`);
  if (c.dropped.length) console.log(`  left       ${c.dropped.map((d) => `${d.id} (${d.why})`).join(", ")}`);
  console.log(`  next       ${c.next.id}: ${[...c.next.sprint.entries()].map(([k, v]) => `${k} ${v.length}`).join(" · ")}`);
  if (!apply) return console.log("\n(dry run: --apply freezes the sprint with its review, tags it, and writes the next)"), 0;
  const recorded = mayClose(o, closing.id, { stable, blocked: I.blocking(judged).map(I.describe), retro: { ...retro, needed: rc.required, asked: rc.questions.length }, release: { needed: relNeeded, proven: rel.proven, says: R.describeRelease(rel) }, waiver: R.waiver });
  appendFileSync(join(ctx.root, closing.path), recorded.before + c.review.replace(/\n$/, `\n${recorded.after}`));
  const tag = Bun.spawnSync(["git", "tag", `sprint/${closing.id}`], { cwd: ctx.root });
  const path = S.writeSprint(ctx.root, ctx.config, c.next.text);
  console.log(`\nfroze ${closing.path} with its review${tag.exitCode === 0 ? `, tagged sprint/${closing.id}` : " (not tagged: " + tag.stderr.toString().trim() + ")"}, wrote ${path}\nsay what it is for: hs set ${basename(path, ".md")} --goal "…" --apply`);
  return 0;
}

interface Closing {
  stable: boolean;
  /** The initiatives whose standing delta is missed or unknown, in words. */
  blocked: string[];
  retro: { needed: boolean; ok: boolean; present: boolean; missing: string[]; asked: number };
  release: { needed: boolean; proven: boolean; says: string };
  waiver(why: string): string;
}

/** Whether the sprint may close: throws with the first reason it may not. What was waived is what the sprint file records, before its review and after. */
function mayClose(o: Call["o"], id: string, { stable, blocked, retro, release, waiver }: Closing): { before: string; after: string } {
  const [force, reason] = [o.flags.has("force"), one(o, "reason")?.trim()];
  if (!stable && !force) throw new Error("get to stable first: verify must pass before a sprint closes (--force closes it anyway)");
  if (blocked.length && !(force && reason))
    throw new Error(`${id} cannot close: ${blocked.join("; ")}. ${force ? "--force needs --reason R to close anyway" : "--force --reason R closes it anyway, and the reason is recorded in the sprint file"}`);
  // NS-448: a sprint closes with its retro. --force keeps its meaning (verify, initiatives); --no-retro --reason R closes without one, recorded.
  let before = "";
  if (retro.needed && !retro.ok) {
    if (!o.flags.has("no-retro"))
      throw new Error(`${id} has no retro${retro.present ? ` for ${retro.missing.length} of its ${retro.asked} questions (${retro.missing.map((q) => `"${q.split("?")[0]}?"`).join(", ")})` : ""}: run \`hs sprint retro --apply\` first (--answers FILE, or answer on a terminal). \`--no-retro --reason R\` closes without one and records why`);
    if (!reason) throw new Error("--no-retro needs --reason R: the reason is recorded in the sprint file");
    before = waiver(reason);
  }
  // NS-475: the owner reads the tag before the next sprint starts. --no-release --reason R closes without one, recorded.
  let after = blocked.length ? `- **Forced close:** ${blocked.join("; ")}. Reason: ${reason}\n` : "";
  if (release.needed && !release.proven) {
    if (!o.flags.has("no-release"))
      throw new Error(`${id} has no proven release: ${release.says}. Cut one (the release workflow tags it), then run this again. \`--no-release --reason R\` closes without one and records why; [sprint.retro] release = "optional" turns the check off`);
    if (!reason) throw new Error("--no-release needs --reason R: the reason is recorded in the sprint file");
    after += `- **Closed without a release:** ${reason}\n`;
  }
  return { before, after };
}

type Running = NonNullable<ReturnType<Asked["S"]["currentSprint"]>>;

/** hs sprint STREAM: that stream's items alone. */
async function streamOfSprint({ call: { json }, ctx, items: all }: Asked, sp: Running, stream: Running["streams"][number]): Promise<number> {
  const items = stream.ids.flatMap((id) => all.find((i) => i.id === id) ?? []);
  if (json) console.log(JSON.stringify({ sprint: sp.id, stream: stream.name, items: items.map(({ id, state, pri, kind, what }) => ({ id, state, pri, kind, what })) }, null, 2));
  else (await import("../../frame.ts")).show({ name: `SPRINT ${stream.name}`, about: `${basename(ctx.root)} · ${sp.id}`, aspects: items.map((i) => ({ name: i.id, value: `${i.state.padEnd(6)} ${i.pri} ${i.what}` })) });
  return 0;
}

/** Bare hs sprint: how far each stream is. */
async function runningRun({ call: { o, json }, ctx, S, items }: Asked, sp: Running): Promise<number> {
  const prog = S.progress(sp, items);
  if (json) console.log(JSON.stringify({ ...sp, progress: prog }, null, 2));
  else if (o.flags.has("short")) {
    const [done, total, open] = [prog.reduce((n, p) => n + p.done, 0), prog.reduce((n, p) => n + p.total, 0), prog.flatMap((p) => p.open)];
    console.log((await import("../../frame.ts")).short([sp.id, `${done} of ${total} done`, `ends ${sp.end}`].join(" · "), !!open.length && `next ${open[0]}`));
  } else {
    const held = prog.flatMap((p) => p.held);
    const { share, show } = await import("../../frame.ts");
    const said = prog.map((p) => share(p.done, p.total));
    const wide = Math.max(0, ...said.map((s) => s.length));
    // Its streams are words of their own: `hs sprint STREAM` is that stream's items.
    const words = Object.fromEntries([...prog.map((p) => p.stream), "plan", "retro", "add", "streams", "initiatives", "cycle"].map((w) => [w, ""]));
    show(
      {
        name: "SPRINT",
        about: `${basename(ctx.root)} · ${sp.id} · ${sp.start} → ${sp.end} · ${sp.path}`,
        ...(sp.goal ? { lede: [sp.goal], quoted: true as const } : {}),
        aspects: prog.map((p, n) => ({ name: p.stream, theirs: true, value: `${said[n]!.padEnd(wide)}  ${p.open.join(" ")}`.trimEnd() })),
        after: held.length ? [`held: ${held.join(" ")} (held on purpose; not counted)`] : [],
      },
      { name: "sprint", aspects: words },
    );
  }
  return 0;
}

/** hs sprint retro [S-N] [--answers FILE] [--apply] [--json] (NS-447): the report, the questions, the record, the actions. */
async function retroRun(call: Call, ctx: Awaited<ReturnType<Call["context"]>>): Promise<number> {
  const { o, json, name } = call;
  const S = await import("../../sprint.ts");
  const R = await import("../../sprint-retro.ts");
  const apply = o.flags.has("apply");
  const sprint = name
    ? S.readSprints(ctx.root, ctx.config).find((x) => x.id.toLowerCase() === name.toLowerCase())
    : (S.currentSprint(ctx.root, ctx.config) ?? S.readSprints(ctx.root, ctx.config).filter((x) => !x.closed).at(-1));
  if (name && !sprint) throw new Error(`no sprint ${name} (sprints: ${S.readSprints(ctx.root, ctx.config).map((x) => x.id).join(", ") || "none"})`);
  if (!sprint) throw new Error("no sprint to review: name one (hs sprint retro S-N) or start one (hs sprint plan --apply)");
  const settings = R.retroConfig(ctx.config);
  const file = join(ctx.root, sprint.path);
  const existing = R.retroState(readFileSync(file, "utf8"), settings.questions);
  if (apply && existing.present) throw new Error(`${sprint.path} already has a ## Retro; it is a record, so it is not written twice`);
  const report = await R.buildReport({ root: ctx.root, config: ctx.config, sprint, commandCount: call.commands.all.length });
  // Answers come from a person: asked on a terminal (only with --apply), or read from --answers. Never generated.
  const answersFile = one(o, "answers");
  let answers = new Map<string, string>();
  if (answersFile) {
    if (!(await Bun.file(answersFile).exists())) throw new Error(`no answers file ${answersFile}`);
    answers = R.parseAnswers(await Bun.file(answersFile).text(), settings.questions);
  } else if (apply && process.stdin.isTTY && !json) {
    const it = console[Symbol.asyncIterator]();
    answers = await R.ask(settings.questions, async () => { const n = await it.next(); return n.done ? null : n.value; }, (t) => console.log(t));
  }
  const last = settings.questions.at(-1)!;
  const actions = R.actionsOf(answers.get(last) ?? "");
  const answered = settings.questions.map((q) => ({ question: q, answer: R.answerOf(answers, q) }));
  if (json) {
    console.log(JSON.stringify({ report, questions: answered, actions, applied: apply, ...(settings.support ? { support: settings.support } : {}) }, null, 2));
    if (!apply) return 0;
    // --json --apply records quietly and prints nothing more: the document above is the output.
  } else {
    console.log(`RETRO ${sprint.id}  ${report.window.from} → ${report.window.to}\n\n${R.renderReport(report)}`);
    if (answersFile) for (const a of answered) console.log(`\n### ${a.question}\n${a.answer}`);
    if (settings.support) console.log(`\n(support task ${settings.support} runs with --apply and its output goes under "Also")`);
  }
  // The actions: a dry run plans each through the register's own write path; --apply writes them.
  const { planChange } = await import("../../adapters.ts");
  const { shell } = await import("../../shell.ts");
  const { seeRegister, commitChange } = await import("../../register-write.ts");
  const run = (command: string, env: Record<string, string>, timeout?: number) => shell(command, ctx.root, env, undefined, undefined, timeout);
  const kinds = ctx.config.register?.kinds ?? (await import("../../register-words.ts")).DEFAULT_KINDS;
  const changes = actions.map((a) => ({ op: "add" as const, item: { id: "", what: /(^|\s)#retro\b/.test(a) ? a : `${a} #retro`, ...(kinds.includes("requirement") ? { kind: "requirement" } : {}) } }));
  const notes: string[] = [];
  // NS-527: an action that already has an item (its text, or the id it ends with) is linked, not filed again.
  const known = (await seeRegister(ctx.root, ctx.config)).items;
  const linked = changes.map((c) => R.itemFor(c.item.what, known));
  if (!apply) {
    for (const [n, c] of changes.entries()) notes.push(linked[n] ? `  would link: ${linked[n]} already holds "${c.item.what.replace(/ #retro$/, "")}"` : `  would plan: ${(await planChange(ctx.root, ctx.config, c, run)).description}`);
    if (!json) {
      if (notes.length) console.log(`\nactions (${notes.length}), each an item tagged #retro:\n${notes.join("\n")}`);
      console.log("\n(dry run: --apply records the retro in the sprint file and files the actions)");
    }
    return 0;
  }
  let also: string | undefined;
  if (settings.support) {
    const { execute } = await import("../../execute.ts");
    const { revisionNow } = await import("../../head.ts");
    const r = await execute({ root: ctx.root, config: ctx.config, runner: "local", revision: revisionNow(ctx.root) }, { run: `retro-${sprint.id}-${Date.now().toString(36)}`, capability: `repo:${settings.support}`, origin: "requested" }, () => {});
    const out = r.outputs as { tail?: string[]; reason?: string };
    also = r.status === "passed" ? (out.tail ?? []).join("\n") || "(no output)" : `support task ${settings.support} ${r.status}: ${out.reason ?? (out.tail ?? []).slice(-5).join(" ")}`;
  }
  const { spawnSync } = await import("node:child_process");
  const { userInfo } = await import("node:os");
  const who = spawnSync("git", ["config", "user.name"], { cwd: ctx.root }).stdout.toString().trim() || userInfo().username;
  const { appendFileSync } = await import("node:fs");
  appendFileSync(file, R.renderRetro({ report, questions: settings.questions, answers, who, day: dayOf(), also }));
  if (!json) console.log(`\nrecorded the retro in ${sprint.path}`);
  const filed: string[] = [];
  const links: string[] = [];
  for (const [n, c] of changes.entries()) {
    if (linked[n]) { links.push(linked[n]!); if (!json) console.log(`  linked: ${linked[n]} already holds "${c.item.what.replace(/ #retro$/, "")}"`); continue; }
    const seen = await seeRegister(ctx.root, ctx.config);
    const { similar, LOOKALIKE } = await import("../../tidy.ts");
    const like = similar(c.item.what, seen.items.filter((i) => i.state !== "closed"), 1)[0];
    if (like && like.score >= LOOKALIKE) console.error(`warning: reads like open item ${like.id} (score ${like.score.toFixed(2)}): ${like.what.length > 70 ? `${like.what.slice(0, 69)}…` : like.what}; hs register similar shows more`);
    const written = await commitChange(ctx.root, ctx.config, c, undefined, seen, run);
    const id = /add (\S+)/.exec(written.description)?.[1];
    if (id) filed.push(id);
    if (!json) console.log(`  ${written.description}`);
  }
  if (!json && changes.length) console.log(`filed ${filed.length} of ${changes.length} actions as #retro items${filed.length ? `: ${filed.join(", ")}` : ""}${links.length ? `; linked ${links.join(", ")}` : ""}`);
  return 0;
}

/** hs sprint add ID [ID...] --reason R [--apply] (NS-449): the way in for work the plan did not list; it is written under ## Added, so it is unplanned and visible. */
async function addRun(call: Call, ctx: Awaited<ReturnType<Call["context"]>>, items: Awaited<ReturnType<typeof readRegister>>["items"]): Promise<number> {
  const { o, json } = call;
  const S = await import("../../sprint.ts");
  const ids = o.words.slice(2);
  if (!ids.length) throw new Error('usage: hs sprint add ID [ID...] --reason "why" [--apply]');
  const sprint = S.currentSprint(ctx.root, ctx.config);
  if (!sprint) throw new Error("no sprint is running: hs sprint plan --apply starts one");
  const { withLock, writeAtomic } = await import("../../lock.ts");
  const day = dayOf();
  const apply = o.flags.has("apply");
  const file = join(ctx.root, sprint.path);
  const run = async () => {
    // Read under the lock when writing, so two adds do not lose each other's lines.
    const text = readFileSync(file, "utf8");
    const fresh = S.parseSprint(text, sprint.path) ?? sprint;
    const plan = S.planSprintAdd(fresh, text, ids, items, one(o, "reason") ?? "", day);
    if (apply && plan.lines.length) await writeAtomic(file, plan.text);
    return { ...plan, size: S.sizeOf(fresh, items, plan.lines.length) };
  };
  const plan = apply ? await withLock(ctx.root, "register", run) : await run();
  if (json) console.log(JSON.stringify({ sprint: sprint.id, size: plan.size, added: plan.lines.length, already: plan.already, lines: plan.lines, applied: apply && plan.lines.length > 0 }, null, 2));
  else {
    console.log([
      ...plan.already.map((id) => `${id} is already in ${sprint.id}`),
      ...plan.lines.map((l) => `${apply ? "added to" : "would add to"} ${sprint.id} ## Added: ${l}`),
      ...S.sizeText(sprint.id, plan.size),
      ...(!apply && plan.lines.length ? ["(dry run: --apply writes it)"] : []),
    ].join("\n"));
  }
  return 0;
}
