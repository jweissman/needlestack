// NS-363: hs landing run. Temp git repositories, a fake trunk-status task (a script reading a file the test flips) and a
// fake land task; no network.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { commonDir } from "./lanes.ts";
import { readQueue, transition } from "./landing-queue.ts";
import { leaseName } from "./landing-run.ts";
import { whyNothing } from "./landing-record.ts";
import { withLock } from "./lock.ts";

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

/**
 * main plus branches alpha, beta, gamma. Beside it a control directory D: `status` (green or red) is what the trunk-status
 * task reads; the land task merges the branch and appends it to landed.log, unless `fail-<branch>` exists, and turns the
 * status red afterwards if `red-after-<branch>` exists.
 */
function repo(opts: { declared?: boolean } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-lr-")));
  const D = realpathSync(mkdtempSync(join(tmpdir(), "hs-lr-ctl-")));
  writeFileSync(join(D, "status"), "green");
  sh(root, "init", "--quiet", "-b", "main");
  const declared = opts.declared ?? true;
  writeFileSync(
    join(root, ".haystack"),
    `[register]\nsources = ["register.md"]\n[land]\n${declared ? 'trunk_status = "trunk"\nqueue_support = "fakeland"\n' : ""}` +
      (declared
        ? `[support.trunk]\ncommand = 'if [ "$(cat ${D}/status)" = green ]; then exit 0; else exit 1; fi'\n` +
          `[support.fakeland]\ncommand = 'b="$1"; if [ -f ${D}/fail-$b ]; then echo "gate broke on $b" >&2; exit 1; fi; git merge --no-edit "$b" >/dev/null && echo "$b" >> ${D}/landed.log; if [ -f ${D}/red-after-$b ]; then echo red > ${D}/status; fi'\n`
        : `[gate.land]\nrequires = ["repo:ok"]\n[support.ok]\ncommand = "true"\n`),
  );
  writeFileSync(join(root, "register.md"), "# Register\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  for (const b of ["alpha", "beta", "gamma"]) {
    sh(root, "checkout", "--quiet", "-b", b, "main");
    writeFileSync(join(root, `${b}.txt`), b);
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", b);
  }
  sh(root, "checkout", "--quiet", "main");
  const enqueue = (name: string, ...more: string[]) => expect(hs(root, "landing", "enqueue", name, ...more, "--apply").code).toBe(0);
  const states = () => Object.fromEntries(readQueue(root).items.map((i) => [i.refs[0]!.name, i.state]));
  const set = (file: string, text = "") => writeFileSync(join(D, file), text);
  const landed = () => (existsSync(join(D, "landed.log")) ? readFileSync(join(D, "landed.log"), "utf8").split("\n").filter(Boolean) : []);
  const run = (...args: string[]) => hs(root, "landing", "run", "--apply", "--json", ...args);
  return { root, D, enqueue, states, set, landed, run };
}

describe("hs landing run (NS-363)", () => {
  test("the default plan writes nothing, runs no task, and says what it would do", () => {
    const { root, enqueue, states, landed } = repo();
    enqueue("alpha");
    const bytes = readFileSync(join(commonDir(root), "haystack", "landing-queue.ndjson"), "utf8");
    const r = hs(root, "landing", "run");
    expect(r.code).toBe(0);
    expect(r.out).toContain("dry run");
    expect(r.out).toContain("would land via repo:fakeland");
    expect(readFileSync(join(commonDir(root), "haystack", "landing-queue.ndjson"), "utf8")).toBe(bytes);
    expect(states()).toEqual({ alpha: "queued" });
    expect(landed()).toEqual([]);
  });

  test("lands the queue in order, each entry through queued, gating, landing, waiting-for-ci and landed", () => {
    const { root, enqueue, states, landed, run } = repo();
    enqueue("alpha");
    enqueue("beta");
    const r = run();
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).status).toBe("drained");
    expect(landed()).toEqual(["alpha", "beta"]);
    expect(states()).toEqual({ alpha: "landed", beta: "landed" });
    expect(readQueue(root).items[0]!.history.map((t) => t.to)).toEqual(["gating", "landing", "waiting-for-ci", "landed"]);
    expect(sh(root, "log", "--format=%s", "-n", "5")).toContain("alpha");
  });

  test("an entry is waiting-for-ci while the trunk status is being read, not after (a crash during CI leaves it there)", () => {
    const { root, D, enqueue, states } = repo();
    // the status task records what state the queue shows for the entry at the moment it runs after the landing
    const file = join(commonDir(root), "haystack", "landing-queue.ndjson");
    writeFileSync(join(root, ".haystack"), readFileSync(join(root, ".haystack"), "utf8").replace(/(\[support\.trunk\]\ncommand = ')/, `$1grep -c waiting-for-ci ${file} >> ${D}/seen; `));
    sh(root, "commit", "--quiet", "-am", "probe");
    enqueue("alpha");
    expect(hs(root, "landing", "run", "--apply").code).toBe(0);
    // read before the entry (0 lines) and after the landing (1 line)
    expect(readFileSync(join(D, "seen"), "utf8").trim().split("\n")).toEqual(["0", "1"]);
    expect(states()).toEqual({ alpha: "landed" });
  });

  test("a red trunk stops the queue before the entry; nothing lands and nothing is failed", () => {
    const { enqueue, states, set, landed, run } = repo();
    set("status", "red");
    enqueue("alpha");
    enqueue("beta");
    const r = run();
    expect(r.code).toBe(3);
    const j = JSON.parse(r.out);
    expect(j.status).toBe("stopped");
    expect(j.stopped).toContain("trunk is red");
    expect(states()).toEqual({ alpha: "queued", beta: "queued" });
    expect(landed()).toEqual([]);
  });

  test("an entry tagged mend proceeds on a red trunk; the others wait", () => {
    const { enqueue, states, set, landed, run } = repo();
    set("status", "red");
    enqueue("alpha");
    enqueue("beta", "--tag", "mend");
    const r = run();
    expect(landed()).toEqual(["beta"]);
    expect(states()).toEqual({ alpha: "queued", beta: "landed" });
    expect(JSON.parse(r.out).status).toBe("stopped");
    // the mend landed but trunk is still red: that is not a landing that turned it red, so no remote-red
  });

  test("a gate failure fails that entry with its reason and the run continues", () => {
    const { root, enqueue, states, set, landed, run } = repo();
    set("fail-alpha");
    enqueue("alpha");
    enqueue("beta");
    const r = run();
    expect(r.code).toBe(1); // something failed
    expect(JSON.parse(r.out).status).toBe("drained");
    expect(states()).toEqual({ alpha: "failed", beta: "landed" });
    expect(readQueue(root).items[0]!.why).toContain("gate broke on alpha");
    expect(landed()).toEqual(["beta"]);
  });

  test("a landing after which trunk reads red stops the queue: remote-red, the rest untouched, and a rerun stays stopped", () => {
    const { root, enqueue, states, set, landed, run } = repo();
    set("red-after-alpha");
    enqueue("alpha");
    enqueue("beta");
    const r = run();
    expect(r.code).toBe(4);
    expect(JSON.parse(r.out).status).toBe("stopped");
    expect(states()).toEqual({ alpha: "remote-red", beta: "queued" });
    expect(readQueue(root).items[0]!.why).toContain("reads red after this landed");
    expect(landed()).toEqual(["alpha"]);
    const again = JSON.parse(run().out);
    expect(again.status).toBe("stopped");
    expect(again.stopped).toContain("remote-red");
    expect(landed()).toEqual(["alpha"]);
    // a person mends trunk and resumes: the entry is already on trunk, so it is marked landed and not landed again
    set("status", "green");
    expect(hs(root, "landing", "resume", readQueue(root).items[0]!.id, "--apply").code).toBe(0);
    run();
    expect(states()).toEqual({ alpha: "landed", beta: "landed" });
    expect(landed()).toEqual(["alpha", "beta"]);
  });

  test("resumes from evidence: an entry already on trunk, even left mid-gating by a crash, is marked landed and never landed again", () => {
    const { root, enqueue, states, landed, run } = repo();
    enqueue("alpha");
    enqueue("beta");
    // a runner that died after trunk moved for alpha (gating), and for beta before anything happened (gating)
    sh(root, "merge", "--no-edit", "alpha");
    const q = readQueue(root).items;
    for (const i of q) transition(root, i.id, "gating", { reason: "crashed here", apply: true });
    const r = JSON.parse(run().out);
    expect(r.steps.map((s: any) => `${s.id === q[0]!.id ? "alpha" : "beta"}:${s.outcome}`)).toEqual(["alpha:already-landed", "beta:landed"]);
    expect(states()).toEqual({ alpha: "landed", beta: "landed" });
    expect(landed()).toEqual(["beta"]); // alpha was not landed by the task
    // and a second run changes nothing
    const bytes = readFileSync(join(commonDir(root), "haystack", "landing-queue.ndjson"), "utf8");
    run();
    expect(readFileSync(join(commonDir(root), "haystack", "landing-queue.ndjson"), "utf8")).toBe(bytes);
    expect(landed()).toEqual(["beta"]);
  });

  test("a second runner for the same trunk is refused and told who holds the lease", async () => {
    const { root, enqueue, states, landed, run } = repo();
    enqueue("alpha");
    let r: ReturnType<typeof run> | undefined;
    await withLock(dirname(commonDir(root)), leaseName("main"), async () => {
      r = run();
    }, { waitMs: 0 });
    const j = JSON.parse(r!.out);
    expect(r!.code).toBe(1);
    expect(j.status).toBe("refused");
    expect(j.stopped).toContain("holds the lease for main");
    expect(j.stopped).toContain(`pid ${process.pid}`);
    expect(states()).toEqual({ alpha: "queued" });
    expect(landed()).toEqual([]);
    // released: the next runner lands it
    expect(JSON.parse(run().out).status).toBe("drained");
    expect(states()).toEqual({ alpha: "landed" });
  });

  test("--watch takes an entry enqueued while it runs, then exits after the idle window", async () => {
    const { root, enqueue, states, landed } = repo();
    enqueue("alpha");
    const p = Bun.spawn(["bun", CLI, "--root", root, "landing", "run", "--apply", "--watch", "--idle", "2.5", "--json"], { cwd: root, stdout: "pipe", stderr: "pipe" });
    for (let i = 0; i < 100 && states().alpha !== "landed"; i++) await Bun.sleep(100);
    expect(states().alpha).toBe("landed");
    enqueue("beta"); // late, inside the window
    const out = await new Response(p.stdout).text();
    expect(await p.exited).toBe(0);
    expect(JSON.parse(out).status).toBe("idle");
    expect(states()).toEqual({ alpha: "landed", beta: "landed" });
    expect(landed()).toEqual(["alpha", "beta"]);
  }, 30_000);

  test("with no trunk_status declared it proceeds, says the status is unknown, and lands through hs land", () => {
    const { root, enqueue, states } = repo({ declared: false });
    enqueue("alpha");
    const r = hs(root, "landing", "run", "--apply");
    // NS-618: an undeclared trunk_status is not said by default (and never twice); --verbose says it, once
    expect(r.out).not.toContain("trunk_status");
    expect(r.out).not.toContain("trunk green");
    expect(states()).toEqual({ alpha: "landed" });
    expect(existsSync(join(root, "alpha.txt"))).toBe(true);
    expect(readQueue(root).items[0]!.history[0]!.reason).toContain("unknown");
  });

  test("NS-618: --verbose says an undeclared trunk_status once", () => {
    const { root, enqueue } = repo({ declared: false });
    enqueue("alpha");
    const r = hs(root, "landing", "run", "--apply", "--verbose");
    expect(r.out.split("no [land] trunk_status declared").length - 1).toBe(1);
  });

  test("NS-590: without [land] publish it says landed on the local trunk, not pushed, and what pushes; an undeclared trunk status is left out", () => {
    const { root, enqueue } = repo({ declared: false });
    enqueue("alpha");
    const r = hs(root, "landing", "run", "--apply");
    const line = r.out.split("\n").find((l) => /\blanded\b/.test(l) && l.includes("not pushed"))!;
    expect(line).toContain('landed on local main only, not pushed ([land] publish = "push" pushes)');
    expect(line).not.toContain("trunk status not declared");
    expect(readQueue(root).items[0]!.history.at(-1)!.reason).not.toContain("not declared");
  }, 30_000);

  test("NS-493: a batch whose member does not stack is not plainly landed: the run, the queue and history name who landed and who was left out, and the left-out lane is re-queued as its own entry", () => {
    const { root, enqueue, states } = repo({ declared: false });
    sh(root, "checkout", "--quiet", "-b", "clash", "main");
    writeFileSync(join(root, "alpha.txt"), "clash");
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", "clash");
    sh(root, "checkout", "--quiet", "main");
    enqueue("alpha,clash", "--batch");
    const r = hs(root, "landing", "run", "--apply");
    expect(r.out).toContain("PARTLY landed");
    expect(r.code).toBe(1); // NS-1128
    expect(r.out).toContain("alpha landed; LEFT OUT clash (does not apply on the batch with rebase-ff: alpha.txt)");
    const items = readQueue(root).items;
    const first = items.find((i) => i.refs.length === 2)!;
    expect(first.state).toBe("landed");
    expect(first.why).toContain("LEFT OUT clash");
    const rest = items.find((i) => i.id !== first.id)!;
    expect(rest.refs.map((x) => x.name)).toEqual(["clash"]);
    // NS-566: it is an entry of its own, in the queue, failed at the sha and trunk it failed against; the run does not gate it again.
    expect(rest.state).toBe("failed");
    expect(rest.history.map((t) => t.to)).toEqual(["failed"]);
    expect(rest.why).toContain("clash: does not apply on the batch with rebase-ff: alpha.txt");
    expect(rest.why).toContain(`failed at clash@${rest.refs[0]!.sha.slice(0, 8)}`);
    expect(rest.history[0]!.trunkSha).toBe(sh(root, "rev-parse", "main"));
    expect(rest.why).toContain(`hs landing resume ${rest.id}`);
    expect(rest.reason).toContain(`left out of ${first.id}`);
    expect(states()).toMatchObject({ clash: "failed" });
    const h = hs(root, "landing", "history");
    expect(h.out).toContain("left out: clash (conflict: does not apply on the batch with rebase-ff: alpha.txt)");
    expect(existsSync(join(root, "alpha.txt"))).toBe(true);
  }, 30_000);

  test("NS-567: --apply says the trunk's status and sha, then which entry and lanes it is landing, before the gate starts", () => {
    const { root, enqueue } = repo();
    enqueue("alpha,beta,gamma", "--batch");
    const id = readQueue(root).items[0]!.id;
    const sha = sh(root, "rev-parse", "main").slice(0, 8);
    const lines = hs(root, "landing", "run", "--apply").out.split("\n");
    expect(lines[0]).toBe(`trunk main@${sha}: green`);
    expect(lines[1]).toBe(`landing ${id} (3 lanes: alpha, beta, gamma)`);
  }, 30_000);

  test("NS-567: with no trunk status declared the first line says so only under --verbose (NS-618)", () => {
    const { root, enqueue } = repo({ declared: false });
    enqueue("alpha");
    const id = readQueue(root).items[0]!.id;
    const lines = hs(root, "landing", "run", "--apply", "--verbose").out.split("\n");
    expect(lines[0]).toContain("trunk main@");
    expect(lines[0]).toContain("status unknown");
    expect(lines.find((l) => l.startsWith("landing "))).toBe(`landing ${id} (1 lane: alpha)`);
  }, 30_000);

  test("NS-566: a left-out lane is not gated again until the trunk moves or a person resumes it", () => {
    const { root, enqueue } = repo({ declared: false });
    sh(root, "checkout", "--quiet", "-b", "clash", "main");
    writeFileSync(join(root, "alpha.txt"), "clash");
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", "clash");
    sh(root, "checkout", "--quiet", "main");
    enqueue("alpha,clash", "--batch");
    hs(root, "landing", "run", "--apply");
    const rest = () => readQueue(root).items.find((i) => i.refs.length === 1 && i.refs[0]!.name === "clash")!;
    expect(rest().history.map((t) => t.to)).toEqual(["failed"]);
    // A second run: nothing to do, the entry stays failed and is not gated.
    const again = hs(root, "landing", "run", "--apply");
    expect(again.out).toContain("nothing to run");
    expect(rest().history.map((t) => t.to)).toEqual(["failed"]);
    // A person resumes it: it is gated again (and fails again, at the same sha).
    expect(hs(root, "landing", "resume", rest().id, "--apply").code).toBe(0);
    hs(root, "landing", "run", "--apply");
    expect(rest().history.map((t) => t.to)).toEqual(["failed", "queued", "gating", "failed"]);
    // Trunk moves: the failed entry is gated again by the run.
    writeFileSync(join(root, "other.txt"), "x");
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", "trunk moves");
    // that entry failed by hs land, not as a left-out member: it carries no trunk sha, so it waits for a person
    hs(root, "landing", "run", "--apply");
    expect(rest().history.map((t) => t.to)).toEqual(["failed", "queued", "gating", "failed"]);
  }, 60_000);

  test("NS-566: a left-out entry whose trunk moved since is gated again by the run", () => {
    const { root, enqueue } = repo({ declared: false });
    sh(root, "checkout", "--quiet", "-b", "clash", "main");
    writeFileSync(join(root, "alpha.txt"), "clash");
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", "clash");
    sh(root, "checkout", "--quiet", "main");
    enqueue("alpha,clash", "--batch");
    hs(root, "landing", "run", "--apply");
    writeFileSync(join(root, "other.txt"), "x");
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", "trunk moves");
    hs(root, "landing", "run", "--apply");
    const rest = readQueue(root).items.find((i) => i.refs.length === 1 && i.refs[0]!.name === "clash")!;
    expect(rest.history.map((t) => t.to)).toEqual(["failed", "queued", "gating", "failed"]);
    expect(rest.history[1]!.reason).toContain("trunk moved");
  }, 60_000);

  test("NS-516: a lane whose changes are already on trunk is said to be", () => {
    const c = { name: "vocab", lane: "vocab", branch: "vocab", commits: 0, tip: "x", status: "empty" as const, detail: "nothing on vocab that main lacks" };
    expect(whyNothing({ trunk: "main", changes: [c], behind: [] })).toBe("vocab already on trunk — nothing on vocab that main lacks");
  });

  test("a task [land] names but [support] lacks is a configuration error, not a pass", () => {
    const { root, enqueue } = repo();
    enqueue("alpha");
    writeFileSync(join(root, ".haystack"), readFileSync(join(root, ".haystack"), "utf8").replace('trunk_status = "trunk"', 'trunk_status = "nope"'));
    const r = hs(root, "landing", "run", "--apply");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("names no [support.nope] task");
  });
});
