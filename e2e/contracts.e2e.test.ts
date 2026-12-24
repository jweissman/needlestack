// NS-430: the cross-command contracts, driven through the real CLI on fixture repositories, in text and in --json.
// Each is the acceptance test for the fix(es) named: NS-423 (two writers), NS-421 (absence is unknown),
// NS-427 (a held initiative's child is parked everywhere), NS-397/NS-422 (published is judged).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertUnderTmp, safeGit } from "../test/safe-git.ts";
import { fixture, type Fixture } from "./harness.ts";

const TABLE = (rows: string[]) => `| id | what | kind | state | pri | initiative |\n|---|---|---|---|---|---|\n${rows.join("\n")}\n`;
const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.email=e2e@example.invalid", "-c", "user.name=e2e", ...args], { cwd });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
};

/** A repository with one register, one passing support task and a land gate. */
async function repo(register: string, extra = "") {
  const f = fixture();
  await f.write(
    ".haystack",
    `[repository]\nprofile = "bun-library"\n\n[register]\nsources = ["docs/register.md"]\nstates = ["open", "active", "held", "closed"]\n\n[support.test]\ndescription = "t"\ncommand = "true"\npermissions = ["repository:read"]\n\n[gate.land]\nrequires = ["repo:test"]\n${extra}`,
  );
  await f.write("docs/register.md", register);
  f.git("add", "-A");
  f.git("commit", "-qm", "contracts fixture");
  return f;
}

describe("two writers keep both items or get an explicit conflict (NS-423)", () => {
  let f: Fixture;
  beforeAll(async () => void (f = await repo(TABLE(["| D-1 | first | defect | open | P2 | |"]))));
  afterAll(() => f.cleanup());

  test("concurrent `register add` with no --id: every item is kept, with distinct ids (text and --json)", async () => {
    for (const json of [false, true]) {
      const before = (await f.hs("register", "--json")).json().items.length as number;
      const names = [0, 1, 2].map((n) => `writer-${json ? "j" : "t"}${n}`);
      const results = await Promise.all(names.map((w) => f.hs("register", "add", "--what", w, "--apply", ...(json ? ["--json"] : []))));
      const text = await f.read("docs/register.md");
      const items = (await f.hs("register", "--json")).json().items as { id: string; what: string }[];
      const kept = names.filter((w) => items.some((i) => i.what === w));
      const conflicts = results.filter((r) => r.code !== 0);
      // Either every write is there, or each missing one was refused loudly: never silently lost.
      for (const [n, w] of names.entries()) {
        if (!kept.includes(w)) {
          expect(results[n]!.code).not.toBe(0);
          expect(results[n]!.stderr + results[n]!.stdout).toMatch(/conflict|changed|locked|refused/i);
        } else expect(results[n]!.code).toBe(0);
      }
      expect(kept.length + conflicts.length).toBe(names.length);
      expect(items.length).toBe(before + kept.length);
      expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
      for (const w of kept) expect(text).toContain(w);
      for (const r of results.filter((r) => r.code === 0)) expect(r.stdout).toMatch(/add D-\d+ to docs\/register\.md/);
    }
  });

  test("two writers adding the same explicit --id: one wins, the other is refused naming the id", async () => {
    const results = await Promise.all([1, 2].map((n) => f.hs("register", "add", "--id", "X-1", "--what", `claimant ${n}`, "--apply")));
    expect(results.filter((r) => r.code === 0)).toHaveLength(1);
    const loser = results.find((r) => r.code !== 0)!;
    expect(loser.stderr + loser.stdout).toContain("X-1");
    const rows = (await f.read("docs/register.md")).split("\n").filter((l) => l.startsWith("| X-1 |"));
    expect(rows).toHaveLength(1);
    expect((await f.hs("register", "show", "X-1", "--json")).code).toBe(0);
  });
});

describe("a register source that was committed and is gone makes absence unknown (NS-421)", () => {
  let f: Fixture;
  let sha: string;
  beforeAll(async () => {
    f = await repo(TABLE(["| D-1 | still open | defect | open | P0 | |"]));
    sha = f.revision();
    f.git("rm", "-q", "docs/register.md");
    f.git("commit", "-qm", "delete the register");
  });
  afterAll(() => f.cleanup());
  const restore = () => `git checkout ${sha} -- docs/register.md`;

  test("stats says partial, in text and JSON, not a bare zero", async () => {
    const text = (await f.hs("stats", "all")).stdout;
    expect(text.split("\n").find((l) => l.startsWith("REGISTER"))).toContain("PARTIAL, absence unknown");
    expect(text).toContain(restore());
    const s = (await f.hs("stats", "--json")).json();
    expect(s.register.partial).toEqual([{ source: "docs/register.md", why: "missing", restore: restore() }]);
  });

  test("register list says partial, in text and JSON", async () => {
    expect((await f.hs("register")).stdout).toContain(`PARTIAL: docs/register.md is missing (${restore()})`);
    expect((await f.hs("register", "--json")).json().partial).toEqual([{ source: "docs/register.md", why: "missing", restore: restore() }]);
  });

  test("attention does not say nothing needs you; it names the loss", async () => {
    const text = (await f.hs("attention")).stdout;
    expect(text).toContain("The register is partial: docs/register.md is missing");
    expect(text).not.toContain("nothing needs you");
    const a = (await f.hs("attention", "--json")).json();
    expect(a.needs).toEqual([{ says: expect.stringContaining("The register is partial"), next: restore() }]);
  });

  test("readiness says there is no register, and lint is an error that names the last commit", async () => {
    expect((await f.hs("readiness")).stdout).toContain("no register to read yet");
    const r = (await f.hs("readiness", "--json")).json();
    expect(r).toMatchObject({ items: 0, asked_for: 0 });
    const lint = await f.hs("lint");
    expect(lint.code).not.toBe(0);
    expect(lint.stdout).toContain("missing-source");
    expect(lint.stdout).toContain(sha);
    expect(JSON.stringify((await f.hs("lint", "--json")).json())).toContain("missing-source");
  });

  test("restoring the file makes the numbers known again", async () => {
    f.git("checkout", sha, "--", "docs/register.md");
    expect((await f.hs("stats", "--json")).json().register.partial).toBeUndefined();
    expect((await f.hs("stats", "all")).stdout).toContain("1 work items · 1 open");
    expect((await f.hs("attention")).stdout).not.toContain("is partial");
  });
});

describe("a held initiative's child stays parked in every view (NS-427)", () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await repo(
      TABLE([
        "| I-H | parked goal | initiative | held | P1 | |",
        "| H-0 | urgent but parked | defect | open | P0 | I-H |",
        "| D-1 | plain | defect | open | P2 | |",
      ]),
      `\n[stream.all]\nwhere = "kind in (defect, initiative)"\n`,
    );
    await f.write("docs/sprints/S-1.md", "# Sprint S-1: 2026-12-01 → 2026-12-23\n\n## all\n\n- [ ] **H-0** P0 defect\n- [ ] **D-1** P2 defect\n");
    f.git("add", "-A");
    f.git("commit", "-qm", "sprint");
  });
  afterAll(() => f.cleanup());
  const WHY = "initiative I-H is held";

  test("punchlist parks it with the reason (text and JSON)", async () => {
    expect((await f.hs("punchlist")).stdout).toContain(`1 not ranked: H-0 (${WHY})`);
    expect((await f.hs("punchlist", "--all")).stdout).toContain(`HELD, not ranked (1): H-0 (${WHY})`);
    const ranked = ((await f.hs("punchlist", "--json")).json() as { rows: { item: { id: string } }[] }).rows;
    expect(ranked.map((r) => r.item.id)).toEqual(["D-1"]);
  });

  test("attention does not stop the line for it (text and JSON); a live P0 elsewhere still does", async () => {
    const text = (await f.hs("attention")).stdout;
    expect(text).toContain("nothing needs you");
    expect(text).not.toContain("H-0");
    expect((await f.hs("attention", "--json")).json().needs).toEqual([]);
    await f.write("docs/register.md", `${await f.read("docs/register.md")}| Z-0 | live fire | defect | open | P0 | |\n`);
    expect((await f.hs("attention")).stdout).toContain("Z-0");
    expect(JSON.stringify((await f.hs("attention", "--json")).json().needs)).toContain("Z-0");
    await f.write("docs/register.md", (await f.read("docs/register.md")).replace("| Z-0 | live fire | defect | open | P0 | |\n", ""));
  });

  test("the plan (stats next) never offers it", async () => {
    const text = (await f.hs("stats", "all")).stdout;
    expect(text.slice(text.indexOf("NEXT BEST"), text.indexOf("GATES"))).not.toContain("H-0");
    expect((await f.hs("stats", "--json")).json().next.map((n: { id: string }) => n.id)).not.toContain("H-0");
  });

  test("sprint cycle leaves it behind rather than carrying it (text and JSON)", async () => {
    const text = (await f.hs("sprint", "cycle")).stdout;
    expect(text).toContain(`left       H-0 (held: ${WHY})`);
    expect(text).toMatch(/carried\s+D-1\n/);
    const c = (await f.hs("sprint", "cycle", "--json")).json();
    expect(c.dropped).toEqual([{ id: "H-0", why: `held: ${WHY}` }]);
    expect(c.carried).toEqual(["D-1"]);
  });

  test("stats and kanban count it as held, not open (text and JSON)", async () => {
    const s = (await f.hs("stats", "--json")).json();
    expect(s.register.by_state).toEqual({ held: 1, open: 1 });
    expect((await f.hs("stats", "all")).stdout).toContain("1 open · 1 held");
    const board = ((await f.hs("kanban", "--json")).json() as { rows: { title: string; cards: { id: string }[] }[] }).rows;
    const ids = Object.fromEntries(board.map((c) => [c.title, c.cards.map((x) => x.id)]));
    expect(ids).toEqual({ open: ["D-1"], active: [], held: ["H-0"], closed: [] });
    const text = (await f.hs("kanban")).stdout;
    expect(text).toMatch(/held +1 item/);
    expect(text).toMatch(/open +1 item/);
  });
});

describe("a landing's published commit is the one whose evidence is shown (NS-397, NS-422)", () => {
  let f: Fixture;
  beforeAll(async () => {
    // The gate holds only if the judged tree already has the lane's item closed: closures must be staged before it runs.
    f = await repo(
      TABLE(["| D-1 | first | defect | open | P2 | |", "| D-2 | second | defect | open | P2 | |"]),
      `\n[support.closed]\ndescription = "the item named in landed.txt is closed in the judged tree"\ncommand = 'grep -q "| $(cat landed.txt) |.*closed" docs/register.md'\npermissions = ["repository:read"]\n`,
    );
    await f.write(".haystack", (await f.read(".haystack")).replace('requires = ["repo:test"]', 'requires = ["repo:test", "repo:closed"]'));
    f.git("add", "-A");
    f.git("commit", "-qm", "gate on closure");
  });
  afterAll(async () => {
    for (const id of ["D-1", "D-2"]) await f.hs("lane", "rm", id, "--force");
    f.cleanup();
  });

  async function lane(id: string): Promise<void> {
    expect((await f.hs("lane", "new", id, "--item", id)).code).toBe(0);
    const { path } = ((await f.hs("lane", "list", "--json")).json() as { rows: { id: string; path: string }[] }).rows.find((l) => l.id === id)!;
    assertUnderTmp(path);
    writeFileSync(join(path, "landed.txt"), `${id}\n`);
    safeGit(path, "add", "-A");
    safeGit(path, "commit", "-qm", `${id}: work`);
  }

  test("--json: head == judged == main, the gate's evidence is for it, and the closure was judged", async () => {
    await lane("D-1");
    const before = f.git("rev-parse", "main");
    const r = await f.hs("land", "D-1", "--json");
    expect(r.code).toBe(0);
    const l = r.json();
    const main = f.git("rev-parse", "main");
    expect(l.status).toBe("landed");
    expect(main).not.toBe(before);
    expect(l.head).toBe(main);
    expect(l.judged).toBe(main);
    expect(l.gate.passed).toBe(true);
    expect(main.startsWith(l.gate.evidence.revision)).toBe(true);
    expect(l.closed).toEqual(["D-1"]);
    expect(JSON.parse(await Bun.file(l.receipt).text()).head).toBe(main);
    // The published commit carries the closure the gate judged.
    expect(f.git("show", `${main}:docs/register.md`)).toMatch(/\| D-1 \|.*closed/);
    expect((await f.hs("register", "show", "D-1", "--json")).json().items?.[0]?.state ?? (await f.hs("register", "--state", "closed", "--json")).json().items[0].state).toBe("closed");
  });

  test("text: the receipt names the commit main points to; landing history agrees (text and JSON)", async () => {
    await lane("D-2");
    const r = await f.hs("land", "D-2");
    expect(r.code).toBe(0);
    const main = f.git("rev-parse", "main");
    expect(r.stdout).toContain("landed");
    expect(r.stdout).toContain(main.slice(0, 8));
    const hist = ((await f.hs("landing", "history", "--json")).json() as { rows: { id: string; head: string; status: string; gate: { passed: boolean } }[] }).rows;
    expect(hist[0]).toMatchObject({ status: "landed", head: main, gate: { passed: true } });
    expect((await f.hs("landing", "history")).stdout).toContain(main.slice(0, 8));
    // Every landed head is an ancestor of main (nothing published that was not on a receipt).
    for (const h of hist) expect(Bun.spawnSync(["git", "merge-base", "--is-ancestor", h.head, "main"], { cwd: f.root }).exitCode).toBe(0);
  });

  test("verify afterwards records its evidence at the commit main points to, and stats shows that revision", async () => {
    expect((await f.hs("verify")).code).toBe(0);
    const main = f.git("rev-parse", "--short", "main");
    const gate = (await f.hs("stats", "--json")).json().gates.find((g: { capability: string }) => g.capability === "verify");
    expect(gate).toMatchObject({ status: "passed", revision: main, behind_head: false });
    expect((await f.hs("stats", "all")).stdout).toContain(`at ${main}`);
  });
});
