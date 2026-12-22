import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HS = new URL("../../../bin/hs", import.meta.url).pathname;

test("hs pins and hs ratchets ask git for the status once, and again only after something they ran", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "status-once-")));
  const bin = realpathSync(mkdtempSync(join(tmpdir(), "status-once-bin-")));
  try {
    const real = Bun.which("git")!;
    const log = join(bin, "log");
    writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$PWD $*" >> '${log}'\nexec '${real}' "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const git = (...a: string[]) => expect(Bun.spawnSync([real, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: root }).exitCode).toBe(0);
    mkdirSync(join(root, "ratchets"));
    writeFileSync(join(root, "a.md"), "one\n");
    writeFileSync(join(root, "ratchets", "quiet.json"), '{ "value": 1 }\n');
    const config = (command: string) => `[register]\nsources = ["register.md"]\n\n[ratchet.quiet]\ndescription = "one"\ncommand = "${command}"\nshell = true\nbaseline = "ratchets/quiet.json"\ncompare = "nonincreasing"\n`;
    writeFileSync(join(root, "register.md"), "# Register\n\n| ID | What | State |\n| --- | --- | --- |\n| T-1 | A thing | open |\n");
    writeFileSync(join(root, ".haystack"), config("echo 1"));
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "start");
    const hs = (...words: string[]) => {
      writeFileSync(log, "");
      const r = Bun.spawnSync([process.execPath, HS, "--root", root, ...words], { cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const receipts = readFileSync(join(root, ".git", "haystack", "receipts.ndjson"), "utf8").trim().split("\n");
      return { out: r.stdout.toString() + r.stderr.toString(), statuses: readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith(`${root} status`)).length, receipt: JSON.parse(receipts.at(-1)!) };
    };

    const pins = hs("pins");
    expect(pins.receipt).toMatchObject({ capability: "pins", inputs: "clean" });
    expect(pins.statuses).toBe(1);

    // Something ran, and it changed the tree: the receipt says what the tree is now, not what it was.
    writeFileSync(join(root, ".haystack"), config("echo two >> a.md; echo 1"));
    git("commit", "-qam", "a measure that writes");
    const wrote = hs("ratchets");
    expect(wrote.receipt.capability).toBe("ratchets");
    expect(readFileSync(join(root, "a.md"), "utf8")).toContain("two");
    expect(wrote.receipt.inputs).toStartWith("dirty:");

    // An edit made before the command is in both answers.
    const edited = hs("pins");
    expect(edited.receipt.revision).toEndWith("+dirty");
    expect(edited.receipt.inputs).toBe(wrote.receipt.inputs);
    expect(edited.statuses).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});
