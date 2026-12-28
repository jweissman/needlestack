// NS-952: a word that a report of ours prints is one that hs explain knows. The lists are the program's own, so that a new state or kind is asked for by itself.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ROLES } from "./facets.ts";
import { STATES as QUEUE } from "./landing-queue.ts";
import { STATES as READY } from "./readiness.ts";
import { DEFAULT_KINDS } from "./register-words.ts";
import { DEFECT_KINDS } from "./register-item.ts";
import { SAID_WORDS } from "./said-words.ts";
import { COMMANDS } from "./commands/index.ts";

const explain = async (...words: string[]) => {
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), ...words], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { word: words.slice(1).join(" "), code: await p.exited, out, err };
};

test("hs explain and hs info know each state, kind and verdict that our reports print", async () => {
  const words = [...new Set([...READY, ...QUEUE, ...ROLES, ...DEFAULT_KINDS, ...DEFECT_KINDS, ...Object.keys(SAID_WORDS)])];
  const ask = async (verb: string, all: string[]) => {
    const wrong: string[] = [];
    for (let i = 0; i < all.length; i += 6) for (const r of await Promise.all(all.slice(i, i + 6).map((w) => explain(verb, ...w.split(" "))))) if (r.code || !/ — \S|^INFO/.test(r.out)) wrong.push(`${r.word}: ${r.err || r.out}`);
    return wrong;
  };
  expect(await ask("explain", words)).toEqual([]);
  expect(await ask("info", ["proved", "stale", "friction", "candidate"])).toEqual([]);
  expect((await explain("explain", "candidat")).err).toContain("did you mean candidate?");
}, 60_000);

test("the command each word points to is one, with the words it is given", () => {
  for (const [word, [, see]] of Object.entries(SAID_WORDS)) expect([word, !!COMMANDS.find(see.split(" ")[1]!)]).toEqual([word, true]);
});
