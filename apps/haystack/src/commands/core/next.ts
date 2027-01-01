// hs next (NS-491): at most four next steps, each a different intent (fix, ship, decide, learn), each a command and
// why in a clause. It only reads: receipts, the register, lanes, the landing queue, the sprint and the notes. It never
// runs a gate, a support task or a model (NS-482). With a declared [plan] command (NS-531) it also reads the adopter's
// own plan (cached by its inputs, like a provider) and offers a `plan` step after fix: the slice's live defects, then the
// queues' open entries, then recent ids; a plan that cannot be read is said in one line and the rest is unchanged.

import { tell } from "../../envelope.ts";
import { basename } from "node:path";
import type { PlanView } from "../../next-plan.ts";
import { clause, short, show, type Aspect } from "../../frame.ts";
import { partialWords } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const NEXT_SCHEMA = 1;
/** The longest command that shares a line with its reason. */
const BESIDE = 48;
const INTENTS = ["fix", "plan", "ship", "decide", "learn"] as const;
type Intent = (typeof INTENTS)[number];
export interface NextOption {
  intent: Intent;
  command: string;
  why: string;
}

const cut = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const CHECKS = new Set(["verify", "gate", "pins", "ratchets"]);

type Entry = { capability: string; status: string; revision: string; finished_at: string; digest: Record<string, unknown> };

/** A look that started no suite and found nothing wrong is no news of a failure (NS-836). */
const onlyLooked = (e: Entry) => {
  const off = ((e.digest.ratchets ?? []) as { status?: string; stale?: true }[]).filter((r) => r.status === "regressed" || r.status === "error");
  return e.capability === "ratchets" && off.length > 0 && off.every((r) => r.stale);
};

/**
 * Failing receipts without the claims that hold again (NS-951): the file was put back, or mended, and nobody has asked hs verify since. Only a claim of the
 * feature map is looked at again, since that starts nothing; a receipt that said no more than those is no news at all.
 */
async function stillFailing(ctx: Awaited<ReturnType<Call["context"]>>, items: import("../../register.ts").Item[], bad: Entry[]): Promise<Entry[]> {
  const lost = (e: Entry) => ((e.digest.pins ?? []) as { name: string; holds: boolean }[]).filter((p) => !p.holds).map((p) => p.name);
  if (!bad.some((e) => lost(e).length)) return bad;
  const { checkAtlasPins } = await import("../../pins.ts");
  const { readAtlas } = await import("../../facts.ts");
  const now = await checkAtlasPins(ctx.root, (await readAtlas(ctx.root, ctx.config, items)).atlas, ctx.revision, ctx.config.pins?.quarantine);
  // A claim the map no longer makes cannot be broken either (NS-1118). One without a slash is a provider's or a declared pin's, and is not for the map to say.
  const made = new Set(now.map((p) => p.name));
  const holds = new Set(now.filter((p) => p.holds).map((p) => p.name));
  const again = { has: (n: string) => holds.has(n) || (!!ctx.config.atlas?.source && n.includes("/") && !made.has(n)) };
  return bad.flatMap((e) => {
    const mended = lost(e).filter((n) => again.has(n));
    if (!mended.length) return [e];
    const failures = ((e.digest.failures ?? []) as string[]).filter((f) => !mended.some((n) => f.includes(` ${n} `)));
    return failures.length ? [{ ...e, digest: { ...e.digest, failures, pins: (e.digest.pins as { name: string }[]).filter((p) => !mended.includes(p.name)) } }] : [];
  });
}

/** fix: the newest failing check receipt names a pin or a ratchet; else an open P0 defect, or a P1 in the running sprint. */
async function fixOf(ctx: Awaited<ReturnType<Call["context"]>>, items: import("../../register.ts").Item[], planned: boolean): Promise<NextOption | undefined> {
  const { read, latest } = await import("../../ledger.ts");
  const newest = [...latest(read(ctx.root)).values()];
  // A failure a later verify or gate pass has superseded is history, not work (NS-519: the cold review's first hs next was a 2-day-old gate).
  const lastPass = newest.filter((e: Entry) => (e.capability === "verify" || e.capability === "gate") && e.status === "passed").map((e) => e.finished_at).sort().at(-1) ?? "";
  const bad = await stillFailing(ctx, items, newest
    .filter((e: Entry) => CHECKS.has(e.capability) && e.status !== "passed" && e.finished_at > lastPass && !onlyLooked(e))
    .sort((a, b) => b.finished_at.localeCompare(a.finished_at)));
  for (const e of bad) {
    const pin = (e.digest.pins as { name: string; holds: boolean }[] | undefined)?.find((p) => !p.holds);
    if (pin) {
      const { pinNext } = await import("../../pin-verdict.ts");
      // A receipt keeps a pin's name alone: one that is neither a capability's nor declared here is a provider's (NS-805).
      const next = pinNext({ name: pin.name, ...(/[/:]/.test(pin.name) || ctx.config.pin?.[pin.name] ? {} : { proof: "provider" as const }) });
      return { intent: "fix", command: next, why: `a claim no longer holds: ${cut(pin.name)}` };
    }
    const rat = (e.digest.ratchets as { name: string; status?: string; reading?: number; baseline?: number; stale?: true }[] | undefined)?.find((r) => r.status === "regressed" || (r.status === "error" && !r.stale));
    if (rat) return { intent: "fix", command: `hs ratchets ${rat.name} --run`, why: rat.status === "error" ? `${rat.name} could not be measured` : `${rat.name} regressed ${rat.baseline} → ${rat.reading}` };
  }
  if (bad[0]) {
    // Say what failed, where and how long ago, so the suggestion can be trusted (NS-519).
    const e = bad[0];
    const first = (e.digest.failures as string[] | undefined)?.[0] ?? (e.digest.reason ? String(e.digest.reason) : undefined);
    const at = String(e.revision).slice(0, 7) === String(ctx.revision).slice(0, 7) ? "at this revision" : `at ${String(e.revision).slice(0, 12)}`;
    return { intent: "fix", command: `hs ${e.capability === "gate" ? "gate" : e.capability}`, why: `${e.capability} failed ${(await import("../../style.ts")).since(e.finished_at)} ${at}${first ? `: ${cut(first)}` : ""}` };
  }
  // NS-690: trunk's last answer named a run that failed. Asking again after a look, or after the next landing, clears it.
  const task = ctx.config.land?.trunk_status;
  const trunk = task && newest.find((e) => e.capability === `repo:${task}`);
  if (trunk) {
    const { failedRuns } = await import("../../landing-trunk.ts");
    const { since } = await import("../../style.ts");
    const run = failedRuns((trunk as Entry).digest.result)[0];
    const red = trunk.status === "failed" && (trunk as Entry).digest.exit_code === 1;
    if (run || red) {
      // NS-791: an answer about an older commit is not the trunk's state now; it is a reason to ask again.
      const { gitText } = await import("../../git.ts");
      const { trunkOf } = await import("../../lanes.ts");
      const behind = Number(gitText(ctx.root, "rev-list", "--count", `${trunk.revision.split("+")[0]}..${trunkOf(ctx.root, ctx.config.land?.trunk)}`) || 0);
      const when = `asked ${since(trunk.finished_at)}`;
      if (behind) return { intent: "fix", command: `hs support ${task}`, why: `CI on trunk was red ${behind} commit${behind === 1 ? "" : "s"} ago (${when}): ask again${run ? `; it said ${cut(run, 90)}` : ""}` };
      return { intent: "fix", command: `hs support ${task}`, why: `CI on trunk ${run ? `failed: ${cut(run, 90)}` : "is red"} (${when})` };
    }
  }
  // NS-589: a landing entry waiting on a person (failed, remote-red, unpublished) is work, not history.
  const { liveItems, readQueue, failureHeadline } = await import("../../landing-queue.ts");
  const stuck = liveItems(readQueue(ctx.root)).find((i) => ["failed", "remote-red", "unpublished"].includes(i.state));
  if (stuck?.why?.startsWith("the gate fails on ")) return { intent: "fix", command: "hs gate land", why: `${stuck.id} ${stuck.state}: ${cut(stuck.why, 90)}; fix main's gate, then hs landing resume ${stuck.id} --apply` };
  if (stuck) return { intent: "fix", command: "hs landing queue", why: `${stuck.id} ${stuck.state}${stuck.why ? `: ${cut(failureHeadline(stuck.why), 48)}` : ""}; fix it, then hs landing resume ${stuck.id} --apply, or hs landing retire ${stuck.id} --reason R --apply` };
  // A P0 stops the line wherever it is filed, sprint or no sprint. Where the repository's own plan was read, the plan ranks them and says by which rule.
  const { isDefect } = await import("../../register-item.ts");
  const { openWork } = await import("../../effective.ts");
  const urgent = openWork(items).filter((i) => isDefect(i) && /^P[01]$/i.test(i.pri)).sort((a, b) => a.pri.localeCompare(b.pri));
  const sprint = (await import("../../sprint.ts")).currentSprint(ctx.root, ctx.config);
  const ids = new Set(sprint?.streams.flatMap((s) => s.ids));
  const d = urgent.find((i) => !planned && /^P0$/i.test(i.pri)) ?? urgent.find((i) => ids.has(i.id));
  if (d) return { intent: "fix", command: `hs show ${d.id}`, why: `${d.pri} defect${ids.has(d.id) ? ` in ${sprint!.id}` : ", open"}: ${cut(d.what)}` };
  return undefined;
}

/** ship: a lane with commits not on trunk; else a waiting landing queue. */
async function shipOf(ctx: Awaited<ReturnType<Call["context"]>>): Promise<NextOption | undefined> {
  const lanes = await import("../../lanes.ts");
  const views = lanes.annotateLanes(await lanes.listLanes(ctx.root, { trunk: ctx.config.land?.trunk, cloneUnderMb: ctx.config.land?.clone_under_mb, lanesRoot: ctx.config.lanes?.root, claimedAhead: true }), new Map());
  const lane = views.find((l) => l.claimed && !l.missing && (l.ahead ?? 0) > 0);
  if (lane) return { intent: "ship", command: `hs land ${lane.id} --dry-run`, why: `lane ${lane.id} has ${lane.ahead} commit${lane.ahead === 1 ? "" : "s"} not on trunk: see what landing would do` };
  const q = (await import("../../landing-queue.ts")).readQueue(ctx.root).items.filter((i) => i.state === "queued");
  if (q.length) return { intent: "ship", command: "hs landing run --apply", why: `${q.length} queued to land` };
  // NS-589: a local branch ahead of trunk that nothing owns: see what landing would do (one for-each-ref, no per-branch git).
  const { trunkOf } = await import("../../lanes.ts");
  const lq = await import("../../landing-queue.ts");
  const step = lq.shipBranches(await lq.unlandedBranches(ctx.root, trunkOf(ctx.root, ctx.config.land?.trunk)));
  if (step) return { intent: "ship", ...step };
  // NS-617: trunk is ahead of its upstream and nothing is left to land: the step is the push.
  const up = lq.trunkAhead(ctx.root, trunkOf(ctx.root, ctx.config.land?.trunk));
  return up ? { intent: "ship", command: "git push", why: `${trunkOf(ctx.root, ctx.config.land?.trunk)} is ${up.ahead} ahead of ${up.upstream}` } : undefined;
}

/** plan: the adopter's own plan (NS-531): the slice's live defects, then the queues' open entries, then recent ids. */
async function planOf(plan: PlanView | undefined, items: import("../../register.ts").Item[], urgent?: string[]): Promise<NextOption | undefined> {
  if (!plan) return undefined;
  const pick = (await import("../../next-plan.ts")).planPicks(plan, items, urgent)[0];
  return pick && { intent: "plan", command: `hs show ${pick.id}`, why: pick.why };
}

/** plan, where the adopter's plan has no step: open GitHub issues that no item answers, as they were last seen (NS-794). */
async function issuesOf(ctx: Awaited<ReturnType<Call["context"]>>, items: import("../../register.ts").Item[]): Promise<NextOption | undefined> {
  const { issuesSeen, unanswered } = await import("../../issues.ts");
  const seen = issuesSeen(ctx.root);
  const waits = unanswered(seen, items);
  if (!waits.length) return undefined;
  const { since } = await import("../../style.ts");
  return { intent: "plan", command: "hs register issues", why: `${waits.length} open GitHub issue${waits.length === 1 ? "" : "s"} no item answers (asked ${since(seen!.observed_at)}): #${waits[0]!.number} ${cut(waits[0]!.title)}` };
}

async function decideOf(ctx: Awaited<ReturnType<Call["context"]>>, items: import("../../register.ts").Item[]): Promise<NextOption | undefined> {
  const qs = await (await import("../../decide.ts")).awaiting(ctx.root, ctx.config.register, items);
  if (!qs.length) return undefined;
  return { intent: "decide", command: "hs decide", why: `${qs.length} question${qs.length === 1 ? "" : "s"} need${qs.length === 1 ? "s" : ""} a ruling: ${cut(qs[0]!.question)}` };
}

async function learnOf(ctx: Awaited<ReturnType<Call["context"]>>, items: import("../../register.ts").Item[], taken: string[]): Promise<NextOption | undefined> {
  const next = await (await import("../../stats.ts")).nextWork(ctx, items);
  const n = next.find((x) => x.owner !== "human" && !taken.some((c) => c.endsWith(` ${x.id}`)));
  if (n) return { intent: "learn", command: `hs show ${n.id}`, why: `the next piece of work: ${cut(n.what)}` };
  return undefined;
}

/** The options, in intent order, at most one each; a step that cannot be read is left out, never fatal. */
/** A register with no item at all, all of it read: there is a first step, and no work that is done. */
async function isNew(ctx: Awaited<ReturnType<Call["context"]>>): Promise<boolean> {
  const { items, partial } = await (await import("../../register.ts")).readRegister(ctx.root, ctx.config.register);
  return !items.length && !partial.length;
}

export async function nextOptions(ctx: Awaited<ReturnType<Call["context"]>>, notes: string[] = []): Promise<NextOption[]> {
  const { unreadProviders } = await import("../../register-unread.ts");
  const { readRegister } = await import("../../register.ts");
  const { items, partial } = await readRegister(ctx.root, ctx.config.register);
  if (partial.length) notes.push(`the register is not all here${partialWords(partial)}`);
  const out: NextOption[] = [];
  // NS-797: with nothing read, "nothing needs you" would be a guess.
  const unread = unreadProviders()[0];
  if (unread) out.push({ intent: "fix", command: "hs verify", why: `the register was not read: ${cut(unread)}` });
  const { view, failed } = ctx.config.plan?.command ? await (await import("../../next-plan.ts")).readPlan(ctx) : ({} as { view?: PlanView; failed?: string });
  if (failed) notes.push(failed);
  const tries = [async () => (unread ? undefined : fixOf(ctx, items, !!view)), async () => (await planOf(view, items, ctx.config.plan?.urgent)) ?? issuesOf(ctx, items), () => shipOf(ctx), () => decideOf(ctx, items), () => learnOf(ctx, items, out.map((o) => o.command))];
  for (const t of tries) {
    try {
      const o = await t();
      if (o) out.push(o);
    } catch {
      // an unreadable source is not a next step
    }
  }
  // At most four: with a plan there can be five intents, and today's ranking (learn, the last) gives way.
  return out.slice(0, 4);
}

async function nextRun(call: Call): Promise<number | undefined> {
  const notes: string[] = [];
  const ctx = await call.context();
  const options = await nextOptions(ctx, notes);
  const pulls = await import("../../pulls.ts");
  for (const n of notes) console.error(`hs: ${n}`);
  if (call.o.flags.has("short")) {
    if (call.json || call.action) throw new Error("--short is one line and takes no word and no --json");
    return console.log(options[0] ? options[0].command.length > 40 ? short(options[0].why) : short(options[0].command, options[0].why) : "nothing needs you"), 0;
  }
  const shown = options.map((o) => ({ ...o, why: clause(o.why, 100) }));
  tell({ next: options.map(({ command, why }) => ({ command, why })) });
  if (call.json) console.log(JSON.stringify({ schema: NEXT_SCHEMA, options, pulls: pulls.readPulls(ctx.root) ?? null }, null, 2));
  else {
    const lists = options.length || !(await isNew(ctx)) ? [] : await (await import("../../init-find.ts")).listsNotRead(ctx.root);
    if (!options.length) console.log(lists.length ? ["there is a list of work that hs cannot read:", ...lists.map((l) => `  ${l}`)].join("\n") : await isNew(ctx) ? "nothing is filed yet: hs feature 'what you want' or hs bug 'what is wrong' files the first piece of work" : "✓ nothing needs you: hs stats for where things stand");
    // In a pipe its lines are the steps and nothing else, at most four (NS-491): a script takes the first, and --json has the pull requests.
    else if (!process.stdout.isTTY && !call.action) {
      const w = Math.max(...options.map((o) => o.command.length));
      for (const o of shown) console.log(`  ${o.intent.padEnd(7)} ${o.command.padEnd(w)}    ${o.why}`);
    } else {
      // Short commands line up with their reasons beside them; a long one has its reason under it, so that no reason starts off the screen.
      const w = Math.max(0, ...options.map((o) => o.command.length).filter((n) => n <= BESIDE));
      const beside = (o: NextOption) => o.command.length <= w && 11 + w + o.why.length < (process.stdout.columns ?? Infinity);
      const seen = pulls.readPulls(ctx.root)?.pulls;
      const failing = seen?.filter((p) => p.checks.endsWith("not passing")).length;
      const open: Aspect[] = seen?.length ? [{ name: "pulls", value: [`${seen.length} open`, ...(failing ? [`${failing} with a failing check`] : [])] }] : [];
      return show({ name: "NEXT", about: basename(ctx.root), aspects: [...shown.map((o) => (beside(o) ? { name: o.intent, value: [`${o.command.padEnd(w)}    ${o.why}`] } : { name: o.intent, value: [o.command], lines: [o.why] })), ...open] }, command, call.action);
    }
  }
  return 0;
}

export const command: Command = {
  name: "next",
  group: "core",
  family: "status",
  order: 15,
  mode: "show",
  summary: "what to do next: at most four steps, each a different intent (fix, plan, ship, decide, learn)",
  usage: ["next [--short | --json]   up to four steps, each a command and why (reads only: never runs a gate)", "                 --json is [{intent, command, why}] under \"options\", so an agent picks one",
    "                 [plan] command = \"…\" in .haystack adds a plan step: your slice's live defects, then your queues' open entries"],
  plumbing: { schema: NEXT_SCHEMA, json: "object", exits: { 0: "the steps were written (or none was needed)", 2: "hs failed (a message on stderr)" } },
  reads: ["summary", "items"],
  facts: ["receipt", "lane", "queue_event", "note", "question"],
  acts: ["run what .haystack declares"],
  examples: ["next", "next --json"],
  aspects: { fix: "here", plan: "here", ship: "here", decide: "here", learn: "here", pulls: "ci --pulls" },
  booleans: ["short"],
  see: ["stats", "verify", "register"],
  run: nextRun,
};
