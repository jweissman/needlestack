// GitHub observer: open PRs with their checks and reviews, as sourced
// observations. GitHub stays authoritative; a snapshot carries where it came
// from and when, and is only "fresh" for a short window after that.

import type { Store } from "./store.ts";

export const GITHUB_FRESH_MS = 10 * 60_000;

export interface PullObservation {
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  head: string;
  updated_at: string;
  checks: { name: string; status: string; conclusion: string | null }[];
  /** Latest review state per reviewer (APPROVED, CHANGES_REQUESTED, COMMENTED…). */
  reviews: { by: string; state: string; at: string }[];
}

export interface GitHubSnapshot {
  source: string;
  observed_at: string;
  pulls: PullObservation[];
}

type Fetch = (url: string, init: { headers: Record<string, string> }) => Promise<Response>;

export async function observeGitHub(
  repo: string,
  opts: { token?: string; fetch?: Fetch; api?: string; now?: () => Date } = {},
): Promise<GitHubSnapshot> {
  const api = opts.api ?? "https://api.github.com";
  const get = async <T>(path: string): Promise<T> => {
    const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "space-needle" };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    const res = await (opts.fetch ?? fetch)(`${api}${path}`, { headers });
    if (!res.ok) throw new Error(`GitHub ${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  };
  const observed_at = (opts.now?.() ?? new Date()).toISOString();
  type Pull = { number: number; title: string; html_url: string; draft?: boolean; user: { login: string }; head: { sha: string }; updated_at: string };
  type Review = { user: { login: string } | null; state: string; submitted_at: string };
  type CheckRuns = { check_runs: { name: string; status: string; conclusion: string | null }[] };
  const pulls = await get<Pull[]>(`/repos/${repo}/pulls?state=open&per_page=30`);
  return {
    source: `github:${repo}`,
    observed_at,
    pulls: await Promise.all(
      pulls.map(async (p) => {
        const [reviews, checks] = await Promise.all([
          get<Review[]>(`/repos/${repo}/pulls/${p.number}/reviews?per_page=100`),
          get<CheckRuns>(`/repos/${repo}/commits/${p.head.sha}/check-runs?per_page=100`),
        ]);
        const latest = new Map<string, { by: string; state: string; at: string }>();
        for (const r of reviews) if (r.user && r.state !== "PENDING") latest.set(r.user.login, { by: r.user.login, state: r.state, at: r.submitted_at });
        return {
          number: p.number,
          title: p.title,
          url: p.html_url,
          author: p.user.login,
          draft: p.draft ?? false,
          head: p.head.sha,
          updated_at: p.updated_at,
          checks: checks.check_runs.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion })),
          reviews: [...latest.values()],
        };
      }),
    ),
  };
}

/** A snapshot is fresh only within GITHUB_FRESH_MS of its observation; older ones must not read as live state. */
export function fresh(s: { observed_at: string }, now = new Date(), maxAgeMs = GITHUB_FRESH_MS): boolean {
  return now.getTime() - Date.parse(s.observed_at) <= maxAgeMs;
}

/** One-line traffic summary of a PR: checks and reviews. */
export function pullStatus(p: PullObservation): string {
  const failing = p.checks.filter((c) => c.conclusion && !["success", "neutral", "skipped"].includes(c.conclusion));
  const pending = p.checks.filter((c) => c.status !== "completed");
  const checks = !p.checks.length ? "no checks" : failing.length ? `${failing.length} failing (${failing.map((c) => c.name).join(", ")})` : pending.length ? `${pending.length} pending` : "checks pass";
  const states = p.reviews.map((r) => r.state);
  const review = states.includes("CHANGES_REQUESTED") ? "changes requested" : states.includes("APPROVED") ? "approved" : "no approval";
  return `${p.draft ? "draft · " : ""}${checks} · ${review}`;
}

export async function refreshGitHub(store: Store, repo: string, opts: Parameters<typeof observeGitHub>[1] = {}): Promise<GitHubSnapshot> {
  const snapshot = await observeGitHub(repo, opts);
  store.recordObservation(snapshot.source, snapshot.observed_at, snapshot);
  return snapshot;
}
