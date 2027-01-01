// Is a process that stays ever wrong, and would we see it? What a release asks beyond its tests: scripts/soak.ts over this repository with two seeds of the day's own,
// one of them through the native hs, and beside them one that is blind to changes. The blind one must give an old answer: where it gives none, the others show nothing.
//   bun scripts/audit.ts [--minutes 2] [--seed N]
import { join } from "node:path";

export interface Soaked { what: string; code: number; last: string; all: string }

/** What the runs come to. The seeing ones must have compared something and found nothing; the blind one must have been caught. */
export function judged(seeing: Soaked[], blind: Soaked): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  let ok = true;
  for (const r of seeing) {
    const holds = r.code === 0 && Number(/ (\d+) answers compared/.exec(r.last)?.[1] ?? 0) > 0;
    ok &&= holds;
    lines.push(`${holds ? "✓" : "✗"} ${r.what}: ${r.last.slice(2)}`, ...(holds ? [] : [r.all]));
  }
  const caught = /, [1-9]\d* wrong/.test(blind.last);
  lines.push(`${caught ? "✓" : "✗"} ${blind.what}: ${caught ? "its old answer was seen" : "it gave no old answer that was seen, so the others show nothing"} (${blind.last.slice(2)})`);
  return { ok: ok && caught, lines };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (name: string, or: number) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : or);
  const [minutes, seed] = [flag("--minutes", 2), flag("--seed", (Date.now() % 1_000_000) + 1)];
  const root = join(import.meta.dir, "..");
  const hsr = join(root, "target/release/hsr");
  // What the compiler warns of is said only where it fails: in a release it stood where the audit's own words should have.
  const built = Bun.spawnSync(["cargo", "build", "--release", "-q", "--manifest-path", join(root, "crates/hsr/Cargo.toml")], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  if (built.exitCode) {
    console.error(built.stderr.toString());
    process.exit(2);
  }

  const soak = async (what: string, by: number, ...more: string[]): Promise<Soaked> => {
    const p = Bun.spawn([process.execPath, join(import.meta.dir, "soak.ts"), root, "--seed", String(by), ...more], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { what, code: await p.exited, last: out.trim().split("\n").at(-1) ?? "", all: `${out}${err}` };
  };
  // The blind one stops at its first old answer, and is given longer to come to one.
  const [one, two, blind] = await Promise.all([
    soak("asked by bin/hs", seed, "--minutes", String(minutes)),
    soak("asked by the native hs", seed + 1, "--minutes", String(minutes), "--native", hsr),
    soak("blind to changes", seed + 2, "--minutes", String(minutes * 3), "--blind"),
  ]);
  const { ok, lines } = judged([one, two], blind);
  console.log(lines.join("\n"));
  process.exit(ok ? 0 : 1);
}
