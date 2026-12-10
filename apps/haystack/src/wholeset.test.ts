import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGate } from "./gate.ts";
import { runAtlasPins } from "./pins.ts";
import { parseAtlas } from "./atlas.ts";

// NS-392: a verdict over a set must cite that the whole set was read. Unread, never-run and unreadable are unknown, never holding.

function repo(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "hs-wholeset-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const ctx = (root: string, config: object, requires: string[]) => ({ root, runner: "test", revision: "abc1234", config: { ...config, gate: { g: { requires } } } as never });
const REGISTER = "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| T-1 | a thing | defect | closed | P2 | x |\n";
const ATLAS = "## A\n- `c` C\n  - pin: works → a.test.ts › ok\n";
const TEST = `import { expect, test } from "bun:test";\ntest("ok", () => expect(1).toBe(1));\n`;

test("a held value with no command is observed beside the ratchets verdict, never in it; with a command it is judged as before", async () => {
  const root = repo({ "perf.json": '{"p95":42}', "register.md": REGISTER });
  try {
    const none = await runGate(ctx(root, { register: { sources: ["register.md"] }, ratchet: { perf: { source: "perf.json" } } }, ["ratchet:perf"]), "g");
    expect(none.passed).toBe(true);
    expect(none.evidence.verdicts[0]).toMatchObject({ outcome: "holds" });
    expect(none.evidence.observations[0]).toMatchObject({ id: "ratchet:perf/p95", cause: "unread" });
    const { verify } = await import("./execute.ts");
    const v = await verify(ctx(root, { register: { sources: ["register.md"] }, ratchet: { perf: { source: "perf.json" } } }, ["lint"]));
    expect(v.failures).toEqual([]);
    expect(v.notices.join("\n")).toContain("1 held value unread by hs");
    const read = await runGate(ctx(root, { register: { sources: ["register.md"] }, ratchet: { perf: { source: "perf.json", command: `echo '{"p95":50}'` } } }, ["ratchet:perf"]), "g");
    expect(read.passed).toBe(false);
    expect(read.evidence.verdicts[0]).toMatchObject({ outcome: "fails" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a pin held by reference is labelled reference and holds; pins:ran makes it unknown, cause never run; a passing run is runner", async () => {
  const root = repo({ "docs/atlas.md": ATLAS, "a.test.ts": TEST, "register.md": REGISTER });
  try {
    const config = { register: { sources: ["register.md"] }, atlas: { source: "docs/atlas.md" } };
    const plain = await runGate(ctx(root, config, ["pins"]), "g");
    expect(plain.passed).toBe(true);
    expect(plain.evidence.observations[0]).toMatchObject({ id: "pin:c/works", proof: "reference" });
    const strict = await runGate(ctx(root, config, ["pins:ran"]), "g");
    expect(strict.passed).toBe(false);
    expect(strict.evidence.verdicts[0]).toMatchObject({ outcome: "unknown", causes: ["never run"] });
    expect(strict.failures[0]).toContain("was never run");
    await runAtlasPins(root, parseAtlas(ATLAS, "atlas.md").atlas, "abc1234");
    const ran = await runGate(ctx(root, config, ["pins:ran"]), "g");
    expect(ran.passed).toBe(true);
    expect(ran.evidence.observations[0]).toMatchObject({ proof: "runner" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a register rule over a register hs could not wholly read is unknown; over a whole one it is as before", async () => {
  const faulty = REGISTER + "| T-2 | odd | defect | sideways | P1 | x |\n";
  const root = repo({ "register.md": faulty });
  const whole = repo({ "register.md": REGISTER + "| T-3 | bad | defect | open | P0 | x |\n" });
  const clean = repo({ "register.md": REGISTER });
  try {
    const config = { register: { sources: ["register.md"] } };
    const r = await runGate(ctx(root, config, ["register: no open P0"]), "g");
    expect(r.passed).toBe(false);
    expect(r.evidence.verdicts[0]).toMatchObject({ outcome: "unknown", causes: ["unread"] });
    expect(r.failures[0]).toContain("not wholly read");
    expect(r.failures[0]).toContain("sideways");
    expect((await runGate(ctx(whole, config, ["register: no open P0"]), "g")).evidence.verdicts[0]).toMatchObject({ outcome: "fails", causes: ["product"] });
    expect((await runGate(ctx(clean, config, ["register: no open P0"]), "g")).evidence.verdicts[0]).toMatchObject({ outcome: "holds" });
  } finally {
    for (const d of [root, whole, clean]) rmSync(d, { recursive: true, force: true });
  }
});
