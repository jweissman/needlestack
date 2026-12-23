// NS-335 acceptance: the plumbing contract, proved from outside. Drives `hs` as a subprocess against throwaway
// git repos. Derived from the spec (docs/decisions/2026-12-07-surfaces-registry-and-scale.md and
// docs/haystack/plumbing.md), not from the implementation's own tests.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fixture, type Fixture } from "./harness.ts";

const NINE = ["verify", "gate", "ratchets", "pins", "measure", "run", "explain", "state", "stats"] as const;
/** One document each, since NS-469. */
const READS = ["register", "atlas", "lint", "capabilities"] as const;
const STREAMS = ["verify", "gate", "ratchets", "pins", "measure", "run"] as const;

let ok: Fixture; // everything holds
let bad: Fixture; // a pin fails and a ratchet regresses

beforeAll(async () => {
  ok = fixture();
  bad = fixture();
  await bad.write("src/x.ts", "// TODO TODO TODO TODO TODO\n"); // widget-repo baseline is 2 TODOs
  await bad.write("pins/exports.txt", "something the exports are not\n");
});
afterAll(() => {
  ok.cleanup();
  bad.cleanup();
});

const lines = (out: string) => out.split("\n").filter((l) => l.trim() !== "");

/** Parses a command's --json: every line for a stream, the whole text for a document. */
function parseStream(out: string): any[] {
  return lines(out).map((l, i) => {
    try {
      return JSON.parse(l);
    } catch {
      throw new Error(`line ${i + 1} is not JSON: ${l.slice(0, 120)}`);
    }
  });
}

/** The exit codes a command's `hs help` page declares. */
async function declaredExits(f: Fixture, name: string): Promise<number[]> {
  const out = (await f.hs("help", name)).stdout.split("\n");
  const at = out.findIndex((l) => /^\s+exits\s/.test(l));
  expect(at).toBeGreaterThanOrEqual(0);
  const codes: number[] = [];
  for (let i = at; i < out.length; i++) {
    const m = out[i]!.match(i === at ? /^\s+exits\s+(\d+)\s{2,}\S/ : /^\s{4,}(\d+)\s{2,}\S/);
    if (!m) break;
    codes.push(Number(m[1]));
  }
  return codes;
}

// Each case: the argv (before --json), and the shape of the output.
const CASES: { name: string; argv: string[]; stream: boolean }[] = [
  { name: "verify", argv: ["verify"], stream: true },
  { name: "gate", argv: ["gate", "verify"], stream: true },
  { name: "gate", argv: ["gate"], stream: false },
  { name: "ratchets", argv: ["ratchets"], stream: true },
  { name: "pins", argv: ["pins"], stream: true },
  { name: "measure", argv: ["measure"], stream: true },
  { name: "run", argv: ["run", "verify"], stream: true },
  { name: "explain", argv: ["explain", "verify"], stream: false },
  { name: "state", argv: ["state"], stream: false },
  { name: "stats", argv: ["stats"], stream: false },
  { name: "register", argv: ["register"], stream: false },
  { name: "atlas", argv: ["atlas"], stream: false },
  { name: "lint", argv: ["lint"], stream: false },
  { name: "capabilities", argv: ["capabilities"], stream: false },
];

describe("--json carries the schema number", () => {
  for (const c of CASES) {
    test(`hs ${c.argv.join(" ")} --json`, async () => {
      const r = await ok.hs(...c.argv, "--json");
      expect(r.code).toBe(0);
      if (c.stream) {
        const recs = parseStream(r.stdout);
        expect(recs.length).toBeGreaterThanOrEqual(1);
        const last = recs[recs.length - 1];
        expect(last.type).toBe("receipt");
        expect(last.schema).toBe(1);
        expect(last.status).toBe("passed");
      } else {
        const doc = r.json();
        expect(Array.isArray(doc)).toBe(false);
        // stats is at 2 since NS-764 replaced its health key with readiness.
        expect(doc.schema).toBe(c.argv[0] === "stats" ? 2 : 1);
      }
    });
  }

  test("capabilities --json is an object with the list inside it (NS-469; it was a bare array)", async () => {
    const r = await ok.hs("capabilities", "--json");
    expect(r.code).toBe(0);
    expect(r.json().capabilities.map((c: { name: string }) => c.name)).toContain("verify");
  });
});

describe("exit codes", () => {
  test("a regressing ratchet and a failing pin exit 1; the receipt still carries the schema", async () => {
    for (const argv of [["ratchets"], ["pins"], ["verify"], ["gate", "verify"], ["measure"], ["run", "verify"]]) {
      const r = await bad.hs(...argv, "--json");
      expect(r.code, argv.join(" ")).toBe(1);
      const recs = parseStream(r.stdout);
      const last = recs[recs.length - 1];
      expect(last.type, argv.join(" ")).toBe("receipt");
      expect(last.schema, argv.join(" ")).toBe(1);
      expect(["failed", "unknown"], argv.join(" ")).toContain(last.status);
    }
  });

  test("a failing ratchet and a failing pin are each reported by their own command", async () => {
    expect((await bad.hs("ratchets", "--json")).code).toBe(1);
    expect((await bad.hs("pins", "--json")).code).toBe(1);
    // ... and a repository where they hold exits 0
    expect((await ok.hs("ratchets", "--json")).code).toBe(0);
    expect((await ok.hs("pins", "--json")).code).toBe(0);
  });

  test("run with no name is refused with exit 2 and no receipt on stdout", async () => {
    const r = await ok.hs("run", "--json");
    expect(r.code).toBe(2);
    expect(lines(r.stdout).filter((l) => l.startsWith("{")).some((l) => JSON.parse(l).type === "receipt")).toBe(false);
    expect(r.stderr.length).toBeGreaterThan(0);
  });

  test("run of an unknown capability exits 1 and still ends in a receipt with the schema", async () => {
    const r = await ok.hs("run", "no-such-capability", "--json");
    expect(r.code).toBe(1);
    const recs = parseStream(r.stdout);
    const last = recs[recs.length - 1];
    expect(last.type).toBe("receipt");
    expect(last.schema).toBe(1);
  });

  test("explain: unknown name exits 1; no name lists the capabilities it can explain", async () => {
    expect((await ok.hs("explain", "no-such-capability", "--json")).code).toBe(1);
    const bare = await ok.hs("explain", "--json");
    expect(bare.code).toBe(0);
    expect(bare.json().capabilities.map((c: { name: string }) => c.name)).toContain("verify");
  });

  test("every exit code observed is in that command's `hs help` exit table", async () => {
    const observed: { name: string; argv: string[]; code: number }[] = [];
    const go = async (f: Fixture, name: string, argv: string[]) => observed.push({ name, argv, code: (await f.hs(...argv, "--json")).code });
    for (const c of CASES) await go(ok, c.name, c.argv);
    for (const c of CASES) await go(bad, c.name, c.argv);
    await go(ok, "run", ["run"]);
    await go(ok, "run", ["run", "no-such-capability"]);
    await go(ok, "explain", ["explain"]);
    await go(ok, "explain", ["explain", "no-such-capability"]);
    const tables = new Map<string, number[]>();
    for (const n of [...NINE, ...READS]) tables.set(n, await declaredExits(ok, n));
    for (const o of observed) expect(tables.get(o.name), `hs ${o.argv.join(" ")} exited ${o.code}`).toContain(o.code);
  });
});

describe("hs help NAME", () => {
  for (const n of NINE) {
    test(`${n} names the schema number and lists its exits`, async () => {
      const r = await ok.hs("help", n);
      expect(r.code).toBe(0);
      expect(r.stdout).toMatch(/surface\s+plumbing/);
      expect(r.stdout).toContain(`"schema": ${n === "stats" ? 2 : 1}`);
      const exits = await declaredExits(ok, n);
      expect(exits).toContain(0);
      expect(exits).toContain(2);
      expect(exits.length).toBeGreaterThanOrEqual(2);
    });
  }

  test("the stream commands say the receipt is where the schema is; the documents say top level", async () => {
    for (const n of STREAMS) expect((await ok.hs("help", n)).stdout).toMatch(/final line|receipt/);
    for (const n of ["explain", "state", "stats"]) expect((await ok.hs("help", n)).stdout).toMatch(/top level/);
  });

  test("explain declares 1 for an unknown name; state and stats do not declare 1", async () => {
    expect(await declaredExits(ok, "explain")).toContain(1);
    expect(await declaredExits(ok, "state")).not.toContain(1);
    expect(await declaredExits(ok, "stats")).not.toContain(1);
    for (const n of STREAMS) expect(await declaredExits(ok, n)).toContain(1);
  });
});

describe("the contract doc", () => {
  test("names every command of the contract", async () => {
    const doc = await Bun.file(new URL("../docs/haystack/plumbing.md", import.meta.url).pathname).text();
    for (const n of [...NINE, ...READS]) expect(doc, n).toMatch(new RegExp("`" + n + "[` ]"));
  });
});

describe("porcelain never parses prose", () => {
  // A black-box proof needs a way to change a child's prose without changing its meaning; hs has no such seam
  // (no wording or locale switch), so no test here claims to prove "never parses prose". The one thing that can
  // be checked from outside is weaker: the text-mode verdict matches the plumbing receipt's.
  test("hs verify text exits as its --json receipt says", async () => {
    for (const [f, want] of [[ok, 0], [bad, 1]] as const) {
      const text = await f.hs("verify");
      const recs = parseStream((await f.hs("verify", "--json")).stdout);
      expect(text.code).toBe(want);
      expect(recs[recs.length - 1].status).toBe(want === 0 ? "passed" : "failed");
    }
  });
});
