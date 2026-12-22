// GitHub issues and the register (NS-457). An item keeps the issue it came from in its words, as `(issue #14)`; the `issue`
// field reads it back (`hs register --where "issue = 14"`). Only `register add --from-issue` and `register issues --refresh`
// call GitHub, and nothing here writes to it: answering an issue is a person's act.

import { repoOf } from "./pulls.ts";
import { issuesIn, isDelivered, type Item } from "./register.ts";

type Fetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;
export interface GithubOptions { env?: Record<string, string | undefined>; fetch?: Fetch }
export interface Issue { number: number; title: string; state: string; labels: string[] }

/** GitHub text is untrusted: one line, with no control characters, that cannot name another issue or break a table. */
const plain = (s: unknown) => String(s ?? "").replace(/[\x00-\x1f\x7f-\x9f|]+/g, " ").replace(/\bissue #(?=\d)/gi, "issue ").trim().slice(0, 200);

export async function readIssue(root: string, n: number, o: GithubOptions = {}): Promise<Issue> {
  const env = o.env ?? process.env;
  const repo = repoOf(root);
  if (!repo) throw new Error("origin is not a github.com remote, so there is no issue to read");
  if (env.HAYSTACK_OFFLINE === "1" && !o.fetch) throw new Error(`issue #${n} was not read (offline)`);
  const token = env.GITHUB_TOKEN || env.GH_TOKEN;
  const res = await (o.fetch ?? fetch)(`https://api.github.com/repos/${repo}/issues/${n}`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "haystack", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`GitHub issue #${n}: ${res.status}${res.status === 404 && !token ? " (a private repository needs GITHUB_TOKEN or GH_TOKEN)" : ""}`);
  const i = (await res.json()) as { title?: string; state?: string; labels?: { name?: string }[]; pull_request?: unknown };
  if (i.pull_request) throw new Error(`#${n} is a pull request, not an issue`);
  return { number: n, title: plain(i.title), state: plain(i.state), labels: (i.labels ?? []).map((l) => plain(l.name).toLowerCase()) };
}

/** An item's words and kind from an issue; what the person typed wins. The link is always there. */
export function itemFrom(i: Issue, said: { what?: string; kind?: string }): { what: string; kind: string } {
  const what = said.what ?? i.title;
  return { what: issuesIn(what).includes(String(i.number)) ? what : `${what} (issue #${i.number})`, kind: said.kind ?? (i.labels.includes("bug") ? "defect" : "requirement") };
}

export interface IssueRow { issue: number; items: string[]; open: string[]; /** Every item is closed. */ answerable: boolean; delivered: number; /** On GitHub, when it was asked. */ state?: string; title?: string }

/** Pure. The issues items came from, those that can be answered first. */
export function issueRows(items: Item[]): IssueRow[] {
  const by = new Map<number, Item[]>();
  for (const i of items) for (const n of issuesIn(i.what)) by.set(Number(n), [...(by.get(Number(n)) ?? []), i]);
  return [...by]
    .map(([issue, own]) => {
      const open = own.filter((i) => i.state !== "closed").map((i) => i.id);
      return { issue, items: own.map((i) => i.id), open, answerable: !open.length, delivered: own.filter(isDelivered).length };
    })
    .sort((a, b) => Number(b.answerable) - Number(a.answerable) || a.issue - b.issue);
}

/** Asks GitHub about the answerable ones: an issue already closed there needs no answer. */
export async function withState(root: string, rows: IssueRow[], o: GithubOptions = {}): Promise<IssueRow[]> {
  return Promise.all(rows.map(async (r) => {
    if (!r.answerable) return r;
    const i = await readIssue(root, r.issue, o);
    return { ...r, state: i.state, title: i.title };
  }));
}

export function renderIssues(rows: IssueRow[]): string {
  if (!rows.length) return 'no item names an issue: hs register add --from-issue N files one, or write "(issue #N)" in its words';
  const waiting = rows.filter((r) => r.answerable && r.state !== "closed");
  const said = (r: IssueRow) => (r.open.length ? `${r.open.length} of ${r.items.length} open: ${r.open.join(" ")}` : r.state === "closed" ? "closed on GitHub" : `can be answered: ${r.delivered} of ${r.items.length} delivered: ${r.items.join(" ")}`);
  const asked = rows.some((r) => r.state);
  return [...rows.map((r) => `#${String(r.issue).padEnd(5)} ${said(r)}${r.title ? `  ${r.title}` : ""}`), `${waiting.length} of ${rows.length} issues can be answered${asked ? "" : " (hs register issues --refresh asks GitHub which are still open)"}`].join("\n");
}
