import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPals, mentionsIn, MOST_TURNS } from "./pals.ts";
import { Postbox } from "../../../packages/postbox/src/postbox.ts";
import { LIMITS, Spaces, splitPowers } from "./spaces.ts";
import type { Wake } from "./voices.ts";

let dir: string;
const named = (pals: ReturnType<typeof createPals>, animal: string, voice: string, display: string) => pals.update(pals.adopt({ animal, voice }).name, { display });
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "pals-spaces-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("@mentions: by chosen name, id or animal; never an email", () => {
  const all = [{ name: "fond-frog", display: "Milo" }, { name: "robust-raven", display: "Marion" }, { name: "frisky-fox" }];
  expect(mentionsIn("@Milo what do you think? and you, @frisky-fox, @raven?", all)).toEqual(["fond-frog", "frisky-fox", "robust-raven"]);
  expect(mentionsIn("write to milo@example.com", all)).toEqual([]);
});

test("a pal @mentioned answers at once; replies chain to a fixed depth and nobody holds the floor", async () => {
  const box = new Postbox({ home: dir });
  const seen: Wake[] = [];
  // Everyone always @mentions someone else: without limits this would never end.
  const next: Record<string, string> = { frog: "@Marion", raven: "@Riley", fox: "@Milo" };
  // Each line different (the room drops echoes), each asking someone else.
  const WORDS = "kettles lighthouses umbrellas pianos glaciers lanterns orchards harbours comets bicycles teapots chimneys meadows violins caravans pebbles thunder marmalade compasses tulips ferries quilts saddles oboes".split(" ");
  const chatty = (w: Wake) => (seen.push(w), { body: `${[0, 1, 2, 3].map((k) => `${WORDS[k]}${seen.length}`).join(" ")} ${next[w.name.split("-").at(-1)!]}` });
  const pals = createPals({ postbox: box, voices: { chatty } });
  const frog = named(pals, "frog", "chatty", "Milo");
  named(pals, "raven", "chatty", "Marion");
  named(pals, "fox", "chatty", "Riley");
  const order: string[] = [];
  const { replies } = await pals.group("lounge", [frog.name], "hi @Milo", { name: "joe" }, { addressed: [frog.name], onReply: (p) => void order.push(p.from.name) });
  // Milo, then Marion (mentioned), then Riley (mentioned): two rounds of @-replies, then it stops.
  expect(replies.map((p) => p.from.name)).toEqual(["fond-frog", "robust-raven", "frisky-fox"]);
  expect(order).toEqual(replies.map((p) => p.from.name));
  // The answering pal knew it was @mentioned, who said it (by name, not id), and who else is here.
  const marion = seen.find((w) => w.name === "robust-raven")!;
  expect(marion.mentioned).toBe(true);
  expect(marion.display).toBe("Marion");
  expect(marion.present).toEqual(["Milo", "Riley"]);
  expect(marion.names?.["fond-frog"]).toBe("Milo");
  // With more depth, the ring would come back to Milo; it does, once more, and no one passes two turns.
  const deep = await pals.group("lounge", [frog.name], "again @Milo", { name: "joe" }, { addressed: [frog.name], follow: 10 });
  const counts = deep.replies.reduce<Record<string, number>>((k, p) => ((k[p.from.name] = (k[p.from.name] ?? 0) + 1), k), {});
  expect(Math.max(...Object.values(counts))).toBe(MOST_TURNS);
  expect((await pals.group("lounge", [frog.name], "once @Milo", { name: "joe" }, { addressed: [frog.name], follow: 0 })).replies).toHaveLength(1);
});

test("powers: a pal arranges its space with TOPIC, PIN, SOURCE and SPACE lines, within limits; the room sees its words", async () => {
  expect(splitPowers("Let's keep this.\nPIN: “the raids cost a quarter of sales”\nTOPIC: what the raids cost\nSOURCE: https://text.npr.org/x — the story")).toEqual({
    said: "Let's keep this.",
    powers: [
      { kind: "pin", text: "the raids cost a quarter of sales" },
      { kind: "topic", text: "what the raids cost" },
    ],
  });
  expect(splitPowers("SOURCE: not a link at all").powers).toEqual([]);
  expect(splitPowers("SPACE: #Book Club — novels, slowly").powers).toEqual([{ kind: "space", name: "book-club", topic: "novels, slowly" }]);

  const box = new Postbox({ home: dir });
  const arranging = () => ({ body: "Good idea.\nSPACE: book-club — novels, slowly\nPIN: read chapter one by Friday" });
  const pals = createPals({ postbox: box, voices: { arranging } });
  const frog = named(pals, "frog", "arranging", "Milo");
  const shown: string[] = [];
  const { replies } = await pals.group("lounge", [frog.name], "@Milo we should read together", { name: "joe" }, { addressed: [frog.name], onReply: (p) => void shown.push(`${p.from.kind}: ${p.body}`) });
  expect(replies.map((p) => p.body)).toEqual(["Good idea."]);
  expect(shown).toEqual(["pal: Good idea.", "tool: Milo opened #book-club: novels, slowly", "tool: Milo pinned “read chapter one by Friday”"]);
  const spaces = new Spaces(box);
  expect(spaces.get("book-club")).toMatchObject({ topic: "novels, slowly", created_by: frog.name });
  expect(spaces.get("lounge").pins.map((p) => p.text)).toEqual(["#book-club: novels, slowly", "read chapter one by Friday"]);
  // Limits: pins keep the newest dozen, a space is opened once, and there are only so many spaces.
  for (let k = 0; k < 20; k++) spaces.use("lounge", { kind: "pin", text: `pin ${k}` }, "x");
  expect(spaces.get("lounge").pins).toHaveLength(LIMITS.pins);
  expect(spaces.use("lounge", { kind: "space", name: "book-club", topic: "" }, "x")).toEqual({ ok: false, said: "#book-club is already a space" });
  // The next wake in the lounge sees its topic, pins and sources as data.
  const next: Wake[] = [];
  const pals2 = createPals({ postbox: box, voices: { look: (w) => (next.push(w), null) } });
  const owl = pals2.adopt({ animal: "owl", voice: "look" });
  await pals2.group("lounge", [owl.name], "hello", { name: "joe" }, { addressed: [owl.name] });
  expect(next[0]!.space?.pins?.at(-1)).toBe("pin 19");
  expect(next[0]!.powers).toBe(true);
});
