// NS-1003: what a week of a provider's register is said to be: what its kept history shows, never all that was ever closed.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-week-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => writeFileSync(join(root, path), text);
const run = (argv: string[], env: Record<string, string> = {}) => {
  const p = Bun.spawnSync(argv, { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1", ...env } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const hs = (...a: string[]) => run([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, ...a]);
/** The register as a commit of so many days ago has it. */
const commit = (days: number, ...items: [id: string, state: string][]) => {
  put("reg.json", JSON.stringify(items.map(([id, state]) => ({ id, what: `the lamp ${id}`, state, kind: "defect" }))));
  const at = new Date(Date.now() - days * 86_400_000).toISOString();
  run(["git", "add", "-A"]);
  expect(run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", `so ${days} days ago`], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }).code).toBe(0);
};

test("the week of a provider's register is what its kept history shows; before there is any, the page names what reads it", () => {
  run(["git", "init", "-q", "-b", "main"]);
  put(".haystack", '[provider.own]\ncommand = "sh own.sh"\ninputs = ["reg.json"]\n\n[register]\nsources = ["provider:own"]\n\n[gate.verify]\nrequires = ["lint"]\n');
  put("own.sh", `printf '{"schema":1,"revision":"%s","items":%s}' "$(git rev-parse HEAD)" "$(cat reg.json)"\n`);
  // Three were closed before the history begins, on a day it does not know.
  commit(3, ["W-1", "closed"], ["W-2", "closed"], ["W-3", "closed"], ["W-4", "open"], ["W-5", "open"]);
  commit(1, ["W-1", "closed"], ["W-2", "closed"], ["W-3", "closed"], ["W-4", "closed"], ["W-5", "open"], ["W-6", "open"]);
  expect(hs("verify", "--foreground").code).toBe(0);
  expect(hs("defects").out).toContain("  7 days   not known: what provider own gave at past commits is not kept here; hs facts refresh register reads it\n");

  expect(hs("facts", "refresh", "register").code).toBe(0);
  expect(hs("defects").out).toContain("  7 days   at least 1 filed, at least 1 closed\n");
  expect(JSON.parse(hs("defects", "--json").out)).toMatchObject({ total: 6, closed: 4, week: { filed: 1, closed: 1, at_least: true } });
}, 60_000);
