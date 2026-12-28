// GitHub issues and the register (NS-457). An item keeps the issue it came from in its words, as `(issue #14)`; the `issue`
// field reads it back (`hs register --where "issue = 14"`). Only `register add --from-issue`, `register issues --refresh` and
// `facts refresh github` call GitHub, and nothing here writes to it: answering an issue is a person's act. Which issues are open is
// kept as it was last seen (NS-794), so a read can name those that no item answers, and says when GitHub was asked.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { commonDirOf } from "./gitmemo.ts";
import { repoOf } from "./pulls.ts";
import { issuesIn, isDelivered } from "./register-item.ts";
import type { Item } from "./register.ts";

type Fetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;
export interface GithubOptions { env?: Record<string, string | undefined>; fetch?: Fetch; now?: Date }
export interface Issue { number: number; title: string; state: string; labels: string[] }

/** GitHub text is untrusted: one line, with no control characters, that cannot name another issue or break a table. */
const plain = (s: unknown) => String(s ?? "").replace(/[\x00-\x1f\x7f-\x9f|]+/g, " ").replace(/\bissue #(?=\d)/gi, "issue ").trim().slice(0, 200);

async function get(root: string, path: string, what: string, o: GithubOptions): Promise<unknown> {
  const env = o.env ?? process.env;
  const repo = repoOf(root);
  if (!repo) throw new Error("origin is not a github.com remote, so there is no issue to read");
  if (env.HAYSTACK_OFFLINE === "1" && !o.fetch) throw new Error(`${what} not read (offline)`);
  const token = env.GITHUB_TOKEN || env.GH_TOKEN;
  const res = await (o.fetch ?? fetch)(`https://api.github.com/repos/${repo}/issues${path}`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "haystack", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`${what} not read: GitHub answered ${res.status}${res.status === 404 && !token ? " (a private repository needs GITHUB_TOKEN or GH_TOKEN)" : ""}`);
  return res.json();
}

/** The open issues as GitHub last gave them. `newest`: the highest number it had then; `whole`: false where there were more than were read. */
export interface IssuesSeen { observed_at: string; newest: number; whole: boolean; open: { number: number; title: string; author: string; opened: string }[] }
/** The most pages of open issues read. */
const PAGES = 10;
const seenFile = (root: string) => join(commonDirOf(root) ?? join(root, ".git"), "haystack", "issues.json");

export function issuesSeen(root: string): IssuesSeen | undefined {
  try {
    return JSON.parse(readFileSync(seenFile(root), "utf8")) as IssuesSeen;
  } catch {
    return undefined;
  }
}

/** Asks GitHub which issues are open, and keeps the answer. A look that fails throws and leaves the last one. */
export async function lookAtIssues(root: string, o: GithubOptions = {}): Promise<IssuesSeen> {
  type Raw = { number: number; title?: string; user?: { login?: string }; created_at?: string; pull_request?: unknown };
  const what = "the open issues were";
  const last = (await get(root, "?state=all&per_page=1", what, o)) as Raw[];
  const open: Raw[] = [];
  let whole = false;
  for (let page = 1; page <= PAGES && !whole; page++) {
    const got = (await get(root, `?state=open&per_page=100&page=${page}`, what, o)) as Raw[];
    open.push(...got);
    whole = got.length < 100;
  }
  const seen: IssuesSeen = {
    observed_at: (o.now ?? new Date()).toISOString(),
    newest: Math.max(0, ...last.map((i) => i.number), ...open.map((i) => i.number)),
    whole,
    open: open.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: plain(i.title), author: plain(i.user?.login), opened: plain(i.created_at) })),
  };
  mkdirSync(dirname(seenFile(root)), { recursive: true });
  writeFileSync(seenFile(root), JSON.stringify(seen));
  return seen;
}

/** The open issues that no item names, the newest first. */
export function unanswered(seen: IssuesSeen | undefined, items: Item[]): IssuesSeen["open"] {
  const named = new Set(items.flatMap((i) => issuesIn(i.what)));
  return (seen?.open ?? []).filter((i) => !named.has(String(i.number))).sort((a, b) => b.number - a.number);
}

export async function readIssue(root: string, n: number, o: GithubOptions = {}): Promise<Issue> {
  const i = (await get(root, `/${n}`, `issue #${n} was`, o)) as { title?: string; state?: string; labels?: { name?: string }[]; pull_request?: unknown };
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

/** What GitHub had of each when it was asked. One made since then, or past what was read, is not known. */
export function withState(rows: IssueRow[], seen: IssuesSeen | undefined): IssueRow[] {
  const open = new Map(seen?.open.map((i) => [i.number, i]));
  return rows.map((r) => {
    const i = open.get(r.issue);
    return i ? { ...r, state: "open", title: i.title } : seen?.whole && r.issue <= seen.newest ? { ...r, state: "closed" } : r;
  });
}

export function renderIssues(rows: IssueRow[], seen?: IssuesSeen, waits: IssuesSeen["open"] = [], ago = ""): string {
  const unfiled = waits.length ? [`${waits.length} open on GitHub that no item answers (hs register add --from-issue N files one):`, ...waits.map((i) => `#${String(i.number).padEnd(5)} ${i.title}  (${i.author}, ${i.opened.slice(0, 10)})`), ...(rows.length ? [""] : [])] : [];
  if (!rows.length && unfiled.length) return unfiled.join("\n");
  if (!rows.length) return 'no item names an issue: hs register add --from-issue N files one, or write "(issue #N)" in its words';
  const waiting = rows.filter((r) => r.answerable && r.state !== "closed");
  const said = (r: IssueRow) => (r.open.length ? `${r.open.length} of ${r.items.length} not closed: ${r.open.join(" ")}` : r.state === "closed" ? "closed on GitHub" : `can be answered: ${r.delivered} of ${r.items.length} delivered: ${r.items.join(" ")}`);
  return [...unfiled, ...rows.map((r) => `#${String(r.issue).padEnd(5)} ${said(r)}${r.title ? `  ${r.title}` : ""}`), `${waiting.length} of ${rows.length} issues can be answered${seen ? ` (GitHub was asked ${ago})` : " (hs register issues --refresh asks GitHub which are still open, and for those no item answers)"}`].join("\n");
}
