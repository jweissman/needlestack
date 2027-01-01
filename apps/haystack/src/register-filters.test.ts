// NS-930: `hs register` refuses a filter value nothing has, with the nearest there is; a known value no item has now is a true none.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const root = mkdtempSync(join(tmpdir(), "hs-filters-"));
writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
writeFileSync(
  join(root, "r.md"),
  "| id | what | state | kind | pri | capability |\n|---|---|---|---|---|---|\n| T-1 | a thing | open | defect | P2 | hall |\n| T-2 | another | closed | defect | P1 | hall |\n",
);
Bun.spawnSync(["git", "init", "-q"], { cwd: root });
afterAll(() => rmSync(root, { recursive: true, force: true }));

function register(...args: string[]) {
  const p = Bun.spawnSync([process.execPath, BIN, "register", ...args], { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  return { code: p.exitCode, all: p.stdout.toString() + p.stderr.toString() };
}

test("a value nothing has is refused by name, with the nearest there is", () => {
  for (const [args, said] of [
    [["--state", "opne"], "did you mean open?"],
    [["--pri", "P9"], "no priority P9 (P0, P1, P2, P3)"],
    [["--kind", "nonsense"], "no kind nonsense"],
    [["--kind", "defcet"], "did you mean defect?"],
    [["--capability", "nope"], "no capability nope"],
    [["--capability", "hal"], "did you mean hall?"],
  ] as const) {
    const r = register(...args);
    expect(r.code).toBe(2);
    expect(r.all).toContain(said);
  }
});

test("a known value that no item has is a true none, and another word for a state is that state", () => {
  for (const args of [["--state", "held"], ["--pri", "P0"], ["--kind", "direction"], ["--capability", "hall", "--state", "active"]]) {
    const r = register(...args);
    expect([r.code, r.all.trim()]).toEqual([0, "0 items"]);
  }
  expect(register("--state", "done").all).toContain("T-2");
});

test("what --state open leaves out that somebody has begun is counted after it, in both readers (NS-1121)", () => {
  const was = readFileSync(join(root, "r.md"), "utf8");
  writeFileSync(join(root, "r.md"), `${was}| T-3 | begun | In progress | defect | P1 | hall |\n`);
  try {
    expect(register("--state", "open").all).toEndWith("1 item · 1 more begun: --state active\n");
    expect(register("--state", "open", "--pri", "P2").all).toEndWith("1 item\n");
    expect(register("--state", "closed").all).toEndWith("1 item\n");
    const hsr = join(import.meta.dir, "../../../target/release/hsr");
    if (existsSync(hsr)) expect(Bun.spawnSync([hsr, "register", "--state", "open"], { cwd: root }).stdout.toString()).toMatch(/1 item( · 1 more begun: --state active)?\n$/); // one built before this says less
  } finally {
    writeFileSync(join(root, "r.md"), was);
  }
});

test("what Python compiles in a task goes beside the clone's records where the tree does not ignore it (NS-1138)", () => {
  const was = readFileSync(join(root, ".haystack"), "utf8");
  writeFileSync(join(root, ".haystack"), `${was}\n[support.py]\ncommand = "echo at=$PYTHONPYCACHEPREFIX= python"\npermissions = ["repository:read"]\n`);
  const said = () => Bun.spawnSync([process.execPath, BIN, "support", "py"], { cwd: root, env: { ...process.env, PYTHONPYCACHEPREFIX: undefined, HAYSTACK_TELEMETRY: "off" } }).stdout.toString();
  try {
    expect(said()).toMatch(/at=\S+\/\.git\/haystack\/pycache=/);
    writeFileSync(join(root, ".gitignore"), "__pycache__/\n");
    expect(said()).toContain("at== python");
  } finally {
    writeFileSync(join(root, ".haystack"), was);
    rmSync(join(root, ".gitignore"), { force: true });
  }
});
