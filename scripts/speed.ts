// Speed cases (NS-616): every command the native front door answers (parity.ts's NATIVE and the list filters) is timed
// against its hand-over, the TypeScript hs started directly, on fixtures of the largest adopter's shape. Native must answer
// (not hand over) and must not be slower: its median of N runs may not exceed the hand-over's times 1.2. Runs are
// interleaved (hand-over, native, native, hand-over, ...) so machine noise lands on both alike.
//   bun scripts/speed.ts PATH/TO/hsr [--runs 7] [--factor 1.2]
// Exit 0 when every case holds, 1 when any native is slower or handed over, 2 on bad usage.

import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grownKyrie } from "../test/kyrie-fixture.ts";
import { LISTS, NATIVE } from "./parity.ts";
import { synthetic } from "./scale.ts";

const REPO = join(import.meta.dir, "..");
const HS = [process.execPath, join(REPO, "apps/haystack/src/cli.ts")];
export const MARK = "NS616_HANDED_OVER";

/** What the front door answers itself: the NATIVE commands and the list filters it takes (the first seven LISTS; the rest are hand-overs, a capability nothing has among them: the refusal is the TypeScript hs's to word, NS-930); `register show` cases are added per fixture (ids). */
export const ANSWERED: string[][] = [...NATIVE, ...LISTS.slice(0, 7)];

export const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

/** A fixture: a repository of the shape, and the commands native must answer on it (a hand-over there is a failure). */
export type Shape = { name: string; root: string; commands: string[][] };

export type Case = { shape: string; command: string; hs: number; native: number; handedOver: boolean; ok: boolean };

/** Runs interleaved: round k starts with the hand-over when k is even, with native when odd. */
export function timeCase(native: string, stub: string, root: string, command: string[], runs: number): { hs: number[]; native: number[]; handedOver: boolean } {
  const env = { ...process.env, TZ: "UTC", HAYSTACK_TELEMETRY: "off" };
  const go = (argv: string[], extra: Record<string, string> = {}) => {
    const t = performance.now();
    const r = Bun.spawnSync(argv, { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...env, ...extra } });
    return { ms: performance.now() - t, handedOver: r.stderr.toString().includes(MARK) };
  };
  const ts = () => go([...HS, "--root", root, ...command]).ms;
  const front = () => go([native, "--root", root, ...command], { HS_FALLBACK: stub, NS616_BUN: process.execPath, NS616_HS: HS[1]! });
  const out = { hs: [] as number[], native: [] as number[], handedOver: false };
  ts(); // warm the file cache and the bun transpile cache, once, before either is measured
  front();
  for (let k = 0; k < runs; k++) {
    const order = k % 2 ? ["native", "hs"] : ["hs", "native"];
    for (const who of order) {
      if (who === "hs") out.hs.push(ts());
      else {
        const r = front();
        out.native.push(r.ms);
        out.handedOver ||= r.handedOver;
      }
    }
  }
  return out;
}

/** Native holds when it answered itself and its median is within the factor of the hand-over's. Pure: the rule is tested on given times, not on this machine's. */
export function verdict(t: { hs: number[]; native: number[]; handedOver: boolean }, factor = 1.2): Pick<Case, "hs" | "native" | "handedOver" | "ok"> {
  const [hs, native] = [median(t.hs), median(t.native)];
  return { hs, native, handedOver: t.handedOver, ok: !t.handedOver && native <= hs * factor };
}

export function speed(native: string, shapes: Shape[], runs = 7, factor = 1.2): Case[] {
  const dir = mkdtempSync(join(tmpdir(), "ns616-stub-"));
  const stub = join(dir, "fallback.sh");
  writeFileSync(stub, `#!/bin/sh\necho ${MARK} >&2\nexec "$NS616_BUN" "$NS616_HS" "$@"\n`);
  chmodSync(stub, 0o755);
  try {
    return shapes.flatMap((s) =>
      s.commands.map((command) => ({ shape: s.name, command: command.join(" "), ...verdict(timeCase(native, stub, s.root, command, runs), factor) })),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The largest adopter's shape (Kyrie grown to 3,000 rows and 7,000 inputs, verified) and a large register with a held census. */
export function fixtures(): Shape[] {
  const kyrie = grownKyrie();
  const census = synthetic(3000, 10);
  const config = join(census, ".haystack");
  const text = readFileSync(config, "utf8");
  writeFileSync(config, text.replace("[register]\n", '[register]\ncensus = "ratchets/identities.json"\n'));
  const sh = (argv: string[]) => Bun.spawnSync(argv, { cwd: census, stdout: "ignore", stderr: "ignore", stdin: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  sh([...HS, "--root", census, "ratchets", "--update", "--apply"]);
  sh(["git", "add", "-A"]);
  sh(["git", "-c", "user.name=speed", "-c", "user.email=speed@example.invalid", "commit", "-qm", "census"]);
  // NS-613: register show, one id and five, on ids the register has.
  const listed = Bun.spawnSync([...HS, "--root", census, "register", "--json"], { stdout: "pipe", stderr: "ignore", stdin: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  const ids: string[] = (JSON.parse(listed.stdout.toString()) as { items: { id: string }[] }).items.map((i) => i.id);
  const shows = [["register", "show", ids[0]!], ["register", "show", ...ids.slice(0, 5)]];
  return [
    { name: "kyrie 3000x7000", root: kyrie, commands: NATIVE.filter((c) => c.includes("--json")) }, // human text waits for NS-606: a provider repository hands it over by design,
    { name: "census 3000", root: census, commands: [...ANSWERED, ...shows] },
  ];
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const opt = (n: string, d: number) => (argv.includes(`--${n}`) ? Number(argv[argv.indexOf(`--${n}`) + 1]) : d);
  const native = argv.find((a) => !a.startsWith("--") && !/^[\d.]+$/.test(a));
  if (!native) {
    console.error("usage: bun scripts/speed.ts PATH/TO/hsr [--runs 7] [--factor 1.2]");
    process.exit(2);
  }
  const shapes = fixtures();
  try {
    const results = speed(native, shapes, opt("runs", 7), opt("factor", 1.2));
    for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.shape.padEnd(16)} ${r.command.padEnd(28)} hand-over ${r.hs.toFixed(0).padStart(5)} ms  native ${r.native.toFixed(0).padStart(5)} ms${r.handedOver ? "  HANDED OVER" : r.ok ? "" : "  SLOWER"}`);
    const bad = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - bad} of ${results.length} speed cases hold`);
    process.exitCode = bad ? 1 : 0;
  } finally {
    for (const s of shapes) rmSync(s.root, { recursive: true, force: true });
  }
}
