#!/usr/bin/env bun
// pals: small named characters that wake on a schedule, read the local postbox,
// and post. They take no actions.

import { ANIMALS, paint, gap, type Named } from "./names.ts";
import { adopt, forget, loadPals, tick, wake, type Outlet, type Pal } from "./pals.ts";
import { home, inbox, post, posts, shelf, type Post } from "./postbox.ts";

const HELP = `pals: small named characters that read the postbox and post. They take no actions.

  pals                                   who lives here, and your inbox
  pals new --voice jokes|digest|model [--animal frog] [--name N --emoji E]
           [--cron "*/30 * * * *"] [--reads "haystack/*,needle/*"] [--brief TEXT]
           [--board inbox] [--outlets postbox,notify,slack,stdout]
           [--endpoint URL --model NAME]            (model voice: any OpenAI-compatible endpoint)
  pals wake NAME                         wake one now
  pals tick [--now ISO]                  wake whoever is due
  pals daemon                            tick every 30 seconds until stopped
  pals serve [--port 7428]               talk to your pals in a browser (also ticks)
  pals inbox | pals board NAME           read posts
  pals post [--to NAME] [--board B] TEXT post as yourself (your outbox)
  pals shelf [PATTERN] | pals read PUBLISHER/TOPIC
  pals forget NAME
  pals animals

Everything lives in ${home()} (set POSTBOX_HOME to move it).`;

function options(args: string[]) {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--")) words.push(a);
    else if (["json", "help"].includes(a.slice(2))) flags.add(a.slice(2));
    else values.set(a.slice(2), args[++i] ?? "");
  }
  return { values, flags, words };
}

const list = (v?: string) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined);
const ago = (iso: string) => {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
};

function author(p: Post): Named {
  return { name: p.from.name, emoji: p.from.emoji ?? (p.from.kind === "person" ? "🧑" : p.from.kind === "tool" ? "🧰" : "🤖") };
}

function show(p: Post) {
  const head = `${paint(author(p))}${p.to ? ` → ${p.to}` : ""}${p.board !== "inbox" ? ` [${p.board}]` : ""} · ${ago(p.at)}`;
  console.log(head);
  for (const line of `${p.subject ? `${p.subject}\n` : ""}${p.body}`.split("\n")) console.log(`  ${line}`);
}

function roster(pals: Pal[]) {
  if (!pals.length) console.log("nobody lives here yet — try: pals new --animal frog --voice jokes --cron \"0 * * * *\"");
  for (const p of pals)
    console.log(`${paint(p)}${gap(p, 22)}${p.voice.padEnd(7)} ${(p.cron ?? "on demand").padEnd(14)} reads ${p.reads.join(",") || "nothing"} → ${p.outlets.join(",")}${p.board !== "inbox" ? ` [${p.board}]` : ""}`);
}

async function main(argv: string[]): Promise<number> {
  const o = options(argv);
  const [command = "", ...rest] = o.words;
  const json = o.flags.has("json");
  if (o.flags.has("help") || command === "help") {
    console.log(HELP);
    return 0;
  }
  switch (command) {
    case "": {
      const pals = loadPals();
      if (json) {
        console.log(JSON.stringify({ home: home(), pals, inbox: inbox(10) }, null, 2));
        return 0;
      }
      roster(pals);
      const box = inbox(5);
      if (box.length) {
        console.log("\nINBOX");
        box.forEach(show);
      }
      return 0;
    }
    case "new": {
      const voice = (o.values.get("voice") ?? "jokes") as Pal["voice"];
      if (!["jokes", "digest", "model"].includes(voice)) throw new Error("--voice must be jokes, digest or model");
      const pal = adopt({
        voice,
        animal: o.values.get("animal"),
        name: o.values.get("name"),
        emoji: o.values.get("emoji"),
        cron: o.values.get("cron"),
        reads: list(o.values.get("reads")),
        brief: o.values.get("brief"),
        board: o.values.get("board"),
        outlets: list(o.values.get("outlets")) as Outlet[] | undefined,
        endpoint: o.values.get("endpoint"),
        model: o.values.get("model"),
        slack_webhook_env: o.values.get("slack-env"),
      });
      console.log(json ? JSON.stringify(pal, null, 2) : `${paint(pal)} moved in (${pal.voice}${pal.cron ? `, wakes ${pal.cron}` : ", wakes when asked"}). Say hi: pals wake ${pal.name}`);
      return 0;
    }
    case "wake": {
      const name = rest[0];
      if (!name) break;
      const match = loadPals().find((p) => p.name === name || p.name.split("-").includes(name) || p.emoji === name);
      if (!match) throw new Error(`no pal matches ${name}`);
      const d = await wake(match.name);
      if (json) console.log(JSON.stringify(d, null, 2));
      else if (!d.said) console.log(`${paint(match)} woke, read the shelf, and had nothing to say.`);
      else {
        if (!match.outlets.includes("stdout")) console.log(`${paint(match)}: ${d.said.body}`);
        for (const r of d.outlets.filter((r) => !r.ok)) console.log(`  (${r.outlet} not delivered: ${r.note ?? "failed"})`);
      }
      return 0;
    }
    case "tick": {
      const now = o.values.get("now") ? new Date(o.values.get("now")!) : new Date();
      const done = await tick(now);
      if (json) console.log(JSON.stringify(done, null, 2));
      else if (!done.length) console.log("nobody is due");
      else for (const d of done) console.log(`${d.pal}: ${d.said ? d.said.body.split("\n")[0] : "(nothing to say)"}`);
      return 0;
    }
    case "daemon": {
      console.log(`pals daemon: ticking every 30s in ${home()} — Ctrl-C to stop`);
      for (;;) {
        for (const d of await tick()) if (d.said) console.log(`${new Date().toISOString().slice(11, 19)} ${d.pal}: ${d.said.body.split("\n")[0]}`);
        await Bun.sleep(30_000);
      }
    }
    case "serve": {
      const { servePals } = await import("./serve.ts");
      const server = servePals({ port: Number(o.values.get("port") ?? 7428), you: process.env.USER ?? "you" });
      console.log(`pals at ${server.url} · postbox ${home()}`);
      for (;;) {
        await tick().catch((e) => console.error(`tick: ${(e as Error).message}`));
        await Bun.sleep(30_000);
      }
    }
    case "inbox": {
      const box = inbox(Number(o.values.get("limit") ?? 20));
      if (json) console.log(JSON.stringify(box, null, 2));
      else if (!box.length) console.log("your inbox is empty");
      else box.forEach(show);
      return 0;
    }
    case "board": {
      const board = rest[0] ?? "inbox";
      const ps = posts({ board, limit: Number(o.values.get("limit") ?? 20) });
      if (json) console.log(JSON.stringify(ps, null, 2));
      else ps.forEach(show);
      return 0;
    }
    case "post": {
      const body = rest.join(" ").trim();
      if (!body) break;
      const p = post({ from: { name: process.env.USER ?? "you", emoji: "🧑", kind: "person" }, board: o.values.get("board") ?? (o.values.get("to") ? "letters" : "outbox"), to: o.values.get("to"), body });
      console.log(json ? JSON.stringify(p) : `posted${p.to ? ` to ${p.to}` : ""} on ${p.board}`);
      return 0;
    }
    case "shelf": {
      const docs = shelf(rest[0] ?? "*");
      if (json) console.log(JSON.stringify(docs.map(({ data, ...d }) => d), null, 2));
      else if (!docs.length) console.log("the shelf is empty — tools publish here (e.g. hs publish)");
      else for (const d of docs) console.log(`${`${d.publisher}/${d.topic}`.padEnd(36)} ${ago(d.generated_at).padEnd(8)} ${d.summary.split("\n")[0]!.slice(0, 90)}`);
      return 0;
    }
    case "read": {
      const ref = rest[0];
      if (!ref) break;
      const [doc] = shelf(ref);
      if (!doc) throw new Error(`nothing on the shelf at ${ref}`);
      if (json) console.log(JSON.stringify(doc, null, 2));
      else console.log([`${doc.title} · ${doc.publisher}/${doc.topic} · ${ago(doc.generated_at)}${doc.source ? ` · ${doc.source}` : ""}`, "", doc.summary, ...(doc.highlights ?? []).map((h) => `  • ${h}`)].join("\n"));
      return 0;
    }
    case "forget": {
      if (!rest[0]) break;
      forget(rest[0]);
      console.log(`${rest[0]} moved out`);
      return 0;
    }
    case "animals":
      console.log(ANIMALS.map(([a, e]) => `${e} ${a}`).join("  "));
      return 0;
  }
  console.error(HELP);
  return 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  console.error(`pals: ${(e as Error).message}`);
  process.exitCode = 2;
}
