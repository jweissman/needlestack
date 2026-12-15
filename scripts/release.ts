// Cutting a release, as one step (release.yml runs it; nothing here touches the network):
//   bun scripts/release.ts prepare VERSION [--summary TEXT] [--root DIR]
// moves every place that names the current version to VERSION, and writes the release's notes at the top of
// CHANGELOG.md from what landed since the last release: the commits, and the register items they closed.
// It refuses a version that is not newer, or a tag that already exists. It commits and tags nothing: release.yml
// does that once the tests hold.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** Every file that names the version a reader should install, and the forms it is named in. */
export const PINNED = ["package.json", "install.sh", "README.md", "docs/adopt.md", "docs/release.md", "docs/haystack/provider-gate.md"];
const forms = (v: string) => [`"version": "${v}"`, `needlestack/v${v}/install.sh`, `needlestack#v${v}`, `hs ${v} (`, `HS_VERSION:-v${v}}`];

const parse = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split(".").map(Number) : undefined);
export function newer(next: string, current: string): boolean {
  const [a, b] = [parse(next), parse(current)];
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}

/** Rewrites the pinned forms; returns the files changed. A file with no pin is left alone. */
export function bump(root: string, current: string, next: string): string[] {
  const changed: string[] = [];
  for (const file of PINNED) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const before = readFileSync(path, "utf8");
    let after = before;
    const [from, to] = [forms(current), forms(next)];
    from.forEach((f, i) => (after = after.split(f).join(to[i]!)));
    if (after !== before) writeFileSync(path, after), changed.push(file);
  }
  return changed;
}

const git = (root: string, ...a: string[]) => {
  const r = Bun.spawnSync(["git", ...a], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString().trim() };
};

/** IDs a subject names: NS-12, and ranges written NS-353..NS-357. */
export function ids(subject: string): string[] {
  const out: string[] = [];
  for (const m of subject.matchAll(/\b([A-Z]+)-(\d+)(?:\.\.\1-(\d+))?/g)) {
    const [lo, hi] = [Number(m[2]), Number(m[3] ?? m[2])];
    for (let n = lo; n <= hi && n - lo < 50; n++) out.push(`${m[1]}-${n}`);
  }
  return out;
}

/** The release's notes, from the commits since the last release's tag and the register's words for what they closed. */
export function notes(root: string, opts: { version: string; since?: string; summary?: string; date?: string; closed?: Map<string, string>; grouped?: string }): string {
  const range = opts.since && git(root, "rev-parse", "--verify", "-q", opts.since).ok ? `${opts.since}..HEAD` : "HEAD";
  const commits = git(root, "log", range, "--no-merges", "--format=%h %s").out.split("\n").filter(Boolean).filter((l) => !/^\w+ release v/.test(l));
  const closed = [...new Set(commits.flatMap((l) => ids(l.slice(l.indexOf(" ") + 1))))].filter((id) => opts.closed?.has(id)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const out = [`## v${opts.version}${opts.date ? ` (${opts.date})` : ""}`, ""];
  if (opts.summary?.trim()) out.push(opts.summary.trim(), "");
  out.push(`Install: \`curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v${opts.version}/install.sh | sh\``, "");
  // A summary that already lists the items (hs release --apply sends them grouped) is the notes' account of them.
  const listed = /^- [A-Z]+-\d+: /m.test(opts.summary ?? "");
  // NS-533: the grouped account comes from the register here, so hs release --apply sends no summary.
  if (opts.grouped?.trim() && !listed) out.push(opts.grouped.trim(), "");
  else if (closed.length && !listed) out.push("Closed in the register:", "", ...closed.map((id) => `- ${id}: ${opts.closed!.get(id)}`), "");
  out.push(opts.since ? `Commits since ${opts.since}:` : "Commits:", "", ...(commits.length ? commits.map((l) => `- ${l}`) : ["- none"]), "");
  return out.join("\n");
}

/** Prepends a section to CHANGELOG.md, under its title. */
export function record(root: string, section: string): void {
  const path = join(root, "CHANGELOG.md");
  const title = "# Changelog\n\nEach release, newest first. `release.yml` writes these; a tag is never moved, so a fix is a new version.\n";
  const rest = existsSync(path) ? readFileSync(path, "utf8").replace(/^# Changelog\n[\s\S]*?(?=^## |$(?![\s\S]))/m, "") : "";
  writeFileSync(path, `${title}\n${section}\n${rest}`.replace(/\n{3,}/g, "\n\n"));
}

/** What closed since the tag, grouped as hs release shows it (NS-533); empty when the register cannot be read. */
async function groupedSince(root: string, tag: string): Promise<string> {
  try {
    const { readHaystackConfig } = await import("../packages/protocol/src/index.ts");
    const R = await import("../apps/haystack/src/release.ts");
    const config = await readHaystackConfig(root);
    return R.notesOf(R.grouped(await R.closedSince(root, config, git(root, "rev-parse", "--verify", "-q", tag).ok ? tag : null)));
  } catch {
    return "";
  }
}

async function closedItems(root: string): Promise<Map<string, string>> {
  const r = Bun.spawnSync([process.execPath, join(root, "bin/hs"), "--root", root, "register", "--state", "closed", "--json"], { cwd: root, stdout: "pipe", stderr: "ignore" });
  try {
    const j = JSON.parse(r.stdout.toString());
    return new Map((j.items ?? j).map((i: { id: string; what: string }) => [i.id, i.what]));
  } catch {
    return new Map();
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const flag = (name: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : undefined);
  const root = flag("root") ?? process.cwd();
  const [mode, next] = argv;
  if (mode !== "prepare" || !next) {
    console.error("usage: bun scripts/release.ts prepare VERSION [--summary TEXT] [--root DIR]");
    process.exit(2);
  }
  const current = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version as string;
  const fail = (why: string) => (console.error(`release v${next}: ${why}`), process.exit(1));
  if (!newer(next, current)) fail(`${next} is not a version newer than ${current} (MAJOR.MINOR.PATCH)`);
  if (git(root, "rev-parse", "--verify", "-q", `refs/tags/v${next}`).ok) fail(`the tag v${next} already exists, and a tag is never moved: choose the next version`);
  const section = notes(root, { version: next, since: `v${current}`, summary: flag("summary"), date: new Date().toISOString().slice(0, 10), closed: await closedItems(root), grouped: await groupedSince(root, `v${current}`) });
  const changed = bump(root, current, next);
  record(root, section);
  writeFileSync(join(root, ".release-notes.md"), section);
  console.log(`v${current} → v${next}: ${[...changed, "CHANGELOG.md"].join(", ")}\n\n${section}`);
}
