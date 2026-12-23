import { basename } from "node:path";
import type { Call, Command } from "../registry.ts";

async function doctorRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The health manager (doctor.ts): checks on this Haystack and the project; a question gets an answer from them.
  const { consult, examine, mindOf, renderFindings } = await import("../../doctor.ts");
  const { overview, summaryOf } = await import("../../readiness.ts");
  const { draw } = await import("../../frame.ts");
  const { findings, readiness } = await examine(ctx);
  const question = o.words.slice(1).join(" ").trim();
  if (json) return console.log(JSON.stringify({ findings, readiness: summaryOf(readiness) }, null, 2)), findings.some((f) => f.verdict === "fail") ? 1 : 0;
  const color = (await import("../../style.ts")).colourOn();
  if (!question) console.log(draw(overview(readiness, basename(ctx.root)), undefined, { colour: color, columns: process.stdout.isTTY ? process.stdout.columns : undefined }));
  console.log(`\n${renderFindings(findings, color)}`);
  if (question) {
    const mind = mindOf(ctx.config);
    try {
      console.log(`\n  🩺 ${(await consult(question, findings, readiness, mind)).split("\n").join("\n     ")}`);
    } catch (e) {
      console.log(`\n  🩺 I can't think just now (${(e as Error).message}); the findings above are what I know. [doctor] endpoint and model in .haystack choose my mind.`);
    }
  }
  return findings.some((f) => f.verdict === "fail") ? 1 : 0;
}

export const command: Command = {
  name: "doctor",
  group: "people",
  family: "status",
  order: 20,
  mode: "check",
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "checks on this hs and the project; a question is answered from them by a local model",
  usage: ["doctor [QUESTION] [--json]            the health manager: checks on this hs and the project (exit 1 on a failure);", "                                      a question is answered from the findings by a local model ([doctor] endpoint)"],
  reads: ["items"],
  asks: ["item", "capability", "pin", "ratchet", "held", "journey"],
  beyond: ["environment"],
  run: doctorRun,
};
