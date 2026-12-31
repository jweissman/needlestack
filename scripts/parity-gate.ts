// The parity gate (NS-420): build hsr, then run both parity comparisons and the native guard (scripts/native-guard.ts) against it, and time what it answers
// (scripts/speed.ts), as CI's hsr job does.
//   bun scripts/parity-gate.ts          what [support.parity] runs, so `repo:parity` in [gate.land] catches in the lane what CI would
// Exit 0 when both match, 1 when either differs or the build fails, 3 when parity could not be observed (no cargo):
// a missing toolchain is unknown, never a pass. (The support machinery has no exit code for unknown: the gate shows 3 as a
// failure whose last line says "unknown".)

import { join } from "node:path";

export const UNKNOWN = 3;

/** The tests that skip themselves without a built hsr: a landing's suite runs before the build, so they run here (NS-704). CI's hsr job runs them too. */
export const NEED_HSR = ["test/native-truth.accept.test.ts", "test/lint-parity.accept.test.ts", "test/front-provider-scale.accept.test.ts", "test/native-stays.test.ts"];

export interface GateIO {
  /** Whether cargo can be run. */
  cargo: () => boolean;
  /** Runs a command in the repository; resolves to its exit code and what it printed, which it has said by then in one piece. */
  run: (argv: string[]) => Promise<{ code: number; out: string }>;
  log: (line: string) => void;
}

/** Failing cases repeated by name at most: the rest are in the output above. */
const NAMED = 5;

/** The cases a comparison marked ✗, each with its first difference on one line. */
export function failing(out: string): string[] {
  const lines = out.split("\n");
  return lines.flatMap((l, k) => {
    if (!l.startsWith("✗")) return [];
    const why = lines.slice(k + 1).find((next) => !next.startsWith("    not compared"));
    return [`${l.slice(1).trim().replace(/\s+/g, " ")}${why?.startsWith("    ") ? `: ${why.trim()}` : ""}`];
  });
}

export async function parityGate(root: string, io: GateIO): Promise<number> {
  if (!io.cargo()) {
    io.log("parity: unknown, cargo is not installed, so hsr cannot be built and nothing was compared");
    return UNKNOWN;
  }
  const hsr = join(root, "target/release/hsr");
  const steps = [
    ["cargo", "build", "--release", "-q"],
    [process.execPath, "scripts/conformance.ts", "--bin", hsr], // NS-384: the written answers, before whether the two agree
    [process.execPath, "scripts/parity.ts", "--suite", "--b", `${hsr} kernel`],
    [process.execPath, "scripts/parity.ts", "--porcelain", hsr],
    [process.execPath, "scripts/native-guard.ts", hsr], // NS-632: bytes match, and the reads the baseline records native are still answered natively
    [process.execPath, "test", "--timeout", "60000", ...NEED_HSR],
  ];
  const failed: string[] = [];
  const step = async (argv: string[]) => {
    io.log(`parity: running ${argv.map((a, i) => (i === 0 ? a.split("/").pop() : a)).join(" ")}`);
    return io.run(argv);
  };
  // Nothing to compare without a binary. After it, no part needs what another gave: they run side by side, 56 s to about half (NS-1002).
  const built = await step(steps[0]!);
  const ended = [built, ...(built.code === 0 ? await Promise.all(steps.slice(1).map(step)) : [])];
  // Timed after them and alone, so that they do not slow it: a native command handed over, or slower than its hand-over, was seen by CI only (NS-1037).
  if (built.code === 0) ended.push(await step([process.execPath, "scripts/speed.ts", hsr]));
  for (const [k, { code, out }] of ended.entries()) {
    if (code === 0) continue;
    const name = ["build", "the contract", "kernel parity", "porcelain parity", "native reads", "native tests", "native speed"][k]!;
    failed.push(name);
    // A gate keeps "(fail)" lines however far back they are (NS-389), and only the last few of the rest: a case named above 1,800 passing ones was lost.
    const cases = failing(out);
    for (const c of cases.slice(0, NAMED)) io.log(`(fail) ${name}: ${c}`);
    if (cases.length > NAMED) io.log(`(fail) ${name}: ${cases.length - NAMED} more`);
  }
  if (failed.length) {
    io.log(`parity: FAILED, ${failed.join(" and ")} (hs and hsr answer differently, a native read is handed over or slower than its hand-over, or hsr does not build)`);
    return 1;
  }
  io.log("parity: hs and hsr match (kernel suite and porcelain), and native reads stay native and no slower");
  return 0;
}

/**
 * NS-27: CI runs the whole land gate in one job and this script in another, which holds the Rust build; the gate's job names that one in
 * HS_PARITY_JOB and does not build and compare a second time. Heard only on GitHub's runners: anywhere else a landing looks for itself.
 */
export const elsewhere = (env: Record<string, string | undefined>): string | undefined =>
  env.HS_PARITY_JOB && env.GITHUB_ACTIONS ? `parity: not run here: the ${env.HS_PARITY_JOB} job of this workflow runs this script` : undefined;

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const said = elsewhere(process.env);
  if (said) console.log(said);
  else process.exitCode = await parityGate(root, {
    cargo: () => Bun.which("cargo") !== null,
    run: async (argv) => {
      const p = Bun.spawn(argv, { cwd: root, stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      process.stdout.write(out + err); // whole: several run at once
      return { code, out };
    },
    log: (l) => console.log(l),
  });
}
