// NS-604: trunk moves while a batch is gated. Temp repos with a local bare remote; the gate's task makes the move, once.
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { land, movedInert } from "./land.ts";
import { renderLanding } from "./landing-record.ts";

// A landing is some 50 git commands, and a test here may make several: 20 s was too few on a loaded machine, with nothing hung.
setDefaultTimeout(60_000);

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}
const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};

/** main with src/a.txt and shared.txt, a bare origin, a branch `feat` (adds src/feat.txt, edits shared.txt), and a gate whose first run commits `mover` to main. */
async function setup(mover: { file: string; text: string }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-moved-")));
  const remote = realpathSync(mkdtempSync(join(tmpdir(), "hs-moved-remote-")));
  const ctl = realpathSync(mkdtempSync(join(tmpdir(), "hs-moved-ctl-")));
  sh(remote, "init", "--quiet", "--bare", "-b", "main");
  sh(root, "init", "--quiet", "-b", "main");
  sh(root, "remote", "add", "origin", remote);
  const script = join(ctl, "move.sh");
  writeFileSync(
    script,
    `#!/bin/sh\nif [ ! -f ${ctl}/done ]; then touch ${ctl}/done; mkdir -p "$(dirname ${root}/${mover.file})"; printf '%s\\n' '${mover.text}' > ${root}/${mover.file}; git -C ${root} add -A; git -C ${root} commit -q -m moved; fi\necho x >> ${ctl}/gated\n`,
  );
  chmodSync(script, 0o755);
  writeFileSync(
    join(root, ".haystack"),
    `[register]\nsources = ["register.md"]\n[support.guard]\ncommand = "${script}"\ncache_inputs = ["src/**", "shared.txt"]\n[gate.land]\nrequires = ["repo:guard"]\n`,
  );
  writeFileSync(join(root, "register.md"), "# r\n");
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src/a.txt"), "a\n");
  writeFileSync(join(root, "shared.txt"), "one\ntwo\nthree\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "init");
  sh(root, "push", "--quiet", "-u", "origin", "main");
  sh(root, "checkout", "--quiet", "-b", "feat");
  writeFileSync(join(root, "src/feat.txt"), "f\n");
  writeFileSync(join(root, "shared.txt"), "one\ntwo\nTHREE\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "feat");
  sh(root, "checkout", "--quiet", "main");
  const ctx = (): Promise<RunContext> => readHaystackConfig(root).then((config) => ({ root, config, revision: "t", runner: "test", origin: "direct" }) as unknown as RunContext);
  const gated = () => (Bun.file(join(ctl, "gated")).size ? readFileSync(join(ctl, "gated"), "utf8").trim().split("\n").length : 0);
  return { root, remote, ctx, gated };
}

describe("a trunk that moves during the gate (NS-604)", () => {
  test("a commit the gate does not read: the gated batch is rebased onto it and lands without gating again, said", async () => {
    const t = await setup({ file: "docs/notes.md", text: "a note" });
    const l = await land(await t.ctx(), ["feat"]);
    expect(l.status).toBe("landed");
    expect(l.rebased?.how).toBe("kept");
    expect(l.rebased?.moved).toEqual(["docs/notes.md"]);
    expect(await t.gated()).toBe(1);
    expect(renderLanding(l)).toContain("without gating again");
    expect(sh(t.root, "rev-parse", "main")).toBe(l.head);
    expect(sh(t.root, "show", "main:src/feat.txt")).toBe("f");
    expect(sh(t.root, "show", "main:docs/notes.md")).toBe("a note");
    expect(sh(t.root, "log", "--format=%s", "-3")).toContain("moved");
  }, 60_000);

  test("a commit touching a gated file: the batch is stacked and gated again on the new trunk, then lands", async () => {
    const t = await setup({ file: "src/other.txt", text: "o" });
    const l = await land(await t.ctx(), ["feat"]);
    expect(l.status).toBe("landed");
    expect(l.rebased?.how).toBe("regated");
    expect(await t.gated()).toBe(2);
    expect(sh(t.root, "show", "main:src/other.txt")).toBe("o");
    expect(sh(t.root, "show", "main:src/feat.txt")).toBe("f");
    expect(renderLanding(l)).toContain("gated again");
  }, 60_000);

  test("a real conflict stops: trunk keeps the moved commit, nothing is lost", async () => {
    const t = await setup({ file: "shared.txt", text: "different" });
    const l = await land(await t.ctx(), ["feat"]);
    expect(l.status).not.toBe("landed");
    expect(sh(t.root, "show", "main:shared.txt")).toBe("different");
    expect(sh(t.root, "branch", "--list", "feat")).toContain("feat");
    expect(sh(t.root, "status", "--porcelain")).toBe("");
  }, 60_000);
});

describe("movedInert (NS-604)", () => {
  test("only paths no declared input matches, and only when every requirement declares its inputs", () => {
    const config = { register: { sources: ["register.md"] }, support: { g: { cache_inputs: ["src/**"] } }, gate: { land: { requires: ["repo:g"] } } } as never;
    expect(movedInert(config, ["docs/x.md"], ["src/a"], "/nonexistent")).toBe(true);
    expect(movedInert(config, ["src/x.ts"], ["src/a"], "/nonexistent")).toBe(false);
    expect(movedInert(config, ["docs/x.md"], ["docs/x.md"], "/nonexistent")).toBe(false);
    expect(movedInert(config, ["register.md"], [], "/nonexistent")).toBe(false);
    expect(movedInert(config, [".haystack"], [], "/nonexistent")).toBe(false);
    const open = { register: {}, support: { g: {} }, gate: { land: { requires: ["lint", "repo:g"] } } } as never;
    expect(movedInert(open, ["docs/x.md"], [], "/nonexistent")).toBe(false);
    expect(movedInert(open, ["docs/notes.md"], [], "/nonexistent")).toBe(true);
  });
});
