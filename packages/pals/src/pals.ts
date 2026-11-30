// Pals: small named characters that wake on a schedule, read what they are
// allowed to read (the postbox shelf and their mail), and post. They take no
// actions. Configuration lives in $POSTBOX_HOME/pals.toml so a person can read
// and edit it; when each last woke lives beside it in pals.state.json.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDue, parseCron } from "./cron.ts";
import { mintName, nameWithAnimal, type Named } from "./names.ts";
import { home, post, posts, shelf, type Post } from "./postbox.ts";
import { digest, jokes, model, type Said, type Wake } from "./voices.ts";

export type Outlet = "postbox" | "stdout" | "notify" | "slack";

export interface Pal extends Named {
  brief: string;
  voice: "jokes" | "digest" | "model";
  cron?: string;
  reads: string[];
  board: string;
  outlets: Outlet[];
  endpoint?: string;
  model?: string;
  /** Name of an environment variable holding a Slack incoming-webhook URL. */
  slack_webhook_env?: string;
  created_at: string;
}

const file = () => join(home(), "pals.toml");
const stateFile = () => join(home(), "pals.state.json");

export function loadPals(): Pal[] {
  if (!existsSync(file())) return [];
  const parsed = Bun.TOML.parse(readFileSync(file(), "utf8")) as { pal?: Record<string, Omit<Pal, "name">> };
  return Object.entries(parsed.pal ?? {}).map(([name, p]) => ({
    ...p,
    name,
    reads: p.reads ?? [],
    board: p.board ?? "inbox",
    outlets: p.outlets ?? ["postbox"],
    brief: p.brief ?? "",
  }));
}

const toml = (v: unknown): string => (Array.isArray(v) ? `[${v.map(toml).join(", ")}]` : JSON.stringify(v));

export function savePals(pals: Pal[]) {
  const lines = ["# Pals living in this postbox. Edit freely; `pals` reads it on every run.", ""];
  for (const p of pals) {
    lines.push(`[pal.${p.name}]`);
    for (const [k, v] of Object.entries(p)) if (k !== "name" && v !== undefined && !(Array.isArray(v) && !v.length && k !== "outlets")) lines.push(`${k} = ${toml(v)}`);
    lines.push("");
  }
  mkdirSync(home(), { recursive: true });
  writeFileSync(file(), lines.join("\n"));
}

/** Per pal: when it last woke, which document versions it has read, and which posts it has seen. */
type State = Record<string, { last_woke_at?: string; seen_docs?: Record<string, string>; seen_posts?: string[] }>;
const loadState = (): State => (existsSync(stateFile()) ? (JSON.parse(readFileSync(stateFile(), "utf8")) as State) : {});
const saveState = (s: State) => {
  mkdirSync(home(), { recursive: true });
  writeFileSync(stateFile(), JSON.stringify(s, null, 2));
};

export function adopt(opts: Partial<Omit<Pal, "created_at">> & { animal?: string; voice: Pal["voice"] }): Pal {
  const pals = loadPals();
  const taken = new Set(pals.map((p) => p.name));
  const named: Named = opts.name
    ? { name: opts.name, emoji: opts.emoji ?? "🙂" }
    : opts.animal
      ? nameWithAnimal(opts.animal, taken)
      : mintName(`pal:${opts.voice}`, taken);
  if (taken.has(named.name)) throw new Error(`${named.name} already lives here`);
  if (opts.cron) parseCron(opts.cron);
  if (opts.voice === "model" && (!opts.endpoint || !opts.model)) throw new Error("a model voice needs --endpoint and --model");
  const pal: Pal = {
    ...named,
    emoji: opts.emoji ?? named.emoji,
    brief: opts.brief ?? (opts.voice === "jokes" ? "Tell one short, kind programming joke." : opts.voice === "digest" ? "Summarise what changed on the shelf." : ""),
    voice: opts.voice,
    cron: opts.cron,
    reads: opts.reads ?? (opts.voice === "jokes" ? [] : ["*"]),
    board: opts.board ?? "inbox",
    outlets: opts.outlets ?? ["postbox"],
    endpoint: opts.endpoint,
    model: opts.model,
    slack_webhook_env: opts.slack_webhook_env,
    created_at: new Date().toISOString(),
  };
  savePals([...pals, pal]);
  return pal;
}

export function forget(name: string) {
  const pals = loadPals();
  if (!pals.some((p) => p.name === name)) throw new Error(`no pal named ${name}`);
  savePals(pals.filter((p) => p.name !== name));
}

export interface Delivery {
  pal: string;
  said: Said | null;
  post?: Post;
  outlets: { outlet: Outlet; ok: boolean; note?: string }[];
}

async function deliver(pal: Pal, said: Said): Promise<{ post?: Post; outlets: Delivery["outlets"] }> {
  const results: Delivery["outlets"] = [];
  let p: Post | undefined;
  for (const outlet of pal.outlets) {
    try {
      if (outlet === "postbox") {
        p = post({ from: { name: pal.name, emoji: pal.emoji, kind: "pal" }, board: pal.board, to: said.to, subject: said.subject, body: said.body, refs: said.refs });
        results.push({ outlet, ok: true });
      } else if (outlet === "stdout") {
        console.log(`${pal.emoji} ${pal.name}: ${said.body}`);
        results.push({ outlet, ok: true });
      } else if (outlet === "notify") {
        if (process.platform !== "darwin") {
          results.push({ outlet, ok: false, note: "system notifications are macOS-only for now" });
          continue;
        }
        // Text travels as argv, never as script source.
        const r = Bun.spawnSync(["osascript", "-e", "on run argv", "-e", "display notification (item 1 of argv) with title (item 2 of argv)", "-e", "end run", said.body.slice(0, 240), `${pal.emoji} ${pal.name}`]);
        results.push({ outlet, ok: r.exitCode === 0 });
      } else if (outlet === "slack") {
        const url = process.env[pal.slack_webhook_env ?? "PALS_SLACK_WEBHOOK"];
        if (!url) {
          results.push({ outlet, ok: false, note: `set ${pal.slack_webhook_env ?? "PALS_SLACK_WEBHOOK"} to a Slack incoming-webhook URL` });
          continue;
        }
        const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `${pal.emoji} *${pal.name}*: ${said.body}` }) });
        results.push({ outlet, ok: res.ok });
      }
    } catch (e) {
      results.push({ outlet, ok: false, note: (e as Error).message });
    }
  }
  return { post: p, outlets: results };
}

/** Wakes one pal: gather what it may read, let its voice speak, deliver. */
export async function wake(name: string, now = new Date()): Promise<Delivery> {
  const pal = loadPals().find((p) => p.name === name);
  if (!pal) throw new Error(`no pal named ${name}`);
  const state = loadState();
  const mine = state[name] ?? {};
  const last = mine.last_woke_at ?? null;
  // What is new is what this pal has not read, by document version and post id — not by comparing clocks.
  const seenDocs = mine.seen_docs ?? {};
  const seenPosts = new Set(mine.seen_posts ?? []);
  const ref = (d: { publisher: string; topic: string }) => `${d.publisher}/${d.topic}`;
  const news = pal.reads
    .flatMap((r) => shelf(r))
    .filter((d, i, all) => all.findIndex((x) => ref(x) === ref(d)) === i && seenDocs[ref(d)] !== d.generated_at);
  const mail = posts({ to: pal.name, limit: 200 }).filter((p) => !seenPosts.has(p.id)).slice(-20);
  const w: Wake = { name: pal.name, emoji: pal.emoji, brief: pal.brief, news, mail, lastWoke: last, now, recent: posts({ from: pal.name, limit: 10 }).map((p) => p.body) };
  const said =
    pal.voice === "jokes" ? jokes(w)
    : pal.voice === "digest" ? digest(w)
    : await model(w, { endpoint: pal.endpoint!, model: pal.model!, key: process.env.PALS_MODEL_KEY });
  for (const d of news) seenDocs[ref(d)] = d.generated_at;
  state[name] = { last_woke_at: now.toISOString(), seen_docs: seenDocs, seen_posts: [...seenPosts, ...mail.map((p) => p.id)].slice(-500) };
  saveState(state);
  if (!said) return { pal: name, said: null, outlets: [] };
  return { pal: name, said, ...(await deliver(pal, said)) };
}

/** Wakes every pal whose cron has come round since it last woke (or was adopted). */
export async function tick(now = new Date()): Promise<Delivery[]> {
  const state = loadState();
  const out: Delivery[] = [];
  for (const pal of loadPals()) {
    if (!pal.cron) continue;
    const since = new Date(state[pal.name]?.last_woke_at ?? pal.created_at);
    if (isDue(parseCron(pal.cron), since, now)) out.push(await wake(pal.name, now));
  }
  return out;
}
