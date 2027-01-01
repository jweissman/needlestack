// Is a process that stays ever wrong? (NS-1086) In a throwaway clone of ROOT: change something at random, ask the process first and then hs alone, and compare every
// byte. One that differs is a wrong answer, and is printed with the changes before it.
//   bun scripts/soak.ts ROOT [--minutes 5] [--seed 1]
//   … --native PATH   ask through that built hsr (NS-1095), with this checkout's hs as its hs-ts
//   … --blind   the process does not look at files again (stays.ts), to show that a soak finds the old answers that gives; it must fail
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ask, socketOf, type Reply } from "../apps/haystack/src/stay-ask.ts";

const argv = process.argv.slice(2);
const flag = (name: string, or: number) => (argv.includes(`--${name}`) ? Number(argv[argv.indexOf(`--${name}`) + 1]) : or);
const from = resolve(argv[0] ?? ".");
const until = Date.now() + flag("minutes", 5) * 60_000;
let seed = flag("seed", 1);
const pick = <T>(of: T[]): T => of[(seed = (seed * 48271) % 2147483647) % of.length]!;

const home = realpathSync(mkdtempSync(join(tmpdir(), "hs-soak-")));
const root = join(home, "clone");
const CLI = join(import.meta.dir, "../apps/haystack/src/cli.ts");
const HS = join(import.meta.dir, "../bin/hs"); // and not cli.ts: bun would load the bunfig.toml of the folder it is asked in
// Asked as on a desk, wherever it runs: in CI hs ratchets measures again, and that is this repository's whole suite for one answer.
const env: Record<string, string | undefined> = { ...process.env, CI: undefined, GITHUB_ACTIONS: undefined, HAYSTACK_STAYS: undefined, CLAUDECODE: undefined, HAYSTACK_TELEMETRY: "off", HAYSTACK_RUNNER: "local:soak" };
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=soak", "-c", "user.email=soak@example.com", "-c", "core.hooksPath=/dev/null", ...a], { cwd: root, stderr: "pipe" });
const lines = (...a: string[]) => git(...a).stdout.toString().split("\n").filter(Boolean);
const run = async (argv: string[], cwd: string, env: Record<string, string | undefined>): Promise<Reply> => {
  const p = Bun.spawn(argv, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
const alone = (words: string[], cwd: string) => run([HS, ...words], cwd, env);

if (Bun.spawnSync(["git", "clone", "-q", "--local", from, root], { stderr: "inherit" }).exitCode) process.exit(2);
// What was read of the repository before, so that a provider's items are there without its command being run.
const kept = join(Bun.spawnSync(["git", "rev-parse", "--absolute-git-dir"], { cwd: from }).stdout.toString().trim(), "haystack");
if (existsSync(kept)) cpSync(kept, join(root, ".git/haystack"), { recursive: true });

const at = (path: string) => join(root, path);
const texts = lines("ls-files").filter((f) => /\.(ts|tsx|js|py|rb|go|rs|md|feature|toml|json)$/.test(f) && statSync(at(f)).size < 500_000);
const base = lines("rev-parse", "HEAD")[0]!;
const items = (JSON.parse(((await alone(["list", "items", "--json"], root)) as { out: string }).out || "{}").rows ?? []) as { id: string }[];
const ids = items.length ? items.map((i) => i.id) : ["none"];
let n = 0;
const there = (path: string, f: (path: string) => void) => void (existsSync(at(path)) && f(at(path)));
const changes: Record<string, () => void> = {
  "an edit": () => there(pick(texts), (f) => appendFileSync(f, `\n${pick(ids)} ${pick(texts)}\n`)),
  "an edit of the same size, its time put back": () => there(pick(texts), (f) => {
    const s = statSync(f);
    writeFileSync(f, readFileSync(f, "utf8").replace(/e/, "a"));
    utimesSync(f, s.atime, s.mtime);
  }),
  "an item's state": () => there(pick(lines("grep", "-lE", "\\| open \\|")) ?? "", (f) => writeFileSync(f, readFileSync(f, "utf8").replace(/\| open \|/, pick(["| held |", "| active |"])))),
  "a new file": () => (mkdirSync(at("docs/soak"), { recursive: true }), writeFileSync(at(`docs/soak/n${n}.md`), `# Soak ${n}\n\n${pick(ids)} ${pick(texts)}\n`)),
  "a file gone": () => there(pick(texts), (f) => rmSync(f)),
  "a file renamed": () => there(pick(texts), (f) => renameSync(f, f.replace(/(\.\w+)$/, `-${n}$1`))),
  "an ignore line": () => appendFileSync(at(".gitignore"), pick(["docs/soak/\n", "!docs/soak/\n", "*.log\n"])),
  "a commit": () => (git("add", "-A"), git("commit", "-qm", `${pick(ids)}: soak ${n}`)),
  "a branch": () => git("switch", "-qC", `soak-${n}`),
  "an older commit": () => git("reset", "-q", "--hard", `${base}~${pick([0, 1, 3, 9])}`),
  "a stash": () => git("stash", "-qu"),
  "the stash back": () => git("stash", "pop", "-q"),
  "all staged": () => git("add", "-A"),
  "all as committed": () => (git("reset", "-q", "--hard"), git("clean", "-fdq")),
  nothing: () => {},
};
const questions = (): string[][] => [
  [], ["next"], ["next", "--json"], ["sprint"], ["atlas"], ["defects"], ["readiness"], ["features"], ["ratchets"], ["decide"], ["domains"], ["show", pick(ids)], ["show", pick(ids), "--json"], ["context", pick(ids)],
  ["context", pick(texts)], ["context", ...pick(texts).split(/\W+/).filter((w) => w.length > 3)], ["info", pick(texts)], ["list", "items", "--where", `id=${pick(ids)}`], ["list", "items", "--where", "state=open", "--json"],
  ["list", "doc"], ["list", "file", "--where", `path=${pick(texts)}`], ["register", "show", pick(ids), "--json"], ["register", "--state", "open", "--json"], ["stats", "register"], ["help"],
];

const native = argv.includes("--native") ? resolve(argv[argv.indexOf("--native") + 1]!) : undefined;
// Its own temporary folder, so that the socket the native hs looks for is no other process's.
if (native) env.TMPDIR = process.env.TMPDIR = home;
const socket = native ? socketOf(HS)! : join(home, "s.sock");
/** stays.ts with a stamp that says only that the file is there: put in as the process loads, so hs itself has no such switch. */
const blind = join(home, "blind.ts");
const STAMP = "${s.size}:${s.mtimeNs}:${s.ctimeNs}:${s.ino}";
writeFileSync(blind, `Bun.plugin({ name: "blind", setup: (b) => void b.onLoad({ filter: /\\/src\\/stays\\.ts$/ }, async (a) => {
  const was = await Bun.file(a.path).text();
  const contents = was.replace(${JSON.stringify(STAMP)}, "there");
  if (contents === was) process.exit(3);
  return { contents, loader: "ts" };
}) });\n`);
const server = Bun.spawn([process.execPath, ...(argv.includes("--blind") ? ["--preload", blind] : []), CLI, "stay", socket], { cwd: home, env, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
// It is given time, on a machine that is at work: a question left to the asker compares nothing.
const direct = (words: string[], cwd: string) => ask(socket, { cwd, argv: words, env, tty: { out: false, err: false } }, 20_000, 60_000);
// Through the native hs only what the process answers: what it leaves would be run by the hs behind it, which may run the repository's commands and so change it.
const stayed = native ? async (words: string[], cwd: string) => {
  const reply = await direct(words, cwd);
  return !reply || "self" in reply ? reply : run([native, ...words], cwd, { ...env, HS_FALLBACK: HS, HAYSTACK_STAYS: "1" });
} : direct;
for (let i = 0; i < 400 && !(await direct(["help"], root)); i++) await Bun.sleep(25);

/** The two are asked some seconds apart, so how long ago a thing was is left out; and work being done is said on stderr by whoever does it: the second finds it done. */
const plain = (r: Reply) => ("self" in r ? r : { code: r.code, out: r.out.replace(/\b\d+[smhd] ago/g, "… ago"), err: r.err.split("\n").filter((l) => !l.startsWith("hs: reading ")).join("\n") });
const trail: string[] = [];
let [asked, left, wrong, round] = [0, 0, 0, 0];
// A blind one has shown what it is for with the first old answer it gives.
while (Date.now() < until && server.exitCode === null && !(argv.includes("--blind") && wrong)) {
  for (let k = pick([1, 2, 3]); k; k--) {
    const what = pick(Object.keys(changes));
    changes[what]!();
    trail.push(what);
    n++;
  }
  // Nothing is kept of a file younger than two seconds, so two rounds of three it is let grow old.
  if (++round % 3) await Bun.sleep(2_200);
  const put = questions().map((words) => ({ words, cwd: pick([root, dirname(at(pick(texts)))].filter((d) => existsSync(d))) }));
  const got: (Reply | undefined)[] = [];
  // The front page is kept for 30 s whoever asked for it, and says by design what was so then: each side makes its own.
  const page = join(root, ".git/haystack/stats-cache.json");
  rmSync(page, { force: true });
  for (const q of put) got.push(await stayed(q.words, q.cwd)); // all of them before hs alone has made anything ready
  rmSync(page, { force: true });
  const by: Reply[] = [];
  // What the process left is asked last: it runs the repository's commands, and what they make ready would be in an answer that is compared and was not there before.
  const answered = (k: number): boolean => got[k] !== undefined && !("self" in got[k]!);
  for (const first of [true, false]) {
    const next = [...put.entries()].filter(([k]) => answered(k) === first).values();
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (const [k, q] of next) by[k] = await alone(q.words, q.cwd);
    }));
  }
  put.forEach(({ words }, k) => {
    const it = got[k];
    if (!it || "self" in it) return void left++;
    asked++;
    const [a, b] = [plain(it), plain(by[k]!)];
    if (Bun.deepEquals(a, b)) return;
    wrong++;
    const [x, y] = [a, b].map((r) => JSON.stringify(r, null, 1).replaceAll("\\n", "\n").split("\n")) as [string[], string[]];
    const i = x.findIndex((l, m) => l !== y[m]);
    console.log(`✗ hs ${words.join(" ")} · after ${trail.slice(-5).join(", ")}\n    the process  ${(x[i] ?? "").slice(0, 200)}\n    hs alone     ${(y[i] ?? "").slice(0, 200)}`);
  });
}
const died = server.exitCode !== null;
server.kill();
rmSync(home, { recursive: true, force: true });
console.log(`${wrong || died ? "✗" : "✓"} ${asked} answers compared, ${wrong} wrong · ${left} left to the asker · ${n} changes · seed ${flag("seed", 1)}${died ? " · the process ended" : ""}`);
process.exit(wrong || died ? 1 : 0);
