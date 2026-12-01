import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPals } from "../../../packages/pals/src/pals.ts";
import { inbox } from "../../../packages/pals/src/postbox.ts";
import { announce } from "./server.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "announce-"));
  process.env.POSTBOX_HOME = dir;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.POSTBOX_HOME;
});

const note = { subject: "NS-1 is ready for your review", body: "Review: needle patch 3", ref: "needle/x/job/3", agent: { name: "earnest-butterfly", emoji: "🦋" } };

test("with a voice, needle's news comes from that pal, through the pal's outlets", async () => {
  const frog = createPals().adopt({ animal: "frog", voice: "jokes" });
  await announce({ config: { postbox: { voice: "frog" } } } as any, note);
  const [p] = inbox();
  expect(p).toMatchObject({ from: { name: frog.name, kind: "pal" }, to: "you", subject: note.subject });
  expect(p!.body).toStartWith("🦋 earnest-butterfly: NS-1 is ready for your review.");
});

test("without one (or if that pal has moved out), it goes to the inbox as the agent", async () => {
  await announce({ config: { postbox: { voice: "nobody" } } } as any, note);
  expect(inbox()[0]).toMatchObject({ from: { name: "earnest-butterfly", kind: "agent" }, subject: note.subject });
});
