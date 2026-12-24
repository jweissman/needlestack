// Which waiting changes could land together (NS-380): the queue's entries, or with none queued the lanes that hold work, set in
// batches that git can merge with trunk and with each other. A suggestion: a person orders and approves (hs land A B, or enqueue --batch).
//
// Two changes are kept apart only when git cannot merge them (`git merge-tree`, nothing checked out) in a file no rule merges. Changes to
// one file that do merge stay together, and the file is named: git's merge is about lines, and the gate judges the rest.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { gitText } from "./git.ts";
import { idPrefix, leadingIds } from "./landing-record.ts";
import { listLanes, trunkOf } from "./lanes.ts";
import { readQueue } from "./landing-queue.ts";
import { readRegister } from "./register.ts";

export interface Candidate {
  name: string;
  /** The queue entry it waits in, when it is queued. */
  entry?: string;
  sha: string;
  files: string[];
  items: string[];
  capabilities: string[];
}

export interface Batch {
  changes: string[];
  capabilities: string[];
  /** Files more than one of them changes, which git merges. */
  shared: string[];
  command: string;
}

export interface Batches {
  trunk: string;
  from: "queue" | "lanes";
  changes: Candidate[];
  batches: Batch[];
  /** Changes that clash with trunk itself: each needs a rebase first. */
  rebase: { name: string; files: string[] }[];
  /** Pairs that cannot land in one batch, and where they clash. */
  apart: { a: string; b: string; files: string[] }[];
}

/** The files two commits clash in, merged from their common base with nothing checked out; undefined when git cannot say. */
async function clashes(root: string, a: string, b: string): Promise<string[] | undefined> {
  const p = Bun.spawn(["git", "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", a, b], { cwd: root, stdout: "pipe", stderr: "ignore" });
  const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  return code === 0 ? [] : code === 1 ? [...new Set(out.split("\0").slice(1).filter(Boolean))] : undefined;
}

/** Sets each change, in order, in the first batch it clashes with nothing in and that has room. */
export function group(names: string[], clash: (a: string, b: string) => boolean, most = Infinity): string[][] {
  const out: string[][] = [];
  for (const n of names) {
    const into = out.find((b) => b.length < most && !b.some((m) => clash(m, n)));
    if (into) into.push(n);
    else out.push([n]);
  }
  return out;
}

export async function suggestBatches(root: string, config: HaystackConfig): Promise<Batches> {
  const trunk = trunkOf(root, config.land?.trunk);
  const queued = readQueue(root).items.filter((i) => i.state === "queued");
  const found: { name: string; sha: string; entry?: string }[] = queued.length
    ? queued.flatMap((i) => i.refs.map((r) => ({ name: r.name, sha: r.sha, entry: i.id })))
    : (await listLanes(root)).filter((l) => (l.ahead ?? 0) > 0).map((l) => ({ name: l.id, sha: gitText(root, "rev-parse", "--verify", "--quiet", `refs/heads/${l.branch}`) ?? "" })).filter((l) => l.sha);
  const items = (await readRegister(root, config.register)).items;
  const capability = new Map(items.map((i) => [i.id, i.capability]));
  const prefixes = new Set([...(config.register?.prefixes ?? []), ...items.map((i) => idPrefix(i.id))]);
  // The landing merges these itself: the register row by row, and each file a [land.merge] rule names.
  const ruled = [...(config.register?.sources ?? []).map((s) => s.replace(/^\.?\//, "")), ...Object.keys(config.land?.merge ?? {}).map((p) => (p.includes("/") ? p.replace(/^\//, "") : `**/${p}`))].map((p) => new Bun.Glob(p));
  const unruled = (files: string[]) => files.filter((f) => !ruled.some((g) => g.match(f)));
  const changes = found.map(({ name, sha, entry }): Candidate => {
    const files = (gitText(root, "diff", "--name-only", `${trunk}...${sha}`) ?? "").split("\n").filter(Boolean);
    const ids = [...new Set((gitText(root, "log", "--format=%s", `${trunk}..${sha}`) ?? "").split("\n").flatMap((s) => leadingIds(s, prefixes)))].filter((id) => capability.has(id));
    return { name, ...(entry ? { entry } : {}), sha, files, items: ids, capabilities: [...new Set(ids.flatMap((id) => capability.get(id) ?? []))].sort() };
  });
  const rebase = (await Promise.all(changes.map(async (c) => ({ name: c.name, files: unruled((await clashes(root, trunk, c.sha)) ?? c.files) })))).filter((r) => r.files.length);
  const ready = changes.filter((c) => !rebase.some((r) => r.name === c.name));
  // Only a pair that changes one file could clash; every other pair costs no process.
  const pairs = ready.flatMap((a, i) => ready.slice(i + 1).map((b) => ({ a, b, both: unruled(a.files.filter((f) => b.files.includes(f))) }))).filter((p) => p.both.length);
  const apart = (await Promise.all(pairs.map(async ({ a, b, both }) => ({ a: a.name, b: b.name, files: unruled((await clashes(root, a.sha, b.sha)) ?? both) })))).filter((p) => p.files.length);
  const clash = (a: string, b: string) => apart.some((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
  const byName = new Map(ready.map((c) => [c.name, c]));
  const batches = group(ready.map((c) => c.name), clash, config.land?.batch).map((names): Batch => {
    const of = names.map((n) => byName.get(n)!);
    const count = new Map<string, number>();
    for (const f of of.flatMap((c) => c.files)) count.set(f, (count.get(f) ?? 0) + 1);
    return { changes: names, capabilities: [...new Set(of.flatMap((c) => c.capabilities))].sort(), shared: [...count].filter(([, n]) => n > 1).map(([f]) => f).sort(), command: `hs land ${names.join(" ")} --dry-run` };
  });
  return { trunk, from: queued.length ? "queue" : "lanes", changes, batches, rebase, apart };
}

const few = (files: string[], n = 3) => `${files.slice(0, n).join(", ")}${files.length > n ? ` and ${files.length - n} more` : ""}`;

export function renderBatches(b: Batches): string {
  if (!b.changes.length) return "nothing waits to land: no queued entry, and no lane holds work trunk lacks";
  const out = [`${b.changes.length} change${b.changes.length === 1 ? "" : "s"} from the ${b.from}, onto ${b.trunk}`];
  b.batches.forEach((x, i) => {
    out.push("", `batch ${i + 1}  ${x.changes.join(", ")}${x.capabilities.length ? `  (${x.capabilities.join(", ")})` : ""}`);
    if (x.shared.length) out.push(`  they share ${few(x.shared)}, which git merges; the gate judges the rest`);
    out.push(`  ${x.command}`);
  });
  if (b.apart.length) out.push("", "not together:", ...b.apart.map((p) => `  ${p.a} and ${p.b} clash in ${few(p.files)}`));
  if (b.rebase.length) out.push("", `rebase first (clashes with ${b.trunk}):`, ...b.rebase.map((r) => `  ${r.name}: ${few(r.files)}`));
  return out.join("\n");
}
