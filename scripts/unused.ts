// Which of hs's own features nobody here uses (NS-900): every form its listed commands take, beside the commands run in this clone. Tests pass on a
// feature nobody uses, and its faults wait: an hour of driving the project over MCP found six. Each sprint picks one from here and uses it for real.
//   bun scripts/unused.ts [DAYS]     30 unless given; the log keeps some 60,000 commands
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";
import type { Command } from "../apps/haystack/src/commands/registry.ts";
import { ownWords, waysOf } from "../apps/haystack/src/commands/words.ts";
import { dug } from "../apps/haystack/src/frame.ts";

/** What is typed to ask for each thing `c` does: its name alone where that is a use, and its name with each word that it answers itself. */
export function formsOf(c: Command): string[] {
  const alone = waysOf(c).some((w) => !w[0] || w[0].optional || w[0].any);
  return [...(alone ? [c.name] : []), ...ownWords(c).filter((w) => !dug(c, w, [c.name, w])).map((w) => `${c.name} ${w}`)];
}

/** The forms never run, and those run fewer than `few` times, by command; `ran` is how often each was. */
export function unused(commands: readonly Command[], ran: Map<string, number>, few = 3) {
  const all = commands.filter((c) => !c.hidden).map((c) => ({ name: c.name, forms: formsOf(c).map((form) => ({ form, runs: ran.get(form) ?? 0 })) }));
  return {
    forms: all.flatMap((c) => c.forms).length,
    commands: all.filter((c) => c.forms.every((f) => !f.runs)).map((c) => c.name),
    never: all.filter((c) => c.forms.some((f) => f.runs)).flatMap((c) => c.forms.filter((f) => !f.runs).map((f) => f.form)),
    seldom: all.flatMap((c) => c.forms.filter((f) => f.runs && f.runs < few)),
  };
}

if (import.meta.main) {
  const days = Number(process.argv[2] ?? 30);
  if (!(days > 0)) throw new Error(`unused.ts [DAYS]: ${process.argv[2]} is no number of days`);
  const sql = "select command, count(*) runs, min(min(at)) over () since from invocation where at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || $days || ' days') group by command";
  const p = Bun.spawnSync([process.execPath, "bin/hs", "facts", "query", sql, `days=${days}`, "--json"], { cwd: `${import.meta.dir}/..`, stderr: "inherit" });
  if (p.exitCode) process.exit(p.exitCode);
  const rows = JSON.parse(p.stdout.toString()).rows as { command: string; runs: number; since: string }[];
  const ran = new Map(rows.map((r) => [r.command, r.runs]));
  const u = unused(COMMANDS.all, ran);
  const said = (title: string, list: string[]) => console.log(`${title} (${list.length})\n  ${list.join(" · ") || "none"}`);
  console.log(`${u.forms} ways to use hs, by the words that ask for them, beside what was run in this clone since ${rows[0]?.since.slice(0, 10) ?? "never: nothing is noted here"}\n`);
  said("Commands never used", u.commands);
  said("Never used, of commands that are", u.never);
  said("Once or twice", u.seldom.map((f) => f.form));
}
