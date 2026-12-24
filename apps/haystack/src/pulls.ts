// Open pull requests as a recorded observation (NS-638, docs/decisions/2026-12-17-needle-capabilities.md). Only `hs ci --pulls --refresh`
// collects (it calls GitHub); reads show what was recorded, with its source, age and the command that refreshes it.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { since } from "./execute.ts";
import { gitText } from "./git.ts";
import { gitDirOf } from "./gitmemo.ts";

export const PULLS_FRESH_MS = 10 * 60_000;
export const REFRESH = "hs ci --pulls --refresh";
const MAX_PULLS = 20;

export interface Pull { number: number; title: string; author: string; draft: boolean; checks: string; reviews: string[] }
export interface PullsObservation { source: string; observed_at: string; pulls: Pull[] }
type Fetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;
/** GitHub text is untrusted: no control characters reach a terminal. */
const plain = (s: unknown) => String(s ?? "").replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

const file = (root: string) => join(gitDirOf(root) ?? join(root, ".git"), "haystack", "pulls.json");

export function readPulls(root: string): PullsObservation | undefined {
  try {
    return JSON.parse(readFileSync(file(root), "utf8")) as PullsObservation;
  } catch {
    return undefined;
  }
}

/** owner/name from the origin remote, or undefined. */
export function repoOf(root: string): string | undefined {
  return /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?$/.exec(gitText(root, "remote", "get-url", "origin") ?? "")?.[1];
}

/** Collect: one list call, then checks and reviews for at most MAX_PULLS. Says why and records nothing when it cannot. */
export async function refreshPulls(root: string, opts: { env?: Record<string, string | undefined>; fetch?: Fetch; now?: Date } = {}): Promise<{ ok: boolean; message: string }> {
  const token = (opts.env ?? process.env).GITHUB_TOKEN || (opts.env ?? process.env).GH_TOKEN;
  if (!token) return { ok: false, message: "no GITHUB_TOKEN or GH_TOKEN in the environment: nothing recorded" };
  const repo = repoOf(root);
  if (!repo) return { ok: false, message: "origin is not a github.com remote: nothing recorded" };
  const headers = { accept: "application/vnd.github+json", "user-agent": "haystack", authorization: `Bearer ${token}` };
  const get = async (path: string) => {
    const res = await (opts.fetch ?? fetch)(`https://api.github.com/repos/${repo}${path}`, { headers, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`GitHub ${path}: ${res.status}`);
    return (await res.json()) as any;
  };
  try {
    const open = (await get("/pulls?state=open&per_page=30")).slice(0, MAX_PULLS) as any[];
    const pulls = await Promise.all(open.map(async (p): Promise<Pull> => {
      const [runs, reviews] = await Promise.all([get(`/commits/${p.head.sha}/check-runs?per_page=100`), get(`/pulls/${p.number}/reviews?per_page=100`)]);
      const bad = (runs.check_runs as any[]).filter((c) => c.status !== "completed" || !["success", "neutral", "skipped"].includes(c.conclusion));
      const latest = new Map<string, string>();
      for (const r of reviews as any[]) if (r.user && r.state !== "PENDING") latest.set(r.user.login, plain(r.state));
      return { number: p.number, title: plain(p.title), author: plain(p.user?.login), draft: !!p.draft, checks: !runs.check_runs.length ? "no checks" : bad.length ? `${bad.length} not passing` : "checks pass", reviews: [...latest.values()] };
    }));
    const snap: PullsObservation = { source: `github:${repo}`, observed_at: (opts.now ?? new Date()).toISOString(), pulls };
    mkdirSync(join(file(root), ".."), { recursive: true });
    writeFileSync(file(root), JSON.stringify(snap));
    return { ok: true, message: `recorded ${pulls.length} open pull request${pulls.length === 1 ? "" : "s"} from ${snap.source}` };
  } catch (e) {
    return { ok: false, message: `could not reach GitHub (${(e as Error).message}): the previous observation is kept` };
  }
}

/** The recorded observation in words: source, age, staleness and the refresh command; or that none exists. */
export function renderPulls(root: string, now = new Date()): string[] {
  const s = readPulls(root);
  if (!s) return [`pull requests: not observed; \`${REFRESH}\` observes them`];
  const age = now.getTime() - Date.parse(s.observed_at);
  const head = `pull requests: ${s.pulls.length} open, observed ${since(s.observed_at, now.getTime())} from ${s.source}${age > PULLS_FRESH_MS ? `; stale, \`${REFRESH}\` refreshes` : ""}`;
  return [head, ...s.pulls.map((p) => `  #${p.number} ${p.draft ? "draft · " : ""}${p.checks} · ${p.reviews.includes("CHANGES_REQUESTED") ? "changes requested" : p.reviews.includes("APPROVED") ? "approved" : "no approval"}  ${p.title} (${p.author})`)];
}
