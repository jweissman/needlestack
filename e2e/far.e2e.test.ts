// NS-743: a clone may leave old versions of files out (`git clone --filter=blob:none`), and git then asks the remote for each as it is read. A read of hs
// must not: over a remote that never answers it would never end, and over one that does it is a round trip for each version.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchVersions } from "../apps/haystack/src/history.ts";
import { READS } from "../scripts/adopter-times.ts";
import { fixture, HS, type Fixture } from "./harness.ts";

let f: Fixture;
let dir: string;
let clone: string;
let env: Record<string, string>;
const git = (...a: string[]) => {
  const r = Bun.spawnSync(["git", ...a], { cwd: clone, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.toString();
};
/** hs in the clone, stopped after 20 s: what a hang looks like here. */
async function hs(line: string) {
  const p = Bun.spawn([process.execPath, HS, "--root", clone, ...line.split(" ").filter(Boolean)], { cwd: clone, stdin: "ignore", stdout: "pipe", stderr: "pipe", env, timeout: 20_000, killSignal: "SIGKILL" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, killed: p.signalCode !== null, out, err };
}
const events = async () => (JSON.parse((await hs("facts item_event --json")).out) as { rows: { item: string; change: string }[] }).rows.map((r) => `${r.item} ${r.change}`).sort();

beforeAll(async () => {
  f = fixture();
  dir = realpathSync(mkdtempSync(join(tmpdir(), "needlestack-far-")));
  clone = join(dir, "clone");
  for (const to of ["held", "open", "closed", "open"]) {
    const was = await f.read("docs/register.md");
    await f.write("docs/register.md", was.replace(/\| (open|held|closed) \|/, `| ${to} |`));
    f.git("add", "-A");
    f.git("commit", "-qm", `WG-1: ${to}`, "--allow-empty");
  }
  f.git("config", "uploadpack.allowFilter", "true");
  f.git("config", "uploadpack.allowAnySHA1InWant", "true");
  const made = Bun.spawnSync(["git", "clone", "-q", "--filter=blob:none", `file://${f.root}`, clone], { stderr: "pipe" });
  if (made.exitCode) throw new Error(made.stderr.toString());
  const slow = join(dir, "slow.sh");
  writeFileSync(slow, `#!/bin/sh\necho asked >> "${join(dir, "asked")}"\nexec sleep 60\n`);
  chmodSync(slow, 0o755);
  env = { ...(process.env as Record<string, string>), HAYSTACK_OFFLINE: "1", NO_COLOR: "1", GIT_SSH_COMMAND: slow };
  git("remote", "set-url", "origin", "ssh://nobody@example.invalid/x.git");
});
afterAll(() => {
  f?.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

test("no read asks the remote for what a partial clone leaves out: each ends, though the remote never answers (NS-743)", async () => {
  const left = READS.map((r) => r.replace("ITEM", "WG-1").replace("FILE", "src/widget.ts").replace("WORDS", "widget"));
  const hung: string[] = [];
  const asker = async () => {
    for (let q = left.shift(); q !== undefined; q = left.shift()) if ((await hs(q)).killed) hung.push(q);
  };
  await Promise.all([asker(), asker(), asker()]);
  expect(hung).toEqual([]);
  expect(existsSync(join(dir, "asked")) ? readFileSync(join(dir, "asked"), "utf8") : "").toBe("");
}, 180_000);

test("what is not here is said, never read as an empty register, and one named act fetches it (NS-743)", async () => {
  const before = await hs("facts item_event");
  expect(before.out + before.err).toContain("not in this partial clone");
  expect((await events()).filter((e) => /gone|removed/.test(e))).toEqual([]);
  // The remote does not answer: said, in the time given.
  const saved = process.env.GIT_SSH_COMMAND;
  process.env.GIT_SSH_COMMAND = env.GIT_SSH_COMMAND;
  const tried = await fetchVersions(clone, ["docs/register.md"], "HEAD", 1000);
  if (saved === undefined) delete process.env.GIT_SSH_COMMAND;
  else process.env.GIT_SSH_COMMAND = saved;
  expect(tried).toMatchObject({ ok: false, why: "origin did not answer in 1 s" });
  // It answers: every version comes, and the history is then what a whole clone's is.
  git("remote", "set-url", "origin", `file://${f.root}`);
  const got = await hs("facts refresh register");
  expect(got).toMatchObject({ code: 0 });
  expect(got.out).toMatch(/^fetched [1-9]/);
  const after = await hs("facts item_event");
  expect(after.out + after.err).not.toContain("not in this partial clone");
  git("clone", "-q", `file://${f.root}`, join(dir, "whole"));
  const partial = await events();
  clone = join(dir, "whole");
  expect(partial).toEqual(await events());
  expect(partial.length).toBeGreaterThan(3);
}, 120_000);
