import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nameWithAnimal } from "./names.ts";
import { adopt, loadPals, tick, wake } from "./pals.ts";
import { inbox, post, posts, publish, shelf } from "./postbox.ts";
import { JOKES, jokes } from "./voices.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "postbox-"));
  process.env.POSTBOX_HOME = dir;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.POSTBOX_HOME;
});

describe("postbox", () => {
  test("the shelf keeps the latest document per publisher/topic, in the standard envelope", () => {
    publish({ publisher: "haystack", topic: "proj/stats", title: "t", summary: "first" });
    const path = publish({ publisher: "haystack", topic: "proj/stats", title: "t", summary: "second", highlights: ["h"] }, "# md\n");
    publish({ publisher: "needle", topic: "proj/report", title: "r", summary: "report" });
    expect(shelf("haystack/*").map((d) => d.summary)).toEqual(["second"]);
    expect(shelf().length).toBe(2);
    expect(shelf("haystack/proj/stats")[0]).toMatchObject({ spec: "postbox/0.1", publisher: "haystack", topic: "proj/stats", highlights: ["h"] });
    expect(readFileSync(path.replace(/\.json$/, ".md"), "utf8")).toBe("# md\n");
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(() => publish({ publisher: "../evil", topic: "x", title: "", summary: "" })).toThrow("publisher");
  });

  test("posts are an append-only forum; the inbox is the inbox board plus posts to you", () => {
    post({ from: { name: "jolly-frog", emoji: "🐸", kind: "pal" }, board: "inbox", body: "ribbit" });
    post({ from: { name: "joe", kind: "person" }, board: "letters", to: "jolly-frog", body: "hi frog" });
    post({ from: { name: "tool", kind: "tool" }, board: "builds", to: "you", body: "green" });
    expect(inbox().map((p) => p.body)).toEqual(["ribbit", "green"]);
    expect(posts({ to: "jolly-frog" }).map((p) => p.body)).toEqual(["hi frog"]);
  });
});

describe("pals", () => {
  test("adopting a frog gives it a frog's name and face", () => {
    const pal = adopt({ animal: "frog", voice: "jokes", cron: "0 * * * *" });
    expect(pal.name).toMatch(/^[a-z]+-frog$/);
    expect(pal.emoji).toBe("🐸");
    expect(loadPals().map((p) => p.name)).toEqual([pal.name]);
    expect(() => nameWithAnimal("unicorn", new Set())).toThrow("no animal");
  });

  test("a joke pal posts a joke, does not repeat itself, and replies to mail", async () => {
    const frog = adopt({ animal: "frog", voice: "jokes" });
    const first = await wake(frog.name);
    expect(first.said!.body).toStartWith("Ribbit. ");
    expect(JOKES.some((j) => first.said!.body.includes(j))).toBe(true);
    const second = await wake(frog.name);
    expect(second.said!.body).not.toBe(first.said!.body);
    post({ from: { name: "joe", kind: "person" }, board: "letters", to: frog.name, body: "tell me one" });
    const reply = await wake(frog.name);
    expect(reply.said).toMatchObject({ to: "joe" });
    expect(reply.said!.body).toContain('You wrote "tell me one"');
    // Mail is answered once.
    expect((await wake(frog.name)).said!.to).toBeUndefined();
  });

  test("a digest pal reads the shelf, says what changed, and is quiet when nothing did", async () => {
    const owl = adopt({ animal: "owl", voice: "digest", reads: ["haystack/*"] });
    expect((await wake(owl.name)).said).toBeNull();
    publish({ publisher: "haystack", topic: "p/punchlist", title: "p punchlist", summary: "2 open defects", highlights: ["1. X-1"] });
    publish({ publisher: "elsewhere", topic: "noise", title: "noise", summary: "not read" });
    const said = (await wake(owl.name)).said!;
    expect(said.body).toContain("p punchlist: 2 open defects");
    expect(said.body).toContain("1. X-1");
    expect(said.body).not.toContain("not read");
    expect(said.refs).toEqual(["haystack/p/punchlist"]);
    expect((await wake(owl.name)).said).toBeNull();
  });

  test("tick wakes pals whose cron has come round, once", async () => {
    const frog = adopt({ animal: "frog", voice: "jokes", cron: "0 * * * *" });
    adopt({ animal: "owl", voice: "digest" }); // no cron: only on demand
    const later = new Date(Date.now() + 2 * 3_600_000);
    expect((await tick(later)).map((d) => d.pal)).toEqual([frog.name]);
    expect(await tick(later)).toEqual([]);
  });

  test("pals can only post: delivery never runs anything but the declared outlets", async () => {
    const frog = adopt({ animal: "frog", voice: "jokes", outlets: ["postbox"] });
    const d = await wake(frog.name);
    expect(d.outlets).toEqual([{ outlet: "postbox", ok: true }]);
    expect(posts({ from: frog.name })).toHaveLength(1);
  });
});

test("an otherwise silent outlet explains itself", async () => {
  const frog = adopt({ animal: "frog", voice: "jokes", outlets: ["slack"] });
  delete process.env.PALS_SLACK_WEBHOOK;
  const d = await wake(frog.name);
  expect(d.outlets[0]).toMatchObject({ outlet: "slack", ok: false, note: "set PALS_SLACK_WEBHOOK to a Slack incoming-webhook URL" });
  jokes; // keep the import honest
});

describe("the API: callers supply the world", () => {
  test("a caller registers its own voice and outlet, owns the postbox and clock, and talks to a pal", async () => {
    const { createPals, Postbox } = await import("./index.ts");
    const seen: string[] = [];
    const box = new Postbox({ home: dir, now: () => new Date("2026-12-01T09:00:00Z") });
    const pals = createPals({
      postbox: box,
      voices: { echo: (w) => ({ body: `${w.emoji} heard: ${w.mail.at(-1)?.body ?? "nothing"}`, to: w.mail.at(-1)?.from.name }) },
      outlets: { record: async (pal, said) => (seen.push(`${pal.name}: ${said.body}`), { ok: true }) },
    });
    const parrot = pals.adopt({ animal: "parrot", voice: "echo", outlets: ["record", "postbox"] });
    const { sent, reply } = await pals.talk(parrot.name, "polly?", { name: "joe" });
    expect(sent.at).toBe("2026-12-01T09:00:00.000Z");
    expect(reply).toMatchObject({ from: { name: parrot.name, emoji: "🦜", kind: "pal" }, to: "joe", body: "🦜 heard: polly?" });
    expect(seen).toEqual([`${parrot.name}: 🦜 heard: polly?`]);
    expect(pals.conversation(parrot.name, "joe").map((p) => p.body)).toEqual(["polly?", "🦜 heard: polly?"]);
    expect(() => pals.adopt({ voice: "nonsense" })).toThrow('no voice "nonsense"');
    expect(() => pals.adopt({ voice: "jokes", outlets: ["carrier-pigeon"] })).toThrow('no outlet "carrier-pigeon"');
  });
});
