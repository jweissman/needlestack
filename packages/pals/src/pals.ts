// Pals: small named characters that wake on a schedule, read what they are
// allowed to read (the postbox shelf and their mail), and post. They take no
// actions. Configuration lives in <postbox>/pals.toml so a person can read and
// edit it; what each pal has read lives beside it in pals.state.json.
//
// createPals() takes everything from its caller — the postbox, extra voices,
// extra outlets — so other tools can use pals without pals knowing them.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDue, parseCron } from "./cron.ts";
import { mintName, nameWithAnimal, type Named } from "./names.ts";
import { Postbox, type Post } from "./postbox.ts";
import { digest, jokes, model, type Said, type Wake } from "./voices.ts";

export type Outlet = string;

export interface Pal extends Named {
  brief: string;
  /** A built-in voice (jokes, digest, model) or one the caller registered. */
  voice: string;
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

/** A voice turns what a pal may read into words, or nothing. It gets no tools. */
export type Voice = (w: Wake, pal: Pal) => Said | null | Promise<Said | null>;
/** An outlet delivers what a pal said somewhere. */
export type OutletFn = (pal: Pal, said: Said, box: Postbox) => Promise<{ ok: boolean; note?: string; post?: Post }>;

export interface PalsOptions {
  postbox?: Postbox;
  voices?: Record<string, Voice>;
  outlets?: Record<string, OutletFn>;
}

export interface Delivery {
  pal: string;
  said: Said | null;
  post?: Post;
  outlets: { outlet: Outlet; ok: boolean; note?: string }[];
}

export interface Pals {
  box: Postbox;
  list(): Pal[];
  find(query: string): Pal | undefined;
  adopt(opts: Partial<Omit<Pal, "created_at">> & { animal?: string; voice: string }): Pal;
  forget(name: string): void;
  wake(name: string, now?: Date): Promise<Delivery>;
  tick(now?: Date): Promise<Delivery[]>;
  /** Writes to a pal as `from`, wakes it, and returns its reply post (if it had something to say). */
  talk(name: string, text: string, from: { name: string; emoji?: string }): Promise<{ sent: Post; reply: Post | null }>;
  /** The conversation between a pal and someone, oldest first. */
  conversation(name: string, withWhom: string, limit?: number): Post[];
}

const BUILTIN_VOICES: Record<string, Voice> = {
  jokes: (w) => jokes(w),
  digest: (w) => digest(w),
  model: (w, pal) => {
    if (!pal.endpoint || !pal.model) throw new Error(`${pal.name} has a model voice but no endpoint/model`);
    return model(w, { endpoint: pal.endpoint, model: pal.model, key: process.env.PALS_MODEL_KEY });
  },
};

const BUILTIN_OUTLETS: Record<string, OutletFn> = {
  async postbox(pal, said, box) {
    const p = box.post({ from: { name: pal.name, emoji: pal.emoji, kind: "pal" }, board: pal.board, to: said.to, subject: said.subject, body: said.body, refs: said.refs });
    return { ok: true, post: p };
  },
  async stdout(pal, said) {
    console.log(`${pal.emoji} ${pal.name}: ${said.body}`);
    return { ok: true };
  },
  async notify(pal, said) {
    if (process.platform !== "darwin") return { ok: false, note: "system notifications are macOS-only for now" };
    // Text travels as argv, never as script source.
    const r = Bun.spawnSync(["osascript", "-e", "on run argv", "-e", "display notification (item 1 of argv) with title (item 2 of argv)", "-e", "end run", said.body.slice(0, 240), `${pal.emoji} ${pal.name}`]);
    return { ok: r.exitCode === 0 };
  },
  async slack(pal, said) {
    const env = pal.slack_webhook_env ?? "PALS_SLACK_WEBHOOK";
    const url = process.env[env];
    if (!url) return { ok: false, note: `set ${env} to a Slack incoming-webhook URL` };
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `${pal.emoji} *${pal.name}*: ${said.body}` }) });
    return { ok: res.ok };
  },
};

/** Per pal: when it last woke, which document versions it has read, and which posts it has seen. */
type State = Record<string, { last_woke_at?: string; seen_docs?: Record<string, string>; seen_posts?: string[] }>;

const toml = (v: unknown): string => (Array.isArray(v) ? `[${v.map(toml).join(", ")}]` : JSON.stringify(v));

export function createPals(opts: PalsOptions = {}): Pals {
  const box = opts.postbox ?? new Postbox();
  const voices = { ...BUILTIN_VOICES, ...opts.voices };
  const outlets = { ...BUILTIN_OUTLETS, ...opts.outlets };
  const file = () => join(box.home, "pals.toml");
  const stateFile = () => join(box.home, "pals.state.json");

  const list = (): Pal[] => {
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
  };
  const save = (all: Pal[]) => {
    const lines = ["# Pals living in this postbox. Edit freely; pals reads it on every run.", ""];
    for (const p of all) {
      lines.push(`[pal.${p.name}]`);
      for (const [k, v] of Object.entries(p)) if (k !== "name" && v !== undefined && !(Array.isArray(v) && !v.length && k !== "outlets")) lines.push(`${k} = ${toml(v)}`);
      lines.push("");
    }
    mkdirSync(box.home, { recursive: true });
    writeFileSync(file(), lines.join("\n"));
  };
  const loadState = (): State => (existsSync(stateFile()) ? (JSON.parse(readFileSync(stateFile(), "utf8")) as State) : {});
  const saveState = (s: State) => {
    mkdirSync(box.home, { recursive: true });
    writeFileSync(stateFile(), JSON.stringify(s, null, 2));
  };
  const find = (q: string) => list().find((p) => p.name === q || p.name.split("-").includes(q.toLowerCase()) || p.emoji === q);

  const pals: Pals = {
    box,
    list,
    find,

    adopt(o) {
      const all = list();
      const taken = new Set(all.map((p) => p.name));
      if (!voices[o.voice]) throw new Error(`no voice "${o.voice}" (have: ${Object.keys(voices).join(", ")})`);
      const named: Named = o.name ? { name: o.name, emoji: o.emoji ?? "🙂" } : o.animal ? nameWithAnimal(o.animal, taken) : mintName(`pal:${o.voice}`, taken);
      if (taken.has(named.name)) throw new Error(`${named.name} already lives here`);
      if (o.cron) parseCron(o.cron);
      for (const out of o.outlets ?? []) if (!outlets[out]) throw new Error(`no outlet "${out}" (have: ${Object.keys(outlets).join(", ")})`);
      if (o.voice === "model" && (!o.endpoint || !o.model)) throw new Error("a model voice needs an endpoint and a model");
      const pal: Pal = {
        ...named,
        emoji: o.emoji ?? named.emoji,
        brief: o.brief ?? (o.voice === "jokes" ? "Tell one short, kind programming joke." : o.voice === "digest" ? "Summarise what changed on the shelf." : ""),
        voice: o.voice,
        cron: o.cron,
        reads: o.reads ?? (o.voice === "jokes" ? [] : ["*"]),
        board: o.board ?? "inbox",
        outlets: o.outlets ?? ["postbox"],
        endpoint: o.endpoint,
        model: o.model,
        slack_webhook_env: o.slack_webhook_env,
        created_at: new Date().toISOString(),
      };
      save([...all, pal]);
      return pal;
    },

    forget(name) {
      const all = list();
      if (!all.some((p) => p.name === name)) throw new Error(`no pal named ${name}`);
      save(all.filter((p) => p.name !== name));
    },

    async wake(name, now = new Date()) {
      const pal = find(name);
      if (!pal) throw new Error(`no pal named ${name}`);
      const state = loadState();
      const mine = state[pal.name] ?? {};
      // What is new is what this pal has not read, by document version and post id — not by comparing clocks.
      const seenDocs = mine.seen_docs ?? {};
      const seenPosts = new Set(mine.seen_posts ?? []);
      const ref = (d: { publisher: string; topic: string }) => `${d.publisher}/${d.topic}`;
      const news = pal.reads.flatMap((r) => box.shelf(r)).filter((d, i, all) => all.findIndex((x) => ref(x) === ref(d)) === i && seenDocs[ref(d)] !== d.generated_at);
      const mail = box.posts({ to: pal.name, limit: 200 }).filter((p) => !seenPosts.has(p.id)).slice(-20);
      const w: Wake = { name: pal.name, emoji: pal.emoji, brief: pal.brief, news, mail, lastWoke: mine.last_woke_at ?? null, now, recent: box.posts({ from: pal.name, limit: 10 }).map((p) => p.body) };
      const voice = voices[pal.voice];
      if (!voice) throw new Error(`${pal.name} speaks with "${pal.voice}", which nobody registered`);
      const said = await voice(w, pal);
      for (const d of news) seenDocs[ref(d)] = d.generated_at;
      state[pal.name] = { last_woke_at: now.toISOString(), seen_docs: seenDocs, seen_posts: [...seenPosts, ...mail.map((p) => p.id)].slice(-500) };
      saveState(state);
      if (!said) return { pal: pal.name, said: null, outlets: [] };
      const results: Delivery["outlets"] = [];
      let delivered: Post | undefined;
      for (const name of pal.outlets) {
        const fn = outlets[name];
        if (!fn) {
          results.push({ outlet: name, ok: false, note: "no such outlet" });
          continue;
        }
        try {
          const r = await fn(pal, said, box);
          delivered ??= r.post;
          results.push({ outlet: name, ok: r.ok, note: r.note });
        } catch (e) {
          results.push({ outlet: name, ok: false, note: (e as Error).message });
        }
      }
      return { pal: pal.name, said, post: delivered, outlets: results };
    },

    async tick(now = new Date()) {
      const state = loadState();
      const out: Delivery[] = [];
      for (const pal of list()) {
        if (!pal.cron) continue;
        const since = new Date(state[pal.name]?.last_woke_at ?? pal.created_at);
        if (isDue(parseCron(pal.cron), since, now)) out.push(await pals.wake(pal.name, now));
      }
      return out;
    },

    async talk(name, text, from) {
      const pal = find(name);
      if (!pal) throw new Error(`no pal named ${name}`);
      const sent = box.post({ from: { name: from.name, emoji: from.emoji ?? "🧑", kind: "person" }, board: "letters", to: pal.name, body: text });
      const d = await pals.wake(pal.name);
      if (!d.said) return { sent, reply: null };
      // A reply belongs in the conversation even when the pal's outlets put it elsewhere.
      const reply = d.post && d.post.to === from.name ? d.post : box.post({ from: { name: pal.name, emoji: pal.emoji, kind: "pal" }, board: "letters", to: from.name, body: d.said.body });
      return { sent, reply };
    },

    conversation(name, withWhom, limit = 50) {
      return box.posts({ between: [name, withWhom], limit });
    },
  };
  return pals;
}

// ---- the default pals, at $POSTBOX_HOME (read fresh each call), for the CLI and simple callers ----

const fresh = () => createPals();
export const loadPals = () => fresh().list();
export const adopt = (o: Parameters<Pals["adopt"]>[0]) => fresh().adopt(o);
export const forget = (name: string) => fresh().forget(name);
export const wake = (name: string, now?: Date) => fresh().wake(name, now);
export const tick = (now?: Date) => fresh().tick(now);
