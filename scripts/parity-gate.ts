// The parity gate (NS-420): build hsr, then run both parity comparisons and the native guard (scripts/native-guard.ts) against it, as CI's hsr job does.
//   bun scripts/parity-gate.ts          what [support.parity] runs, so `repo:parity` in [gate.land] catches in the lane what CI would
// Exit 0 when both match, 1 when either differs or the build fails, 3 when parity could not be observed (no cargo):
// a missing toolchain is unknown, never a pass. (The support machinery has no exit code for unknown: the gate shows 3 as a
// failure whose last line says "unknown".)

import { join } from "node:path";

export const UNKNOWN = 3;

export interface GateIO {
  /** Whether cargo can be run. */
  cargo: () => boolean;
  /** Runs a command in the repository, streaming its output; resolves to its exit code. */
  run: (argv: string[]) => Promise<number>;
  log: (line: string) => void;
}

export async function parityGate(root: string, io: GateIO): Promise<number> {
  if (!io.cargo()) {
    io.log("parity: unknown, cargo is not installed, so hsr cannot be built and nothing was compared");
    return UNKNOWN;
  }
  const hsr = join(root, "target/release/hsr");
  const steps = [
    ["cargo", "build", "--release", "-q"],
    [process.execPath, "scripts/parity.ts", "--suite", "--b", `${hsr} kernel`],
    [process.execPath, "scripts/parity.ts", "--porcelain", hsr],
    [process.execPath, "scripts/native-guard.ts", hsr], // NS-632: bytes match, and the reads the baseline records native are still answered natively
  ];
  const failed: string[] = [];
  for (const [k, argv] of steps.entries()) {
    io.log(`parity: running ${argv.map((a, i) => (i === 0 ? a.split("/").pop() : a)).join(" ")}`);
    const code = await io.run(argv);
    if (code !== 0) {
      failed.push(["build", "kernel parity", "porcelain parity", "native reads"][k]!);
      if (k === 0) break; // nothing to compare without a binary
    }
  }
  if (failed.length) {
    io.log(`parity: FAILED, ${failed.join(" and ")} (hs and hsr answer differently, a native read is handed over, or hsr does not build)`);
    return 1;
  }
  io.log("parity: hs and hsr match (kernel suite and porcelain), and native reads stay native");
  return 0;
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  process.exitCode = await parityGate(root, {
    cargo: () => Bun.which("cargo") !== null,
    run: async (argv) => (await Bun.spawn(argv, { cwd: root, stdout: "inherit", stderr: "inherit" }).exited),
    log: (l) => console.log(l),
  });
}
