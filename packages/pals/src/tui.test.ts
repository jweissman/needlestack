import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPals } from "./pals.ts";
import { Postbox } from "./postbox.ts";
import { box, chat, displayName, ink, palColor, parseSlash, shimmerFrame } from "./tui.ts";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "pals-tui-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("a pal's colour comes from its own #rrggbb, else its animal (a frog is green)", () => {
  const [r, g, b] = palColor({ name: "jolly-frog" });
  expect(g).toBeGreaterThan(r + 100);
  expect(g).toBeGreaterThan(b + 50);
  expect(palColor({ name: "jolly-frog", color: "#ff0000" })).toEqual([255, 0, 0]);
  expect(palColor({ name: "odd-unicorn" })).toHaveLength(3);
  expect(displayName({ name: "jolly-frog" })).toBe("Jolly Frog");
  expect(displayName({ name: "jolly-frog", display: "Ribbit" })).toBe("Ribbit");
});

test("slash commands parse; anything else is something to say", () => {
  expect(parseSlash("/name Ribbit Sr.")).toEqual({ name: "name", arg: "Ribbit Sr." });
  expect(parseSlash("/JOKE")).toEqual({ name: "joke", arg: "" });
  expect(parseSlash("hello /there")).toBeNull();
});

test("the thinking line sweeps a band of light across its label; a box pads emoji to the same width", () => {
  const off = ink(false);
  expect(shimmerFrame("thinking", 3, [40, 200, 90], off)).toBe("⠸ thinking");
  const on = ink(true);
  expect(shimmerFrame("thinking", 3, [40, 200, 90], on)).not.toBe(shimmerFrame("thinking", 7, [40, 200, 90], on));
  const lines = box(["🐸 Jolly Frog", "jokes"], [40, 200, 90], off);
  expect(new Set(lines.slice(1, -1).map((l) => l.replace("🐸", "xx").length)).size).toBe(1);
});

async function* script(lines: string[]) {
  for (const l of lines) yield l;
}

test("a chat session: slash commands rename, re-colour and schedule the pal, which answers and cannot act", async () => {
  const pals = createPals({ postbox: new Postbox({ home: dir }) });
  const frog = pals.adopt({ animal: "frog", voice: "jokes" });
  let out = "";
  await chat(pals, [frog.name], {
    write: (t) => (out += t),
    lines: script(["/name Ribbit", "/color #22cc66", "/notify on", "/every hourly", "/joke", "/emoji", "/nope", "/quit", "never read"]),
    you: { name: "joe", emoji: "🧑" },
    tty: false,
  });
  const p = pals.find(frog.name)!;
  expect(p).toMatchObject({ display: "Ribbit", color: "#22cc66", cron: "0 * * * *" });
  expect(p.outlets).toEqual(["postbox", "notify"]);
  expect(out).toContain("Ribbit › Ribbit."); // the joke, in the frog's voice
  expect(out).toContain("(/emoji 🐸)");
  expect(out).toContain("(no command /nope (/help))");
  expect(out).not.toContain("\x1b[");
  expect(pals.conversation(frog.name, "joe").map((x) => x.body)).not.toContain("never read");
});

test("no pal named: everyone at once, in the shared room", async () => {
  const pals = createPals({ postbox: new Postbox({ home: dir }) });
  pals.adopt({ animal: "frog", voice: "jokes" });
  pals.adopt({ animal: "owl", voice: "jokes" });
  let out = "";
  await chat(pals, [], { write: (t) => (out += t), lines: script(["hi all"]), you: { name: "joe", emoji: "🧑" }, tty: false });
  expect(out).toContain("Everyone's here");
  expect(pals.room("lounge").filter((x) => x.from.kind === "pal")).toHaveLength(2);
});
