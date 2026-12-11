// Item-ID leases (NS-438, docs/haystack/leases.md): a lane gets a range of register ids, so parallel lanes and
// branches never allocate the same one. Records are appended to <git common dir>/haystack/id-leases.ndjson under
// the NS-423 lock: a lease is {lane, prefix, from, to, at}, a release is {lane, release: true, at}. Never committed.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { withLock } from "./lock.ts";
import { mainPrefix, normalize, parseRegister, readRegister } from "./register.ts";

export interface Lease {
  lane: string;
  prefix: string;
  from: number;
  to: number;
  at: string;
}

export const DEFAULT_COUNT = 50;

const run = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString() };
};

/**
 * The checkout whose git directory holds the leases. A lane that is an isolated clone has a .git of its own, so
 * `hs lane add` records the main checkout there (haystack.parent); everywhere else it is the checkout itself.
 */
export function leaseRoot(root: string): string {
  const r = run(root, "config", "--get", "haystack.parent");
  return r.ok && r.out.trim() ? r.out.trim() : root;
}

const leaseFile = (root: string) => {
  const common = run(leaseRoot(root), "rev-parse", "--git-common-dir").out.trim();
  return join(resolve(leaseRoot(root), common), "haystack", "id-leases.ndjson");
};

/** Every lease ever recorded, and the live ones: a release ends the lane's earlier leases. Later leases are live again. */
export function readLeases(root: string): { all: Lease[]; live: Lease[] } {
  const file = leaseFile(root);
  const all: Lease[] = [];
  let live: Lease[] = [];
  if (!existsSync(file)) return { all, live };
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let rec: Partial<Lease> & { release?: boolean };
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.release) live = live.filter((l) => l.lane !== rec.lane);
    else if (rec.lane && rec.prefix && typeof rec.from === "number" && typeof rec.to === "number") {
      all.push(rec as Lease);
      live.push(rec as Lease);
    }
  }
  return { all, live };
}

/** The numbers of every `PREFIX-n` the register sources mention on any local branch, and in this checkout. */
export async function idsSeen(root: string, config: RegisterConfig | undefined, prefix: string): Promise<Set<number>> {
  const home = leaseRoot(root);
  const seen = new Set<number>();
  const take = (text: string) => {
    for (const m of text.matchAll(new RegExp(`\\b${prefix}-(\\d+)\\b`, "g"))) seen.add(Number(m[1]));
  };
  const refs = run(home, "for-each-ref", "--format=%(refname)", "refs/heads").out.split("\n").filter(Boolean);
  const specs = (config?.sources ?? []).filter((s) => !s.startsWith("provider:"));
  if (refs.length) take(run(home, "grep", "-h", "-o", "-E", `${prefix}-[0-9]+`, ...refs, ...(specs.length ? ["--", ...specs] : [])).out);
  for (const i of (await readRegister(root, config).catch(() => ({ items: [] }))).items) take(i.id);
  return seen;
}

const append = (root: string, rec: object) => {
  const file = leaseFile(root);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(rec)}\n`);
};

export interface LeaseRequest {
  lane: string;
  count?: number;
  prefix?: string;
  apply?: boolean;
}

/** Reserve a range for a lane; a dry run (no apply) computes it and writes nothing. */
export async function leaseIds(root: string, config: RegisterConfig | undefined, req: LeaseRequest): Promise<Lease> {
  const count = req.count ?? DEFAULT_COUNT;
  if (!Number.isInteger(count) || count < 1) throw new Error("--count is a positive whole number");
  const home = leaseRoot(root);
  const plan = async (): Promise<Lease> => {
    const items = (await readRegister(root, config).catch(() => ({ items: [] }))).items;
    const prefix = req.prefix ?? mainPrefix(items) ?? config?.prefixes?.[0];
    if (!prefix) throw new Error("no id prefix to lease: the register has no items; give --prefix");
    const highest = Math.max(0, ...(await idsSeen(root, config, prefix)), ...readLeases(root).all.filter((l) => l.prefix === prefix).map((l) => l.to));
    // Round up to a multiple of count: 7843 with 50 starts at 7850.
    const from = Math.ceil((highest + 1) / count) * count;
    return { lane: req.lane, prefix, from, to: from + count - 1, at: new Date().toISOString() };
  };
  if (!req.apply) return plan();
  return withLock(home, "leases", async () => {
    const lease = await plan();
    append(root, lease);
    return lease;
  });
}

/** End a lane's leases (hs lane remove). The ids it used stay used: the next range starts above every range ever leased. */
export async function releaseLeases(root: string, lane: string): Promise<boolean> {
  if (!readLeases(root).live.some((l) => l.lane === lane)) return false;
  await withLock(leaseRoot(root), "leases", async () => append(root, { lane, release: true, at: new Date().toISOString() }));
  return true;
}

export const inRange = (l: Lease, prefix: string, n: number) => l.prefix === prefix && n >= l.from && n <= l.to;

/** The ids a register source gained between two revisions, as `[prefix, n]` pairs. */
export async function addedIds(root: string, config: RegisterConfig | undefined, base: string, tip: string): Promise<string[]> {
  const specs = (config?.sources ?? []).filter((s) => !s.startsWith("provider:"));
  if (!specs.length) return [];
  const files = run(root, "diff", "--name-only", "--diff-filter=AM", base, tip, "--", ...specs).out.split("\n").filter(Boolean);
  const idsAt = (rev: string, file: string) => {
    const t = run(root, "show", `${rev}:${file}`);
    return t.ok ? normalize(parseRegister(t.out, file), config).items.map((i) => i.id) : [];
  };
  const added: string[] = [];
  for (const f of files) {
    const before = new Set(idsAt(base, f));
    for (const id of idsAt(tip, f)) if (!before.has(id) && !added.includes(id)) added.push(id);
  }
  return added;
}

export interface LeaseVerdict {
  /** Ids inside another lane's live lease: the landing is refused. */
  refused: string[];
  /** Ids outside the lane's own lease while it holds one: said, not refused. */
  warned: string[];
}

/** What a change's new ids do to the leases. A lane with no lease, and ids in no lease, are fine. Pure over its inputs. */
export function judgeIds(ids: string[], lane: string | undefined, live: Lease[]): LeaseVerdict {
  const refused: string[] = [];
  const warned: string[] = [];
  const own = live.filter((l) => l.lane === lane);
  for (const id of ids) {
    const m = /^(.*?)-(\d+)$/.exec(id);
    if (!m) continue;
    const [prefix, n] = [m[1]!, Number(m[2])];
    const other = live.find((l) => l.lane !== lane && inRange(l, prefix, n));
    if (other) refused.push(`${id} is inside ${other.lane}'s lease ${other.prefix}-${other.from}..${other.prefix}-${other.to}`);
    else if (lane && own.length && !own.some((l) => inRange(l, prefix, n))) warned.push(`${id} is outside lane ${lane}'s lease ${own.map((l) => `${l.prefix}-${l.from}..${l.prefix}-${l.to}`).join(", ")}`);
  }
  return { refused, warned };
}
