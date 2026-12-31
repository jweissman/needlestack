import { basename } from "node:path";
import type { Call, Command } from "../registry.ts";

async function doctorRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The health manager (doctor.ts): checks on this Haystack and the project; a question gets an answer from them.
  const { consult, doctorFrame, examine, mindOf, renderFindings } = await import("../../doctor.ts");
  const { summaryOf } = await import("../../readiness.ts");
  const { draw } = await import("../../frame.ts");
  const { findings, readiness } = await examine(ctx);
  const word = o.words.slice(1).join(" ").trim();
  const fails = (of: typeof findings) => (of.some((f) => f.verdict === "fail") ? 1 : 0);
  const failed = fails(findings);
  const color = (await import("../../style.ts")).colourOn();
  // `all`, or one check by its name, is the findings in full; anything else is a question for a model.
  const named = findings.filter((f) => f.check === word);
  // One bare word that is no check is a check misspelled, not a question for a model (NS-858).
  if (/^[\w-]+$/.test(word) && word !== "all" && !named.length) {
    const checks = ["all", ...new Set(findings.map((f) => f.check))];
    const near = (await import("../../requirements.ts")).nearest(word, checks);
    return console.error(`hs: hs doctor has no check "${word}" here${near ? ` (did you mean ${near}?)` : ""}\n  it takes: ${checks.join(" · ")}\n  a question is more than one word: hs doctor "what should we do first?"`), 2;
  }
  if (json) return console.log(JSON.stringify({ findings: named.length ? named : findings, readiness: summaryOf(readiness) }, null, 2)), named.length ? fails(named) : failed;
  if (word === "all" || named.length) return console.log(renderFindings(word === "all" ? findings : named, color)), word === "all" ? failed : fails(named); // of what is shown (NS-850)
  const question = word;
  // Each check's name is a word to type.
  const words = { name: "doctor", aspects: Object.fromEntries(findings.map((f) => [f.check, "here"])) };
  const front = draw(doctorFrame(findings, basename(ctx.root)), words, { colour: color, columns: process.stdout.isTTY ? process.stdout.columns : undefined });
  console.log(front);
  if (question) {
    const mind = mindOf(ctx.config);
    try {
      console.log(`\n  🩺 ${(await consult(question, findings, readiness, mind)).split("\n").join("\n     ")}`);
    } catch (e) {
      console.log(`\n  🩺 I can't think just now (${(e as Error).message}); the findings above are what I know. [doctor] endpoint and model in .haystack choose my mind.`);
    }
  }
  return failed;
}

export const command: Command = {
  name: "doctor",
  group: "people",
  family: "status",
  order: 20,
  mode: "check",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "checks on this hs and the project; a question is answered from them by a local model",
  usage: ["doctor [QUESTION] [--json]            the health manager: what is not well with this hs and the project (exit 1 on a failure);", "doctor all|CHECK                      every check, or one by its name", "                                      a question is answered from the findings by a local model ([doctor] endpoint)"],
  reads: ["items"],
  asks: ["item", "capability", "pin", "ratchet", "held", "journey"],
  beyond: ["environment"],
  acts: ["run what .haystack declares"],
  run: doctorRun,
};
