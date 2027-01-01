// NS-1164: lines that sent a stranger the wrong way.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinReasonWords } from "./anatomy.ts";

const root = mkdtempSync(join(tmpdir(), "hs-words-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (file: string, text: string) => writeFileSync(join(root, file), text);
const hs = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), ...a], { cwd: root, stdin: "ignore", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_TELEMETRY: "off" } });
  return { code: r.exitCode, said: r.stdout.toString() + r.stderr.toString() };
};
put("register.md", "| ID | What | State | Pri |\n|---|---|---|---|\n| A-1 | one | open | P1 |\n| A-1 | another | open | P2 |\n| A-2 | two | open | P2 |\n");
put("TODO.md", "# To do\n\n- [ ] T-1 mend the login P1\n");
put("l.txt", "a\n");
put(".haystack", '[register]\nsources = ["register.md", "TODO.md"]\n');
Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });

test("an id that is there twice is not changed, and both places are named; another item of the list is (NS-1164)", () => {
  const was = readFileSync(join(root, "register.md"), "utf8");
  for (const change of [["--pri", "P0"], ["--state", "closed"]]) {
    const r = hs("set", "A-1", ...change, "--apply");
    expect(r.code).not.toBe(0);
    expect(r.said).toContain("A-1 is there more than once: register.md:3 and register.md:4; give one of them another id, then change it");
  }
  expect(readFileSync(join(root, "register.md"), "utf8")).toBe(was);
  expect(hs("set", "A-2", "--pri", "P1", "--apply").said).toContain("set A-2 pri P2 → P1");
});

test("a checklist's line refuses a reason with the command that closes it", () => {
  expect(hs("set", "T-1", "--state", "closed", "--reason", "by hand", "--apply").said).toContain("close it without --reason (hs set T-1 --state closed --apply)");
});

test("hs test, where the repository declares no such task, says how it gets one and offers no other command", () => {
  const { code, said } = hs("test");
  expect([code, said]).toEqual([2, expect.stringContaining('this repository has no task "test": hs init proposes the ones it finds, or write [support.test] command')]);
  expect(said).not.toContain("did you mean");
});

test("a ratchet added with a command for the shell says so, and hs lint has nothing to ask of it", () => {
  hs("ratchets", "add", "lines", "--command", "wc -l < l.txt", "--apply");
  hs("ratchets", "add", "plain", "--command", "echo 1", "--apply");
  const config = Bun.TOML.parse(readFileSync(join(root, ".haystack"), "utf8")) as { ratchet: Record<string, { shell?: boolean }> };
  expect([config.ratchet.lines!.shell, config.ratchet.plain!.shell]).toEqual([true, undefined]);
  expect(hs("lint").said).not.toContain("command-shell-undeclared");
});

test("a command pin that failed says so once, and that it printed nothing where it did not", () => {
  expect(pinReasonWords(["", "\n"], undefined, "runner")).toBe("its command failed, and printed nothing");
  expect(pinReasonWords(["\nboom\nmore", ""], undefined, "runner")).toBe("its command failed: boom");
});
