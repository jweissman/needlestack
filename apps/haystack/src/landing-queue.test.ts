// NS-362: the landing queue's state and verbs. Temp git repositories, no network.
import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { queueFile, readQueue, renderQueue, transition, waitingItems, type QueueItem } from "./landing-queue.ts";
import { serveMcp } from "./mcp.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};

const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};

/** A repository with main and three branches, one commit each. */
function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-lq-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n`);
  writeFileSync(join(root, "register.md"), "# Register\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  const sha = { alpha: "", beta: "", gamma: "" };
  for (const b of ["alpha", "beta", "gamma"]) {
    sh(root, "checkout", "--quiet", "-b", b, "main");
    writeFileSync(join(root, `${b}.txt`), b);
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", b);
    sha[b as keyof typeof sha] = sh(root, "rev-parse", "HEAD");
  }
  sh(root, "checkout", "--quiet", "main");
  return { root, sha };
}

describe("the landing queue (NS-362)", () => {
  test("two changes and an ordered batch queue in order with exact SHAs, through text, JSON and the MCP read tool", async () => {
    const { root, sha } = repo();
    expect(hs(root, "landing", "enqueue", "alpha", "--tag", "mend", "--reason", "repairs main", "--apply").code).toBe(0);
    expect(hs(root, "landing", "enqueue", "beta", "--apply").code).toBe(0);
    expect(hs(root, "landing", "enqueue", "alpha,gamma", "--batch", "--reason", "gamma needs alpha", "--apply").code).toBe(0);

    const q = readQueue(root);
    expect(q.faults).toEqual([]);
    expect(q.items.map((i) => i.refs.map((r) => r.sha))).toEqual([[sha.alpha], [sha.beta], [sha.alpha, sha.gamma]]);
    expect(q.items.map((i) => i.state)).toEqual(["queued", "queued", "queued"]);
    expect(q.items[0]!.tags).toEqual(["mend"]);
    expect(q.items[2]!.batch).toBe(true);
    expect(q.items[2]!.trunk).toBe("main");

    const text = hs(root, "landing", "queue").out;
    expect(text.indexOf(q.items[0]!.id)).toBeLessThan(text.indexOf(q.items[1]!.id));
    expect(text.indexOf(q.items[1]!.id)).toBeLessThan(text.indexOf(q.items[2]!.id));
    expect(text).toContain(`alpha@${sha.alpha.slice(0, 8)} → gamma@${sha.gamma.slice(0, 8)}`);
    expect(text).toContain("[mend]");
    expect(text).toContain("order: gamma needs alpha");

    const json = JSON.parse(hs(root, "landing", "queue", "--json").out);
    expect(json.items.map((i: any) => i.refs.map((r: any) => r.sha))).toEqual([[sha.alpha], [sha.beta], [sha.alpha, sha.gamma]]);

    const ctx: RunContext = { fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
    const out: any[] = [];
    const msg = (id: number, name: string) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: {} } });
    await serveMcp(ctx, { grants: ["read"], version: "t" }, new Blob([[msg(1, "landing_queue"), msg(2, "landing_enqueue")].map((m) => JSON.stringify(m)).join("\n") + "\n"]).stream(), (m) => out.push(m));
    expect(JSON.parse(out[0].result.content[0].text).items.map((i: any) => i.id)).toEqual(q.items.map((i) => i.id));
    expect(out[1].result.isError).toBe(true); // the MCP read tool cannot enqueue: there is no such tool
  });

  test("hold and resume change one entry and leave the others, with append-only transitions", () => {
    const { root } = repo();
    for (const b of ["alpha", "beta", "gamma"]) hs(root, "landing", "enqueue", b, "--apply");
    const [a, b, g] = readQueue(root).items;
    const before = readFileSync(queueFile(root), "utf8");
    const bare = hs(root, "landing", "hold", b!.id, "--apply");
    expect(bare.code).not.toBe(0); // a reason is required, said loudly
    expect(bare.err).toContain("--reason");
    const blank = hs(root, "landing", "hold", b!.id, "--reason", "  ", "--apply");
    expect(blank.code).not.toBe(0); // NS-444: a blank reason is no reason
    expect(blank.err).toContain("needs a reason");
    expect(() => transition(root, b!.id, "held", { apply: true })).toThrow(/needs a reason/); // library callers too
    expect(readFileSync(queueFile(root), "utf8")).toBe(before); // nothing written for any refusal
    expect(hs(root, "landing", "hold", b!.id, "--reason", "waiting on review", "--apply").code).toBe(0);
    let q = readQueue(root);
    expect(q.items.map((i) => i.state)).toEqual(["queued", "held", "queued"]);
    expect(q.items[1]!.why).toBe("waiting on review");
    expect(hs(root, "landing", "queue").out).toContain("held: waiting on review");
    expect(hs(root, "landing", "resume", b!.id, "--apply").code).toBe(0);
    q = readQueue(root);
    expect(q.items.map((i) => i.state)).toEqual(["queued", "queued", "queued"]);
    expect(q.items.map((i) => i.id)).toEqual([a!.id, b!.id, g!.id]);
    expect(q.items[1]!.history.map((t) => `${t.from}>${t.to}`)).toEqual(["queued>held", "held>queued"]);
    expect(q.items[1]!.history[0]!.by).toBeTruthy();
    // a queued entry cannot be resumed, and nothing is written for the refusal
    const bytes = readFileSync(queueFile(root), "utf8");
    expect(hs(root, "landing", "resume", a!.id, "--apply").code).not.toBe(0);
    expect(readFileSync(queueFile(root), "utf8")).toBe(bytes);
  });

  test("a hand-edited or truncated line is a reported fault, not dropped, and the next write starts a clean line", () => {
    const { root } = repo();
    hs(root, "landing", "enqueue", "alpha", "--apply");
    hs(root, "landing", "enqueue", "beta", "--apply");
    const file = queueFile(root);
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    writeFileSync(file, `${lines[0]}\n${lines[1]!.slice(0, 40)}`); // the second record cut short
    let q = readQueue(root);
    expect(q.items).toHaveLength(1);
    expect(q.faults).toHaveLength(1);
    expect(q.faults[0]).toContain("line 2");
    const shown = hs(root, "landing", "queue");
    expect(shown.out).toContain("fault");
    expect(shown.code).toBe(1);
    expect(JSON.parse(hs(root, "landing", "queue", "--json").out).faults).toHaveLength(1);
    expect(hs(root, "stats", "all").out).toContain("1 fault");

    hs(root, "landing", "enqueue", "gamma", "--apply");
    q = readQueue(root);
    expect(q.items).toHaveLength(2);
    expect(q.faults).toHaveLength(1);

    // an edited transition that does not follow from the state is reported, and not applied
    const id = q.items[0]!.id;
    appendFileSync(file, `${JSON.stringify({ kind: "transition", id, at: "2026-01-01T00:00:00Z", by: "x", from: "held", to: "queued" })}\n${JSON.stringify({ kind: "transition", id: "Q-nope", at: "x", by: "x", from: "queued", to: "held" })}\n`);
    q = readQueue(root);
    expect(q.items[0]!.state).toBe("queued");
    expect(q.faults).toHaveLength(3);
  });

  test("a linked worktree sees the same queue", () => {
    const { root, sha } = repo();
    hs(root, "landing", "enqueue", "alpha", "--apply");
    const wt = join(realpathSync(mkdtempSync(join(tmpdir(), "hs-lq-wt-"))), "wt");
    sh(root, "worktree", "add", "--quiet", "-b", "side", wt, "main");
    const seen = JSON.parse(hs(wt, "landing", "queue", "--json").out);
    expect(seen.items).toHaveLength(1);
    expect(seen.items[0].refs[0].sha).toBe(sha.alpha);
    hs(wt, "landing", "enqueue", "beta", "--apply");
    expect(readQueue(root).items).toHaveLength(2);
  });

  test("a dry run writes nothing, and a ref that names nothing is refused", () => {
    const { root } = repo();
    const dry = hs(root, "landing", "enqueue", "alpha,beta", "--batch");
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("would queue");
    expect(existsSync(queueFile(root))).toBe(false);
    hs(root, "landing", "enqueue", "alpha", "--apply");
    const bytes = readFileSync(queueFile(root), "utf8");
    const id = readQueue(root).items[0]!.id;
    expect(hs(root, "landing", "hold", id, "--reason", "r").out).toContain("would hold");
    expect(hs(root, "landing", "enqueue", "no-such-branch", "--apply").code).not.toBe(0);
    expect(readFileSync(queueFile(root), "utf8")).toBe(bytes);
  });

  test("hs stats shows a landing line only when the queue is not empty", () => {
    const { root } = repo();
    expect(hs(root, "stats", "all").out).not.toContain("landing ");
    hs(root, "landing", "enqueue", "alpha", "--apply");
    hs(root, "landing", "enqueue", "beta", "--apply");
    hs(root, "landing", "enqueue", "gamma", "--apply");
    hs(root, "landing", "hold", readQueue(root).items[2]!.id, "--reason", "r", "--apply");
    expect(hs(root, "stats", "all").out).toContain("landing    2 queued · 1 held");
  });
});

describe("NS-593: retire", () => {
  test("a held, failed or queued entry retires with a reason; the log keeps it; gating and landed refuse; --all shows it", () => {
    const { root } = repo();
    for (const b of ["alpha", "beta", "gamma"]) hs(root, "landing", "enqueue", b, "--apply");
    const [a, b, g] = readQueue(root).items;
    hs(root, "landing", "hold", b!.id, "--reason", "wait", "--apply");
    transition(root, g!.id, "gating", { apply: true });
    const before = readFileSync(queueFile(root), "utf8");
    expect(hs(root, "landing", "retire", a!.id, "--apply").err).toContain("--reason");
    expect(hs(root, "landing", "retire", a!.id, g!.id, "--reason", "x", "--apply").code).not.toBe(0); // one refusal: none applied
    expect(readFileSync(queueFile(root), "utf8")).toBe(before);
    const dry = hs(root, "landing", "retire", a!.id, b!.id, "--reason", "superseded");
    expect(dry.out).toContain(`would retire ${a!.id}: queued → retired`);
    expect(readFileSync(queueFile(root), "utf8")).toBe(before);
    expect(hs(root, "landing", "retire", a!.id, b!.id, "--reason", "superseded", "--apply").code).toBe(0);
    const q = readQueue(root);
    expect(q.items.map((i) => i.state)).toEqual(["retired", "retired", "gating"]);
    expect(q.items[1]!.history.map((t) => `${t.from}>${t.to}`)).toEqual(["queued>held", "held>retired"]);
    expect(readFileSync(queueFile(root), "utf8").startsWith(before)).toBe(true); // append-only
    const view = hs(root, "landing", "queue");
    expect(view.out).not.toContain(a!.id);
    expect(view.out).toContain("2 landed, retired or replaced hidden");
    expect(hs(root, "landing", "queue", "--all").out).toContain("retired: superseded");
    expect(() => transition(root, a!.id, "queued", {})).toThrow(/cannot go/); // terminal
    expect(hs(root, "stats").out).not.toContain("retired");
  }, 30_000);

  test("a failed entry whose lane landed under a later one is over in every view: the queue, attention, next and MCP (NS-958)", async () => {
    const { root } = repo();
    const add = (...args: string[]) => {
      expect(hs(root, "landing", "enqueue", ...args, "--apply").code).toBe(0);
      return readQueue(root).items.at(-1)!.id;
    };
    const old = add("alpha");
    transition(root, old, "failed", { reason: "the gate is red", apply: true });
    // Nothing took its place yet: it waits on a person.
    expect(hs(root, "landing", "queue").out).toContain(`hs landing resume ${old} --apply`);
    expect(hs(root, "attention").out).toContain(`${old} is failed`);

    const newer = add("alpha");
    transition(root, newer, "gating", { apply: true });
    transition(root, newer, "landed", { apply: true });
    expect(hs(root, "landing", "queue").out).not.toContain(old);
    expect(hs(root, "landing", "queue", "--grep", old).out).not.toContain("resume");
    expect(hs(root, "attention").out).not.toContain(old);
    expect(hs(root, "next").out).not.toContain(old);
    const all = hs(root, "landing", "queue", "--all").out;
    expect(all).toContain(`over: ${newer} took its place`);
    expect(all).not.toContain("resume");
    expect(JSON.parse(hs(root, "landing", "queue", "--json").out).items[0].replacedBy).toBe(newer);

    const out: any[] = [];
    const ctx: RunContext = { fresh: true, root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
    await serveMcp(ctx, { grants: ["read"], version: "t" }, new Blob([`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "landing_queue", arguments: {} } })}\n`]).stream(), (m) => out.push(m));
    expect(JSON.parse(out[0].result.content[0].text).items).toEqual([]);
  }, 30_000);

  test("a failed batch is over only when every lane in it was replaced, and never by a landing on another trunk (NS-958)", () => {
    const item = (id: string, names: string[], state: QueueItem["state"], trunk = "main"): QueueItem => ({ kind: "entry", id, at: "2026-12-14T17:00:00Z", by: "t", refs: names.map((name) => ({ name, sha: Bun.SHA1.hash(id + name, "hex"), kind: "lane" })), batch: names.length > 1, trunk, tags: [], state, since: "2026-12-14T17:00:00Z", history: [] });
    const waiting = (...items: QueueItem[]) => waitingItems({ items, faults: [] }).map((i) => i.id);
    const batch = item("Q-1", ["a", "b"], "failed");
    expect(waiting(batch, item("Q-2", ["a"], "landed"))).toEqual(["Q-1"]);
    expect(waiting(batch, item("Q-2", ["a"], "landed"), item("Q-3", ["b"], "landed"))).toEqual([]);
    expect(waiting(item("Q-1", ["a"], "failed"), item("Q-2", ["a"], "landed", "release"))).toEqual(["Q-1"]);
  });

  test("a failed entry's next: line offers retire", () => {
    const i: QueueItem = { kind: "entry", id: "Q-ad0eb8", at: "2026-12-14T17:00:00Z", by: "t", refs: [{ name: "x", sha: "f".repeat(40), kind: "lane" }], batch: false, trunk: "main", tags: [], state: "failed", since: "2026-12-14T17:00:30Z", why: "boom", history: [] };
    expect(renderQueue({ items: [i], faults: [] })).toContain("hs landing retire Q-ad0eb8 --reason R --apply");
  });
});

describe("NS-565: a failed entry's headline", () => {
  const failed = (why: string, extra: Partial<QueueItem> = {}): QueueItem => ({ kind: "entry", id: "Q-ad0eb8", at: "2026-12-14T17:00:00Z", by: "t", refs: [{ name: "rules-arith", sha: "f".repeat(40), kind: "lane" }], batch: false, trunk: "main", tags: [], state: "failed", since: "2026-12-14T17:00:30Z", why, history: [], ...extra });
  const view = (i: QueueItem) => renderQueue({ items: [i], faults: [] }, { now: new Date("2026-12-14T17:01:00Z") });

  test("leads with the failing requirement and test, then a next: line; not the command or the count", () => {
    const why = "hs land: gate-failed; gate land: repo:fast: $ bun scripts/test-ultrafast.ts · repo:fast: 190 spec files under 0.25 s each that start no world · repo:rules: (fail) arithmetic > takes a product before a sum [7.06ms]";
    const out = view(failed(why));
    const lines = out.split("\n");
    expect(lines.some((l) => l.trim() === "failed: repo:rules: (fail) arithmetic > takes a product before a sum")).toBe(true);
    expect(out).not.toContain("$ bun scripts");
    expect(out).not.toContain("190 spec files");
    const next = lines.find((l) => l.trim().startsWith("next:"))!;
    expect(next).toContain("hs landing resume Q-ad0eb8 --apply");
    expect(next).toContain("enqueue");
  });

  test("a left-out entry's order line does not repeat the whole reason", () => {
    const out = view(failed("left out of Q-b1d5b1: rules-arith: fails gate land: repo:rules: (fail) arithmetic > sums [7ms]; failed at rules-arith@ffffffff", { reason: "left out of Q-b1d5b1: rules-arith: fails gate land: repo:rules: (fail) arithmetic > sums [7ms]" }));
    expect(out).toContain("failed: repo:rules: (fail) arithmetic > sums");
    expect(out).toContain("order: left out of Q-b1d5b1");
    expect(out).not.toContain("order: left out of Q-b1d5b1:");
  });

  test("with no failing test line it keeps the reason, still with a next: line", () => {
    const out = view(failed("rules-arith moved since it was enqueued (aaaaaaaa → bbbbbbbb); enqueue it again"));
    expect(out).toContain("failed: rules-arith moved since it was enqueued");
    expect(out).toContain("next:");
  });

  test("other states have no next: line", () => {
    expect(view(failed("held for now", { state: "held" }))).not.toContain("next:");
  });
});
