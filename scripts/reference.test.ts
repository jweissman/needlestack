import { expect, test } from "bun:test";
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";
import { reference, uses } from "./reference.ts";

test("a use is read with what it does, on its line or under it, and a flag told on its own line goes under it (NS-1102)", () => {
  expect(uses(["x A [--b]   does it", "           and goes on", "      --b    says more", "           of b", "x list", "           all of them. ", "           No more"])).toEqual([
    { use: "x A [--b]", says: "does it and goes on", flags: [{ flag: "--b", says: "says more of b" }] },
    { use: "x list", says: "all of them.\nNo more", flags: [] },
  ]);
});

test("nothing a command says of its uses is left out of the reference, and each link in it opens something", () => {
  const page = reference(COMMANDS);
  const plain = (s: string) => s.replace(/<br>|\\n|[`\\\s]/g, "").replaceAll("&lt;", "<").replaceAll(":", "");
  const all = plain(page);
  for (const c of COMMANDS.all.filter((x) => !x.hidden)) for (const l of c.usage) for (const part of l.trim().split(/\s{2,}/)) expect(all).toContain(plain(part));
  const heads = new Set([...page.matchAll(/^#+ (.+)$/gm)].map((m) => m[1]!.toLowerCase().replaceAll(" ", "-")));
  expect([...page.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]!).filter((a) => !heads.has(a))).toEqual([]);
});
