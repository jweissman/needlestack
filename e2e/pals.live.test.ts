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
import { createPals, Postbox } from "../packages/pals/src/index.ts";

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
