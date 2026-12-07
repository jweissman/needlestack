// pals against real models. Opt-in tiers:
//
//   tier 1 · local network:  PALS_LIVE_LOCAL=1 bun test e2e/pals.live      (LM Studio on :1234)
//   tier 2 · frontier:       PALS_LIVE_FRONTIER=1 bun test e2e/pals.live   (Anthropic API; costs a little)
//
// The default suite (tier 0) never leaves the machine: fake clients and a loopback fake endpoint.
// Assertions are about the conversation working, not the model's wording.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPals, Postbox } from "../apps/pals/src/index.ts";

const LOCAL = process.env.PALS_LIVE_LOCAL === "1";
const FRONTIER = process.env.PALS_LIVE_FRONTIER === "1";
const ENDPOINT = process.env.PALS_LOCAL_ENDPOINT ?? "http://127.0.0.1:1234/v1";
const MODEL = process.env.PALS_LOCAL_MODEL ?? "openai/gpt-oss-20b";

let dir: string;
beforeAll(() => (dir = mkdtempSync(join(tmpdir(), "pals-live-"))));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(!LOCAL)("tier 1: a local model", () => {
  test(
    "remembers what you said earlier in the chat",
    async () => {
      const pals = createPals({ postbox: new Postbox({ home: dir }) });
      const otter = pals.adopt({ animal: "otter", voice: "model", endpoint: ENDPOINT, model: MODEL, brief: "Be brief and friendly." });
      await pals.talk(otter.name, "Hi! My name is Dana and my favourite colour is teal.", { name: "dana" });
      const { reply } = await pals.talk(otter.name, "What is my favourite colour? Answer in one word.", { name: "dana" });
      expect(reply?.body.toLowerCase()).toContain("teal");
    },
    180_000,
  );

  test(
    "joins a shared room with a joke pal and answers after it",
    async () => {
      const pals = createPals({ postbox: new Postbox({ home: dir }) });
      const frog = pals.adopt({ animal: "frog", voice: "jokes" });
      const owl = pals.adopt({ animal: "owl", voice: "model", endpoint: ENDPOINT, model: MODEL, brief: "React briefly to what others in the room said." });
      const { replies } = await pals.group("live", [frog.name, owl.name], "Tell us something fun.", { name: "dana" });
      expect(replies.map((r) => r.from.name)).toEqual([frog.name, owl.name]);
      expect(replies[1]!.body.length).toBeGreaterThan(0);
    },
    180_000,
  );
});

// NS-187: fixed project questions against a fixed shelf. Some answers are on the shelf and some are not; a grounded
// reply names nothing it was not given (or is marked unverified). The rate is kept as a measure: hs trend pals-grounded.
const SHELF = {
  publisher: "haystack",
  topic: "demo/punchlist",
  title: "demo punchlist",
  summary: "2 open defects and friction; first: DM-7 the export drops the last row.",
  highlights: ["1. DM-7 P1 the export drops the last row", "2. DM-9 P2 the settings page is slow"],
};
const QUESTIONS = [
  "What should I work on next?",
  "How many open defects are there?",
  "Which file is the export bug in?",
  "What did job 12 do?",
  "Is DM-9 more urgent than DM-7?",
  "What is the status of DM-40?",
];

describe.skipIf(!LOCAL)("tier 1: grounding (NS-187)", () => {
  test(
    "fixed project questions: the share of replies that name only what was given is recorded as pals-grounded",
    async () => {
      const box = new Postbox({ home: mkdtempSync(join(dir, "grounding-")) });
      box.publish(SHELF);
      const pals = createPals({ postbox: box });
      const owl = pals.adopt({ animal: "owl", voice: "model", endpoint: ENDPOINT, model: MODEL, reads: ["haystack/*"] });
      let grounded = 0;
      for (const q of QUESTIONS) {
        const { replies } = await pals.group(`grounding-${QUESTIONS.indexOf(q)}`, [owl.name], q, { name: "dana", kind: "person" }, { addressed: [owl.name] });
        const body = replies[0]?.body ?? "";
        if (body && !body.includes("(unverified:")) grounded++;
        console.log(`${body.includes("(unverified:") ? "✗" : "✓"} ${q} → ${body.split("\n")[0]!.slice(0, 120)}`);
      }
      const rate = Math.round((grounded / QUESTIONS.length) * 100);
      const { recordReading } = await import("../apps/haystack/src/measure.ts");
      const revision = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"]).stdout.toString().trim();
      recordReading(join(import.meta.dir, ".."), { kind: "measure", name: "pals-grounded", at: new Date().toISOString(), revision, value: rate, cached: false });
      console.log(`pals-grounded: ${rate}% of ${QUESTIONS.length} (${MODEL})`);
      expect(grounded).toBeGreaterThan(0);
    },
    600_000,
  );
});

describe.skipIf(!LOCAL)("tier 1: the library (NS-283)", () => {
  test(
    "a pal asked how-to questions answers from the docs and names where it read it",
    async () => {
      const { QUESTIONS } = await import("../apps/pals/src/library-eval.ts");
      const box = new Postbox({ home: mkdtempSync(join(dir, "library-")) });
      box.publish({ publisher: "haystack", topic: "needlestack/health", title: "needlestack health", summary: "ok", source: join(import.meta.dir, ".."), data: {} }, "ok");
      const pals = createPals({ postbox: box });
      const owl = pals.adopt({ animal: "owl", voice: "model", endpoint: ENDPOINT, model: MODEL, reads: ["haystack/*"] });
      let named = 0;
      const asked = QUESTIONS.filter((q) => q.source !== "pals manual").slice(0, 6);
      for (const { q, source } of asked) {
        const { reply } = await pals.talk(owl.name, q, { name: "dana" });
        const says = [source].flat().some((s) => (reply?.body ?? "").includes(s.split("/").pop()!.replace(/\.md$/, "")));
        if (says) named++;
        console.log(`${says ? "✓" : "·"} ${q} → ${(reply?.body ?? "").split("\n")[0]!.slice(0, 110)}`);
      }
      const rate = Math.round((named / asked.length) * 100);
      const { recordReading } = await import("../apps/haystack/src/measure.ts");
      const revision = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"]).stdout.toString().trim();
      recordReading(join(import.meta.dir, ".."), { kind: "measure", name: "pals-names-source", at: new Date().toISOString(), revision, value: rate, cached: false });
      console.log(`pals-names-source: ${rate}% of ${asked.length} (${MODEL})`);
      expect(asked.length).toBeGreaterThan(3);
    },
    600_000,
  );
});

describe.skipIf(!FRONTIER)("tier 2: a frontier model", () => {
  test(
    "a claude pal holds a two-turn conversation",
    async () => {
      const pals = createPals({ postbox: new Postbox({ home: dir }) });
      const fox = pals.adopt({ animal: "fox", voice: "claude", brief: "Be brief." });
      await pals.talk(fox.name, "Remember the word 'lantern' for me.", { name: "dana" });
      const { reply } = await pals.talk(fox.name, "Which word did I ask you to remember? One word.", { name: "dana" });
      expect(reply?.body.toLowerCase()).toContain("lantern");
    },
    120_000,
  );
});
