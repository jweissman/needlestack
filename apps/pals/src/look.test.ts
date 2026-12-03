import { expect, test } from "bun:test";
import { chosenName } from "./menagerie.ts";
import { parseStory } from "./idle.ts";
import { face, message, newsCard, roster, rule, setWords, thinkingFrame, titleCard } from "./look.ts";
import { ink } from "./tui.ts";

const off = ink(false);

test("a face a terminal can draw: a joined emoji (the raven) is its first picture, unless asked", () => {
  expect(face({ emoji: "🐦‍⬛" }, {})).toBe("🐦");
  expect(face({ emoji: "🐻‍❄️" }, {})).toBe("🐻");
  expect(face({ emoji: "🐸" }, {})).toBe("🐸");
  expect(face({ emoji: "🐦‍⬛" }, { PALS_ZWJ: "1" })).toBe("🐦‍⬛");
});

test("the room is set like a book: a title card, names over indented words, a pal going on keeps quiet about its name", () => {
  const members = [
    { name: "fond-frog", emoji: "🐸", display: "Milo" },
    { name: "robust-raven", emoji: "🐦‍⬛", display: "Marion" },
  ];
  const card = titleCard({ title: "the lounge", members, mind: "they think on this Mac", width: 60, i: off, when: new Date("2026-12-02T15:00:00") });
  expect(card).toContain("  🐸 Milo     🐦 Marion");
  expect(card).toContain("  2 pals · they think on this Mac · they can only talk");
  expect(rule([[40, 200, 90]], 10, off)).toBe("──────────");
  expect(roster(members, 12, off)).toEqual(["🐸 Milo", "🐦 Marion"]);
  expect(message(members[0]!, "An umbrella is a roof with commitment issues.", { width: 30, i: off })).toEqual(["  🐸 Milo", "     An umbrella is a roof", "     with commitment issues."]);
  expect(message(members[0]!, "Also this.", { width: 30, i: off, continues: true })).toEqual(["     Also this."]);
  expect(setWords("a\n\nb", 20)).toEqual(["     a", "", "     b"]);
  expect(thinkingFrame([members[1]!], 0, 3, off, "brooding")).toBe("  · 🐦 Marion is brooding…  3s");
});

test("the news is a numbered card; a story is its opening paragraphs without byline", () => {
  const card = newsCard([{ title: "One" }, { title: "Two" }], 60, off, new Date("2026-12-02T15:00:00"));
  expect(card).toContain("    1  One");
  expect(card.join("\n")).toContain("/news N  and they'll talk it over");
  const html = `<nav><p>menu menu menu menu menu menu menu menu menu menu menu menu menu menu</p></nav><article><p>By Someone</p><p>Updated Wednesday</p><p>The first paragraph is long enough to count as the story, with <a href="x">a link</a> in it.</p><p>Short.</p></article>`;
  expect(parseStory(html)).toBe("The first paragraph is long enough to count as the story, with a link in it.");
});

test("a pal's chosen name is one real word that is not its animal", () => {
  expect(chosenName("Milo", "frog")).toBe("Milo");
  expect(chosenName("**Marion.**", "raven")).toBe("Marion");
  expect(chosenName("Froggy", "frog")).toBeNull();
  expect(chosenName("i would like a name", "frog")).toBeNull();
  expect(chosenName(null, "frog")).toBeNull();
});
