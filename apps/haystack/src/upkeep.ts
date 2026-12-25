// What Haystack costs to keep, and how to leave it (NS-306). Haystack is a second thing to maintain beside the code;
// these say how much, from history that is already there, and `hs offboard` says what to remove so that plain
// Markdown and tests remain.
//
//   haystack-only edits   commits that change nothing but Haystack's own files (.haystack, baselines, its workflow,
//                         the atlas's pin lines): upkeep with no change to the product
//   pin churn             commits that remove or rewrite pin lines while changing no source but tests and docs: pins
//                         re-pointed, not behaviour proven (a new pin with its new test is new proof, not churn)
//   false gate failures   verify failed, then passed at the same clean revision with nothing changed: a gate that cried wolf

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { haystackDir, localState } from "./state.ts";
import type { RunContext } from "./execute.ts";
import { clause, listed, type Frame } from "./frame.ts";
import { notesPath } from "./notes.ts";
import { expandSources } from "./register.ts";
import { gitRaw } from "./git.ts";
import { trunkChanges } from "./trunk-changes.ts";

/** The files that exist only for Haystack: removing hs removes them. The register and the atlas are plain Markdown and stay. */
export function haystackFiles(root: string, config: HaystackConfig): string[] {
  const c = config as HaystackConfig & { boundary?: Record<string, { baseline?: string }> };
  const baselines = [...Object.values(c.ratchet ?? {}), ...Object.values(c.boundary ?? {})].map((r) => (r as { baseline?: string }).baseline).filter((b): b is string => !!b);
  // A provider's census, and what provider adoption wrote (issue #5): the repository's own appliance stays.
  const census = Object.values(config.provider ?? {}).map((p) => p.census).filter((b): b is string => !!b);
  const identities = config.register?.census ? [config.register.census] : [];
  const adoption = [".github/workflows/haystack-shadow.yml", "test/haystack-adoption.test.ts", "scripts/haystack-provider.ts", ".haystack-adoption.json"];
  return [...new Set([".haystack", ...baselines, ...census, ...identities, ".github/workflows/haystack.yml", ...adoption])].filter((f) => existsSync(join(root, f))).sort();
}

const SOURCE = /\.(m?[jt]sx?|py|go|rb|rs|java|kt|swift|c|h|cc|cpp|cs|php|ex|exs|scala)$/;
const TEST = /(^|\/)(tests?|spec|__tests__|e2e)\/|[._-](test|spec)\.[^/]+$|_test\.go$|(^|\/)test_[^/]+\.py$/;
const PIN_LINE = /^[+-]\s*- pin:/m;
const PIN_GONE = /^-\s*- pin:/m;

export interface Upkeep {
  since: string;
  commits: number;
  haystackOnly: { count: number; share: number; commits: string[] };
  /** Commits that touch only hs's files and the pages hs is worked through: the register, notes, sprints, missions. */
  keeping: { count: number; share: number };
  pinChurn: { count: number; commits: string[] };
  gate: { failures: number; falseFailures: number; revisions: string[] };
}

/** The upkeep measures over the last `days` of the trunk's history and of this clone's receipts. */
export async function upkeep(ctx: RunContext, days = 90, now = new Date()): Promise<Upkeep> {
  const { root, config } = ctx;
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const git = (...a: string[]) => gitRaw(root, ...a) ?? "";
  const atlas = config.atlas?.source;
  const own = new Set([...haystackFiles(root, config), ".haystack", ".github/workflows/haystack.yml"]);
  const commits = (await trunkChanges(ctx, days, now)).map((c) => ({ ref: `${c.sha.slice(0, 9)} ${c.subject}`, sha: c.sha, files: c.files }));
  const diff = (sha: string) => (atlas ? git("show", "--format=", "--unified=0", sha, "--", atlas) : "");
  const pinLines = (sha: string) => PIN_LINE.test(diff(sha));
  const haystackOnly = commits.filter((c) => c.files.every((f) => own.has(f) || (f === atlas && pinLines(c.sha) && !proseChanged(git, c.sha, atlas))));
  const pinChurn = commits.filter((c) => c.files.includes(atlas ?? "\0") && c.files.every((f) => !SOURCE.test(f) || TEST.test(f)) && PIN_GONE.test(diff(c.sha)));
  const pages = [...expandSources(root, config.register?.sources), notesPath(root, config.register), (config as { sprint?: { dir?: string } }).sprint?.dir ?? "docs/sprints", config.missions?.register, config.missions?.dir, atlas].filter((p): p is string => !!p);
  const kept = (f: string) => own.has(f) || pages.some((p) => f === p || f.startsWith(`${p}/`));
  const keeping = commits.filter((c) => c.files.length && c.files.every(kept)).length;
  return {
    since,
    commits: commits.length,
    keeping: { count: keeping, share: commits.length ? Math.round((keeping / commits.length) * 100) : 0 },
    haystackOnly: { count: haystackOnly.length, share: commits.length ? Math.round((haystackOnly.length / commits.length) * 100) : 0, commits: haystackOnly.map((c) => c.ref) },
    pinChurn: { count: pinChurn.length, commits: pinChurn.map((c) => c.ref) },
    gate: falseFailures(root, since),
  };
}

/** Whether a commit changed atlas lines other than pins. */
function proseChanged(git: (...a: string[]) => string, sha: string, atlas: string): boolean {
  return git("show", "--format=", "--unified=0", sha, "--", atlas)
    .split("\n")
    .some((l) => /^[+-](?![+-])/.test(l) && !/^[+-]\s*- pin:/.test(l) && l.trim().length > 1);
}

/** Verify failures, and those followed by a pass at the same clean revision: nothing changed but the verdict. */
export function falseFailures(root: string, since = "0000"): Upkeep["gate"] {
  let lines: string[] = [];
  try {
    lines = readFileSync(localState(root, "receipts.ndjson"), "utf8").split("\n").filter(Boolean);
  } catch {}
  const runs = lines
    .map((l) => {
      try {
        return JSON.parse(l) as { capability?: string; status?: string; revision?: string; finished_at?: string };
      } catch {
        return undefined;
      }
    })
    .filter((r) => r?.capability === "verify" && (r.finished_at ?? "") >= since && (r.status === "passed" || r.status === "failed"));
  const failedAt = new Set<string>();
  const wolf = new Set<string>();
  let failures = 0;
  for (const r of runs) {
    const rev = r!.revision ?? "";
    if (r!.status === "failed") (failures++, failedAt.add(rev));
    else if (failedAt.has(rev) && /^[0-9a-f]{7,}$/.test(rev)) wolf.add(rev); // a dirty revision may have changed between runs
  }
  return { failures, falseFailures: wolf.size, revisions: [...wolf] };
}

/** `whole` lists every commit behind a count; alone, the newest two of each. */
export function upkeepFrame(u: Upkeep, name: string, whole = false): Frame {
  const few = (all: string[], line = (x: string) => clause(x, 60)) => listed(all, line, "upkeep --all", { most: 2, whole });
  return {
    name: "UPKEEP",
    about: `${name} · since ${u.since} · ${u.commits} commit${u.commits === 1 ? "" : "s"}`,
    aspects: [
      { name: "haystack-only", value: `${u.haystackOnly.count} (${u.haystackOnly.share}%) commits changed only hs's own files`, lines: few(u.haystackOnly.commits) },
      { name: "keeping", value: `${u.keeping.count} (${u.keeping.share}%) changed only those or the work's pages: register, notes, sprints` },
      { name: "pin-churn", value: `${u.pinChurn.count} pins removed or rewritten with no change but tests and docs`, lines: few(u.pinChurn.commits) },
      { name: "false-failures", value: `${u.gate.falseFailures} of ${u.gate.failures} failed verifies then passed at the same clean revision`, lines: few(u.gate.revisions, (r) => `failed, then passed: ${r}`) },
    ],
  };
}

export interface Offboard {
  /** Files that exist only for hs: deleted by --apply. */
  remove: { path: string; why: string }[];
  /** package.json scripts that call hs, and what each becomes without it (undefined: hs was all it ran). */
  scripts: { name: string; next?: string }[];
  /** Lines elsewhere that call hs: yours to edit; offboard does not guess at a Makefile. */
  edit: { path: string; line: number; text: string }[];
  /** What stays, and reads without hs. */
  keep: { path: string; why: string }[];
  /** This clone's local state, if any. */
  local?: string;
}

const CALLS_HS = /(^|[\s"'`;&|(])(hs|haystack|bunx\s+hs|bun\s+bin\/(hs|haystack))\s+(verify|gate|pins|ratchets|measure|ci|init|run|lint|stats|atlas|register|punchlist)\b|bin\/hs\b/;

/** What leaving Haystack takes, so plain Markdown and tests remain. */
export function offboardPlan(root: string, config: HaystackConfig): Offboard {
  const files = haystackFiles(root, config);
  const why = (f: string) =>
    f === ".haystack"
      ? "Haystack's configuration"
      : f.endsWith(".yml")
        ? "the workflow that runs hs"
        : /census/.test(f)
          ? "a provider's census of IDs"
          : /adoption|haystack-provider/.test(f)
            ? "written by hs adopt provider"
            : "a ratchet or boundary baseline";
  const remove = files.map((path) => ({ path, why: why(path) }));
  let scripts: Offboard["scripts"] = [];
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts?: Record<string, string> };
    scripts = Object.entries(pkg.scripts ?? {})
      .filter(([, v]) => CALLS_HS.test(v))
      .map(([name, v]) => {
        // init chains hs in front of a script it found ("hs verify && script/support check"): take back only that step.
        const rest = v.split("&&").map((x) => x.trim()).filter((x) => x && !CALLS_HS.test(x)).join(" && ");
        return rest ? { name, next: rest } : { name };
      });
  } catch {}
  const tracked = (gitRaw(root, "ls-files") ?? "").split("\n").filter(Boolean);
  const edit: Offboard["edit"] = [];
  for (const f of tracked) {
    if (files.includes(f) || f === "package.json" || !/(^|\/)(Makefile|makefile|GNUmakefile|justfile|Justfile|Taskfile\.ya?ml)$|^\.github\/workflows\/.+\.ya?ml$|\.(sh|toml|cfg)$|^\.pre-commit-config\.yaml$/.test(f)) continue;
    let text = "";
    try {
      text = readFileSync(join(root, f), "utf8");
    } catch {
      continue;
    }
    text.split("\n").forEach((l, i) => CALLS_HS.test(l) && edit.push({ path: f, line: i + 1, text: l.trim() }));
  }
  const keep = [
    ...(config.register?.sources ?? []).filter((s) => existsSync(join(root, s))).map((path) => ({ path, why: "the register: a Markdown table, readable and editable without hs" })),
    ...(config.atlas?.source && existsSync(join(root, config.atlas.source)) ? [{ path: config.atlas.source, why: "the atlas: Markdown; each pin line names the test that proves it" }] : []),
    { path: "your tests", why: "pins point at them; they run as they always did" },
  ];
  const dir = haystackDir(root);
  return { remove, scripts, edit, keep, ...(dir && existsSync(dir) ? { local: dir } : {}) };
}

/** Removes what the plan says hs alone needs. It changes the working tree only; committing is yours. */
export function offboard(root: string, plan: Offboard): void {
  for (const r of plan.remove) rmSync(join(root, r.path), { force: true });
  if (plan.scripts.length) {
    const path = join(root, "package.json");
    const raw = readFileSync(path, "utf8");
    const pkg = JSON.parse(raw) as { scripts?: Record<string, string> };
    for (const s of plan.scripts) if (pkg.scripts) s.next ? (pkg.scripts[s.name] = s.next) : delete pkg.scripts[s.name];
    const indent = /^\{\n([ \t]+)/.exec(raw)?.[1] ?? "  ";
    writeFileSync(path, `${JSON.stringify(pkg, null, indent)}\n`);
  }
  if (plan.local) rmSync(plan.local, { recursive: true, force: true });
}

export function renderOffboard(p: Offboard, applied: boolean): string {
  const out = [applied ? "Offboarded. The working tree changed; review and commit it yourself." : "To leave Haystack (hs offboard --apply removes the first two groups):", ""];
  out.push(applied ? "removed" : "remove");
  for (const r of p.remove) out.push(`  ${r.path.padEnd(36)} ${r.why}`);
  if (p.local) out.push(`  ${p.local.padEnd(36)} this clone's local state (not tracked)`);
  for (const s of p.scripts) out.push(`  package.json scripts.${s.name.padEnd(22)} ${s.next ? `the hs step (leaves "${s.next}")` : "runs only hs"}`);
  if (p.edit.length) out.push("", "edit by hand (lines that call hs):", ...p.edit.map((e) => `  ${e.path}:${e.line}  ${e.text}`));
  out.push("", "keep (it reads without hs)", ...p.keep.map((k) => `  ${k.path.padEnd(36)} ${k.why}`));
  return out.join("\n");
}
