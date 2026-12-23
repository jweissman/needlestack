// A word a command has no place for is refused, never ignored (NS-763).
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { COMMANDS } from "./index.ts";
import { unknownWord, waysOf } from "./words.ts";

const of = (name: string) => COMMANDS.find(name)!;
const HS = join(import.meta.dir, "../../../../bin/hs");

describe("the words a command takes", () => {
  test("every example a page gives is one its usage lines allow", () => {
    const refused = COMMANDS.all.flatMap((c) =>
      (c.examples ?? []).flatMap((e) => {
        const [name, ...words] = e.replace(/"[^"]*"|'[^']*'/g, "TEXT").split(/\s[|>]/)[0]!.split(/\s+/);
        if (name !== c.name) return [];
        // A flag's value is not a word: leave out each flag, and what follows one that is not declared to stand alone.
        const typed = words.filter((w, i) => !w.startsWith("-") && !(words[i - 1]?.startsWith("-") && !(c.booleans ?? []).includes(words[i - 1]!.replace(/^-+/, ""))));
        return unknownWord(c, typed) ? [e] : [];
      }),
    );
    expect(refused).toEqual([]);
  });

  test("a word too many is refused by every command, but for those that say they take any number", () => {
    const takesAny = COMMANDS.all.filter((c) => !unknownWord(c, ["zzqa", "zzqb", "zzqc", "zzqd", "zzqe"])).map((c) => c.name);
    const saysSo = COMMANDS.all.filter((c) => waysOf(c).some((w) => w.every((s) => s.any) && w.some((s) => s.rest))).map((c) => c.name);
    expect(takesAny).toEqual(saysSo);
    expect(takesAny).not.toContain("lint");
    expect(takesAny).not.toContain("health");
  });

  test("the refusal names the word, the nearest there is, and what may stand there", () => {
    expect(unknownWord(of("upkeep"), ["keeping"])).toBeUndefined();
    expect(unknownWord(of("upkeep"), ["keepin"])).toBe('hs: hs upkeep does not take "keepin" (did you mean keeping?)\n  it takes: haystack-only · keeping · pin-churn · false-failures\n  hs help upkeep is its page');
    expect(unknownWord(of("lint"), ["docs"])).toBe('hs: hs lint does not take "docs"\n  it takes no more words\n  hs help lint is its page');
    expect(unknownWord(of("facts"), ["refresh", "gihub"])).toContain('hs facts refresh does not take "gihub" (did you mean github?)');
  });

  test("values of flags, nested brackets and what a line goes on to say are no words", () => {
    const words = (usage: string) => waysOf({ ...of("lint"), usage: [usage] })[0]!.map((s) => `${s.words.join("|")}${s.any ? "*" : ""}${s.optional ? "?" : ""}${s.rest ? "+" : ""}`);
    expect(words("lint")).toEqual([]);
    expect(words("lint cycle [--force [--reason R]] [--size N] [--apply]   closes it with a word")).toEqual(["cycle"]);
    expect(words("lint TABLE [--by F[,F]] [--order [-]F] --command CMD")).toEqual(["*"]);
    expect(words("lint run SPEC ...|all [--json]")).toEqual(["run", "all*+"]);
    expect(words('lint "TEXT" [--days N]')).toEqual(["*+"]);
  });

  test("typed: it stops before anything runs, with exit 2 and nothing on stdout", () => {
    for (const words of [["lint", "zzqx"], ["punchlist", "zzqx"], ["stats", "health", "zzqx"], ["health", "debt", "zzqx"], ["register", "kanban", "zzqx"], ["repo", "push", "zzqx"], ["help", "cold", "zzqx"]]) {
      const p = Bun.spawnSync([HS, ...words], { cwd: join(import.meta.dir, "../../../.."), env: { ...process.env, HAYSTACK_OFFLINE: "1" } });
      expect([words.join(" "), p.exitCode, p.stdout.toString()]).toEqual([words.join(" "), 2, ""]);
      expect(p.stderr.toString()).toContain('does not take "zzqx"');
    }
  });
});
