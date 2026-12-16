// Pals: small named characters that wake on a schedule, chat, and post. On
// their own they take no actions. Configuration lives in <postbox>/pals.toml
// so a person can read and edit it; what each pal has read lives beside it in
// pals.state.json, and bindings (tokens other systems use to speak through a
// pal) in pals.bindings.json.
//
// createPals() takes everything from its caller — the postbox, extra voices,
// extra outlets, a model client — so other tools can use pals without pals
// knowing them.

import { CHARACTERS } from "./characters.ts";
import { headlines } from "./idle.ts";
import { asksSomething, consult } from "./library.ts";
import { selector } from "../../../packages/lang/src/select.ts";
import { COMMON_POWERS, OWN_POWERS, POWER_FACES, Spaces, splitPowers, Todos } from "./spaces.ts";
import { THEMES } from "./themes.ts";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDue, parseCron } from "../../../packages/postbox/src/cron.ts";
import { mintName, nameWithAnimal, type Named } from "../../../packages/postbox/src/names.ts";
import { describeLobby, lobby } from "../../../packages/postbox/src/lobby.ts";
import { Postbox, type Post } from "../../../packages/postbox/src/postbox.ts";
import { asksProject, wantsSheets, asksNews, claude, digest, jokes, model, type ClaudeClient, type Said, type Wake, type World } from "./voices.ts";

export type Outlet = string;

export interface Pal extends Named {
  /** The name a person sees; the pal may choose it (/name). The adjective-animal id stays for messaging. */
  display?: string;
  /** The pal's colour in terminals and pages, as #rrggbb; defaults from its animal. */
  color?: string;
  brief: string;
  /** How it talks about the project, shown only when it has its sheets ("sum up, then Next: one step"). */
  habit?: string;
  /** A built-in voice (jokes, digest, model, claude) or one the caller registered. */
  voice: string;
  cron?: string;
  reads: string[];
  board: string;
  outlets: Outlet[];
  /** model voice: an OpenAI-compatible endpoint (LM Studio, llama.cpp, Ollama…). */
  endpoint?: string;
  /** model voice: the endpoint's model; claude voice: a Claude model id (default claude-opus-5-5). */
  model?: string;
  /** Name of an environment variable holding a Slack incoming-webhook URL. */
  slack_webhook_env?: string;
  /** Powers given to this pal alone, beyond arranging rooms: "todo" (it keeps the household's list), "theme". */
  powers?: string[];
  /** Its part of the project, when not its animal's (pals.toml): a name, and a selector over open items. */
  area?: string;
  owns?: string;
  created_at: string;
}

/** A pal's part of the project: what pals.toml says, else its animal's (characters.ts); company has none. */
export function areaOf(p: Pick<Pal, "name" | "area" | "owns" | "reads">): { name: string; owns?: string } | undefined {
  if (p.area || p.owns) return { name: p.area ?? p.owns!, owns: p.owns };
  const c = CHARACTERS[p.name.split("-").at(-1) ?? ""];
  return p.reads.length || c?.area?.owns === undefined ? c?.area : undefined;
}

/** An open item as Haystack publishes it on the items sheet (hs publish). */
export interface SheetItem {
  id: string;
  what: string;
  kind: string;
  state: string;
  pri: string;
  capability: string;
  facet: string;
  stream: string;
  sprint: string;
  tags: string[];
  needs: string[];
  owner: string;
  /** Its place in hs's plan (1 is next best); absent when blocked or not ready. */
  rank?: number;
}

/** The open items a pal looks after: the items sheets on the shelf, picked by its selector, in hs's plan order. */
export function areaItems(box: Postbox, owns: string | undefined): SheetItem[] {
  if (!owns) return [];
  let pick: (get: (f: string) => string | string[] | undefined) => boolean;
  try {
    pick = selector(owns);
  } catch {
    return [];
  }
  const all = box.shelf("haystack/*/items").flatMap((d) => ((d.data as { items?: SheetItem[] } | undefined)?.items ?? []));
  return all
    .filter((i) => pick((f) => (i as unknown as Record<string, string | string[]>)[f]))
    // hs's plan order first (what to do next), then priority for what the plan holds back.
    .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.pri.localeCompare(b.pri) || a.id.localeCompare(b.id, undefined, { numeric: true }));
}

/** A voice turns what a pal may read into words, or nothing. It gets no tools. */
export type Voice = (w: Wake, pal: Pal) => Said | null | Promise<Said | null>;
/** An outlet delivers what a pal said somewhere. `delivered` is the post an earlier outlet made, if any. */
export type OutletFn = (pal: Pal, said: Said, box: Postbox, delivered?: Post) => Promise<{ ok: boolean; note?: string; post?: Post }>;

export interface PalsOptions {
  postbox?: Postbox;
  voices?: Record<string, Voice>;
  outlets?: Record<string, OutletFn>;
  /** The client the claude voice uses; inject a fake for tests. */
  claudeClient?: ClaudeClient;
  /** Is this pid running? (the lobby's liveness check; injected by tests) */
  isAlive?: (pid: number) => boolean;
  /** Allow canned voices (jokes). Tests only: outside them every pal speaks through a real model. Default: PALS_CANNED=1. */
  canned?: boolean;
  /** Today's headlines, for a pal asked about the news (default: text.npr.org, fetched at most once a day). */
  news?: () => Promise<{ title: string }[] | null>;
  /** false: no library (tests that check exactly what a pal was given). Default: the docs and the manual. */
  library?: false;
}

export interface Delivery {
  pal: string;
  said: Said | null;
  post?: Post;
  outlets: { outlet: Outlet; ok: boolean; note?: string }[];
}

/** `[defaults]` in pals.toml: what a new pal gets when nothing says otherwise, and where a model pal without its own endpoint/model speaks. */
export interface Defaults {
  voice?: string;
  /** The house style every pal's words follow (global voice control). */
  style?: string;
  /** What pals talk about when nothing is new: "npr" (today's headlines, fetched once a day) or "off". */
  idle?: string;
  endpoint?: string;
  model?: string;
}

export interface Mind {
  where: "local" | "cloud" | "built-in";
  voice: string;
  model?: string;
  endpoint?: string;
  /** For a person: "on this Mac · openai/gpt-oss-20b", "in the cloud · Claude (claude-opus-5-5)". */
  label: string;
}

export interface Binding {
  pal: string;
  label: string;
  created_at: string;
}

export interface Pals {
  box: Postbox;
  list(): Pal[];
  find(query: string): Pal | undefined;
  /** Without a voice, a pal takes `[defaults] voice` from pals.toml, else model. */
  adopt(opts: Partial<Omit<Pal, "created_at">> & { animal?: string }): Pal;
  defaults(): Defaults;
  /** Merges into `[defaults]` in pals.toml (undefined leaves a key as it is). */
  setDefaults(d: Defaults): Defaults;
  forget(name: string): void;
  /** Wakes on a schedule (or by hand): reads news and mail, speaks through its outlets. */
  wake(name: string, now?: Date): Promise<Delivery>;
  tick(now?: Date): Promise<Delivery[]>;
  /** A direct chat: writes to a pal as `from`, and returns its reply (if it had something to say). */
  talk(name: string, text: string, from: { name: string; emoji?: string }, opts?: { brief?: string }): Promise<{ sent: Post; reply: Post | null }>;
  /** The conversation between a pal and someone, oldest first. */
  conversation(name: string, withWhom: string, limit?: number): Post[];
  /** A shared chat: `from` speaks in a room, then each member pal may answer, seeing the room so far. */
  group(room: string, members: string[], text: string, from: { name: string; emoji?: string; kind?: Post["from"]["kind"] }, opts?: GroupOptions): Promise<{ sent: Post; replies: Post[]; failures: { pal: string; error: string }[] }>;
  /** A shared room's posts, oldest first. */
  room(room: string, limit?: number): Post[];
  /** Another system speaks through a pal: the words are delivered as-is through its outlets. */
  say(name: string, text: string, opts?: { to?: string; subject?: string }): Promise<Delivery>;
  /** Lets another system speak through a pal with a token; returns the token (shown once). */
  bind(name: string, label: string): string;
  unbind(labelOrToken: string): number;
  bindings(): (Binding & { token: string })[];
  /** The binding a token grants for this pal, if any. */
  authorize(token: string, name: string): Binding | null;
  /** Gives a pal a new id everywhere: pals.toml, what it has read, its bindings and the postbox history. */
  rename(name: string, to: string): Pal;
  /** What a pal sees of the machine: the lobby, the pals, the bindings (labels only). */
  world(now?: Date): World;
  /** Where a pal thinks: on this machine, in the cloud, or built in; and with which model. */
  mind(name: string): Mind;
  /** A one-line hello in the pal's own voice, for the menagerie. Nothing is posted or delivered. */
  introduce(name: string, to?: string): Promise<string | null>;
  /** One question, answered in character with nothing else in view (no shelf, no history). Nothing is posted. */
  ask(name: string, question: string): Promise<string | null>;
  /** Changes how a pal looks and when and where it speaks; checked like adopt. Undefined clears a key. */
  update(name: string, patch: Partial<Pick<Pal, "display" | "emoji" | "color" | "brief" | "habit" | "cron" | "outlets" | "voice" | "powers">>): Pal;
}

/**
 * Only this pal's words. A small model that reads a room as "🐸 fond-frog: …" lines carries on the transcript
 * and speaks for everyone (2026-12-02): cut at the first line spoken as another pal, and drop a leading copy
 * of this pal's own face or name.
 */
export interface GroupOptions {
  addressed?: string[];
  readShelf?: boolean;
  onlyWithNews?: boolean;
  prompts?: Record<string, string>;
  /** How many rounds of @-replies may follow (a pal @mentioned answers at once); 0: none. Default 2. */
  follow?: number;
  /** Pals may arrange the space (TOPIC, PIN, SOURCE, SPACE). Default true. */
  powers?: boolean;
  /** The cue is not said in the room (an ambient turn: the clock nudges, nobody spoke). */
  quietCue?: boolean;
  /** Each reply, and each marker of a power used, as it is posted: a terminal shows them as they come. */
  onReply?: (p: Post) => void | Promise<void>;
  /**
   * An open floor (@all): one at a time, in the order the message touches them, each seeing what was said; the
   * first answers, the rest add something new or pass. It ends after two passes in a row, or `floor` replies.
   */
  floor?: number;
  /** About the project whatever the words: each pal brings its sheets and its area (/report). */
  project?: boolean;
  /** Called as each pal starts thinking on the floor, so a terminal can say who. */
  onTurn?: (pal: string) => void;
}

/** The name a pal goes by: its display name, else its id in title case. */
export const displayOf = (p: { name: string; display?: string }) => p.display?.trim() || p.name.split("-").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");

/**
 * What a pal on the open floor is asked: the first answers the message; the rest see the room above them and add
 * something new from their own part, answer one of the others by name, or pass.
 */
export function floorAsk(turn: number, text: string): string {
  const said = text.replace(/@all\b\s*/gi, "").trim() || text;
  if (turn === 0) return said;
  return `${said}\n\n(Others in the room have answered above. Add something new from your own part, or answer one of them by name, in a sentence or two. If it has been covered, reply SKIP.)`;
}

/** Most turns one pal takes in one exchange (its own round plus @-replies): nobody holds the floor. */
export const MOST_TURNS = 2;
/** Most pals one message can @mention into answering. */
export const MOST_MENTIONED = 2;

/** Pals @mentioned in text: by display name without spaces (@Milo), id (@fond-frog) or animal (@frog); not emails. */
export function mentionsIn(text: string, all: Pick<Pal, "name" | "display">[]): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(/(?:^|[^\p{L}\p{N}_.@])@([\p{L}\p{N}_-]+)/gu)) {
    const t = m[1]!.toLowerCase().replace(/[-_]+$/, "");
    const p = all.find((x) => (x.display ?? "").toLowerCase().replace(/\s+/g, "") === t || x.name === t || x.name.split("-").at(-1) === t);
    if (p && !found.includes(p.name)) found.push(p.name);
  }
  return found;
}

export function ownWords(body: string, pal: { name: string; emoji: string; display?: string }, others: { name: string; emoji: string; display?: string }[]): string {
  const tags = (p: { name: string; emoji: string; display?: string }) => [p.emoji, p.name, p.display, p.name.split("-").at(-1)].filter((t): t is string => !!t);
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const speaker = (tagsOf: string[]) => new RegExp(`^\\s*(?:\\*\\*)?(?:${tagsOf.map(esc).join("|")})(?:\\*\\*)?(?:\\s*(?:${tagsOf.map(esc).join("|")}))?\\s*[:›>-]?\\s*`, "iu");
  const others_ = others.filter((o) => o.name !== pal.name);
  // A line spoken as someone: it starts with their face, or with their name followed by ":" or "›".
  const as = (l: string, p: { name: string; emoji: string; display?: string }) => l.trimStart().startsWith(p.emoji) || (speaker(tags(p)).test(l) && /^[^:›\n]{0,40}[:›]/.test(l));
  const lines = body.split("\n");
  const byOther = (l: string) => others_.some((o) => as(l, o));
  // Where this pal starts: the first line, unless that is someone else's, then its own first line (or nothing).
  let start = 0;
  if (byOther(lines[0] ?? "")) {
    start = lines.findIndex((l) => as(l, pal));
    if (start < 0) return "";
  }
  let end = lines.findIndex((l, k) => k > start && byOther(l));
  if (end < 0) end = lines.length;
  const mine = lines.slice(start, end).join("\n").trim();
  // Its own face in front is a doubled face; its own name in front counts only as "name:" (a display name may be a word).
  const self = new RegExp(`^\\s*(?:${esc(pal.emoji)}\\s*(?:(?:${tags(pal).slice(1).map(esc).join("|")})\\s*)?[:›]?\\s*|(?:\\*\\*)?(?:${tags(pal).slice(1).map(esc).join("|")})(?:\\*\\*)?\\s*[:›]\\s*)`, "iu");
  return mine.replace(self, "").trim() || mine;
}

/**
 * Who answers a message nobody was named in: one pal for a greeting (three words or fewer), two otherwise.
 * Pals whose character shares words with the message come first, then whoever has spoken least lately.
 */
export function speakers(members: Pal[], text: string, history: Post[]): string[] {
  const n = (text.match(/[\p{L}\p{N}']+/gu) ?? []).length <= 3 ? 1 : 2;
  return ranked(members, text, history).slice(0, n);
}

/**
 * Everyone, in the order they should speak to this: whose part of the project it touches (an area's name and the
 * words of its selector count three times a character's words), then who has spoken least lately.
 */
export function ranked(members: Pal[], text: string, history: Post[]): string[] {
  const words = (t: string) => new Set((t.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).filter((w) => !["that", "this", "with", "what", "have", "your", "about", "from", "they", "them", "just", "like"].includes(w)));
  const said = words(text);
  const lastSpoke = (p: Pal) => history.reduce((at, x, k) => (x.from.name === p.name ? k : at), -1);
  const hits = (ws: Set<string>) => [...ws].filter((w) => said.has(w) || [...said].some((s) => (s.startsWith(w.slice(0, 5)) && w.length > 5) || (w.startsWith(s.slice(0, 5)) && s.length > 5))).length;
  const touch = (p: Pal) => {
    const a = areaOf(p);
    return hits(words(p.brief)) + 3 * hits(words(`${a?.name ?? ""} ${(a?.owns ?? "").replace(/[()=<>!,"]/g, " ")}`));
  };
  return [...members].sort((a, b) => touch(b) - touch(a) || lastSpoke(a) - lastSpoke(b)).map((p) => p.name);
}

/** The same list, starting at a place fixed by the pal's id: pals asked together do not all pick the first headline. */
export function rotate<T>(list: T[] | undefined, id: string): T[] | undefined {
  if (!list?.length) return list;
  const k = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % list.length;
  return [...list.slice(k), ...list.slice(0, k)];
}

/** Does `a` mostly repeat `b`? Word overlap against the shorter of the two, on plain hyphens and apostrophes. */
const STOP = new Set("a an the and or but so of to in on at for with is are was be it its it's i i'm you your we my me this that there what how just not no yes do does did have has had".split(" "));
export function echoes(a: string, b: string, question = ""): boolean {
  const plain = (t: string) => t.toLowerCase().replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[\u2018\u2019]/g, "'");
  // Words of the question both are answering do not count: echoing means repeating each other, not the question.
  const asked = new Set(plain(question).match(/[\p{L}\p{N}'-]+/gu) ?? []);
  const words = (t: string) => new Set((plain(t).match(/[\p{L}\p{N}'-]+/gu) ?? []).filter((w) => !STOP.has(w) && !asked.has(w)));
  const x = words(a), y = words(b);
  // Short lines ("Good morning, Joe!") are echoes only when they say exactly the same words.
  if (Math.min(x.size, y.size) < 3) return x.size === y.size && [...x].every((w) => y.has(w));
  return [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size) > 0.6;
}

/** A model failure in words a person can act on. */
export function explain(e: Error, mind: Mind): string {
  const msg = e.message || String(e);
  if (mind.where === "local" && /unreachable|ECONNREFUSED|fetch failed|Unable to connect|timed out|TimeoutError/i.test(msg))
    return `${mind.endpoint ?? "the local model"} isn't answering. Is LM Studio (or your model server) running?`;
  if (/model \d{3}/.test(msg) && mind.where === "local") return `${mind.endpoint} answered ${msg.replace(/^model /, "HTTP ")}: is ${mind.model} loaded?`;
  if (mind.where === "cloud" && /api[_ -]?key|auth|401|403/i.test(msg)) return "Claude needs credentials: set ANTHROPIC_API_KEY or run `ant auth login`.";
  return msg;
}

const toml = (v: unknown): string => (Array.isArray(v) ? `[${v.map(toml).join(", ")}]` : JSON.stringify(v));

/** Per pal: when it last woke, which document versions it has read, and which posts it has seen. */
type State = Record<string, { last_woke_at?: string; seen_docs?: Record<string, string>; seen_posts?: string[] }>;

export function createPals(opts: PalsOptions = {}): Pals {
  const box = opts.postbox ?? new Postbox();
  const canned = opts.canned ?? process.env.PALS_CANNED === "1";
  const voices: Record<string, Voice> = {
    ...(canned ? { jokes: (w: Wake) => jokes(w) } : {}),
    digest: (w) => digest(w),
    model: (w, pal) => {
      const d = read().defaults ?? {};
      const endpoint = pal.endpoint ?? d.endpoint;
      const name = pal.model ?? d.model;
      if (!endpoint || !name) throw new Error(`${pal.name} has a model voice but no endpoint/model (pals doctor)`);
      return model(w, { endpoint, model: name, key: process.env.PALS_MODEL_KEY });
    },
    claude: (w, pal) => claude(w, pal, { client: opts.claudeClient }),
    // A puppet has no mind here: it speaks only when the program that wears it (the steward: hs steward) does.
    puppet: () => null,
    ...opts.voices,
  };
  const outlets: Record<string, OutletFn> = {
    async postbox(pal, said, b) {
      const p = b.post({ from: { name: pal.name, emoji: pal.emoji, kind: "pal" }, board: pal.board, to: said.to, subject: said.subject, body: said.body, refs: said.refs, meta: said.meta });
      return { ok: true, post: p };
    },
    async stdout(pal, said) {
      console.log(`${pal.emoji} ${pal.name}: ${said.body}`);
      return { ok: true };
    },
    async notify(pal, said, b, delivered) {
      // Pals.app: title is who speaks, subtitle what it is about; a click opens the pals page at this message.
      const { notify, pageUrl } = await import("./notifier.ts");
      return notify(b.home, {
        title: `${pal.emoji} ${pal.display?.trim() || pal.name}`,
        subtitle: said.subject,
        body: said.body,
        url: delivered ? `${pageUrl()}/#post=${encodeURIComponent(delivered.id)}` : pageUrl(),
      });
    },
    async slack(pal, said) {
      const env = pal.slack_webhook_env ?? "PALS_SLACK_WEBHOOK";
      const url = process.env[env];
      if (!url) return { ok: false, note: `set ${env} to a Slack incoming-webhook URL` };
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `${pal.emoji} *${pal.name}*: ${said.body}` }) });
      return { ok: res.ok };
    },
    ...opts.outlets,
  };

  const file = (name: string) => join(box.home, name);
  const write = (name: string, text: string, mode?: number) => {
    mkdirSync(box.home, { recursive: true });
    writeFileSync(file(name), text);
    if (mode) chmodSync(file(name), mode);
  };
  const read = () => (existsSync(file("pals.toml")) ? (Bun.TOML.parse(readFileSync(file("pals.toml"), "utf8")) as { defaults?: Defaults; pal?: Record<string, Omit<Pal, "name">> }) : {});
  const list = (): Pal[] => {
    const parsed = read();
    return Object.entries(parsed.pal ?? {}).map(([name, p]) => ({ ...p, name, reads: p.reads ?? [], board: p.board ?? "inbox", outlets: p.outlets ?? ["postbox"], brief: p.brief ?? "" }));
  };
  const save = (all: Pal[], defaults = read().defaults) => {
    const lines = ["# Pals living in this postbox. Edit freely; pals reads it on every run.", ""];
    const set = Object.entries(defaults ?? {}).filter(([, v]) => v !== undefined);
    if (set.length) lines.push("# What a new pal gets when nothing says otherwise; model pals without their own endpoint/model use these.", "[defaults]", ...set.map(([k, v]) => `${k} = ${toml(v)}`), "");
    for (const p of all) {
      lines.push(`[pal.${p.name}]`);
      for (const [k, v] of Object.entries(p)) if (k !== "name" && v !== undefined && !(Array.isArray(v) && !v.length && k !== "outlets")) lines.push(`${k} = ${toml(v)}`);
      lines.push("");
    }
    write("pals.toml", lines.join("\n"));
  };
  const loadState = (): State => (existsSync(file("pals.state.json")) ? (JSON.parse(readFileSync(file("pals.state.json"), "utf8")) as State) : {});
  const saveState = (s: State) => write("pals.state.json", JSON.stringify(s, null, 2));
  const loadBindings = (): Record<string, Binding> => (existsSync(file("pals.bindings.json")) ? (JSON.parse(readFileSync(file("pals.bindings.json"), "utf8")) as Record<string, Binding>) : {});
  const saveBindings = (b: Record<string, Binding>) => write("pals.bindings.json", JSON.stringify(b, null, 2), 0o600);
  const find = (q: string) => list().find((p) => p.name === q || p.name.split("-").includes(q.toLowerCase()) || p.emoji === q);
  const must = (q: string) => {
    const pal = find(q);
    if (!pal) throw new Error(`no pal named ${q}`);
    return pal;
  };
  const ref = (d: { publisher: string; topic: string }) => `${d.publisher}/${d.topic}`;

  /** Where a pal thinks. A loopback or private-network endpoint is this machine (or this network); anything else is the cloud. */
  function mindOf(pal: Pal): Mind {
    const d = read().defaults ?? {};
    if (pal.voice === "claude") {
      const model = pal.model ?? "claude-opus-5-5";
      return { where: "cloud", voice: pal.voice, model, label: `in the cloud · Claude (${model})` };
    }
    if (pal.voice === "model") {
      const endpoint = pal.endpoint ?? d.endpoint;
      const model = pal.model ?? d.model;
      const local = !!endpoint && /^https?:\/\/(127\.|localhost|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(endpoint);
      return { where: local ? "local" : "cloud", voice: pal.voice, model, endpoint, label: `${local ? "on this Mac" : "in the cloud"} · ${model ?? "no model set"}` };
    }
    if (pal.voice === "digest") return { where: "built-in", voice: pal.voice, label: "built in · summarises the shelf (no model)" };
    if (pal.voice === "jokes") return { where: "built-in", voice: pal.voice, label: "built in · canned lines (tests only)" };
    return { where: "built-in", voice: pal.voice, label: `built in · ${pal.voice}` };
  }

  /** The one place a pal decides what to say. Marks what it read as read. */
  /**
   * The library for a person's question: the projects the shelf's sheets come from (their README and docs), the pals
   * manual, and who lives here with their roles. Nothing for a greeting; at most three passages.
   */
  function lookUp(mail: Post[]): Wake["library"] {
    const asked = [...mail].reverse().find((p) => p.from.kind === "person")?.body;
    if (!asked || !asksSomething(asked) || opts.library === false) return undefined;
    const roots = [...new Set(box.shelf("*").map((d) => d.source).filter((s): s is string => !!s && s.startsWith("/")))];
    const household = list().map((p) => {
      const c = CHARACTERS[p.name.split("-").at(-1) ?? ""];
      return { source: "who lives here", heading: `${p.emoji} ${displayOf(p)} (${p.name})`, text: `${p.emoji} ${displayOf(p)}, the ${p.name.split("-").at(-1)}: ${c?.role ?? p.brief.split(/(?<=[.!?])\s/)[0]}${p.reads.length ? "; reads the project's sheets" : "; company, does not read the project"}` };
    });
    const found = consult(box.home, roots, asked, 3, household);
    return found.length ? found : undefined;
  }

  function areaNow(pal: Pal): Wake["area"] {
    const a = areaOf(pal);
    if (!a) return undefined;
    const items = areaItems(box, a.owns);
    return { name: a.name, open: items.length, urgent: items.filter((i) => /^P[01]$/.test(i.pri)).length, items: items.slice(0, 8).map((i) => ({ id: i.id, pri: i.pri, what: i.what.length > 140 ? `${i.what.slice(0, 137)}…` : i.what })) };
  }

  async function think(pal: Pal, ctx: { mail?: Post[]; history?: Post[]; now?: Date; brief?: string; readShelf?: boolean; addressed?: boolean; onlyWithNews?: boolean; present?: string[]; mentioned?: boolean; space?: Wake["space"]; powers?: boolean; keeps?: Wake["keeps"]; project?: boolean }): Promise<Said | null> {
    const now = ctx.now ?? new Date();
    const state = loadState();
    const mine = state[pal.name] ?? {};
    // What is new is what this pal has not read, by document version and post id — not by comparing clocks.
    const seenDocs = mine.seen_docs ?? {};
    const seenPosts = new Set(mine.seen_posts ?? []);
    // What it knows: every document it reads, as it stands (NS-186). What is news: the ones it has not seen yet,
    // except in a room, where nobody should announce the sheets unprompted (readShelf: false).
    // The items sheet is data for areas (areaItems), not reading: a pal gets its own slice, never all of it.
    const known = pal.reads.flatMap((r) => box.shelf(r)).filter((d, i, all) => all.findIndex((x) => ref(x) === ref(d)) === i && !d.topic.endsWith("/items"));
    const news = ctx.readShelf === false ? [] : known.filter((d) => seenDocs[ref(d)] !== d.generated_at);
    // A huddle is about the sheets: a pal with nothing new on them is not asked at all.
    if (ctx.onlyWithNews && !news.length) return null;
    const mail = ctx.mail ?? box.posts({ to: pal.name, limit: 200 }).filter((p) => !seenPosts.has(p.id)).slice(-20);
    // The project comes into a conversation only when someone asks about it: "gm" gets a greeting, not the punchlist.
    // Woken on schedule with no mail, a pal reads its sheets as before.
    // Only a person's words count as asking: a tool's prompt (the playground, the huddle) says what it wants itself.
    const onTopic = !!ctx.project || !mail.length || mail.some((p) => (p.from.kind === "person" ? wantsSheets(p.body, ctx.addressed) : asksProject(p.body)));
    const last = mail.at(-1);
    const history = ctx.history ?? (last ? box.posts({ between: [pal.name, last.from.name], limit: 40 }) : []);
    const w: Wake = {
      name: pal.name, emoji: pal.emoji, brief: ctx.brief ?? pal.brief, news: onTopic ? news : [], known: onTopic ? known : [], mail,
      habit: pal.habit,
      readers: list().filter((p) => p.reads.length && p.name !== pal.name).map((p) => ({ name: p.name, emoji: p.emoji })), lastWoke: mine.last_woke_at ?? null, now,
      recent: box.posts({ from: pal.name, limit: 10 }).map((p) => p.body), history, world: pals.world(now),
      addressed: ctx.addressed, style: read().defaults?.style,
      display: pal.display, names: Object.fromEntries(list().filter((p) => p.display).map((p) => [p.name, p.display!])),
      present: ctx.present, mentioned: ctx.mentioned, space: ctx.space, powers: ctx.powers, keeps: ctx.keeps,
      // Asked about the news: today's headlines, as data. Never fetched otherwise.
      headlines: mail.some((p) => asksNews(p.body)) ? rotate((await (opts.news ?? (() => headlines(box)))()) ?? undefined, pal.name) : undefined,
      // Asked something: what the docs and the manual say about it (library.ts), so a pal answers from them.
      library: lookUp(mail),
      // Its part of the project, when the project is what this is about: the open items it looks after.
      area: onTopic ? areaNow(pal) : undefined,
    };
    const voice = voices[pal.voice];
    if (!voice) throw new Error(`${pal.name} speaks with "${pal.voice}", which nobody registered`);
    const started = performance.now();
    let said = await voice(w, ctx.brief ? { ...pal, brief: ctx.brief } : pal);
    if (said) said.body = ownWords(said.body, pal, list());
    // Nothing of its own to say (its whole reply was other pals' lines): silence, not an empty post.
    if (said && !said.body.trim()) said = null;
    if (said) {
      const m = mindOf(pal);
      said.meta = { mind: m.where, voice: pal.voice, model: m.model, ms: Math.round(performance.now() - started) };
    }
    if (onTopic) for (const d of news) seenDocs[ref(d)] = d.generated_at;
    // Pals in a room think at once: reload and write only this pal's entry (load and save never yield in between).
    const fresh = loadState();
    fresh[pal.name] = { last_woke_at: now.toISOString(), seen_docs: seenDocs, seen_posts: [...seenPosts, ...mail.map((p) => p.id)].slice(-500) };
    saveState(fresh);
    return said;
  }

  async function deliver(pal: Pal, said: Said): Promise<Omit<Delivery, "pal" | "said">> {
    const results: Delivery["outlets"] = [];
    let delivered: Post | undefined;
    for (const name of pal.outlets) {
      const fn = outlets[name];
      if (!fn) {
        results.push({ outlet: name, ok: false, note: "no such outlet" });
        continue;
      }
      try {
        const r = await fn(pal, said, box, delivered);
        delivered ??= r.post;
        results.push({ outlet: name, ok: r.ok, note: r.note });
      } catch (e) {
        results.push({ outlet: name, ok: false, note: (e as Error).message });
      }
    }
    return { post: delivered, outlets: results };
  }

  const pals: Pals = {
    box,
    list,
    find,

    defaults: () => read().defaults ?? {},

    setDefaults(d) {
      const next = { ...read().defaults, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) };
      save(list(), next);
      return next;
    },

    adopt(opts) {
      const d = read().defaults ?? {};
      const o = { ...opts, voice: opts.voice ?? d.voice ?? "model" };
      const all = list();
      const taken = new Set(all.map((p) => p.name));
      if (!voices[o.voice]) throw new Error(`no voice "${o.voice}" (have: ${Object.keys(voices).join(", ")})`);
      const named: Named = o.name ? { name: o.name, emoji: o.emoji ?? "🙂" } : o.animal ? nameWithAnimal(o.animal, taken) : mintName(`pal:${o.voice}`, taken);
      if (taken.has(named.name)) throw new Error(`${named.name} already lives here`);
      if (o.cron) parseCron(o.cron);
      for (const out of o.outlets ?? []) if (!outlets[out]) throw new Error(`no outlet "${out}" (have: ${Object.keys(outlets).join(", ")})`);
      if (o.voice === "model" && (!(o.endpoint ?? d.endpoint) || !(o.model ?? d.model))) throw new Error("a model voice needs an endpoint and a model (pass them, or set [defaults] in pals.toml)");
      // Each animal comes with a character (characters.ts); anything given at adoption wins.
      const character = o.animal && o.voice === "model" ? CHARACTERS[o.animal] : undefined;
      const pal: Pal = {
        ...named,
        emoji: o.emoji ?? named.emoji,
        ...(character && !o.brief ? { color: character.color, ...(character.habit ? { habit: character.habit } : {}) } : {}),
        brief: o.brief ?? character?.brief ?? (o.voice === "jokes" ? "Tell one short, kind programming joke." : o.voice === "digest" ? "Summarise what changed on the shelf." : "Be good company: brief, warm, a little playful."),
        voice: o.voice,
        cron: o.cron ?? character?.cron,
        reads: o.reads ?? character?.reads ?? (o.voice === "jokes" ? [] : ["*"]),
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
      const pal = must(name);
      save(list().filter((p) => p.name !== pal.name));
      const b = loadBindings();
      for (const [t, x] of Object.entries(b)) if (x.pal === pal.name) delete b[t];
      saveBindings(b);
    },

    async wake(name, now = new Date()) {
      const pal = must(name);
      const said = await think(pal, { now });
      if (!said) return { pal: pal.name, said: null, outlets: [] };
      return { pal: pal.name, said, ...(await deliver(pal, said)) };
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

    async talk(name, text, from, o = {}) {
      const pal = must(name);
      const sent = box.post({ from: { name: from.name, emoji: from.emoji ?? "🧑", kind: "person" }, board: "letters", to: pal.name, body: text });
      let said: Said | null;
      try {
        said = await think(pal, { mail: [sent], history: box.posts({ between: [pal.name, from.name], limit: 40 }), readShelf: pal.voice !== "jokes", brief: o.brief, addressed: true });
      } catch (e) {
        throw new Error(explain(e as Error, mindOf(pal)));
      }
      if (!said) return { sent, reply: null };
      // A chat reply belongs in the conversation, whatever the pal's scheduled outlets are.
      const reply = box.post({ from: { name: pal.name, emoji: pal.emoji, kind: "pal" }, board: "letters", to: from.name, body: said.body, refs: said.refs, meta: said.meta });
      return { sent, reply };
    },

    conversation(name, withWhom, limit = 50) {
      return box.posts({ between: [must(name).name, withWhom], limit });
    },

    async group(room, members, text, from, o = {}) {
      const board = `room:${room}`;
      const sent = box.post({ from: { name: from.name, emoji: from.emoji ?? "🧑", kind: from.kind ?? "person" }, board: o.quietCue ? "cues" : board, body: text, ...(o.quietCue ? { to: room } : {}) });
      const replies: Post[] = [];
      const failures: { pal: string; error: string }[] = [];
      const spaces = new Spaces(box);
      const powers = o.powers ?? true;
      // Who is here, by the name to @mention them with; and the space as it stands (topic, pins, sources).
      const household = list().filter((p) => p.voice !== "digest");
      const presentFor = (pal: Pal) => household.filter((p) => p.name !== pal.name).map((p) => displayOf(p));
      const spaceNow = (): Wake["space"] => {
        const sp = spaces.get(room);
        return { name: room, topic: sp.topic, pins: sp.pins.map((p) => p.text), sources: sp.sources.map((x) => ({ title: x.title, url: x.url })) };
      };
      // What a pal keeps by its own powers: the household's to-do list, the theme.
      const keepsOf = (pal: Pal): Wake["keeps"] =>
        pal.powers?.length && powers
          ? {
              ...(pal.powers.includes("todo") ? { todo: Todos.of(box).of(pal.name).map((t) => `${t.done_at ? "(done) " : ""}${t.text}`) } : {}),
              ...(pal.powers.includes("theme") ? { themes: Object.keys(THEMES), theme: spaces.get(room).theme ?? spaces.get("lounge").theme } : {}),
            }
          : undefined;
      const turns = new Map<string, number>();
      // A pal's words go up without its powers; each power used is a quiet marker after them.
      const post = async (pal: Pal, said: Said, answers?: Post) => {
        const split = powers ? splitPowers(said.body) : { said: said.body, powers: [] };
        // Arranging rooms is everyone's; the to-do list and the theme belong to the pal they were given to.
        const words = split.said;
        const used = split.powers.filter((x) => (COMMON_POWERS as readonly string[]).includes(x.kind) || pal.powers?.includes(x.kind === "done" ? "todo" : x.kind));
        if (!words && !used.length) return null;
        // An @-reply says which message it answers, so a page can thread it.
        const p = words ? box.post({ from: { name: pal.name, emoji: pal.emoji, kind: "pal" }, board, body: words, meta: said.meta, ...(answers ? { refs: [`post:${answers.id}`] } : {}) }) : null;
        if (p) (replies.push(p), await o.onReply?.(p));
        for (const power of used) {
          const r = spaces.use(power.kind === "space" ? power.name : room, power, pal.name);
          if (power.kind === "space" && r.ok) spaces.use(room, { kind: "pin", text: `#${power.name}: ${power.topic || "a new space"}` }, pal.name);
          // A power that did not take is said quietly too, so the pal (and you) can see why: "no theme warm".
          if (!r.ok) {
            const why = box.post({ from: { name: "spaces", emoji: "·", kind: "tool" }, board, body: `${displayOf(pal)} couldn't: ${r.said}` });
            await o.onReply?.(why);
            continue;
          }
          const marker = box.post({ from: { name: "spaces", emoji: POWER_FACES[power.kind], kind: "tool" }, board, body: `${displayOf(pal)} ${r.said}` });
          await o.onReply?.(marker);
        }
        turns.set(pal.name, (turns.get(pal.name) ?? 0) + 1);
        return p;
      };
      const echoed = (body: string, history: Post[], extra: string) =>
        [...replies, ...history.filter((p) => p.from.kind === "pal").slice(-12)].some((r) => echoes(body, r.body, `${text} ${extra}`));
      // One round: everyone answers at once, from the room as it was before it. A small model copies whatever it
      // has just read, so a pal never sees this round's replies (it sees them next round), and the wait is the
      // slowest pal's, not the sum (NS-156, NS-183). One pal failing never silences the rest.
      const history = box.posts({ board, limit: 40 }).filter((p) => p.id !== sent.id);
      // Nobody named: not a chorus. One pal answers a greeting, two anything else, chosen by system one (whose
      // character the message touches, then who has spoken least lately); the rest stay quiet and do not think.
      if (o.floor) {
        // The open floor: one at a time, each seeing the room as it now stands.
        let passes = 0;
        for (const [k, name] of ranked(members.map(must), text, history).entries()) {
          if (replies.filter((r) => r.from.kind === "pal").length >= o.floor || passes >= 2) break;
          const pal = must(name);
          o.onTurn?.(pal.name);
          const now = box.posts({ board, limit: 40 }).filter((p) => p.id !== sent.id);
          const said = floorAsk(k, text);
          const mail = [{ ...sent, body: said }];
          let got: Said | null = null;
          try {
            got = await think(pal, { mail, history: now, addressed: k === 0, present: presentFor(pal), space: spaceNow(), powers, keeps: keepsOf(pal), project: o.project });
          } catch (e) {
            failures.push({ pal: pal.name, error: explain(e as Error, mindOf(pal)) });
          }
          if (!got || echoed(got.body, now, said)) {
            passes++;
            continue;
          }
          passes = 0;
          await post(pal, got);
        }
        return { sent, replies, failures };
      }
      const unnamed = !!o.addressed && !o.addressed.length && members.length > 1;
      const asked = unnamed ? speakers(members.map(must), text, history) : members;
      const addressed = unnamed ? asked : o.addressed;
      const round = await Promise.all(
        asked.map(async (m) => {
          const pal = must(m);
          // A pal may be handed its own prompt (the playground: "answer what 🐸 said"); the room still shows one message.
          const mail = o.prompts?.[pal.name] ? [{ ...sent, body: o.prompts[pal.name]! }] : [sent];
          try {
            return { pal, said: await think(pal, { mail, history, readShelf: o.readShelf ?? false, onlyWithNews: o.onlyWithNews, addressed: addressed ? addressed.includes(pal.name) : false, present: presentFor(pal), space: spaceNow(), powers, keeps: keepsOf(pal), project: o.project }) };
          } catch (e) {
            failures.push({ pal: pal.name, error: explain(e as Error, mindOf(pal)) });
            return { pal, said: null };
          }
        }),
      );
      let frontier: Post[] = [];
      for (const { pal, said } of round) {
        // Two pals saying the same thing is one thing said: the later echo is dropped.
        // ...and so is saying again what any pal said lately in this room (a small model copies what it read).
        // Words of what this pal was asked (its own prompt quotes the remark it answers) are not echoes.
        if (!said || echoed(said.body, history, o.prompts?.[pal.name] ?? "")) continue;
        const p = await post(pal, said);
        if (p) frontier.push(p);
      }
      // @-replies: a pal @mentioned in what was just said answers at once, a round at a time, up to `follow` rounds
      // deep; one message brings in at most two, and nobody takes more than two turns in one exchange.
      for (let depth = 0; depth < (o.follow ?? 2) && frontier.length; depth++) {
        const cues: { pal: Pal; cue: Post }[] = [];
        for (const cue of frontier)
          for (const name of mentionsIn(cue.body, household).filter((n) => n !== cue.from.name).slice(0, MOST_MENTIONED)) {
            const pal = household.find((p) => p.name === name)!;
            if ((turns.get(name) ?? 0) >= MOST_TURNS || cues.some((c) => c.pal.name === name)) continue;
            cues.push({ pal, cue });
          }
        if (!cues.length) break;
        const now = box.posts({ board, limit: 40 });
        const answered = await Promise.all(
          cues.map(async ({ pal, cue }) => {
            try {
              return { pal, cue, said: await think(pal, { mail: [cue], history: now.filter((p) => p.id !== cue.id), addressed: true, mentioned: true, present: presentFor(pal), space: spaceNow(), powers, keeps: keepsOf(pal) }) };
            } catch (e) {
              failures.push({ pal: pal.name, error: explain(e as Error, mindOf(pal)) });
              return { pal, cue, said: null };
            }
          }),
        );
        frontier = [];
        for (const { pal, cue, said } of answered) {
          if (!said || echoed(said.body, now, cue.body)) continue;
          const p = await post(pal, said, cue);
          if (p) frontier.push(p);
        }
      }
      return { sent, replies, failures };
    },

    room(room, limit = 100) {
      return box.posts({ board: `room:${room}`, limit });
    },

    async say(name, text, o = {}) {
      const pal = must(name);
      const said: Said = { body: text, to: o.to, subject: o.subject };
      return { pal: pal.name, said, ...(await deliver(pal, said)) };
    },

    bind(name, label) {
      const pal = must(name);
      if (!/^[A-Za-z0-9._-]+$/.test(label)) throw new Error("a binding label is letters, digits, '.', '_' or '-'");
      const b = loadBindings();
      if (Object.values(b).some((x) => x.label === label)) throw new Error(`a binding labelled ${label} exists`);
      const token = `pal_${Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64url")}`;
      b[token] = { pal: pal.name, label, created_at: new Date().toISOString() };
      saveBindings(b);
      return token;
    },

    unbind(labelOrToken) {
      const b = loadBindings();
      let n = 0;
      for (const [t, x] of Object.entries(b))
        if (t === labelOrToken || x.label === labelOrToken) {
          delete b[t];
          n++;
        }
      saveBindings(b);
      return n;
    },

    bindings() {
      return Object.entries(loadBindings()).map(([token, b]) => ({ ...b, token: `${token.slice(0, 8)}…` }));
    },

    authorize(token, name) {
      const b = loadBindings()[token];
      const pal = find(name);
      return b && pal && b.pal === pal.name ? b : null;
    },

    rename(name, to) {
      const pal = must(name);
      if (!/^[a-z]+-[a-z]+$/.test(to)) throw new Error("a pal id is adjective-animal, e.g. fond-frog");
      if (find(to)) throw new Error(`${to} already lives here`);
      save(list().map((p) => (p.name === pal.name ? { ...p, name: to } : p)));
      const state = loadState();
      if (state[pal.name]) (state[to] = state[pal.name]!), delete state[pal.name];
      saveState(state);
      const b = loadBindings();
      for (const x of Object.values(b)) if (x.pal === pal.name) x.pal = to;
      saveBindings(b);
      box.renameAuthor(pal.name, to);
      return must(to);
    },

    mind: (name) => mindOf(must(name)),

    async ask(name, question) {
      const pal = must(name);
      const q: Post = { id: `ask-${pal.name}-${Date.now()}`, at: new Date().toISOString(), board: "menagerie", from: { name: "you", kind: "person" }, body: question };
      return (await think(pal, { mail: [q], history: [], readShelf: false, addressed: true }))?.body ?? null;
    },

    async introduce(name, to = "you") {
      const pal = must(name);
      const ask: Post = { id: `intro-${pal.name}`, at: new Date().toISOString(), board: "menagerie", from: { name: to, kind: "person" }, body: "Tell me one true thing about yourself, in one short line, in your own voice. Skip the greeting." };
      const said = await think(pal, { mail: [ask], history: [], readShelf: false, addressed: true });
      return said?.body ?? null;
    },

    update(name, patch) {
      const pal = must(name);
      if (patch.cron) parseCron(patch.cron);
      for (const out of patch.outlets ?? []) if (!outlets[out]) throw new Error(`no outlet "${out}" (have: ${Object.keys(outlets).join(", ")})`);
      if (patch.color && !/^#[0-9a-f]{6}$/i.test(patch.color)) throw new Error("a colour is #rrggbb");
      if (patch.voice !== undefined) {
        if (!voices[patch.voice]) throw new Error(`no voice "${patch.voice}" (have: ${Object.keys(voices).join(", ")})`);
        const d = read().defaults ?? {};
        if (patch.voice === "model" && !(pal.endpoint ?? d.endpoint) && !(pal.model ?? d.model)) throw new Error("a model voice needs an endpoint and a model (pals doctor, or [defaults] in pals.toml)");
      }
      for (const k of patch.powers ?? []) if (!(OWN_POWERS as readonly string[]).includes(k)) throw new Error(`no power "${k}" (have: ${OWN_POWERS.join(", ")})`);
      if (patch.display !== undefined && patch.display.length > 40) throw new Error("a display name is at most 40 characters");
      const next: Pal = { ...pal };
      for (const [k, v] of Object.entries(patch)) (next as unknown as Record<string, unknown>)[k] = v === "" ? undefined : v;
      save(list().map((p) => (p.name === pal.name ? next : p)));
      return next;
    },

    world(now = new Date()) {
      return {
        lobby: ((ps) => (ps.length ? describeLobby(ps, now) : []))(lobby(box, { isAlive: opts.isAlive })),
        pals: list().map((p) => ({ name: p.name, emoji: p.emoji, voice: p.voice, cron: p.cron })),
        bindings: Object.values(loadBindings()).map(({ pal, label }) => ({ pal, label })),
      };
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
