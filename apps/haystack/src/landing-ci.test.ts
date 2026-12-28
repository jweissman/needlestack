// NS-558: hs landing run waits on CI around a landing. A fake CI (a support task reading files the test sets, one per sha
// or a default) stands behind [land] ci_status; temp repositories with a local bare remote; the waits sleep through an
// injected clock, so nothing here sleeps for real and nothing touches the network.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { newLane } from "./lanes.ts";
import { readQueue } from "./landing-queue.ts";
import { runQueue } from "./landing-run.ts";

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
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));

/** main with a bare origin, lanes made by the caller, and a fake CI: ci/<sha> says that sha's state, ci/default the rest. */
function repo(land = 'publish = "push"') {
  const root = tmp("hs-ci-");
  const bare = tmp("hs-ci-bare-");
  const D = tmp("hs-ci-ctl-");
  mkdirSync(join(D, "ci"));
  writeFileSync(join(D, "ci", "default"), "green");
  sh(bare, "init", "--quiet", "--bare", "-b", "main");
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n[land]\nci_status = "ci"\nci_poll = 10\nci_timeout = 100\n${land}\n` +
    `[support.ok]\ncommand = "true"\npermissions = ["repository:read"]\n[gate.land]\nrequires = ["repo:ok"]\n` +
    `[support.ci]\ncommand = 'f=${D}/ci/$1; [ -f $f ] || f=${D}/ci/default; case "$(cat $f)" in green) exit 0;; red) exit 1;; pending) exit 2;; esac; exit 9'\npermissions = ["repository:read"]\n`);
  writeFileSync(join(root, "register.md"), "# Register\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  sh(root, "remote", "add", "origin", bare);
  sh(root, "push", "--quiet", "-u", "origin", "main");
  const lane = async (id: string) => {
    const l = await newLane(root, id);
    writeFileSync(join(l.path, `${id}.txt`), id);
    sh(l.path, "add", ".");
    sh(l.path, "commit", "--quiet", "-m", id);
    expect(hs(root, "landing", "enqueue", id, "--apply").code).toBe(0);
  };
  const ci = (state: string, sha = "default") => writeFileSync(join(D, "ci", sha), state);
  /** In-process run with a fake clock; `onSleep(n)` runs at each sleep, n counting from 1, and `onSay` at each line said. */
  const run = async (onSleep: (n: number) => void = () => {}, onSay: (line: string) => void = () => {}) => {
    let t = 0;
    let n = 0;
    const said: string[] = [];
    const config = await readHaystackConfig(root);
    const report = await runQueue({ root, config, runner: "test", revision: "test" }, "main", {
      apply: true, say: (l) => (said.push(l), onSay(l)), now: () => t, sleep: async (ms) => { t += ms; onSleep(++n); },
    });
    return { report, said: said.join("\n"), sleeps: n };
  };
  return { root, bare, D, lane, ci, run, state: () => readQueue(root).items.map((i) => i.state) };
}

describe("hs landing run waits on CI (NS-558)", () => {
  test("it waits for CI still running on trunk's head, says so, then lands and watches the pushed sha to green", async () => {
    const r = repo();
    await r.lane("NS-1");
    r.ci("pending", sh(r.root, "rev-parse", "main"));
    const { report, said, sleeps } = await r.run((n) => { if (n === 2) r.ci("green", sh(r.root, "rev-parse", "main")); });
    expect(said).toContain("waiting for CI on main@");
    expect(said).toContain("up to 100s");
    expect(sleeps).toBe(2);
    expect(report.status).toBe("drained");
    expect(r.state()).toEqual(["landed"]);
    expect(sh(r.bare, "rev-parse", "main")).toBe(sh(r.root, "rev-parse", "main"));
    expect(readQueue(r.root).items[0]!.why).toContain("CI green on");
  });

  test("a red trunk head stops the queue with exit 3, the entry untouched", async () => {
    const r = repo();
    await r.lane("NS-1");
    r.ci("red");
    const cli = hs(r.root, "landing", "run", "--apply");
    expect(cli.code).toBe(3);
    expect(cli.out).toContain("trunk is red");
    expect(r.state()).toEqual(["queued"]);
  });

  test("a mend entry lands on a red head, and when its pushed sha is red too the run stops with exit 4 and remote-red", async () => {
    const r = repo();
    await r.lane("NS-1");
    const id = readQueue(r.root).items[0]!.id;
    hs(r.root, "landing", "retire", id, "--reason", "redo", "--apply");
    expect(hs(r.root, "landing", "enqueue", "NS-1", "--tag", "mend", "--apply").code).toBe(0);
    r.ci("red");
    const cli = hs(r.root, "landing", "run", "--apply");
    expect(cli.code).toBe(4);
    expect(cli.out).toContain("pushed");
    expect(cli.out).toContain("CI is red");
    expect(r.state().at(-1)).toBe("remote-red");
    expect(sh(r.bare, "rev-parse", "main")).toBe(sh(r.root, "rev-parse", "main"));
  });

  test("a pushed sha whose CI is red stops the run (exit 4 through the CLI), remote-red, lane kept", async () => {
    const r = repo('publish = "push"\ntidy = true');
    await r.lane("NS-1");
    // Every sha but trunk's current head is red: the head is green going in, the pushed one is red coming out.
    r.ci("red");
    r.ci("green", sh(r.root, "rev-parse", "main"));
    const cli = hs(r.root, "landing", "run", "--apply");
    expect(cli.code).toBe(4);
    expect(r.state()).toEqual(["remote-red"]);
    expect(cli.out).toContain("remote-red");
  });

  test("a timeout while watching the pushed sha is exit 6 and resumable", async () => {
    const r = repo('publish = "push"\ntidy = true');
    await r.lane("NS-1");
    const head = sh(r.root, "rev-parse", "main");
    r.ci("pending");
    r.ci("green", head);
    const a = await r.run();
    expect(a.report.status).toBe("stopped");
    expect(a.report.code).toBe(6);
    expect(a.report.stopped).toContain("waiting for CI on pushed");
    expect(r.state()).toEqual(["waiting-for-ci"]);
    expect(a.sleeps).toBeGreaterThan(5);
    expect(sh(r.bare, "rev-parse", "main")).toBe(sh(r.root, "rev-parse", "main"));
    // The lane is not tidied while CI has not said green.
    expect(readQueue(r.root).items[0]!.refs[0]!.name).toBe("NS-1");
    r.ci("green");
    const b = await r.run();
    expect(b.report.status).toBe("drained");
    expect(r.state()).toEqual(["landed"]);
    expect(readQueue(r.root).items[0]!.why).toContain("CI green on");
    expect(readQueue(r.root).items[0]!.why).toContain("tidied lane NS-1");
  });

  test("CI still running on trunk's head at the timeout stops with exit 6 and leaves the entry queued", async () => {
    const r = repo();
    await r.lane("NS-1");
    r.ci("pending");
    const a = await r.run();
    expect(a.report.code).toBe(6);
    expect(a.report.stopped).toContain("did not finish");
    expect(r.state()).toEqual(["queued"]);
  });

  test("trunk moving while CI is awaited is followed: the new head is read before gating", async () => {
    const r = repo();
    await r.lane("NS-1");
    const first = sh(r.root, "rev-parse", "main");
    r.ci("pending", first);
    const a = await r.run((n) => {
      if (n === 1) {
        sh(r.root, "commit", "--quiet", "--allow-empty", "-m", "someone else landed");
        sh(r.root, "push", "--quiet", "origin", "main");
        r.ci("green", first);
      }
    });
    expect(a.said).toContain("moved to");
    expect(a.report.status).toBe("drained");
    expect(r.state()).toEqual(["landed"]);
    expect(sh(r.bare, "rev-parse", "main")).toBe(sh(r.root, "rev-parse", "main"));
  });

  test("a remote that moves after the judgment is still the NS-578 rule: unpublished, not pushed over", async () => {
    const r = repo();
    await r.lane("NS-1");
    const other = tmp("hs-ci-other-");
    sh(other, "clone", "--quiet", r.bare, ".");
    sh(other, "commit", "--quiet", "--allow-empty", "-m", "moved");
    // Once the entry is taken up: the remote has been looked at, and the gate is next.
    const a = await r.run(undefined, (line) => void (line.startsWith("landing Q-") && sh(other, "push", "--quiet", "origin", "main")));
    expect(r.state()).toEqual(["unpublished"]);
    expect(a.report.stopped).toContain("moved from the judged base");
  });

  test("commits that are not pushed stop the run before the gate, and it names the push (NS-978)", async () => {
    const r = repo();
    await r.lane("NS-1");
    sh(r.root, "commit", "--quiet", "--allow-empty", "-m", "not pushed");
    const behind = await r.run();
    expect(behind.report.code).toBe(1);
    expect(behind.report.stopped).toContain("main has 1 commit that origin/main does not: git push origin main");
    expect(behind.said).not.toContain("landing Q-"); // nothing was gated
    expect(r.state()).toEqual(["queued"]);
  });

  test("a remote with commits trunk lacks stops the run before the gate, and it names the pull (NS-978)", async () => {
    const r = repo();
    await r.lane("NS-1");
    const other = tmp("hs-ci-other-");
    sh(other, "clone", "--quiet", r.bare, ".");
    sh(other, "commit", "--quiet", "--allow-empty", "-m", "theirs");
    sh(other, "push", "--quiet", "origin", "main");
    expect((await r.run()).report.stopped).toContain("which main does not have: git pull --rebase origin main");
    expect(r.state()).toEqual(["queued"]);
  });

  test("no ci_status declared: nothing waits and the exit codes are as before", async () => {
    const r = repo();
    writeFileSync(join(r.root, ".haystack"), (await Bun.file(join(r.root, ".haystack")).text()).replace('ci_status = "ci"\n', ""));
    sh(r.root, "commit", "--quiet", "-am", "no ci");
    sh(r.root, "push", "--quiet", "origin", "main");
    await r.lane("NS-1");
    const a = await r.run();
    expect(a.sleeps).toBe(0);
    expect(a.report.code).toBeUndefined();
    expect(r.state()).toEqual(["landed"]);
  });

  test("ci_poll and ci_timeout must be numbers of seconds, and ci_status must name a task", async () => {
    const r = repo();
    const text = await Bun.file(join(r.root, ".haystack")).text();
    writeFileSync(join(r.root, ".haystack"), text.replace("ci_poll = 10", 'ci_poll = "soon"'));
    expect(hs(r.root, "landing", "run", "--apply").err).toContain("ci_poll");
    writeFileSync(join(r.root, ".haystack"), text.replace('ci_status = "ci"', 'ci_status = "nope"'));
    expect(hs(r.root, "landing", "run", "--apply").err).toContain('ci_status = "nope" names no [support.nope]');
  });
});
