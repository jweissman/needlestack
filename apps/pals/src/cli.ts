#!/usr/bin/env bun
// pals: small friends that live on your machine. Adopt one, chat with it, let it
// send you jokes. On their own they take no actions; other systems can speak
// through them.

import { face } from "./look.ts";
import { ANIMALS, gap, paint, type Named } from "../../../packages/postbox/src/names.ts";
import { discover, doctor } from "./local.ts";
import { createPals, type Outlet, type Pal } from "./pals.ts";
import { describeLobby, enterLobby, lobby } from "../../../packages/postbox/src/lobby.ts";
import { home, type Post } from "../../../packages/postbox/src/postbox.ts";

const HELP = `pals — small friends that live on your machine

  pals list                              who lives here
  pals menagerie [--fresh]               everyone, pretty: colours, characters, and a hello from each
  pals names [--apply] [--all]           each pal without a name picks its own (--apply keeps them)
  pals review                            they look over the backlog and may nominate one to Haystack (hs intake)
  pals lobby                             what is running on this machine, and why (services, workers, agents, puppets)
  pals new [--animal frog] [--voice model|claude|digest] [--cron "0 * * * *"]
           [--brief TEXT] [--reads "haystack/*"] [--outlets postbox,notify,slack,stdout]
           [--endpoint URL --model NAME]  model: any OpenAI-compatible endpoint (e.g. LM Studio);
                                          the default when one answers (found, then kept in pals.toml [defaults])
           [--model claude-opus-5-5]      claude: the Anthropic API (credentials from your environment)
  pals                                   the shared room: talk to all your pals at once
  pals room [--plain]                    everyone, full screen: the room, a box to type in, every pal in the tray
  pals chat PAL                          talk with one pal (/help inside for slash commands)
  pals chat PAL PAL…                     a shared chat with several pals
  pals view [--port 7428]                chat with your pals in a browser (also wakes them on schedule)
  pals inbox                             what pals and tools have sent you
  pals say PAL TEXT [--to you]           speak through a pal (for scripts and other systems)
  pals bind PAL LABEL | unbind LABEL | bindings
                                         let another system speak through a pal with a token
  pals stdio PAL [--for INTENT]          steer a pal from another program (NDJSON on stdin/stdout);
                                         it shows in the lobby as a puppet, with INTENT
  pals wake-up [--voice PAL]             everyone wakes, reads their sheets and huddles; the voice shares any news
  pals play [--rounds 3]                 the playground: the pals talk among themselves about today's news
  pals wake PAL | tick | daemon          wake one now / whoever is due / keep waking (missed is lost, never replayed)
  pals shelf [PATTERN] | read REF        what tools have published (the postbox shelf)
  pals doctor                            which model endpoints answer, and whether each pal's model is reachable
  pals rename PAL [NEW-ID]               a new id everywhere (default: an alliterative one); history kept
  pals forget PAL | animals

Everything lives in ${home()} (set POSTBOX_HOME to move it).`;

function options(args: string[]) {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--")) words.push(a);
    else if (["json", "help", "fresh", "apply", "all", "plain"].includes(a.slice(2))) flags.add(a.slice(2));
    else values.set(a.slice(2), args[++i] ?? "");
  }
  return { values, flags, words };
}

const list = (v?: string) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined);
const ago = (iso: string) => {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? "now" : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
};
const me = () => ({ name: process.env.USER ?? "you", emoji: "🧑" });
const author = (p: Post): Named => ({ name: p.from.name, emoji: p.from.emoji ?? (p.from.kind === "person" ? "🧑" : p.from.kind === "tool" ? "🧰" : "🤖") });

function show(p: Post) {
  console.log(`${paint(author(p))}${p.to ? ` → ${p.to}` : ""}${p.board !== "inbox" ? ` [${p.board}]` : ""} · ${ago(p.at)}`);
  for (const line of `${p.subject ? `${p.subject}\n` : ""}${p.body}`.split("\n")) console.log(`  ${line}`);
}

function roster(pals: Pal[]) {
  if (!pals.length) {
    console.log('nobody lives here yet — try: pals new --animal frog --cron "0 9-17 * * 1-5"');
    return;
  }
  for (const p of pals) console.log(`${paint(p)}${gap(p, 22)}${p.voice.padEnd(7)} ${(p.cron ?? "on demand").padEnd(16)} ${p.brief.slice(0, 60)}`);
}

/** A terminal conversation: one pal is a direct chat, several share a room. */
async function main(argv: string[]): Promise<number> {
  const o = options(argv);
  // No command: in a terminal, the shared room with everyone; piped, the list.
  const [command = process.stdout.isTTY && process.stdin.isTTY ? "room" : "list", ...rest] = o.words;
  const json = o.flags.has("json");
  const pals = createPals();
  if (o.flags.has("help") || command === "help") {
    console.log(HELP);
    return 0;
  }
  const must = (q?: string) => {
    if (!q) throw new Error("which pal? (pals list)");
    const p = pals.find(q);
    if (!p) throw new Error(`no pal named ${q} (pals list)`);
    return p;
  };

  switch (command) {
    case "list": {
      if (json) console.log(JSON.stringify(pals.list(), null, 2));
      else roster(pals.list());
      return 0;
    }
    case "new": {
      let voice = o.values.get("voice") ?? pals.defaults().voice;
      let note = "";
      // A local model by default: find one, and remember it in pals.toml [defaults] for every model pal.
      if ((!voice || voice === "model") && !(o.values.get("endpoint") && o.values.get("model"))) {
        const found = await discover(pals);
        if (found) {
          pals.setDefaults(found);
          voice = "model";
          note = ` It speaks through ${found.model} at ${found.endpoint}.`;
        } else if (!voice && process.env.PALS_CANNED === "1") {
          voice = "jokes";
          note = " No local model answered (pals doctor), so it tells jokes.";
        } else if (!voice) {
          throw new Error("no local model answered (pals doctor). Start LM Studio or another OpenAI-compatible server, or pass --voice claude.");
        }
      }
      const pal = pals.adopt({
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
      console.log(json ? JSON.stringify(pal, null, 2) : `${paint(pal)} moved in.${note} Say hi: pals chat ${pal.name.split("-").at(-1)}`);
      return 0;
    }
    case "wake-up": {
      // Pals wake themselves: read their sheets, huddle, and the voice shares any news (morning.ts).
      const { wakeUp } = await import("./morning.ts");
      const { thinking, ink, palColor } = await import("./tui.ts");
      const i = ink();
      const m = await wakeUp(pals, { voice: o.values.get("voice"), you: me().name, busy: (l) => (json ? () => {} : thinking(l, [120, 140, 220])) });
      if (json) console.log(JSON.stringify(m, null, 2));
      else {
        if (!m.huddle.length && !m.chat?.length) console.log(i.dim("Nothing new on anyone's sheets, and nothing to chat about."));
        for (const r of m.huddle) console.log(`${i.fg(palColor(pals.find(r.from.name) ?? { name: r.from.name }), `${face(r.from)} ${r.from.name}`)} › ${r.body}`);
        if (m.chat?.length) {
          console.log(i.dim("\nNothing new on anyone's sheets, so they talked about the headlines:"));
          for (const r of m.chat) console.log(`${i.fg(palColor(pals.find(r.from.name) ?? { name: r.from.name }), `${face(r.from)} ${r.from.name}`)} › ${r.body}`);
        }
        for (const s of m.suggestions ?? []) console.log(`\n📮 ${face(s.from)} ${s.from.name} left a suggestion for the agents: ${s.body}`);
        const v = m.voice && pals.find(m.voice);
        if (v && m.huddle.length) console.log(m.news ? `\n📣 ${face(v)} ${v.name} told you: ${m.news}` : i.dim(`\n${face(v)} ${v.name} judged it was not worth interrupting you.`));
      }
      return 0;
    }
    case "names": {
      // Each pal without a display name picks its own; --apply keeps them (--all asks everyone again).
      const { nameThemselves } = await import("./menagerie.ts");
      const { thinking } = await import("./tui.ts");
      const stop = thinking("they're choosing", [120, 140, 220]);
      const picks = await nameThemselves(pals, { all: o.flags.has("all") }).finally(stop);
      for (const { pal, name } of picks) {
        console.log(`  ${face(pal)}  ${pal.name.padEnd(16)} ${name ? `would like to be called ${name}` : "didn't pick a name"}`);
        if (name && o.flags.has("apply")) pals.update(pal.name, { display: name });
      }
      if (!picks.length) console.log("  everyone already has a name (--all to ask again)");
      else console.log(o.flags.has("apply") ? "\n  kept." : "\n  pals names --apply keeps them.");
      return 0;
    }
    case "review": {
      // The pals look over the backlog and may nominate (READY: ID — why); hs intake decides what to take.
      const { review } = await import("./review.ts");
      const { thinking } = await import("./tui.ts");
      let stop = thinking("reading the backlog", [120, 140, 220]);
      const r = await review(pals, {
        onSpeaker: (n) => (stop(), (stop = thinking(`${pals.find(n)?.display ?? n} is thinking`, [120, 140, 220]))),
        onTurn: (t) => {
          stop();
          console.log(`\n  ${face(t.post.from)} ${pals.find(t.post.from.name)?.display ?? t.post.from.name}\n     ${t.said}`);
          for (const a of t.asks) console.log(`     📮 to haystack · ${a.body}`);
          for (const d of t.dropped) console.log(`     ✗ not sent (not on the backlog): ${d}`);
        },
      }).finally(() => stop());
      if (!r) console.log("no backlog on the shelf yet: hs publish puts one there");
      else console.log("\n  hs intake shows what Haystack would take; hs intake --apply takes it.");
      return 0;
    }
    case "menagerie": {
      const { menagerie, vacancies, renderMenagerie } = await import("./menagerie.ts");
      const { thinking } = await import("./tui.ts");
      const stop = json ? () => {} : thinking("saying hello", [120, 140, 220]);
      const members = await menagerie(pals, { fresh: o.flags.has("fresh"), you: me().name });
      stop();
      if (json) console.log(JSON.stringify({ members: members.map((m) => ({ ...m, pal: m.pal.name })), vacancies: vacancies(pals) }, null, 2));
      else console.log(renderMenagerie(members, vacancies(pals)));
      return 0;
    }
    case "play": {
      // The playground: the pals talk about today's headlines, a few rounds, while you watch.
      const { play } = await import("./playground.ts");
      const { thinking, ink, palColor } = await import("./tui.ts");
      const i = ink();
      let stop = json ? () => {} : thinking("reading the paper", [120, 140, 220]);
      const r = await play(pals, {
        rounds: Number(o.values.get("rounds") ?? 3),
        onRound: (k, replies) => {
          stop();
          if (!json) {
            if (k === 1) console.log(i.dim("📰 today's headlines are out\n"));
            for (const p of replies) console.log(`${i.fg(palColor(pals.find(p.from.name) ?? { name: p.from.name }), face({ emoji: p.from.emoji ?? "🤖" }))}  ${p.body}`);
            if (!replies.length) console.log(i.dim("  (they ran out of things to say)"));
          }
          stop = json ? () => {} : thinking("…", [120, 140, 220]);
        },
      });
      stop();
      if (json) console.log(JSON.stringify(r, null, 2));
      else if (!r.headlines.length) console.log(i.dim("No headlines today (offline?), so nothing to talk about."));
      return 0;
    }
    case "rename": {
      const pal = must(rest[0]);
      const { nameWithAnimal } = await import("../../../packages/postbox/src/names.ts");
      const to = rest[1] ?? nameWithAnimal(pal.name.split("-").at(-1)!, new Set(pals.list().map((p) => p.name))).name;
      const renamed = pals.rename(pal.name, to);
      console.log(`${paint(pal)} is now ${paint(renamed)} (history, bindings and schedule kept)`);
      return 0;
    }
    case "lobby": {
      const here = lobby(pals.box);
      if (json) console.log(JSON.stringify(here, null, 2));
      else {
        for (const line of describeLobby(here)) console.log(line);
        const b = pals.bindings();
        if (b.length) console.log(`\nbound: ${b.map((x) => `${x.label} → ${x.pal}`).join(", ")}`);
      }
      return 0;
    }
    case "doctor": {
      const d = await doctor(pals);
      if (json) console.log(JSON.stringify(d, null, 2));
      else {
        for (const e of d.endpoints) console.log(`${e.ok ? "✓" : "✗"} ${e.endpoint}  ${e.ok ? (e.models.length ? e.models.join(", ") : "(no models loaded)") : e.error}`);
        if (!d.endpoints.length) console.log("no endpoints to try — set PALS_ENDPOINTS or [defaults] endpoint in pals.toml");
        for (const p of d.pals) console.log(`${p.ok === null ? "·" : p.ok ? "✓" : "✗"} ${paint(p)}${gap(p, 22)}${p.voice.padEnd(7)} ${p.model ? `${p.model} — ` : ""}${p.note}`);
      }
      return d.pals.some((p) => p.ok === false) ? 1 : 0;
    }
    case "room":
    case "chat": {
      // pals chat PAL talks to one; pals chat (or pals room) is everyone at once.
      const { chat } = await import("./tui.ts");
      const names = command === "room" ? [] : rest;
      // A terminal gets the full screen (screen.ts): the room, a box to type in, every pal in the tray.
      // --plain (or a pipe, or PALS_PLAIN=1) keeps the line-by-line chat.
      if (process.stdout.isTTY && process.stdin.isTTY && !o.flags.has("plain") && !process.env.PALS_PLAIN && !process.env.NO_COLOR) {
        const { openScreen } = await import("./screen.ts");
        const { roomView } = await import("./view.ts");
        const you = me();
        // While the room is open you are here: the pals know, and talk more often (ambient.ts).
        const here = enterLobby(pals.box, { kind: "person", name: you.name, emoji: you.emoji, what: "pals room", intent: "in the room with the pals" });
        const screen = openScreen({ you, view: roomView(pals, "lounge") });
        try {
          await chat(pals, names, screen);
        } finally {
          screen.close();
          here.leave();
        }
        return 0;
      }
      await chat(pals, names, { write: (t) => process.stdout.write(t), lines: console, you: me() });
      return 0;
    }
    case "view":
    case "serve": {
      const { servePals } = await import("./serve.ts");
      const server = servePals({ port: Number(o.values.get("port") ?? 7428), pals, you: me().name });
      console.log(`pals at ${server.url} · postbox ${home()}`);
      enterLobby(pals.box, { kind: "service", name: "pals view", emoji: "🪟", what: "pals view", intent: "chat with your pals in a browser; wakes them on schedule", url: server.url.toString() });
      for (;;) {
        await pals.tick().catch((e) => console.error(`tick: ${(e as Error).message}`));
        // A quiet lounge gets a turn now and then: often while someone is here, hourly otherwise (ambient.ts).
        await import("./ambient.ts").then(({ ambient }) => ambient(pals)).catch(() => {});
        await Bun.sleep(30_000);
      }
    }
    case "say": {
      const pal = must(rest[0]);
      const text = rest.slice(1).join(" ").trim();
      if (!text) throw new Error("say what?");
      const d = await pals.say(pal.name, text, { to: o.values.get("to"), subject: o.values.get("subject") });
      if (json) console.log(JSON.stringify(d, null, 2));
      for (const r of d.outlets.filter((r) => !r.ok)) console.error(`(${r.outlet} not delivered: ${r.note ?? "failed"})`);
      return d.outlets.some((r) => r.ok) ? 0 : 1;
    }
    case "bind": {
      const pal = must(rest[0]);
      if (!rest[1]) throw new Error("bind PAL LABEL — the label names the system, e.g. ci");
      const token = pals.bind(pal.name, rest[1]);
      console.log(json ? JSON.stringify({ pal: pal.name, label: rest[1], token }) : `${paint(pal)} is bound to ${rest[1]}. Token (shown once):\n${token}\n\nWith pals view running:\n  curl -X POST http://127.0.0.1:7428/api/pals/${pal.name}/say \\\n    -H "authorization: Bearer $TOKEN" -H "content-type: application/json" -d '{"text":"build is green"}'`);
      return 0;
    }
    case "unbind": {
      if (!rest[0]) break;
      console.log(`${pals.unbind(rest[0])} binding(s) removed`);
      return 0;
    }
    case "bindings": {
      const b = pals.bindings();
      if (json) console.log(JSON.stringify(b, null, 2));
      else if (!b.length) console.log("no bindings — pals bind PAL LABEL");
      else for (const x of b) console.log(`${x.label.padEnd(14)} → ${x.pal.padEnd(20)} ${x.token}  since ${x.created_at.slice(0, 10)}`);
      return 0;
    }
    case "stdio": {
      const { stdioLane } = await import("./stdio.ts");
      const pal = must(rest[0]);
      // Whoever steers this pal is visible: the lobby says which pal, for what, and which process holds the lane.
      const entered = enterLobby(pals.box, {
        kind: "puppet",
        name: pal.name,
        emoji: pal.emoji,
        what: "pals stdio",
        intent: o.values.get("for") || `steered over stdio by pid ${process.ppid}`,
        pal: pal.name,
        detail: { steered_by_pid: process.ppid },
      });
      await stdioLane(pals, pal.name);
      entered.leave();
      return 0;
    }
    case "wake": {
      const pal = must(rest[0]);
      const d = await pals.wake(pal.name);
      if (json) console.log(JSON.stringify(d, null, 2));
      else if (!d.said) console.log(`${paint(pal)} woke and had nothing to say.`);
      else {
        if (!pal.outlets.includes("stdout")) console.log(`${paint(pal)}: ${d.said.body}`);
        for (const r of d.outlets.filter((r) => !r.ok)) console.log(`  (${r.outlet} not delivered: ${r.note ?? "failed"})`);
      }
      return 0;
    }
    case "tick": {
      const now = o.values.get("now") ? new Date(o.values.get("now")!) : new Date();
      const done = await pals.tick(now);
      if (json) console.log(JSON.stringify(done, null, 2));
      else if (!done.length) console.log("nobody is due");
      else for (const d of done) console.log(`${d.pal}: ${d.said ? d.said.body.split("\n")[0] : "(nothing to say)"}`);
      return 0;
    }
    case "daemon": {
      console.log(`pals daemon: waking pals on schedule in ${home()} — Ctrl-C to stop`);
      enterLobby(pals.box, { kind: "service", name: "pals daemon", emoji: "⏰", what: "pals daemon", intent: "wake pals on their schedules" });
      for (;;) {
        for (const d of await pals.tick()) if (d.said) console.log(`${new Date().toISOString().slice(11, 19)} ${d.pal}: ${d.said.body.split("\n")[0]}`);
        const a = await import("./ambient.ts").then(({ ambient }) => ambient(pals)).catch(() => null);
        for (const p of a?.replies ?? []) console.log(`${new Date().toISOString().slice(11, 19)} ${p.from.name} (in the ${a!.space}): ${p.body.split("\n")[0]}`);
        await Bun.sleep(30_000);
      }
    }
    case "inbox": {
      const box = pals.box.inbox(Number(o.values.get("limit") ?? 20));
      if (json) console.log(JSON.stringify(box, null, 2));
      else if (!box.length) console.log("your inbox is empty");
      else box.forEach(show);
      return 0;
    }
    case "board": {
      const ps = pals.box.posts({ board: rest[0] ?? "inbox", limit: Number(o.values.get("limit") ?? 20) });
      if (json) console.log(JSON.stringify(ps, null, 2));
      else ps.forEach(show);
      return 0;
    }
    case "post": {
      const body = rest.join(" ").trim();
      if (!body) break;
      const p = pals.box.post({ from: { ...me(), kind: "person" }, board: o.values.get("board") ?? (o.values.get("to") ? "letters" : "outbox"), to: o.values.get("to"), body });
      console.log(json ? JSON.stringify(p) : `posted${p.to ? ` to ${p.to}` : ""} on ${p.board}`);
      return 0;
    }
    case "shelf": {
      const docs = pals.box.shelf(rest[0] ?? "*");
      if (json) console.log(JSON.stringify(docs.map(({ data, ...d }) => d), null, 2));
      else if (!docs.length) console.log("the shelf is empty — tools publish here (e.g. hs publish)");
      else for (const d of docs) console.log(`${`${d.publisher}/${d.topic}`.padEnd(36)} ${ago(d.generated_at).padEnd(8)} ${d.summary.split("\n")[0]!.slice(0, 90)}`);
      return 0;
    }
    case "read": {
      const [doc] = rest[0] ? pals.box.shelf(rest[0]) : [];
      if (!doc) throw new Error(`nothing on the shelf at ${rest[0] ?? "(no ref)"}`);
      if (json) console.log(JSON.stringify(doc, null, 2));
      else console.log([`${doc.title} · ${doc.publisher}/${doc.topic} · ${ago(doc.generated_at)}`, "", doc.summary, ...(doc.highlights ?? []).map((h) => `  • ${h}`)].join("\n"));
      return 0;
    }
    case "forget": {
      const pal = must(rest[0]);
      pals.forget(pal.name);
      console.log(`${paint(pal)} moved out`);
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
