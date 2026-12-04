import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ambient } from "./ambient.ts";
import { displayWidth } from "../../../packages/postbox/src/names.ts";
import { createPals } from "./pals.ts";
import { Postbox } from "../../../packages/postbox/src/postbox.ts";
import { cut, draw, fit, suggest, tray, wrapColumns } from "./screen.ts";
import { Spaces, Todos } from "./spaces.ts";
import { moodOf, roomView } from "./view.ts";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "pals-screen-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");

function household() {
  const box = new Postbox({ home: dir });
  const said: string[] = [];
  const pals = createPals({ postbox: box, voices: { says: (w) => (said.push(w.name), { body: said.length === 1 ? "Nobody regrets the second cup.\nTODO: buy oat milk" : "THEME: dusk" }) } });
  const frog = pals.update(pals.adopt({ animal: "frog", voice: "says" }).name, { display: "Milo" });
  const mouse = pals.update(pals.adopt({ animal: "mouse", voice: "says" }).name, { display: "Charlie", powers: ["todo"] });
  return { box, pals, frog, mouse, said };
}

test("styled lines are cut by columns: escape codes kept, wide faces counted as two", () => {
  const s = "\x1b[1m🐸 Milo\x1b[22m says hi";
  expect(plain(fit(s, 7))).toBe("🐸 Milo");
  expect(displayWidth(plain(fit(s, 20, true)))).toBe(20);
  expect(plain(cut(s, 3, 7))).toBe("Milo");
  // A wide face astride the edge becomes a space, never half a picture.
  expect(plain(cut("🐸🐸", 1, 4))).toBe(" 🐸");
  const wrapped = wrapColumns(["/help      a list of what you can do here, at length"], 30);
  expect(wrapped.length).toBeGreaterThan(1);
  for (const l of wrapped) expect(displayWidth(l)).toBeLessThanOrEqual(30);
  // What wraps hangs under the description, not under the command.
  for (const l of wrapped.slice(1)) expect(l).toMatch(/^ {11}\S/);
});

test("one view model: the tray says who is here and how, messages say who answered whom; the frame fills the window", async () => {
  const { pals, frog, mouse } = household();
  await pals.group("lounge", [frog.name], "@Milo hi", { name: "joe" }, { addressed: [frog.name] });
  const v = roomView(pals, "lounge", { thinking: [mouse.name], people: ["joe"] });
  expect(v.tray.map((p) => [p.display, p.mood])).toEqual([["Milo", "chatty"], ["Charlie", "thinking"]]);
  expect(v.messages.map((m) => m.kind)).toEqual(["person", "pal"]);
  expect(v.theme.name).toBe("daylight");
  const frame = draw({ rows: 24, cols: 80, transcript: ["  hello"], scroll: 0, status: null, input: "hi", cursor: 2, trayOpen: false, view: v, you: "joe" });
  expect(frame).toHaveLength(24);
  for (const l of frame) expect(displayWidth(plain(l))).toBeLessThanOrEqual(80);
  // The input box is framed, and every pal's face is in the tray, closed or open.
  expect(plain(frame.at(-4)!)).toStartWith("╭─ joe ");
  expect(plain(frame.at(-1)!)).toContain("🐸");
  expect(plain(tray(v, 80, true)[0]!)).toContain("Charlie");
  expect(moodOf(frog, undefined, new Date("2026-12-03T03:00:00"), {})).toBe("asleep");
});

test("powers of their own: only the keeper writes the to-do list; a theme needs the theme power", async () => {
  const { box, pals, frog, mouse } = household();
  // The frog says TODO and THEME but has neither power: its words stand, nothing is written.
  await pals.group("lounge", [frog.name], "@Milo anything to do?", { name: "joe" }, { addressed: [frog.name] });
  expect(Todos.of(box).of(frog.name)).toEqual([]);
  expect(new Spaces(box).get("lounge").theme).toBeUndefined();
  // The mouse keeps the list; its next wake sees it.
  const seen: unknown[] = [];
  const p2 = createPals({ postbox: box, voices: { says: (w) => (seen.push(w.keeps), { body: "On it.\nTODO: water the fern\nDONE: fern" }) } });
  await p2.group("lounge", [mouse.name], "@Charlie the fern", { name: "joe" }, { addressed: [mouse.name] });
  expect(seen[0]).toEqual({ todo: [] });
  expect(Todos.of(box).of(mouse.name).map((t) => [t.text, !!t.done_at])).toEqual([["water the fern", true]]);
  expect(roomView(pals, "lounge").todo?.items).toEqual([{ text: "water the fern", done: true }]);
  // A theme by the pal who has the power, and a person may choose one too.
  pals.update(frog.name, { powers: ["theme"] });
  const p3 = createPals({ postbox: box, voices: { says: () => ({ body: "A lamp on.\nTHEME: dusk" }) } });
  await p3.group("lounge", [frog.name], "@Milo it's late", { name: "joe" }, { addressed: [frog.name] });
  expect(roomView(pals, "lounge").theme.name).toBe("dusk");
  expect(() => pals.update(frog.name, { powers: ["shell"] })).toThrow(/no power "shell"/);
});

test("ambient: a quiet room gives the quietest pal a turn, more often with people about; the cue is not said in the room", async () => {
  const { box, pals, said } = household();
  // Posts carry the real time, so the clock here starts now.
  const t0 = new Date();
  const first = await ambient(pals, { now: t0, people: ["joe"] });
  expect(first.why).toBe("spoke");
  expect(pals.room("lounge").map((p) => p.from.kind)).toEqual(["pal"]);
  // Not again until it has been quiet a while: minutes with someone here, an hour alone, never at night alone.
  expect((await ambient(pals, { now: new Date(t0.getTime() + 3 * 60_000), people: ["joe"] })).why).toMatch(/not quiet long enough/);
  expect((await ambient(pals, { now: new Date(t0.getTime() + 7 * 60_000), people: [] })).why).toMatch(/not quiet long enough|night/);
  const night = new Date(t0.getTime() + 2 * 3_600_000);
  night.setHours(2);
  expect((await ambient(pals, { now: night, people: [] })).why).toBe("night, and nobody about");
  const second = await ambient(pals, { now: new Date(t0.getTime() + 7 * 60_000), people: ["joe"] });
  // The one who spoke least lately had the turn: the frog went first, so the mouse now.
  expect(second.pal).toBeDefined();
  expect([first.pal, second.pal]).toEqual(said.slice(0, 2));
  expect(box.posts({ board: "cues", limit: 10 })).toHaveLength(2);
});

test("typing / or @ brings a small box of what may come next; it goes once the word is complete", async () => {
  const pals = [{ name: "jolly-frog", display: "Milo" }, { name: "rusty-fox", display: "Riley" }];
  const news = suggest("/n", 2, pals)!;
  expect(news.items.map((x) => x.label)).toEqual(["/news [N]", "/name NAME", "/notify on|off", "/nudge"]);
  expect(news.items[0]!.about).toContain("headlines");
  expect([news.from, news.to, news.items[0]!.insert]).toEqual([0, 2, "/news "]);
  // "/topic TEXT · /pin TEXT" offers each by its own word.
  expect(suggest("/pi", 3, pals)!.items.map((x) => x.label)).toEqual(["/pin TEXT", "/pins"]);
  // A slash in the middle of a sentence is not a command.
  expect(suggest("and/or /n", 9, pals)).toBeNull();
  // @ offers everyone first, then pals by name or id.
  expect(suggest("hey @", 5, pals)!.items.map((x) => x.label)).toEqual(["@all", "@milo", "@riley"]);
  expect(suggest("hey @ru", 7, pals)!.items.map((x) => x.insert)).toEqual(["@riley "]);
  expect(suggest("/news ", 6, pals)).toBeNull();
  expect(suggest("/help", 5, pals)).toBeNull(); // complete already
  // Drawn just above the input box, the chosen line lit; the frame keeps its size.
  const { pals: real } = household();
  const v = roomView(real, "lounge");
  const frame = draw({ rows: 24, cols: 80, transcript: [""], scroll: 0, status: null, input: "/n", cursor: 2, trayOpen: false, view: v, you: "joe", suggestions: { ...news, selected: 3 } });
  expect(frame).toHaveLength(24);
  const card = frame.map(plain).filter((l) => /\/(news|name|notify|nudge)/.test(l));
  expect(card).toHaveLength(4);
  expect(frame.find((l) => plain(l).includes("/nudge"))).toContain("\x1b[7m");
  for (const l of frame) expect(displayWidth(plain(l))).toBeLessThanOrEqual(80);
});
