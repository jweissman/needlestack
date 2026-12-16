// The operator briefing (NS-369): what hs attention could not see before. The remote trunk's last recorded CI state,
// lanes and their landing state, the landing queue and who holds its lease, and gates whose last evidence is behind
// HEAD, joined into one "next:" line with the evidence that put it first.
//
// It runs nothing heavy: no support task (the trunk state is the last receipt of the declared [land] trunk_status
// task, with its age; `hs landing run` is what records it), no test, no network. It reads receipts, kept gate
// evidence, the queue log, the lease file and git refs, and nothing else.
//
// The next action, in fixed precedence (the first that applies wins; the same signals give the same line):
//   1. stop the line   open P0 work: nothing else outranks it
//   2. mend the trunk  the last recorded trunk status is red, or a queue entry is remote-red
//   3. the queue       a live runner holds the lease (wait); entries held or failed (a person decides); entries
//                      queued with no runner (hs landing run --apply)
//   4. ready lanes     a lane with commits ahead that has not landed and was not refused at its current tip
//   5. stale gates     a gate whose last evidence was taken at another revision than HEAD
//   6. ranked work     the plan's first item
//   7. quiet           nothing to do

import { age, readQueue, type Queue } from "./landing-queue.ts";

export interface TrunkSignal {
  state: "green" | "red" | "unknown";
  /** The [land] trunk_status task, when one is declared. */
  task?: string;
  /** When the last receipt was taken (a red state: when it turned red) and at which revision. */
  at?: string;
  since?: string;
  revision?: string;
  why: string;
}

export interface LaneSignal {
  id: string;
  state: "open" | "landed" | "refused";
  ahead: number;
  /** For a refused lane: the landing that refused it, and why. */
  why?: string;
}

export interface LeaseSignal {
  pid?: number;
  at?: string;
  alive: boolean;
}

export interface GateSignal {
  name: string;
  outcome: "holds" | "fails" | "unknown";
  revision: string;
  at: string;
  stale: boolean;
}

export interface BriefingSignals {
  stopTheLine: { id: string; what: string }[];
  trunk: TrunkSignal;
  lanes: LaneSignal[];
  queue: Queue;
  trunkName: string;
  lease?: LeaseSignal;
  gates: GateSignal[];
  /** The plan's first item, for when nothing above applies. */
  work?: { id: string; what: string };
  head: string;
  now: Date;
}

export interface NextAction {
  says: string;
  /** The smallest command that acts on it. */
  command?: string;
  /** The rule that put it first, then the rows, receipt or queue position behind it. */
  rule: "stop-the-line" | "red-trunk" | "queue" | "ready-lane" | "stale-gate" | "ranked-work" | "quiet";
  because: string[];
}

export interface Briefing {
  trunk: TrunkSignal & { line: string };
  lanes: LaneSignal[];
  queue: { counts: Record<string, number>; first?: { id: string; state: string; refs: string[]; position: number }; faults: number; lease?: LeaseSignal & { line: string } };
  gates: GateSignal[];
  next: NextAction;
}

const cut = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const WAITING = ["queued", "gating", "landing", "waiting-for-ci"];

export function trunkLine(t: TrunkSignal, now: Date): string {
  if (t.state === "unknown" && !t.at) return `unknown (${t.task ? "hs landing run records it" : "no [land] trunk_status declared"})`;
  const when = t.at ? `, recorded ${age(t.at, now)} ago${t.revision ? ` at ${t.revision}` : ""}` : "";
  if (t.state === "red") return `red since ${t.since ? `${age(t.since, now)} ago` : "?"}${when}`;
  return `${t.state}${when}`;
}

/** The briefing from its signals: pure. */
export function briefing(s: BriefingSignals): Briefing {
  const counts: Record<string, number> = {};
  for (const i of s.queue.items) if (i.state !== "landed" && i.state !== "retired") counts[i.state] = (counts[i.state] ?? 0) + 1;
  const live = s.queue.items.filter((i) => i.state !== "landed" && i.state !== "retired");
  const first = live[0];
  const lease = s.lease?.alive ? s.lease : undefined;
  const view: Briefing = {
    trunk: { ...s.trunk, line: trunkLine(s.trunk, s.now) },
    lanes: s.lanes,
    queue: {
      counts,
      ...(first ? { first: { id: first.id, state: first.state, refs: first.refs.map((r) => `${r.name}@${r.sha.slice(0, 7)}`), position: 1 } } : {}),
      faults: s.queue.faults.length,
      ...(lease ? { lease: { ...lease, line: `held by pid ${lease.pid ?? "?"}${lease.at ? `, ${age(lease.at, s.now)} ago` : ""}` } } : {}),
    },
    gates: s.gates,
    next: nextOf(s, live),
  };
  return view;
}

function nextOf(s: BriefingSignals, live: Queue["items"]): NextAction {
  const lease = s.lease?.alive ? s.lease : undefined;
  const pos = (id: string) => `queue position ${live.findIndex((i) => i.id === id) + 1} of ${live.length}`;
  if (s.stopTheLine.length) {
    const [i, ...rest] = s.stopTheLine;
    return { says: `stop the line: ${i!.id} ${cut(i!.what)}`, command: `hs register --where "id = ${i!.id}"`, rule: "stop-the-line", because: [`${plural(s.stopTheLine.length, "open P0 item")}: ${[i!, ...rest].slice(0, 4).map((x) => x.id).join(", ")}`] };
  }
  const remoteRed = live.find((i) => i.state === "remote-red");
  if (s.trunk.state === "red" || remoteRed) {
    const evidence = [s.trunk.state === "red" ? `trunk status ${trunkLine(s.trunk, s.now)}: ${s.trunk.why}` : "", remoteRed ? `${remoteRed.id} is remote-red (${remoteRed.why ?? "no reason"}), ${pos(remoteRed.id)}` : ""].filter(Boolean);
    return { says: `mend ${s.trunkName}: trunk is red${s.trunk.since ? ` since ${age(s.trunk.since, s.now)} ago` : ""}${remoteRed ? `; ${remoteRed.id} waits on it` : ""}`, command: remoteRed ? `hs landing resume ${remoteRed.id} --apply (once mended)` : "hs landing queue", rule: "red-trunk", because: evidence };
  }
  if (lease) {
    return { says: `wait: a landing run holds the ${s.trunkName} lease (pid ${lease.pid ?? "?"}${lease.at ? `, ${age(lease.at, s.now)}` : ""}); ${plural(live.length, "entry")} in the queue`, command: "hs landing queue", rule: "queue", because: [`lease held by pid ${lease.pid ?? "?"}`, ...(live[0] ? [`first: ${live[0].id} ${live[0].state}`] : [])] };
  }
  const stuck = live.find((i) => i.state === "held" || i.state === "failed");
  if (stuck) {
    return { says: `queue: ${stuck.id} is ${stuck.state}${stuck.why ? ` (${cut(stuck.why, 70)})` : ""}`, command: "hs landing queue", rule: "queue", because: [`${stuck.id} ${stuck.state} for ${age(stuck.since, s.now)}, ${pos(stuck.id)}`] };
  }
  const runnable = live.filter((i) => WAITING.includes(i.state));
  if (runnable.length) {
    return {
      says: `hs landing run: ${runnable.length} queued, trunk ${s.trunk.state}`,
      command: "hs landing run --apply",
      rule: "queue",
      because: [`first: ${runnable[0]!.id} ${runnable[0]!.refs.map((r) => r.name).join("+")}, ${pos(runnable[0]!.id)}`, `no runner holds the lease; trunk status ${trunkLine(s.trunk, s.now)}`],
    };
  }
  const ready = s.lanes.filter((l) => l.state === "open" && l.ahead > 0);
  if (ready.length) {
    const l = ready[0]!;
    const gate = s.gates.find((g) => g.name === "land");
    const verdict = gate ? `gate land ${gate.stale ? `stale (taken at ${gate.revision})` : `${gate.outcome} at HEAD`}` : "no land gate recorded";
    return { says: `land lane ${l.id} (${plural(l.ahead, "commit")} ahead; ${verdict})`, command: `hs land ${l.id} --dry-run`, rule: "ready-lane", because: [`lane ${l.id}: open, ${plural(l.ahead, "commit")} ahead of trunk`, verdict, ...(ready.length > 1 ? [`${ready.length - 1} more ready: ${ready.slice(1, 4).map((x) => x.id).join(", ")}`] : [])] };
  }
  const stale = s.gates.find((g) => g.stale);
  if (stale) {
    return { says: `re-run gate ${stale.name}: stale at HEAD`, command: stale.name === "verify" ? "hs verify" : `hs gate ${stale.name}`, rule: "stale-gate", because: [`gate ${stale.name} last ${stale.outcome} at ${stale.revision}, ${age(stale.at, s.now)} ago; HEAD is ${s.head}`] };
  }
  if (s.work) return { says: `work ${s.work.id}: ${cut(s.work.what)}`, command: `hs register --where "id = ${s.work.id}"`, rule: "ranked-work", because: ["first of the plan's ranked work"] };
  return { says: "nothing to do: no stop-the-line work, trunk not red, queue and lanes empty, gates current", rule: "quiet", because: [] };
}

/** The briefing for a person: facts first, then the one line that says what to do. */
export function renderBriefing(b: Briefing): string[] {
  const c = Object.entries(b.queue.counts).map(([k, n]) => `${n} ${k}`);
  const lanes = b.lanes.length ? b.lanes.map((l) => `${l.id} ${l.state}${l.state === "open" ? ` (${plural(l.ahead, "commit")} ahead)` : l.why ? ` (${l.why})` : ""}`).join(", ") : "none";
  const stale = b.gates.filter((g) => g.stale);
  const out = [
    `trunk:  ${b.trunk.line}`,
    `lanes:  ${lanes}`,
    `queue:  ${c.length ? c.join(" · ") : "empty"}${b.queue.first ? `; first ${b.queue.first.id} ${b.queue.first.state}` : ""}${b.queue.lease ? `; lease ${b.queue.lease.line}` : ""}${b.queue.faults ? `; ${plural(b.queue.faults, "fault")}` : ""}`,
    `gates:  ${stale.length ? `stale at HEAD: ${stale.map((g) => g.name).join(", ")}` : b.gates.length ? "current at HEAD" : "none recorded"}`,
    `next:   ${b.next.says}${b.next.command ? `  → ${b.next.command}` : ""}`,
  ];
  if (b.next.because.length) out.push(`        because ${b.next.because.join("; ")}`);
  return out;
}

/** Reads the signals from this clone: files, git refs and receipts only. */
export async function gatherBriefing(ctx: import("./execute.ts").RunContext, input: { stopTheLine: { id: string; what: string }[]; work?: { id: string; what: string }; now: Date }): Promise<Briefing> {
  const { root, config } = ctx;
  const { now } = input;
  const { read: readLedger } = await import("./ledger.ts");
  const { keptEvidence } = await import("./facts.ts");
  const { revisionNow } = await import("./execute.ts");
  const { outcomeOf } = await import("./evidence.ts");
  const { listLanes, trunkOf } = await import("./lanes.ts");
  const { lockHolder } = await import("./lock.ts");
  const { leaseName, leaseHome } = await import("./landing-run.ts");
  const { landingHistory } = await import("./landing-history.ts");
  const trunkName = trunkOf(root);
  const head = revisionNow(root);
  const { worktreeDigest, inputsChanged } = await import("./worktree.ts");
  const now_inputs = worktreeDigest(root);

  // Trunk: the last receipt of the declared task. Red is only exit 1 (as hs landing run reads it); anything else is unknown.
  const task = config.land?.trunk_status;
  let trunk: TrunkSignal = { state: "unknown", ...(task ? { task } : {}), why: task ? `repo:${task} has no recorded result yet` : "no [land] trunk_status declared" };
  if (task) {
    const mine = readLedger(root).filter((e) => e.capability === `repo:${task}`);
    const last = mine.at(-1);
    if (last) {
      const exit = last.digest.exit_code;
      const state = last.status === "passed" ? "green" : last.status === "failed" && exit === 1 ? "red" : "unknown";
      let since = last.finished_at;
      if (state === "red") {
        for (let k = mine.length - 2; k >= 0; k--) {
          const e = mine[k]!;
          if (e.status === "failed" && e.digest.exit_code === 1) since = e.finished_at;
          else break;
        }
      }
      trunk = { state, task, at: last.finished_at, ...(state === "red" ? { since } : {}), revision: last.revision, why: `repo:${task} ${last.status}${exit != null ? ` (exit ${exit})` : ""}` };
    }
  }

  // Lanes: landed, open, or refused at the current tip by the newest landing that took it.
  const views = (await listLanes(root).catch(() => [])).filter((l) => l.claimed && !l.missing);
  const receipts = (await landingHistory(root, new Date(0)).catch(() => [])).filter((l) => l.status !== "dry-run" && l.status !== "nothing-to-land");
  const tipOf = (path: string) => {
    const r = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: path, stdout: "pipe", stderr: "ignore" });
    return r.exitCode === 0 ? r.stdout.toString().trim() : "";
  };
  const lanes: LaneSignal[] = views
    .filter((l) => !(l.landed && !l.ahead))
    .map((l) => {
      const tip = tipOf(l.path);
      const refusal = tip ? receipts.find((r) => r.status !== "landed" && r.changes.some((c) => (c.lane === l.id || c.branch === l.branch) && c.tip === tip)) : undefined;
      return refusal
        ? ({ id: l.id, state: "refused", ahead: l.ahead ?? 0, why: `${refusal.status} in ${refusal.id}` } as LaneSignal)
        : ({ id: l.id, state: "open", ahead: l.ahead ?? 0 } as LaneSignal);
    })
    .filter((l) => l.state === "refused" || l.ahead > 0);
  const landed = views.filter((l) => l.landed && !l.ahead).map((l): LaneSignal => ({ id: l.id, state: "landed", ahead: 0 }));

  // Gates: the last kept evidence per gate, stale when taken at another revision than now.
  const gates: GateSignal[] = [];
  for (const name of new Set(["verify", ...Object.keys(config.gate ?? {})])) {
    const e = keptEvidence(root, name === "verify" ? "verify" : `gate:${name}`);
    if (e) gates.push({ name, outcome: outcomeOf(e.verdicts), revision: e.revision, at: e.created, stale: e.revision !== head || inputsChanged(e.inputs, now_inputs) });
  }

  const holder = lockHolder(leaseHome(root), leaseName(trunkName));
  return briefing({
    stopTheLine: input.stopTheLine,
    trunk,
    lanes: [...lanes, ...landed],
    queue: readQueue(root),
    trunkName,
    ...(holder ? { lease: holder } : {}),
    gates,
    ...(input.work ? { work: input.work } : {}),
    head,
    now,
  });
}
