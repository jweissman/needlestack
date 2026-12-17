// The landing gate includes hs/hsr parity (NS-420), and the support task says unknown, not pass, when it cannot look.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { readHaystackConfig } from "../packages/protocol/src/config.ts";
import { parityGate, UNKNOWN, type GateIO } from "../scripts/parity-gate.ts";

const root = join(import.meta.dir, "..");

function io(codes: (argv: string[]) => number, cargo = true) {
  const ran: string[][] = [];
  const log: string[] = [];
  const stub: GateIO = { cargo: () => cargo, run: async (argv) => (ran.push(argv), codes(argv)), log: (l) => log.push(l) };
  return { stub, ran, log };
}

test("[gate.land] requires repo:parity, which runs the parity gate script", async () => {
  const config = await readHaystackConfig(root);
  expect(config.gate?.land?.requires).toContain("repo:parity");
  expect(config.support?.parity?.command).toBe("bun scripts/parity-gate.ts");
});

test("the parity gate builds hsr, then runs the kernel suite and porcelain against it", async () => {
  const { stub, ran } = io(() => 0);
  expect(await parityGate("/r", stub)).toBe(0);
  expect(ran.map((a) => a.slice(1).join(" "))).toEqual([
    "build --release -q",
    "scripts/parity.ts --suite --b /r/target/release/hsr kernel",
    "scripts/parity.ts --porcelain /r/target/release/hsr",
    "scripts/native-guard.ts /r/target/release/hsr",
  ]);
});

test("the parity gate fails when one suite fails, and still runs the other", async () => {
  for (const bad of ["--suite", "--porcelain"]) {
    const { stub, ran, log } = io((argv) => (argv.includes(bad) ? 1 : 0));
    expect(await parityGate("/r", stub)).toBe(1);
    expect(ran).toHaveLength(4);
    expect(log.at(-1)).toContain("FAILED");
  }
  const guard = io((argv) => (argv.some((a) => a.includes("native-guard")) ? 1 : 0)); // NS-632
  expect(await parityGate("/r", guard.stub)).toBe(1);
  expect(guard.log.at(-1)).toContain("native reads");
});

test("a build that fails compares nothing; no cargo is unknown (distinct code), never a pass", async () => {
  const broke = io((argv) => (argv[1] === "build" ? 101 : 0));
  expect(await parityGate("/r", broke.stub)).toBe(1);
  expect(broke.ran).toHaveLength(1);
  const none = io(() => 0, false);
  expect(await parityGate("/r", none.stub)).toBe(UNKNOWN);
  expect(none.ran).toHaveLength(0);
  expect(none.log.join("\n")).toContain("unknown");
});
