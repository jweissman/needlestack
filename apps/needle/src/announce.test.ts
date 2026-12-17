import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inbox } from "./postbox.ts";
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

test("needle's news goes to the inbox as the agent", async () => {
  await announce({ config: { postbox: {} } } as any, note);
  expect(inbox()[0]).toMatchObject({ from: { name: "earnest-butterfly", kind: "agent" }, subject: note.subject });
});
