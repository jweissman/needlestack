import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { clause, draw, listed, type Aspect, type Frame } from "../../frame.ts";
import { within } from "../../register-words.ts";
import { nearest } from "../../requirements.ts";
import type { Report } from "../../report.ts";
import { colourOn } from "../../style.ts";
import type { Call, Command } from "../registry.ts";
import type { Entry, Kind, Line, Thing } from "./_entry.ts";

const PARTS = ["stands", "belongs", "proof", "lately"] as const;
/** Lines of each part on the one screen; --all has them all. */
const MOST = { stands: 5, belongs: 5, proof: 3, lately: 3 };
const HEADS = { stands: "stands", belongs: "has", proof: "proof", lately: "lately" };

const said = (l: Line, whole: boolean) => `${whole ? l.text : clause(l.text, 84)}${l.source ? `  (${l.source})` : ""}`;

function frameOf(root: string, e: Entry, whole: boolean, brief = false): Frame {
  const aspects: Aspect[] = PARTS.filter((p) => e[p].length && (!brief || p === "stands")).map((part) => {
    // A word's one part is what is in this repository; "has" is where it sits.
    const head = part === "belongs" && e.kind === "item" ? "in" : HEADS[part];
    const [value = "", ...lines] = listed(e[part], (l) => said(l, whole), `${e.kind === "item" ? "info" : "show"} ${e.kind} ${e.name} --all`, { whole, most: MOST[part] });
    return { name: head, theirs: true, value, lines };
  });
  return {
    name: "SHOW",
    about: `${basename(root)} · ${e.name} · ${/^[aei]/.test(e.kind) ? "an" : "a"} ${e.kind}`,
    lede: [said({ ...e.what, text: whole ? e.what.text : clause(e.what.text, 180) }, true)],
    aspects,
    ...(brief ? {} : { after: ["more:", ...e.more.map((m) => `  hs ${m}`)] }),
  };
}

/** The names most like an unknown one: the closest by letters, and those that hold it or that it holds. */
function like(name: string, all: string[]): string[] {
  const want = name.toLowerCase();
  const close = all.filter((n) => within(want, n.toLowerCase(), 2) || (want.length >= 3 && n.toLowerCase().includes(want)));
  const best = nearest(name, all);
  return [...new Set([...(best ? [best] : []), ...close])].slice(0, 4);
}

async function unknown(call: Call, name: string, kind: Kind | Thing | undefined, all: Record<Kind, string[]>): Promise<number> {
  const near = like(name, [...new Set(Object.entries(all).flatMap(([k, list]) => (!kind || k === kind ? list : [])))]);
  console.error(`hs info: no ${kind ?? "item, epic, capability, word, decision, sprint, landing, lane or file"} is called "${name}"${near.length ? `\n  nearest: ${near.map((n) => `hs info ${n}`).join(" · ")}` : ""}`);
  if (existsSync(join((await call.context()).root, name))) console.error(`  ${name} is a file here: hs context ${name} says what is known of it`);
  else if (call.commands.find(name)) console.error(`  ${name} is a command: hs help ${name} is its page`);
  else console.error("  hs register, hs epics, hs atlas and hs help ideas list the names there are");
  return 1;
}

/** Bare hs info: what there are entries for here, with a few of the names to type. */
function overview(root: string, all: Record<Kind, string[]>): Report {
  const few = (list: string[]) => (list.length ? `${list.length}: ${list.slice(0, 4).join(", ")}${list.length > 4 ? ", …" : ""}` : "none yet");
  const rows: [string, string[]][] = [["item", all.item], ["epic", all.epic], ["capability", all.capability], ["word", ["pin", "gate", "ratchet", "lane", ...all.word.filter((w) => !["pin", "gate", "ratchet", "lane"].includes(w))]]];
  const example = all.item[0] ?? "pin";
  return {
    data: { schema: 1, names: all },
    page: { name: "INFO", about: `${basename(root)} · an entry on one name: hs show NAME`, aspects: rows.map(([name, list]) => ({ name, value: few(list) })), after: [`hs show ${example}`, "hs help ideas"] },
    of: command,
  };
}

async function infoRun(call: Call): Promise<Report | number> {
  const { KINDS, THINGS, entries, known, names } = await import("./_entry.ts");
  let words = call.o.words.slice(1);
  const ctx = await call.context();
  const k = await known(ctx);
  if (!words.length) return overview(ctx.root, names(k));
  const { thing } = await import("./_things.ts");
  const first = words.length > 1 ? words[0]! : "";
  const kind = (KINDS as readonly string[]).includes(first) ? (first as Kind) : undefined;
  const other = (THINGS as readonly string[]).includes(first) ? (first as Thing) : undefined;
  if (kind || other) words = words.slice(1);
  const name = words.join(" ");
  const found = other ? [] : await entries(k, name, kind);
  if (!found.length && !kind) found.push(...[await thing(ctx, name, other)].filter((e) => e !== undefined));
  if (!found.length) return unknown(call, name, kind ?? other, names(k));
  const whole = call.o.flags.has("all");
  const data = { schema: 1, name, entries: found };
  if (found.length === 1) return { data, page: frameOf(ctx.root, found[0]!, whole) };
  const on = { colour: colourOn(), columns: process.stdout.isTTY ? process.stdout.columns : undefined };
  const each = found.map((e) => draw(frameOf(ctx.root, e, whole, true), undefined, on));
  const pick = found.map((e) => `  hs show ${e.kind} ${e.name}`);
  return { data, page: [`"${name}" means ${found.length} things here.`, ...each, "pick one:", ...pick].join("\n") };
}

export const command: Command = {
  name: "info",
  group: "people",
  family: "status",
  order: 6,
  mode: "show",
  hidden: true, // hs show NAME is the one word for it (NS-1099); this one runs as it did
  aspects: {},
  summary: "an entry about whatever hs names, an item, a file, a lane, a decision, a word of ours: what it is, where it stands, and what to ask next",
  booleans: ["all"],
  usage: [
    "info [item|epic|initiative|capability|word] NAME [--all] [--json]   one screen on NAME, each line with its source (--all: the whole);",
    "info [decision|sprint|landing|lane|file] NAME [--all] [--json]   the same of these, by the name a report printed",
    "info [--json]                         what there are entries for here",
    "                                      a kind before NAME picks one meaning where it has two",
  ],
  reads: ["items", "atlas", "pins"],
  asks: ["capability", "held", "item", "journey", "pin", "ratchet"],
  examples: ["info NS-326", "info capability cli", "info epic"],
  see: ["context", "register", "atlas"],
  run: infoRun,
};
