// Is a process that stays ever wrong, and would we see it? What a release asks beyond its tests: scripts/soak.ts over this repository with two seeds of the day's own,
// one of them through the native hs, and beside them one that is blind to changes. The blind one must give an old answer: where it gives none, the others show nothing.
//   bun scripts/audit.ts [--minutes 2] [--seed N]
import { existsSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string, or: number) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : or);
const [minutes, seed] = [flag("--minutes", 2), flag("--seed", (Date.now() % 1_000_000) + 1)];
const root = join(import.meta.dir, "..");
const hsr = join(root, "target/release/hsr");
if (!existsSync(hsr)) throw new Error("no native hs to ask through: cargo build --release --manifest-path crates/hsr/Cargo.toml");

const soak = async (what: string, by: number, ...more: string[]) => {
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
const compared = (s: string) => Number(/ (\d+) answers compared/.exec(s)?.[1] ?? 0);
let bad = false;
for (const r of [one, two]) {
  const ok = r.code === 0 && compared(r.last) > 0;
  bad ||= !ok;
  console.log(`${ok ? "✓" : "✗"} ${r.what}: ${r.last.slice(2)}`);
  if (!ok) console.log(r.all);
}
const seen = /, [1-9]\d* wrong/.test(blind.last);
console.log(`${seen ? "✓" : "✗"} ${blind.what}: ${seen ? "its old answer was seen" : "it gave no old answer that was seen, so the two above show nothing"} (${blind.last.slice(2)})`);
process.exit(bad || !seen ? 1 : 0);
