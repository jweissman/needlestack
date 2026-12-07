// NS-182: the terminal says what the page says: where each pal thinks and when it wakes, in words.

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { schedule } from "./schedule.ts";

test("pals list says where each pal thinks and when it wakes, in the page's words, not a raw cron (NS-182)", () => {
  expect(schedule()).toBe("when you talk to it");
  expect(schedule("0 9-17 * * 1-5")).toBe("every hour from 9:00 to 17:00, on weekdays");
  expect(schedule("30 9 * * 1-5")).toBe("at 9:30, on weekdays");
  expect(schedule("*/15 * * * *")).toBe("every 15 minutes, every day");
  expect(schedule("0 10 1 * *")).toBe("on a schedule (0 10 1 * *)");

  const home = mkdtempSync(join(tmpdir(), "pals-list-"));
  try {
    const pals = (...a: string[]) => Bun.spawnSync([process.execPath, new URL("./cli.ts", import.meta.url).pathname, ...a], { stdout: "pipe", stderr: "pipe", env: { ...process.env, POSTBOX_HOME: home, PALS_CANNED: "1" } });
    expect(pals("new", "--animal", "frog", "--voice", "jokes", "--cron", "0 9-17 * * 1-5").exitCode).toBe(0);
    const out = pals("list").stdout.toString();
    expect(out).toContain("wakes every hour from 9:00 to 17:00, on weekdays");
    expect(out).toContain("thinks ");
    expect(out).not.toContain("0 9-17 * * 1-5");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("each animal has its own brief, so no two sound alike by default (NS-182)", async () => {
  const { CHARACTERS } = await import("./characters.ts");
  const briefs = Object.values(CHARACTERS).map((c) => c.brief);
  expect(briefs.length).toBeGreaterThan(5);
  expect(new Set(briefs).size).toBe(briefs.length);
});
