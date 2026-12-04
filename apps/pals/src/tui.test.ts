import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPals } from "./pals.ts";
import { Postbox } from "../../../packages/postbox/src/postbox.ts";
import { box, chat, displayName, ink, mentions, palColor, parseSlash, shimmerFrame } from "./tui.ts";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "pals-tui-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("a pal's colour comes from its own #rrggbb, else its animal (a frog is green)", () => {
  const [r, g, b] = palColor({ name: "jolly-frog" });
  expect(g).toBeGreaterThan(r + 100);
  expect(g).toBeGreaterThan(b + 50);
  expect(palColor({ name: "jolly-frog", color: "#ff0000" })).toEqual([255, 0, 0]);
  expect(palColor({ name: "odd-unicorn" })).toHaveLength(3);
  expect(displayName({ name: "jolly-frog" })).toBe("Jolly Frog");
  expect(displayName({ name: "jolly-frog", display: "Ribbit" })).toBe("Ribbit");
});

test("slash commands parse; anything else is something to say", () => {
  expect(parseSlash("/name Ribbit Sr.")).toEqual({ name: "name", arg: "Ribbit Sr." });
  expect(parseSlash("/JOKE")).toEqual({ name: "joke", arg: "" });
  expect(parseSlash("hello /there")).toBeNull();
});

test("the thinking line sweeps a band of light across its label; a box pads emoji to the same width", () => {
  const off = ink(false);
  expect(shimmerFrame("thinking", 3, [40, 200, 90], off)).toBe("⠸ thinking");
  const on = ink(true);
  expect(shimmerFrame("thinking", 3, [40, 200, 90], on)).not.toBe(shimmerFrame("thinking", 7, [40, 200, 90], on));
  const lines = box(["🐸 Jolly Frog", "jokes"], [40, 200, 90], off);
  expect(new Set(lines.slice(1, -1).map((l) => l.replace("🐸", "xx").length)).size).toBe(1);
});

async function* script(lines: string[]) {
  for (const l of lines) yield l;
}

test("a chat session: slash commands rename, re-colour and schedule the pal, which answers and cannot act", async () => {
  const pals = createPals({ postbox: new Postbox({ home: dir }) });
  const frog = pals.adopt({ animal: "frog", voice: "jokes" });
  let out = "";
  await chat(pals, [frog.name], {
    write: (t) => (out += t),
    lines: script(["/name Ribbit", "/color #22cc66", "/notify on", "/every hourly", "/joke", "/emoji", "/nope", "/quit", "never read"]),
    you: { name: "joe", emoji: "🧑" },
    tty: false,
  });
  const p = pals.find(frog.name)!;
  expect(p).toMatchObject({ display: "Ribbit", color: "#22cc66", cron: "0 * * * *" });
  expect(p.outlets).toEqual(["postbox", "notify"]);
  expect(out).toContain("  🐸 Ribbit\n     Ribbit."); // the joke, in the frog's voice: its face and name, then its words set under the name
  expect(out).toContain("(/emoji 🐸)");
  expect(out).toContain("(no command /nope (/help))");
  expect(out).not.toContain("\x1b[");
  expect(pals.conversation(frog.name, "joe").map((x) => x.body)).not.toContain("never read");
});

test("no pal named: everyone at once, in the shared room", async () => {
  // Like jokes in a room (quiet unless spoken to), but each pal says its own thing: two canned
  // jokes share their "You wrote …" boilerplate, so the echo rule dropped one depending on the hour.
  const lines: Record<string, string[]> = { frog: ["the pond is warm today", "lily pads drifting slowly"], owl: ["up all night again, hoo", "moonlight over barns"] };
  // On the open floor a pal after the first is asked to add something or pass; these two always add.
  const sawOthers: boolean[] = [];
  const quiet = (w: { name: string; addressed?: boolean; recent: string[]; mail: { body: string }[]; history: { from: { kind?: string } }[] }) => {
    const floor = w.mail.some((m) => m.body.includes("Others in the room have answered"));
    if (floor) sawOthers.push(w.history.some((h) => h.from.kind === "pal"));
    return w.addressed === false && !floor ? null : { body: lines[w.name.split("-").at(-1)!]![w.recent.length]! };
  };
  const pals = createPals({ postbox: new Postbox({ home: dir }), voices: { quiet }, library: false });
  pals.adopt({ animal: "frog", voice: "quiet" });
  pals.adopt({ animal: "owl", voice: "quiet" });
  let out = "";
  await chat(pals, [], { write: (t) => (out += t), lines: script(["hey guys", "hi @all"]), you: { name: "joe", emoji: "🧑" }, tty: false });
  expect(out).toContain("say something · @ one of them");
  // Nobody named: one pal answers a greeting (not a chorus). @all opens the floor: one answers, the next adds to it.
  const said = pals.room("lounge").filter((x) => x.from.kind === "pal");
  expect(said).toHaveLength(3);
  expect(new Set(said.slice(1).map((x) => x.from.name)).size).toBe(2);
  // The one who spoke second saw what the first had said: a conversation, not reports side by side.
  expect(sawOthers).toEqual([true]);
});

test("@mentions pick who answers: by id, a part of it, or display name, and @all is everyone", async () => {
  const all = [{ name: "jolly-frog", display: "Ribbit" }, { name: "quick-otter" }];
  expect(mentions("@frog hi", all)).toEqual(["jolly-frog"]);
  expect(mentions("hey @ribbit and @quick-otter", all)).toEqual(["jolly-frog", "quick-otter"]);
  expect(mentions("@all", all)).toEqual(["jolly-frog", "quick-otter"]);
  expect(mentions("mail me at joe@example.com", all)).toEqual([]);

  const pals = createPals({ postbox: new Postbox({ home: dir }) });
  const frog = pals.adopt({ animal: "frog", voice: "jokes" });
  pals.adopt({ animal: "owl", voice: "jokes" });
  let out = "";
  await chat(pals, [], { write: (t) => (out += t), lines: script(["@frog how are you?"]), you: { name: "joe", emoji: "🧑" }, tty: false });
  const said = pals.room("lounge").filter((x) => x.from.kind === "pal");
  expect(said.map((x) => x.from.name)).toEqual([frog.name]);
});

test("the house style reaches every model pal, and the grounding rule stays whatever the style", async () => {
  let body: any;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => ((body = await req.json()), Response.json({ choices: [{ message: { content: "hi" } }] })) });
  try {
    const pals = createPals({ postbox: new Postbox({ home: dir }) });
    const otter = pals.adopt({ animal: "otter", voice: "model", endpoint: `${server.url}v1`, model: "fake" });
    pals.setDefaults({ style: "Talk like a pirate." });
    await pals.talk(otter.name, "hello", { name: "joe" });
    expect(body.messages[0].content).toContain("Talk like a pirate.");
    expect(body.messages[0].content).toContain("never make up items"); // grounding is policy, not style: a custom style keeps it
    expect(JSON.parse(body.messages.at(-1).content).machine).toBeUndefined(); // the machine only when asked
  } finally {
    server.stop(true);
  }
});

test("a pal is not shown its own near-repeats, only the latest of them", async () => {
  const { turns } = await import("./voices.ts");
  const at = "2026-12-01T10:00:00Z";
  const post = (name: string, body: string) => ({ id: body, at, board: "room:lounge", from: { name, kind: name === "joe" ? "person" : "pal" } as const, body });
  const t = turns({
    name: "quick-otter", emoji: "🦦", brief: "", news: [], mail: [], lastWoke: null, now: new Date(at), recent: [],
    history: [post("joe", "hi"), post("quick-otter", "Just keeping the needle serve humming, the usual rhythm."), post("joe", "plans?"), post("quick-otter", "Just keeping the needle serve humming, no big plans, the usual rhythm.")],
  });
  expect(t.filter((x) => x.role === "assistant").map((x) => x.content)).toEqual(["Just keeping the needle serve humming, no big plans, the usual rhythm."]);
});

test("outside tests nothing is canned: no jokes voice, and a new pal needs a real model", () => {
  const pals = createPals({ postbox: new Postbox({ home: dir }), canned: false });
  expect(() => pals.adopt({ animal: "frog", voice: "jokes" })).toThrow('no voice "jokes"');
  expect(() => pals.adopt({ animal: "frog" })).toThrow("a model voice needs an endpoint and a model");
  pals.setDefaults({ endpoint: "http://127.0.0.1:1234/v1", model: "openai/gpt-oss-20b" });
  expect(pals.adopt({ animal: "frog", brief: "Tell short programming jokes." }).voice).toBe("model");
});

test("a notification's link finds its message: the page opens the view it lives in", async () => {
  const { servePals } = await import("./serve.ts");
  const pals = createPals({ postbox: new Postbox({ home: dir }) });
  const frog = pals.adopt({ animal: "frog", voice: "jokes" });
  const d = await pals.say(frog.name, "From 🦋 earnest-butterfly: NS-1 is ready", { to: "you", subject: "NS-1 is ready" });
  const server = servePals({ port: 0, pals });
  try {
    const r = await fetch(`${server.url}api/posts/${encodeURIComponent(d.post!.id)}`);
    expect(await r.json()).toMatchObject({ view: "inbox", post: { id: d.post!.id, from: { name: frog.name } } });
    expect((await fetch(`${server.url}api/posts/nope`)).status).toBe(404);
  } finally {
    server.stop(true);
  }
});

test("names alliterate, and a rename carries history, bindings and what the pal has read", async () => {
  const { ANIMALS, alliterates, mintName, nameWithAnimal } = await import("../../../packages/postbox/src/names.ts");
  const taken = new Set<string>();
  for (let n = 0; n < 60; n++) taken.add(mintName(`family-${n}`, taken).name);
  expect([...taken].every(alliterates)).toBe(true);
  expect(ANIMALS.every(([a]) => alliterates(nameWithAnimal(a, new Set()).name))).toBe(true);

  const pals = createPals({ postbox: new Postbox({ home: dir }) });
  const frog = pals.adopt({ name: "jolly-frog", emoji: "🐸", voice: "jokes" });
  await pals.talk(frog.name, "hello", { name: "joe" });
  pals.bind(frog.name, "ci");
  const renamed = pals.rename("jolly-frog", "fond-frog");
  expect(renamed.name).toBe("fond-frog");
  expect(pals.find("jolly-frog")).toBeUndefined();
  expect(pals.conversation("fond-frog", "joe").map((p) => p.from.name)).toEqual(["joe", "fond-frog"]);
  expect(pals.bindings()[0]!.pal).toBe("fond-frog");
});

test("pals wake themselves: everyone huddles over their sheets, then the voice decides whether it is news", async () => {
  const { wakeUp } = await import("./morning.ts");
  const box = new Postbox({ home: dir });
  box.publish({ publisher: "haystack", topic: "demo/stats", title: "Stats", summary: "3 open" });
  // A reader pal repeats its first sheet; a quiet voice judges whether to tell the person.
  const pals = createPals({
    postbox: box,
    voices: {
      reader: (w) => ({ body: w.news[0] ? `${w.news[0].title}: ${w.news[0].summary}` : "nothing new" }),
      judge: (w) => (w.mail.at(-1)?.body.includes("3 open") ? { body: "Three things are open." } : null),
    },
  });
  pals.adopt({ animal: "owl", voice: "reader", reads: ["*"] });
  const voice = pals.adopt({ animal: "frog", voice: "judge" });
  const m = await wakeUp(pals, { voice: voice.name });
  expect(m.huddle.map((p) => p.body)).toEqual(["Stats: 3 open"]);
  expect(m.news).toBe("Three things are open.");
  expect(box.inbox().at(-1)).toMatchObject({ from: { name: voice.name }, subject: "Morning huddle", body: "Three things are open." });
});

test("when NPR refuses pals, the BBC feed is asked instead; when every source fails, the reason is said, not guessed", async () => {
  const idle = await import("./idle.ts");
  const rss = `<rss><channel><item><title><![CDATA[Otters reopen the river]]></title><link>https://bbc.example/1</link><description><![CDATA[The river is busy again.]]></description></item></channel></rss>`;
  const box = new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-news-")) });
  const fetcher = async (url: string) => {
    if (url === idle.NPR) throw new Error("said 403");
    return rss;
  };
  const list = await idle.headlines(box, { fetcher });
  expect(list).toEqual([{ title: "Otters reopen the river", url: "https://bbc.example/1", summary: "The river is busy again." }]);
  // A feed's summary is the story's opening: no page is fetched for it.
  expect(await idle.story(box, list![0]!, { fetcher: async () => { throw new Error("not asked"); } })).toBe("The river is busy again.");
  const none = new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-news-")) });
  expect(await idle.headlines(none, { fetcher: async (url) => { throw new Error(url === idle.NPR ? "said 403" : "The operation timed out."); } })).toBeNull();
  expect(idle.newsTrouble).toBe("NPR said 403; BBC News timed out");
});

test("nothing new: the pals chat about today's headlines (fetched once a day), and nobody is notified", async () => {
  const { headlines, parseNpr } = await import("./idle.ts");
  const { wakeUp } = await import("./morning.ts");
  const html = `<li><a class="topic-title" href="/nx-1">Frogs &amp; toads return to the city pond</a></li><li><a class="topic-title" href="/nx-2">A quiet week for comets</a></li>`;
  expect(parseNpr(html)).toEqual([
    { title: "Frogs & toads return to the city pond", url: "https://text.npr.org/nx-1" },
    { title: "A quiet week for comets", url: "https://text.npr.org/nx-2" },
  ]);
  const box = new Postbox({ home: dir });
  let fetched = 0;
  const fetcher = async () => (fetched++, html);
  expect(await headlines(box, { fetcher })).toHaveLength(2);
  expect(await headlines(box, { fetcher })).toHaveLength(2);
  expect(fetched).toBe(1); // cached for the day

  const pals = createPals({ postbox: box, voices: { chatty: (w) => (w.mail.at(-1)?.body.includes("Frogs") ? { body: "The frogs are back!" } : null) } });
  pals.adopt({ animal: "frog", voice: "chatty", reads: ["*"] });
  const m = await wakeUp(pals, { idle: () => headlines(box, { fetcher }) });
  expect(m.huddle).toEqual([]);
  expect(m.chat?.map((p) => p.body)).toEqual(["The frogs are back!"]);
  expect(m.news).toBeUndefined();
  expect(box.inbox()).toEqual([]);
  expect(box.shelf()).toEqual([]); // headlines are conversation, never project news
});

test("a pal can leave a suggestion in the outbox for the repository's agents; it is only words", async () => {
  const { wakeUp, OUTBOX } = await import("./morning.ts");
  const box = new Postbox({ home: dir });
  box.publish({ publisher: "haystack", topic: "demo/punchlist", title: "Punchlist", summary: "NS-9 keeps failing" });
  const pals = createPals({ postbox: box, voices: { noticer: () => ({ body: "NS-9 failed again.\nSUGGEST: look at NS-9 before anything else" }) } });
  const owl = pals.adopt({ animal: "owl", voice: "noticer", reads: ["*"] });
  const m = await wakeUp(pals, { idle: async () => null });
  expect(m.suggestions?.map((s) => s.body)).toEqual(["look at NS-9 before anything else"]);
  expect(box.posts({ board: OUTBOX, to: "haystack" })).toEqual([expect.objectContaining({ from: expect.objectContaining({ name: owl.name }), body: "look at NS-9 before anything else" })]);
});

test("every reply says where it came from, and a pal that cannot answer says why without silencing the room", async () => {
  const { explain } = await import("./pals.ts");
  const pals = createPals({
    postbox: new Postbox({ home: dir }),
    voices: { fine: () => ({ body: "here" }), broken: () => { throw new Error("fetch failed: ECONNREFUSED"); } },
  });
  pals.setDefaults({ endpoint: "http://127.0.0.1:1234/v1", model: "openai/gpt-oss-20b" });
  const fox = pals.adopt({ animal: "fox", voice: "fine" });
  const owl = pals.adopt({ animal: "owl", voice: "model" });
  pals.update(owl.name, { voice: "broken" as never });
  expect(pals.mind(fox.name).where).toBe("built-in");
  const { replies, failures } = await pals.group("lounge", [owl.name, fox.name], "hi @all", { name: "joe" }, { addressed: [owl.name, fox.name] });
  expect(replies.map((r) => r.body)).toEqual(["here"]);
  expect(replies[0]!.meta).toMatchObject({ mind: "built-in", voice: "fine" });
  expect(typeof replies[0]!.meta!.ms).toBe("number");
  expect(failures).toEqual([{ pal: owl.name, error: "fetch failed: ECONNREFUSED" }]);
  // A local model that is not answering is explained with the fix.
  expect(explain(new Error("fetch failed"), { where: "local", voice: "model", endpoint: "http://127.0.0.1:1234/v1", model: "m", label: "" })).toContain("isn't answering. Is LM Studio");
});

test("a pal's mind: on this Mac for a loopback model, in the cloud for Claude", async () => {
  const pals = createPals({ postbox: new Postbox({ home: dir }) });
  pals.setDefaults({ endpoint: "http://127.0.0.1:1234/v1", model: "openai/gpt-oss-20b" });
  const frog = pals.adopt({ animal: "frog" });
  const fox = pals.adopt({ animal: "fox", voice: "claude" });
  expect(pals.mind(frog.name)).toMatchObject({ where: "local", model: "openai/gpt-oss-20b", label: "on this Mac · openai/gpt-oss-20b" });
  expect(pals.mind(fox.name)).toMatchObject({ where: "cloud", label: "in the cloud · Claude (claude-opus-5-5)" });
});

test("asked about the news, a pal is handed today's headlines as data, and only then", async () => {
  const bodies: any[] = [];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => (bodies.push(await req.json()), Response.json({ choices: [{ message: { content: "ok" } }] })) });
  try {
    const pals = createPals({ postbox: new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-news-")) }), news: async () => [{ title: "Moon found to be cheese" }] });
    const otter = pals.adopt({ animal: "otter", voice: "model", endpoint: `${server.url}v1`, model: "fake" });
    await pals.talk(otter.name, "anything interesting in the news today?", { name: "joe" });
    await pals.talk(otter.name, "how are you?", { name: "joe" });
    expect(JSON.parse(bodies[0].messages.at(-1).content).headlines).toEqual(["Moon found to be cheese"]);
    const { rotate } = await import("./pals.ts");
    expect(rotate(["a", "b", "c"], otter.name)).toHaveLength(3); // each pal starts the list somewhere of its own
    expect(new Set(["fond-frog", "orderly-otter", "trusty-turtle", "quick-quail"].map((id) => rotate(["a", "b", "c", "d"], id)![0])).size).toBeGreaterThan(1);
    expect(bodies[0].messages[0].content).toContain("never invent headlines");
    expect(JSON.parse(bodies[1].messages.at(-1).content).headlines).toBeUndefined();
  } finally {
    server.stop(true);
  }
});

test("in a room, a pal that reads the shelf knows it as it stands, with nothing marked new; a pal that reads nothing gets none", async () => {
  const bodies: any[] = [];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => (bodies.push(await req.json()), Response.json({ choices: [{ message: { content: "NS-105, I'd say. SKIP." } }] })) });
  try {
    const box = new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-known-")) });
    box.publish({ publisher: "haystack", topic: "demo/punchlist", title: "demo punchlist", summary: "first: NS-105", highlights: ["1. NS-105 agents that change nothing gave up"] });
    const pals = createPals({ postbox: box });
    const otter = pals.adopt({ animal: "otter", voice: "model", endpoint: `${server.url}v1`, model: "fake", reads: ["haystack/*"] });
    const frog = pals.adopt({ animal: "frog", voice: "model", endpoint: `${server.url}v1`, model: "fake", reads: [] });
    const r = await pals.group("lounge", [otter.name, frog.name], "@all what should I work on? one line max", { name: "joe", kind: "person" }, { addressed: [otter.name, frog.name] });
    const shelfOf = (b: any) => JSON.parse(b.messages.at(-1).content).shelf;
    // The pals think at once, so find each request by whose instructions it carries.
    const of = (name: string) => bodies.find((b) => b.messages[0].content.includes(name));
    expect(shelfOf(of(otter.name))).toEqual([expect.objectContaining({ ref: "haystack/demo/punchlist", summary: "first: NS-105" })]);
    expect(shelfOf(of(otter.name))[0].new).toBeUndefined(); // the room never announces the sheets
    expect(shelfOf(of(frog.name))).toEqual([]);
    expect(of(otter.name).messages[0].content).toContain("company, not an assistant");
    // A stray SKIP after a real answer is dropped; the frog's identical answer is an echo, so it is dropped too.
    expect(r.replies.map((p) => p.body)).toEqual(["NS-105, I'd say."]);
  } finally {
    server.stop(true);
  }
});

test("the project comes up only when asked: 'gm' carries no shelf, a project question does, and a pal that reads nothing knows who does", async () => {
  const bodies: any[] = [];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => (bodies.push(await req.json()), Response.json({ choices: [{ message: { content: "hi" } }] })) });
  try {
    const box = new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-gate-")) });
    box.publish({ publisher: "haystack", topic: "demo/stats", title: "demo at a glance", summary: "9 open", highlights: ["x".repeat(300)] });
    const pals = createPals({ postbox: box });
    const otter = pals.adopt({ animal: "otter", voice: "model", endpoint: `${server.url}v1`, model: "fake", reads: ["haystack/*"] });
    const frog = pals.adopt({ animal: "frog", voice: "model", endpoint: `${server.url}v1`, model: "fake", reads: [] });
    const shelfOf = (b: any) => JSON.parse(b.messages.at(-1).content).shelf;
    await pals.talk(otter.name, "gm", { name: "joe" });
    expect(shelfOf(bodies[0])).toEqual([]);
    await pals.talk(otter.name, "how is the project doing?", { name: "joe" });
    expect(shelfOf(bodies[1])[0].summary).toBe("9 open");
    expect(shelfOf(bodies[1])[0].highlights[0].length).toBeLessThanOrEqual(100); // a synopsis, not the raw sheet
    await pals.talk(frog.name, "what do you think of the project?", { name: "joe" });
    expect(bodies[2].messages[0].content).toContain(`You don't follow the project's work; 🦦 ${otter.name} does`);
  } finally {
    server.stop(true);
  }
});

test("the playground: the pals talk about today's headlines for a few rounds, answering each other, and nobody is notified", async () => {
  const seen: number[] = [];
  let calls = 0;
  const news = async () => [{ title: "Moon found to be cheese", url: "https://text.npr.org/x" }];
  const pals = createPals({
    postbox: new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-play-")) }),
    news, // each pal is handed the headlines as its own data
    // Every line says something new (the room drops echoes): fresh words per call, plus what it saw.
    voices: { chatty: (w) => ({ body: `${["amber birch cedar", "dune ember fjord", "glade heron inlet", "juniper kelp lagoon", "maple nectar orchid", "pebble quartz reed"][calls++]} saw ${w.history.filter((p) => p.from.kind === "pal").length}${w.headlines?.[0]?.title.includes("Moon") ? " moon" : ""}` }) },
  });
  pals.adopt({ animal: "frog", voice: "chatty", outlets: ["postbox", "notify"], brief: "ponds lilies flies" });
  pals.adopt({ animal: "owl", voice: "chatty", brief: "barns moonlight mice" });
  const { play, PLAYGROUND } = await import("./playground.ts");
  const r = await play(pals, { rounds: 2, news, onRound: (k) => seen.push(k) });
  expect(seen).toEqual([1, 2]);
  expect(r.rounds.map((x) => x.length)).toEqual([2, 2]);
  expect(r.rounds[0]![0]!.body).toContain("moon"); // each pal was handed the headlines
  expect(r.rounds[1]![0]!.body).toContain("saw 2"); // the second round sees the first
  expect(pals.room(PLAYGROUND).filter((p) => p.from.kind === "tool")).toHaveLength(2);
  expect(pals.box.posts({ board: "inbox" })).toEqual([]); // talk, not news for you
  expect(await play(pals, { news: async () => null })).toEqual({ headlines: [], rounds: [] });
});

test("each animal comes with a character: a mouse who keeps things moving, a dragon who dreams big, a donkey who critiques", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ choices: [{ message: { content: "hi" } }] }) });
  try {
    const pals = createPals({ postbox: new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-chars-")) }) });
    const at = { voice: "model" as const, endpoint: `${server.url}v1`, model: "fake" };
    const mouse = pals.adopt({ animal: "mouse", ...at });
    const dragon = pals.adopt({ animal: "dragon", ...at });
    const donkey = pals.adopt({ animal: "donkey", ...at });
    expect(mouse.name).toMatch(/^m\w+-mouse$/); // alliterative
    expect(mouse.brief).toContain("keeps things moving");
    expect(dragon.habit).toContain("what if"); // how it talks about the project, shown only with its sheets
    expect(donkey.habit).toContain("weak spot"); // its critiques are how it talks about the project
    expect([mouse.color, dragon.color, donkey.color]).toEqual(["#8a8f98", "#e0402a", "#9a7b5c"]);
    expect([mouse.cron, dragon.cron, donkey.cron]).toEqual(["30 9 * * 1-5", "0 10 * * 1", undefined]); // the mouse wakes every weekday morning
    expect(pals.adopt({ animal: "turtle", ...at, brief: "my own turtle" }).brief).toBe("my own turtle"); // a given brief wins
  } finally {
    server.stop(true);
  }
});

test("the menagerie: everyone with a colour, a character and a hello, cached until the character changes; and who could move in", async () => {
  let asked = 0;
  const pals = createPals({ postbox: new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-menagerie-")) }), voices: { hi: (w) => (asked++, { body: `hello from ${w.name}` }) } });
  const frog = pals.adopt({ animal: "frog", voice: "hi", brief: "a frog", reads: [] });
  const { menagerie, vacancies, renderMenagerie } = await import("./menagerie.ts");
  const first = await menagerie(pals);
  expect(first[0]).toMatchObject({ hello: `hello from ${frog.name}`, follows: false });
  expect(first[0]!.color).toMatch(/^#[0-9a-f]{6}$/);
  await menagerie(pals);
  expect(asked).toBe(1); // cached
  pals.update(frog.name, { brief: "a frog who sings" });
  await menagerie(pals);
  expect(asked).toBe(2); // a new character says hello again
  expect(pals.box.posts({ limit: 100 })).toEqual([]); // nothing posted
  expect(vacancies(pals).map((v) => v.animal)).toContain("dragon");
  expect(vacancies(pals).map((v) => v.animal)).not.toContain("frog");
  const out = renderMenagerie(await menagerie(pals), vacancies(pals), ink(false));
  expect(out).toContain("hello from");
  expect(out).toContain("could move in");
  expect(out).toContain("pals new --animal dragon");
});

test("a pal speaks only for itself: a reply that carries on the room's transcript is cut to its own words", async () => {
  const { ownWords } = await import("./pals.ts");
  const frog = { name: "fond-frog", emoji: "🐸", display: "Fond Frog" }, otter = { name: "orderly-otter", emoji: "🦦" }, turtle = { name: "trusty-turtle", emoji: "🐢" };
  const all = [frog, otter, turtle];
  // From the room on 2026-12-02: each pal answered as all three.
  expect(ownWords("🐸 I’d invite a sparrow.\n🐢 I’d welcome a hedgehog.\n🦦 I’d bring in a dolphin.", frog, all)).toBe("I’d invite a sparrow.");
  expect(ownWords("🐢 trusty-turtle: an octopus.\n🦦 orderly-otter: an energetic otter.\n🐸 fond-frog: a chatty frog", otter, all)).toBe("an energetic otter.");
  expect(ownWords("🐢 trusty-turtle: an octopus.\n🐸 fond-frog: a dolphin.", otter, all)).toBe(""); // nothing of its own: nothing posted
  expect(ownWords("Fond Frog: ribbit, hello!", frog, all)).toBe("ribbit, hello!");
  expect(ownWords("🐢: a gentle sloth", turtle, all)).toBe("a gentle sloth");
  expect(ownWords("Sure: two things.\n- first\n- second", otter, all)).toBe("Sure: two things.\n- first\n- second");
  expect(ownWords("The frog said 🐸 is green", otter, all)).toBe("The frog said 🐸 is green");
});

test("nobody named: one pal answers a greeting and two anything else, the one whose character fits first", async () => {
  const { speakers } = await import("./pals.ts");
  const pals = createPals({ postbox: new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-speakers-")) }) });
  const frog = pals.adopt({ animal: "frog", voice: "jokes", brief: "tells programming jokes" });
  const owl = pals.adopt({ animal: "owl", voice: "jokes", brief: "explains how things work" });
  const fox = pals.adopt({ animal: "fox", voice: "jokes", brief: "sniffs out bugs" });
  expect(speakers([frog, owl, fox], "hi", [])).toHaveLength(1);
  expect(speakers([frog, owl, fox], "can someone tell me a joke about programming", [])[0]).toBe(frog.name);
  expect(speakers([frog, owl, fox], "there are bugs everywhere today, what now", [])[0]).toBe(fox.name);
  // With nothing to go on, whoever spoke least lately answers.
  const at = "2026-12-02T10:00:00Z";
  const post = (name: string) => ({ id: name, at, board: "room:lounge", from: { name, kind: "pal" as const }, body: "x" });
  expect(speakers([frog, owl, fox], "hello there you lot", [post(frog.name), post(fox.name)])).toEqual([owl.name, frog.name]);
});

test("in the playground, from round two each pal answers one remark from another pal, and four play at a time", async () => {
  const seen: Record<string, string[]> = {};
  let calls = 0;
  const words = ["amber birch cedar", "dune ember fjord", "glade heron inlet", "juniper kelp lagoon", "maple nectar orchid", "pebble quartz reed", "sorrel thistle umber", "violet willow yarrow"];
  const pals = createPals({
    postbox: new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-pairs-")) }),
    news: async () => [{ title: "Moon found to be cheese" }],
    voices: { v: (w) => ((seen[w.name] ??= []).push(w.mail.at(-1)!.body), { body: words[calls++]! }) },
  });
  for (const a of ["frog", "owl", "fox", "hare", "wren"]) pals.adopt({ animal: a, voice: "v", reads: [] });
  const { play, CAST } = await import("./playground.ts");
  const r = await play(pals, { rounds: 2, news: async () => [{ title: "Moon found to be cheese", url: "" }] });
  expect(r.rounds[0]).toHaveLength(CAST); // five live here; four play
  for (const [name, asked] of Object.entries(seen)) {
    expect(asked[1]).toContain("just said"); // round two: a remark to answer
    expect(asked[1]).not.toContain(name); // never its own
  }
});

test("strain: a stock joke or a pun on its own animal is asked for once more, plainly; a pal spoken to always answers", async () => {
  const { strain } = await import("./voices.ts");
  expect(strain("Ribbit! I'm just hopping around the codebase!", "frog")).toEqual(["puns about being a frog", "exclamation marks"]);
  expect(strain("Why did the scarecrow win an award?", "otter")).toEqual(["stock jokes or stock phrases"]);
  expect(strain("I'm a software-frog, not a coffee drinker.", "frog")).toEqual(["mentioning being a frog"]);
  expect(strain("Every quick fix I've met had a sequel.", "frog")).toEqual([]);
  expect(strain("Frogs? Love them.", "frog", "do you like frogs?")).toEqual([]); // asked about it: fair game
  const bodies: any[] = [];
  const replies = ["Ribbit! Hop hop, coffee is great!", "Coffee is fine. It's the meetings after."];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (req) => (bodies.push(await req.json()), Response.json({ choices: [{ message: { content: replies[bodies.length - 1] ?? "ok" } }] })) });
  try {
    const pals = createPals({ postbox: new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-strain-")) }) });
    const frog = pals.adopt({ animal: "frog", voice: "model", endpoint: `${server.url}v1`, model: "fake", reads: [] });
    const { reply } = await pals.talk(frog.name, "do you like coffee?", { name: "joe" });
    expect(reply?.body).toBe("Coffee is fine. It's the meetings after.");
    expect(bodies).toHaveLength(2); // one nudge, no more
    expect(bodies[1].messages.at(-1).content).toContain("without puns about being a frog");
    expect(bodies[0].messages[0].content).toContain("You were spoken to: always answer");
  } finally {
    server.stop(true);
  }
});

test("answering a remark in the playground is not an echo of it, even when it picks up its words", async () => {
  let calls = 0;
  const pals = createPals({
    postbox: new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-answer-")) }),
    news: async () => [{ title: "Senate picks a majority leader" }, { title: "Coral reef mapped" }],
    // Round two quotes the remark it was handed, as real answers do.
    voices: { v: (w) => { calls++; const m = /just said: "([^"]+)"/.exec(w.mail.at(-1)!.body); return { body: m ? `${m[1]} Really? I doubt it.` : ["senate majority leader steady hands", "coral reef mapped deep blue"][calls % 2]! }; } },
  });
  for (const a of ["frog", "owl"]) pals.adopt({ animal: a, voice: "v", reads: [] });
  const { play } = await import("./playground.ts");
  const r = await play(pals, { rounds: 2, news: async () => [{ title: "Senate picks a majority leader", url: "" }, { title: "Coral reef mapped", url: "" }] });
  expect(r.rounds[1]!.length).toBeGreaterThan(0);
});
