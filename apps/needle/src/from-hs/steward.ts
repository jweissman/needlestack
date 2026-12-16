// The steward: Haystack's own agent, wearing a pal's face. In the room (and, when configured, on Slack) it is one of
// the household, 🧭 the steward; asked something, it answers by running one of Haystack's named commands in this
// repository and saying what came back. It speaks for the household too: a daily digest of the rooms and the meter.
//
// It is not a pal that acts (docs/decisions/2026-12-03-the-steward.md). The pals runtime gives it nothing: in
// pals.toml it has the puppet voice, which never speaks. Its words reach the postbox as any pal's do; its actions are
// Haystack's, from a closed list, under the grants .haystack gives it:
//
//   [steward]
//   grant = ["read"]                     # read: health, doctor, kanban, sprint, next, streams, guru, boundaries, stats
//                                        # intake: take the pals' proposals · publish: put the sheets on the shelf
//                                        # note: write a note for triage
//   slack_env = "STEWARD_SLACK_WEBHOOK"  # the digest also goes to Slack, if that variable holds a webhook URL
//
// A request it is not granted, it answers with what it would run, for a person to run. It never runs anything else.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Postbox, type Post } from "../../../../packages/postbox/src/postbox.ts";
import type { RunContext } from "../../../haystack/src/execute.ts";
import { localState } from "../../../haystack/src/ledger.ts";

export const STEWARD = { name: "steward", emoji: "🧭", display: "Steward" };

export interface Command {
  name: string;
  grant: "read" | "intake" | "publish" | "note";
  /** What hs runs: fixed words, never a shell; an argument only where `takes` says so. */
  argv: string[];
  takes?: "text";
  says: string;
}

export const COMMANDS: Command[] = [
  { name: "attention", grant: "read", argv: ["attention"], says: "what needs you now, and that the rest is quiet" },
  { name: "health", grant: "read", argv: ["health"], says: "the meter: defects, features, debt" },
  { name: "doctor", grant: "read", argv: ["doctor"], says: "checks on hs and the project" },
  { name: "sprint", grant: "read", argv: ["sprint"], says: "the running sprint, per stream" },
  { name: "kanban", grant: "read", argv: ["kanban", "--limit", "5"], says: "the board" },
  { name: "next", grant: "read", argv: ["stats"], says: "where things stand and the next best items" },
  { name: "streams", grant: "read", argv: ["streams"], says: "the work streams" },
  { name: "guru", grant: "read", argv: ["guru"], says: "critical paths" },
  { name: "boundaries", grant: "read", argv: ["boundaries"], says: "the architecture check" },
  { name: "intake", grant: "intake", argv: ["intake", "--apply"], says: "take what the pals proposed (nominations, notes)" },
  { name: "publish", grant: "publish", argv: ["publish"], says: "put Haystack's sheets on the shelf" },
  { name: "note", grant: "note", argv: ["note", "--as", "steward", "-m"], takes: "text", says: "write a note for triage" },
];

export interface Routed {
  command?: Command;
  text?: string;
  /** Said when nothing fits. */
  none?: string;
}

const KEYWORDS: [RegExp, string][] = [
  [/\b(needs? me|needs? you|attention|morning|anything for me|what'?s up)\b/i, "attention"],
  [/\b(health|meter|how are we|strained|healthy)\b/i, "health"],
  [/\b(doctor|check[- ]?up|what'?s wrong|diagnos)/i, "doctor"],
  [/\b(sprint|progress)\b/i, "sprint"],
  [/\b(board|kanban)\b/i, "kanban"],
  [/\b(next|what should|priorit|stats|status)\b/i, "next"],
  [/\b(streams?)\b/i, "streams"],
  [/\b(critical|path|blocking|guru)\b/i, "guru"],
  [/\b(boundar|architecture|imports?)\b/i, "boundaries"],
  [/\b(intake|nominat|proposals?)\b/i, "intake"],
  [/\bpublish|shelf|sheets?\b/i, "publish"],
  [/\b(note|remember|write down)\b/i, "note"],
];

/** Which command a request asks for: the local model picks from the list, else keywords do. Never a free command. */
export async function route(text: string, mind?: { endpoint: string; model: string }, fetcher: typeof fetch = fetch): Promise<Routed> {
  const byName = (n?: string) => COMMANDS.find((c) => c.name === n?.toLowerCase());
  const body = text.replace(/@steward\b/gi, "").trim();
  if (mind) {
    try {
      const res = await fetcher(`${mind.endpoint.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: mind.model,
          temperature: 0,
          max_tokens: 400,
          messages: [
            { role: "system", content: `Pick the one command that answers the request. Reply with exactly one line: "DO: NAME" or "DO: note: TEXT" or "DO: none". Commands:\n${COMMANDS.map((c) => `${c.name}: ${c.says}`).join("\n")}` },
            { role: "user", content: body },
          ],
        }),
        signal: AbortSignal.timeout(60_000),
      });
      const said = ((await res.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? "";
      const m = /DO:\s*([a-z]+)(?::\s*(.+))?/i.exec(said.replace(/<think>[\s\S]*?<\/think>/g, ""));
      if (m) {
        if (m[1]!.toLowerCase() === "none") return { none: "I can only run Haystack's own commands" };
        const c = byName(m[1]);
        if (c) return { command: c, ...(c.takes ? { text: (m[2] ?? body).trim().slice(0, 400) } : {}) };
      }
    } catch {
      // No mind to ask: keywords decide.
    }
  }
  for (const [re, name] of KEYWORDS) if (re.test(body)) {
    const c = byName(name)!;
    return { command: c, ...(c.takes ? { text: body.replace(/^.*?\b(note|remember|write down)\b[:\s]*/i, "").slice(0, 400) } : {}) };
  }
  return { none: "I can only run Haystack's own commands" };
}

export const grantsOf = (config: RunContext["config"]) => ((config as { steward?: { grant?: string[] } }).steward?.grant ?? ["read"]) as Command["grant"][];

/** Runs a granted command with hs in this repository; a command not granted is described, not run. */
export async function act(ctx: RunContext, r: Routed, hs: string[], fromHs = [process.execPath, join(import.meta.dir, "cli.ts")]): Promise<{ ran: boolean; text: string; argv?: string[] }> {
  if (!r.command) return { ran: false, text: `${r.none ?? "I didn't follow"}. I can: ${COMMANDS.map((c) => c.name).join(", ")}.` };
  const argv = [...r.command.argv, ...(r.command.takes ? [r.text ?? ""] : [])];
  // Only what the registry holds (NS-295); under the read grant, only what reads.
  const { COMMANDS: REGISTRY } = await import("../../../haystack/src/commands/index.ts");
  const { readsOnly } = await import("../../../haystack/src/commands/registry.ts");
  const { MOVED } = await import("./commands.ts");
  const moved = MOVED.find((c) => c.name === argv[0]);
  const known = moved ?? REGISTRY.find(argv[0] ?? "");
  if (!known) return { ran: false, argv, text: `hs has no command ${argv[0]}; I only run hs's own commands.` };
  if (r.command.grant === "read" && !readsOnly(known, argv)) return { ran: false, argv, text: `hs ${known.name} can write (${known.mode}), so the read grant does not reach it.` };
  if (!grantsOf(ctx.config).includes(r.command.grant))
    return { ran: false, argv, text: `That needs the ${r.command.grant} grant, which I don't have here. A person can run: hs ${argv.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}` };
  const p = Bun.spawnSync([...(moved ? fromHs : hs), "--root", ctx.root, ...argv], { cwd: ctx.root, env: { ...process.env, NO_COLOR: "1" }, stdout: "pipe", stderr: "pipe" });
  const out = (p.stdout.toString() + (p.exitCode ? `\n${p.stderr.toString()}` : "")).replace(/\x1b\[[0-9;]*m/g, "").trim();
  return { ran: true, argv, text: out };
}

/** What the steward says: the gist of what came back, short enough for a room. */
export function gist(name: string, text: string, max = 14): string {
  const lines = text.split("\n").filter((l) => l.trim() && !/^\s*[─-]{8,}/.test(l));
  return `${name}:\n${lines.slice(0, max).join("\n")}${lines.length > max ? `\n… (${lines.length - max} more lines: hs ${name})` : ""}`;
}

const cursorFile = (root: string) => localState(root, "steward.json");

/** Requests to the steward since last time: a letter to it, or a room post that @mentions it. */
export function requests(box: Postbox, root: string): Post[] {
  const seen = new Set<string>(existsSync(cursorFile(root)) ? (JSON.parse(readFileSync(cursorFile(root), "utf8")) as { seen: string[] }).seen : []);
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  return box
    .posts({ since, limit: 2000 })
    .filter((p) => !seen.has(p.id) && p.from.name !== STEWARD.name && p.from.kind !== "tool" && (p.to === STEWARD.name || (p.board.startsWith("room:") && /@steward\b/i.test(p.body))));
}

function markSeen(root: string, ids: string[]) {
  const f = cursorFile(root);
  const seen: string[] = existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as { seen: string[] }).seen : [];
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify({ seen: [...seen, ...ids].slice(-2000) }));
}

/** One round: answer every request waiting, in the place it was asked. */
export async function steward(ctx: RunContext, o: { box?: Postbox; hs: string[]; mind?: { endpoint: string; model: string }; fetcher?: typeof fetch }): Promise<{ answered: { post: string; command?: string; ran: boolean }[] }> {
  const box = o.box ?? new Postbox();
  const answered: { post: string; command?: string; ran: boolean }[] = [];
  for (const p of requests(box, ctx.root)) {
    const r = await route(p.body, o.mind, o.fetcher);
    const a = await act(ctx, r, o.hs);
    const body = a.ran && r.command ? `@${p.from.name} ${gist(`hs ${a.argv!.join(" ")}`, a.text)}` : `@${p.from.name} ${a.text}`;
    box.post({ from: { name: STEWARD.name, emoji: STEWARD.emoji, kind: "pal" }, board: p.board.startsWith("room:") ? p.board : "letters", to: p.board.startsWith("room:") ? undefined : p.from.name, body, refs: [`post:${p.id}`] });
    answered.push({ post: p.id, command: r.command?.name, ran: a.ran });
    markSeen(ctx.root, [p.id]);
  }
  return { answered };
}

/** The day in the household, in the steward's words: who talked where, what the meter says, how the sprint goes. */
export function digest(box: Postbox, facts: { health?: string; sprint?: string }, now = new Date()): string {
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const posts = box.posts({ since, limit: 5000 }).filter((p) => p.from.kind === "pal" && p.from.name !== STEWARD.name);
  const byRoom = new Map<string, Map<string, number>>();
  for (const p of posts) {
    const room = p.board.startsWith("room:") ? p.board.slice(5) : p.board;
    const m = byRoom.get(room) ?? new Map();
    m.set(`${p.from.emoji ?? ""}${p.from.name}`, (m.get(`${p.from.emoji ?? ""}${p.from.name}`) ?? 0) + 1);
    byRoom.set(room, m);
  }
  const rooms = [...byRoom].sort((a, b) => [...b[1].values()].reduce((x, y) => x + y, 0) - [...a[1].values()].reduce((x, y) => x + y, 0));
  return [
    `${STEWARD.emoji} The day in the household`,
    rooms.length ? rooms.slice(0, 4).map(([room, who]) => `• ${room}: ${[...who].map(([n, k]) => `${n} ${k}`).join(", ")}`).join("\n") : "• a quiet day: nobody spoke",
    facts.health ? `• health: ${facts.health}` : "",
    facts.sprint ? `• sprint: ${facts.sprint}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Posts the digest to a Slack incoming webhook, if one is configured. Returns whether it went. */
export async function toSlack(text: string, url: string | undefined, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!url) return false;
  const r = await fetcher(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
  return r.ok;
}
