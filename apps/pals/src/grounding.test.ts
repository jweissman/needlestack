// NS-187: a pal reply that names a register id, file, job or number it was not given is asked about once, then
// marked unverified before it is posted.

import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Postbox } from "../../../packages/postbox/src/postbox.ts";
import { createPals } from "./pals.ts";
import { ungrounded } from "./voices.ts";

test("what counts as ungrounded: ids, paths, jobs and, in project talk, numbers that nothing given contains (NS-187)", () => {
  const given = "shelf: first: NS-105 agents that change nothing; 147 open; see docs/register.md; job 176 stalled; now 2026-12-07T20:17";
  expect(ungrounded("NS-105, I would say.", given)).toEqual([]);
  expect(ungrounded("Try NS-999 first, in apps/haystack/src/work.ts.", given)).toEqual(["NS-999", "apps/haystack/src/work.ts"]);
  expect(ungrounded("job 176 stalled, job 42 too", given)).toEqual(["job 42"]);
  // A typographic hyphen does not hide an id, and does not make a given one unknown.
  expect(ungrounded("Start with NS\u2011999, then NS\u2011105.", given)).toEqual(["NS-999"]);
  expect(ungrounded("There are 147 open, not 212.", given)).toEqual(["212"]);
  // Years, clock times, small counts and versions are not claims; in casual chat no number is.
  expect(ungrounded("In 2026 at 20:17, about 3 things on version 1.5.", given)).toEqual([]);
  expect(ungrounded("I read 200 pages last night.", given, { numbers: false })).toEqual([]);
  // The clock and the date in a prompt vouch for no count: in the minute 9:23, "23 others" is still invented.
  expect(ungrounded("It blocks 23 others, and 17 more.", "now 2026-12-08T09:23:41Z, or 9:23; 147 open")).toEqual(["23", "17"]);
});

async function room(replies: string[], say: string) {
  const bodies: { messages: { role: string; content: string }[] }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => (bodies.push((await req.json()) as never), Response.json({ choices: [{ message: { content: replies[Math.min(bodies.length - 1, replies.length - 1)] } }] })),
  });
  try {
    const box = new Postbox({ home: mkdtempSync(join(tmpdir(), "pals-grounding-")) });
    box.publish({ publisher: "haystack", topic: "demo/punchlist", title: "demo punchlist", summary: "first: NS-105", highlights: ["1. NS-105 agents that change nothing gave up"] });
    const pals = createPals({ postbox: box });
    const otter = pals.adopt({ animal: "otter", voice: "model", endpoint: `${server.url}v1`, model: "fake", reads: ["haystack/*"] });
    const r = await pals.group("lounge", [otter.name], say, { name: "joe", kind: "person" }, { addressed: [otter.name] });
    return { bodies, replies: r.replies.map((p) => p.body) };
  } finally {
    server.stop(true);
  }
}

test("a pal that names work it was not given is asked once; if it still does, the reply says it is unverified (NS-187)", async () => {
  const fixed = await room(["Start with NS-412, it blocks 23 others.", "NS-105, by the look of the punchlist."], "what should I work on next?");
  expect(fixed.bodies).toHaveLength(2);
  expect(fixed.bodies[1]!.messages.at(-1)!.content).toContain("You named NS-412, 23, which are not in anything you were given");
  expect(fixed.replies).toEqual(["NS-105, by the look of the punchlist."]);

  const stuck = await room(["Start with NS-412.", "NS-412, really."], "what should I work on next?");
  expect(stuck.replies).toEqual(["Start with NS-412.\n(unverified: NS-412)"]); // no better on retry: the first stands, marked

  // Casual talk keeps its numbers.
  const chat = await room(["Two hundred? I read 200 pages of it once."], "I read a long book this weekend");
  expect(chat.bodies).toHaveLength(1);
  expect(chat.replies).toEqual(["Two hundred? I read 200 pages of it once."]);
});

test("casual talk does not inherit old project talk from the room's history; a project question keeps it (NS-227)", async () => {
  const { turns } = await import("./voices.ts");
  const now = new Date("2026-12-07T20:00:00Z");
  const post = (from: string, body: string, hoursAgo: number) => ({ id: `${from}-${hoursAgo}`, at: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString(), from: { name: from, kind: from === "joe" ? "person" : "pal" }, board: "room", body }) as never;
  const history = [
    post("joe", "what should I work on? NS-105 or NS-175?", 9),
    post("otter", "NS-105 first: agents that change nothing.", 9),
    post("joe", "we watched a film last night", 8),
    post("joe", "the sprint is going well", 1),
    post("otter", "Nice.", 1),
    post("joe", "anyone here in a book club?", 0),
  ];
  const wake = (said: string) => ({ name: "otter", now, history, mail: [post("joe", said, 0)] }) as never;
  const casual = turns(wake("anyone here in a book club?")).map((t) => t.content).join("\n");
  expect(casual).not.toContain("NS-105");
  expect(casual).not.toContain("watched a film"); // older than six hours
  expect(casual).toContain("the sprint is going well"); // one of the last few, kept for the thread
  const project = turns(wake("which item is next?")).map((t) => t.content).join("\n");
  expect(project).toContain("NS-105 first");
});
