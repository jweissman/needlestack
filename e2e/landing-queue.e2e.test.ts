// NS-364: the landing-queue acceptance journey (issue #8), through the real `bin/hs` on one fixture: a bare "remote"
// (a local file path, no network) with a working clone, a fake remote CI (a status task reading a file the test writes,
// keyed by the remote's trunk SHA: green, red or pending) and a repository gate-land capability (a script that gates an
// exact batch of SHAs and fast-forwards and pushes only if they pass).

import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanEnv, run, type Result } from "./harness.ts";

const HS = join(import.meta.dir, "..", "bin", "hs");
const GIT_ENV = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", HAYSTACK_RUNNER: "local:e2e", NO_COLOR: "1" };

let top: string, remote: string, clone: string, ctl: string, postbox: string;

const git = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, env: { ...cleanEnv(), ...GIT_ENV }, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.toString().trim();
};
const env = () => ({ ...GIT_ENV, POSTBOX_HOME: postbox });
const hs = (...args: string[]): Promise<Result> => run([process.execPath, HS, "--root", clone, ...args], clone, env());
const sha = (ref: string) => git(clone, "rev-parse", ref);
const remoteMain = () => git(remote, "rev-parse", "refs/heads/main");
const ci = (at: string, state: string) => writeFileSync(join(ctl, "ci", at), state);
const lines = (file: string) => {
  try {
    return readFileSync(join(ctl, file), "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
};
/** The branch `name`, one commit (adding `files`) on top of `from`. */
function branch(name: string, from: string, files: string[] = [`${name}.txt`]) {
  git(clone, "checkout", "-q", "-B", name, from);
  for (const f of files) writeFileSync(join(clone, f), name);
  git(clone, "add", "-A");
  git(clone, "commit", "-qm", name);
  return sha(name);
}
const queue = async () => (await hs("landing", "queue", "--all", "--json")).json<{ items: { id: string; state: string; tags: string[]; why?: string; refs: { name: string; sha: string }[] }[]; faults: string[] }>();
const entry = async (ref: string) => (await queue()).items.find((i) => i.refs[0]!.name === ref)!;
const states = async () => Object.fromEntries((await queue()).items.map((i) => [i.refs.map((r) => r.name).join("+"), i.state]));
const enqueue = async (...args: string[]) => expect((await hs("landing", "enqueue", ...args, "--apply")).code).toBe(0);
const runQueue = async () => (await hs("landing", "run", "--apply", "--json")).json<{ status: string; stopped?: string; steps: { id: string; outcome: string; why: string }[]; notes: string[] }>();

beforeAll(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), "hs-lq-")));
  remote = join(top, "remote.git");
  clone = join(top, "clone");
  ctl = join(top, "ctl");
  postbox = join(top, "postbox");
  mkdirSync(join(ctl, "ci"), { recursive: true });
  git(top, "init", "-q", "--bare", "-b", "main", remote);
  // The remote's own record of every push to it.
  writeFileSync(join(remote, "hooks", "post-receive"), `#!/bin/sh\ncat >> ${ctl}/pushes.log\n`);
  chmodSync(join(remote, "hooks", "post-receive"), 0o755);
  git(top, "clone", "-q", remote, clone);
  git(clone, "checkout", "-q", "-b", "main");
  mkdirSync(join(clone, "scripts"));
  // The fake CI: the remote trunk's status by its SHA. pending blocks until the test changes it (mid-CI); no file is unknown.
  writeFileSync(
    join(clone, "scripts", "ci-status.sh"),
    `ctl=$1; at=$(git ls-remote origin refs/heads/main | cut -f1)
for i in $(seq 1 600); do
  case $(cat "$ctl/ci/$at" 2>/dev/null) in green) exit 0 ;; red) exit 1 ;; pending) sleep 0.1 ;; *) exit 2 ;; esac
done
exit 2
`,
  );
  // The repository's own gate-land: gate the exact SHAs it is given (a commit carrying a FAIL file fails), then
  // fast-forward and push. It records what it gated and where the remote stood at the time.
  writeFileSync(
    join(clone, "scripts", "gate-land.sh"),
    `ctl=$1; shift
shas=$(for r in "$@"; do git rev-parse "$r"; done | tr '\\n' ' ')
echo "gated $shas| remote $(git ls-remote origin refs/heads/main | cut -f1)" >> "$ctl/gate.log"
for s in $shas; do
  if git cat-file -e "$s:FAIL" 2>/dev/null; then echo "gate: $s carries a FAIL file" >&2; exit 1; fi
done
for s in $shas; do git merge --ff-only -q "$s" || exit 1; done
git push -q origin main
`,
  );
  writeFileSync(join(clone, "register.md"), "# Register\n");
  writeFileSync(
    join(clone, ".haystack"),
    `[register]
sources = ["register.md"]

[land]
trunk_status = "ci"
queue_support = "gate-land"

[support.ci]
description = "The fake remote CI's verdict on the remote trunk"
command = 'sh scripts/ci-status.sh ${ctl}'
permissions = ["repository:read"]

[support.gate-land]
description = "Gate an exact batch of SHAs, then fast-forward and push"
command = 'sh scripts/gate-land.sh ${ctl} "$@"'
permissions = ["repository:write"]
effects = ["history:write", "remote:write"]
`,
  );
  git(clone, "add", "-A");
  git(clone, "commit", "-qm", "base");
  git(clone, "push", "-q", "origin", "main");
  rmSync(join(ctl, "pushes.log"), { force: true });
  ci(sha("main"), "green");
});
afterAll(() => rmSync(top, { recursive: true, force: true }));

test("the landing queue journey: enqueue, hold, land, a gate failure, a gated batch, remote red, a mend, a restart mid-CI, a read-only grant", async () => {
  // Branches in one line of descent, so each can fast-forward whatever landed before it.
  const alpha = branch("alpha", "main");
  const bad = branch("bad", "alpha", ["FAIL"]);
  const b1 = branch("b1", "alpha");
  const b2 = branch("b2", "b1");
  const fix = branch("fix", "b2");
  const later = branch("later", "fix");
  const last = branch("last", "later");
  git(clone, "checkout", "-q", "main");
  ci(alpha, "green");
  ci(b2, "red"); // trunk turns red once the batch lands
  ci(fix, "green");
  ci(later, "green");
  ci(last, "pending");

  // Enqueue two entries and a batch; the queue shows exact SHAs.
  await enqueue("alpha");
  await enqueue("bad");
  await enqueue("b1,b2", "--batch");
  expect(await states()).toEqual({ alpha: "queued", bad: "queued", "b1+b2": "queued" });
  expect((await entry("alpha")).refs[0]!.sha).toBe(alpha);

  // Hold bad and the batch: held entries are not planned, resumed ones are.
  const [idBad, idBatch] = [(await entry("bad")).id, (await entry("b1")).id];
  expect((await hs("landing", "hold", idBad, "--reason", "waiting on review", "--apply")).code).toBe(0);
  expect((await hs("landing", "hold", idBatch, "--reason", "gate first", "--apply")).code).toBe(0);
  const plan = await hs("landing", "run");
  expect(plan.stdout).toContain("would land via repo:gate-land");
  expect(plan.stdout.match(/^ {2}Q-\S+ {2}would-land/gm)).toHaveLength(1);
  expect(lines("pushes.log")).toEqual([]);

  // Run: the first lands, once, and the remote moved.
  let r = await runQueue();
  expect(r.status).toBe("drained");
  expect(r.steps.map((s) => s.outcome)).toEqual(["landed"]);
  expect(remoteMain()).toBe(alpha);
  expect(lines("pushes.log")).toHaveLength(1);
  expect(await states()).toEqual({ alpha: "landed", bad: "held", "b1+b2": "held" });

  // Resume both. The gate fails bad (the run continues, exit 1), gates the batch as exactly the enqueued SHAs before
  // landing it, and then CI reads red on the new trunk: the queue stops with the batch remote-red.
  expect((await hs("landing", "resume", idBad, "--apply")).code).toBe(0);
  expect((await hs("landing", "resume", idBatch, "--apply")).code).toBe(0);
  const res = await hs("landing", "run", "--apply", "--json");
  r = res.json();
  expect(res.code).toBe(1);
  expect(r.status).toBe("stopped");
  expect(r.steps.map((s) => s.outcome)).toEqual(["failed", "remote-red"]);
  expect(await states()).toEqual({ alpha: "landed", bad: "failed", "b1+b2": "remote-red" });
  expect((await entry("bad")).why).toContain("carries a FAIL file");
  expect(lines("gate.log").at(-1)).toBe(`gated ${b1} ${b2} | remote ${alpha}`);
  expect(remoteMain()).toBe(b2);
  expect(lines("pushes.log")).toHaveLength(2);
  expect(bad).not.toBe(remoteMain());

  // While the batch is remote-red no run proceeds, and nothing is pushed.
  await enqueue("later");
  r = await runQueue();
  expect(r.status).toBe("stopped");
  expect(r.stopped).toContain("remote-red");
  expect(lines("pushes.log")).toHaveLength(2);

  // A person resumes the remote-red entry: it is on trunk already, so it is marked landed, not landed again. Trunk is
  // still red, so `later` waits and the mend goes ahead; once the mend turns CI green, `later` lands.
  expect((await hs("landing", "resume", (await entry("b1")).id, "--apply")).code).toBe(0);
  await enqueue("fix", "--tag", "mend", "--reason", "repairs trunk");
  r = await runQueue();
  expect(r.steps.map((s) => s.outcome)).toEqual(["already-landed", "landed", "landed"]);
  expect(r.notes.join("\n")).toContain("waits, trunk is red");
  expect((await entry("fix")).tags).toEqual(["mend"]);
  expect(await states()).toEqual({ alpha: "landed", bad: "failed", "b1+b2": "landed", later: "landed", fix: "landed" });
  expect(remoteMain()).toBe(later);
  expect(lines("pushes.log")).toHaveLength(4); // alpha, batch, fix, later: the resumed batch was not pushed again
  expect(lines("gate.log").map((l) => l.split(" | ")[0]!.replace(/ $/, ""))).toEqual([`gated ${alpha}`, `gated ${bad}`, `gated ${b1} ${b2}`, `gated ${fix}`, `gated ${later}`]);

  // A restart mid-CI: the runner is killed while the fake CI is pending for the landed entry. Rerunning converges
  // without pushing again.
  await enqueue("last");
  const proc = Bun.spawn([process.execPath, HS, "--root", clone, "landing", "run", "--apply"], { cwd: clone, env: { ...cleanEnv(), ...env() }, stdout: "pipe", stderr: "pipe" });
  for (let i = 0; i < 300 && (await entry("last")).state !== "waiting-for-ci"; i++) await Bun.sleep(100);
  expect((await entry("last")).state).toBe("waiting-for-ci");
  expect(remoteMain()).toBe(last);
  proc.kill(9);
  await proc.exited;
  expect(lines("pushes.log")).toHaveLength(5);
  ci(last, "green");
  r = await runQueue();
  expect(r.status).toBe("drained");
  expect(r.steps.map((s) => s.outcome)).toEqual(["already-landed"]);
  expect((await entry("last")).state).toBe("landed");
  expect(lines("pushes.log")).toHaveLength(5);
  expect(remoteMain()).toBe(last);
  expect((await queue()).faults).toEqual([]);

  // A read-only MCP grant is refused the landing task, and nothing moves.
  const proc2 = Bun.spawn([process.execPath, HS, "--root", clone, "mcp", "--grant", "read"], { cwd: clone, stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...cleanEnv(), ...env() } });
  const send = (m: unknown) => proc2.stdin.write(`${JSON.stringify(m)}\n`);
  send({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_capability", arguments: { name: "repo:gate-land", inputs: {} } } });
  proc2.stdin.end();
  const out = (await new Response(proc2.stdout).text()).trim().split("\n").map((l) => JSON.parse(l));
  const refused = out.find((m) => m.id === 1).result;
  expect(refused.isError).toBe(true);
  expect(refused.content[0].text).toContain("needs repository:write");
  expect(lines("pushes.log")).toHaveLength(5);
  expect(lines("gate.log")).toHaveLength(6);
}, 180_000);
