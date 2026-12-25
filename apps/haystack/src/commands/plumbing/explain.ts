import { EXPLAIN_SCHEMA, explain, runsAs } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

type Word = { kind: "state" | "term" | "word" | "command" | "capability"; says: string; see: string };

/** What a word that is no task means: a state of hs readiness, a term of hs help, a command, or a capability of the feature map (NS-863). */
async function wordOf(ctx: Awaited<ReturnType<Call["context"]>>, word: string, commands: Call["commands"]): Promise<Word | undefined> {
  const { MEANING, WAS_STATE } = await import("../../readiness.ts");
  if (Object.hasOwn(MEANING, word)) return { kind: "state", says: `${MEANING[word as keyof typeof MEANING]} (where a capability stands in hs readiness)`, see: `hs readiness ${word}` };
  if (Object.hasOwn(WAS_STATE, word)) return { kind: "state", says: `an old state of hs readiness: ${WAS_STATE[word]}`, see: "hs help states" };
  const { ideaOf, topicOf } = await import("../texts.ts");
  const [topic, idea] = [topicOf(word), ideaOf(word)];
  if (topic) return { kind: "term", says: topic.replace(/^[^\n]*? — /, ""), see: `hs help ${word}` };
  if (idea) return { kind: "term", says: idea, see: `hs help ${word}` };
  const said = (await import("../../said-words.ts")).saidWord(word);
  if (said) return { kind: "word", says: said[0], see: said[1] };
  const command = commands.find(word);
  if (command) return { kind: "command", says: command.summary, see: `hs help ${command.name}` };
  const { observed } = await import("../../observation.ts");
  const { asked } = await import("../../asking.ts");
  const row = (await asked(observed(ctx), "select title from capability where id = $id", { id: word }))?.rows[0];
  return row ? { kind: "capability", says: `${row.title} (a capability: one thing the product can do, a line of its feature map)`, see: `hs readiness ${word}` } : undefined;
}

async function explainRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const action = call.o.words.slice(1).join(" ") || undefined; // must run is one word of a report
  const ctx = await call.context();
  if (action && action !== "all") {
    if (runsAs(ctx, action)) {
      const idea = json ? undefined : (await import("../texts.ts")).ideaOf(action);
      const code = explain(ctx, action, json);
      return idea && console.log(`  as a word:   ${idea} (hs help ${action})`), code;
    }
    const word = await wordOf(ctx, action, call.commands);
    if (!word) {
      const { nearest } = await import("../../requirements.ts");
      const { catalog } = await import("../../capabilities.ts");
      const { TOPICS } = await import("../texts.ts");
      const { SAID_WORDS } = await import("../../said-words.ts");
      const { STATES } = await import("../../readiness.ts");
      const near = nearest(action, [...catalog(ctx.config).map((c) => c.name), ...Object.keys(TOPICS), ...STATES, ...Object.keys(SAID_WORDS)]);
      return console.error(`hs: hs explain knows no "${action}"${near ? ` (did you mean ${near}?)` : ""}: it is no task, no word of a report, no command and no capability of the feature map\n  hs explain all lists the tasks; hs help ideas the words`), 1;
    }
    if (json) return console.log(JSON.stringify({ schema: EXPLAIN_SCHEMA, name: action, ...word }, null, 2)), 0;
    return console.log(`${action} — ${word.says}${word.says.includes("\n") ? "" : `\n  see  ${word.see}`}`), 0;
  }
  (await import("../_bare.ts")).explainOverview(ctx, json, action === "all", command);
  return 0;
}

export const command: Command = {
  name: "explain",
  group: "plumbing",
  family: "programs",
  order: 50,
  mode: "show",
  summary: "what a word of a report means, or what a task runs and where it is defined",
  usage: ["explain WORD ... [--json]             a word of a report (proved, must run), a state (urgent), a term (pin), a command or a capability of the feature map: what it means, and where to look", "explain TASK [--json]                 what a task runs, which definition of it wins, and why (verify, repo:test)", "explain all                           every task"],
  aspects: { all: "here" },
  plumbing: { schema: EXPLAIN_SCHEMA, json: "object", exits: { 0: "the word or the task was explained", 1: "nothing by that name", 2: "not a use of the command, or hs failed (a message on stderr)" }, probe: ["explain", "verify"] },
  reads: ["config"],
  examples: ["explain urgent", "explain verify", "explain repo:test --json"],
  see: ["capabilities", "run", "support"],
  run: explainRun,
};
