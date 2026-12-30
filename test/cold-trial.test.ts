// The trial of a release fails when a step of it does (NS-1025). curl is a stand-in that "installs" a stand-in hs. Tier 0: no network.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "hs-trial-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, "bin"));

/** The trial, with an installer that says `install`. */
function trial(install: string) {
  writeFileSync(join(dir, "bin/curl"), `#!/bin/sh\n${install}\n`), chmodSync(join(dir, "bin/curl"), 0o755);
  const r = Bun.spawnSync(["sh", join(import.meta.dir, "../scripts/cold-trial.sh")], { env: { ...process.env, TMPDIR: dir, PATH: `${join(dir, "bin")}:${process.env.PATH}` }, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString() };
}
const installs = (hs: string) => `cat <<'I'\nprintf '#!/bin/sh\\n${hs}\\n' > "$HS_DIR/hs"; chmod +x "$HS_DIR/hs"\nI`;

test("where the install answers 404 nothing is tried, and the trial fails", () => {
  const { code, out } = trial("echo 'curl: (56) 404' >&2; exit 56");
  expect(code).toBe(1);
  expect(out).toContain("cold trial: failed, nothing was installed");
  expect(out).not.toContain("=== hs init");
});

test("one step that does not exit 0 fails it and is named, in a pipe too; with none it passes", () => {
  const good = trial(installs("exit 0"));
  expect([good.code, /all (\d+) steps exit 0/.exec(good.out)?.[1]]).toEqual([0, "14"]);
  const verify = trial(installs('case "$1" in verify) exit 3;; esac'));
  expect(verify.code).toBe(1);
  expect(verify.out).toMatch(/failed, 1 of 14 steps did not exit 0:\n  exit 3 \S+hs verify\n/);
  expect(trial(installs('case "$1" in stats) exit 1;; esac')).out).toMatch(/failed, 1 of 14 .*\n  exit 1 \S+hs stats\n/); // piped into tail
}, 30_000);
