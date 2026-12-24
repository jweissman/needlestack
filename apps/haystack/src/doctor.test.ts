import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIMITS, limitsOf, packsOf, programConstraints } from "./doctor.ts";

test("program constraints: too many initiatives, work waiting on a person, and intake over budget are said, never gated (NS-307)", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const items = [
    ...["I-1", "I-2", "I-3", "I-4"].map((id) => ({ id, kind: "initiative", state: "active" })),
    { id: "NS-1", kind: "defect", state: "open" },
    { id: "NS-2", kind: "defect", state: "closed" },
  ];
  const lanes = [
    { id: "NS-1", item: "NS-1", created: "2026-12-02T00:00:00Z", ahead: 2 },
    { id: "NS-2", item: "NS-2", created: "2026-12-06T00:00:00Z" },
  ];
  const flow = { opened: [{ id: "NS-1" }, { id: "NS-3" }], closed: [{ id: "NS-2" }] };
  const f = programConstraints(items, flow, lanes, { ...LIMITS, open_budget: 0 }, now);
  expect(f.map((x) => `${x.check} ${x.verdict}`)).toEqual(["initiatives warn", "review warn", "lanes info", "intake warn"]);
  expect(f[1]!.says).toContain("NS-1 (5d)");
  expect(f[3]!.says).toContain("2 filed against 1 closed");
  // Git does not see a provider's items open and close: that is not "0 filed" (NS-806).
  expect(programConstraints(items, { ...flow, unseen_sources: ["provider:own"] }, [], { ...LIMITS, open_budget: 0 }, now).at(-1)).toEqual({ check: "intake", verdict: "ok", says: "1 open (budget 0); what was filed and closed: hs stats register" });
  // Within the limits, each says ok; the owner may set them in [doctor].
  const calm = programConstraints(items.slice(1), { opened: [], closed: [] }, [], LIMITS, now);
  expect(calm.map((x) => x.verdict)).toEqual(["ok", "ok", "ok"]);
  expect(limitsOf({ doctor: { initiatives: 5 } } as never)).toEqual({ ...LIMITS, initiatives: 5 });
});

test("many packs with no index over them is said, with the command that writes one (NS-765)", () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-packs-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
    const packs = join(dir, ".git/objects/pack");
    for (let i = 0; i < 50; i++) writeFileSync(join(packs, `pack-${i}.pack`), "");
    expect(packsOf(dir)).toBeUndefined();
    writeFileSync(join(packs, "pack-50.pack"), "");
    expect(packsOf(dir)).toMatchObject({ verdict: "warn", next: "git multi-pack-index write" });
    expect(packsOf(dir)!.says).toStartWith("51 packs");
    writeFileSync(join(packs, "multi-pack-index"), "");
    expect(packsOf(dir)).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
