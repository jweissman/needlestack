import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addDays, dayOf, daysBetween } from "./calendar.ts";

const was = process.env.TZ;
afterEach(() => void (process.env.TZ = was));
const root = mkdtempSync(join(tmpdir(), "hs-calendar-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a day is the day where the person is, and a day already written stays", () => {
  process.env.TZ = "America/New_York";
  expect(dayOf("2026-12-25T01:30:00Z")).toBe("2026-12-24");
  expect(dayOf(new Date("2026-12-25T01:30:00Z"))).toBe("2026-12-24");
  expect(dayOf("2026-12-25")).toBe("2026-12-25");
  expect(dayOf("not a date")).toBe("not a date");
  process.env.TZ = "Asia/Kolkata";
  expect(dayOf("2026-12-24T20:00:00Z")).toBe("2026-12-25");
});

test("days are counted on the calendar, over a change of the clocks", () => {
  process.env.TZ = "America/New_York";
  expect(addDays("2026-10-31", 2)).toBe("2026-11-02");
  expect(addDays("2026-12-25", 13)).toBe("2027-01-07");
  expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
});

test("hs writes the reader's own day in the register, the sprint, a note and a decision, where it is not UTC's (NS-933)", () => {
  // One of these two is always on another day than UTC.
  const zone = new Date().getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Pacific/Pago_Pago";
  const env = { ...process.env, TZ: zone, HAYSTACK_TELEMETRY: "off" };
  const local = new Date().toLocaleDateString("en-CA", { timeZone: zone });
  expect(local).not.toBe(new Date().toISOString().slice(0, 10));
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\nintake = "docs/notes.md"\n\n[sprint]\ndays = 14\n\n[stream.all]\nwhere = "kind = defect"\n');
  writeFileSync(join(root, "r.md"), "| id | what | state | pri |\n|---|---|---|---|\n| X-1 | a lamp | open | P1 |\n| X-2 | a door | open | P1 |\n");
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
  const hs = (...args: string[]) => {
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, ...args], { cwd: root, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`hs ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.toString();
  };
  hs("sprint", "plan", "--apply");
  expect(readFileSync(join(root, "docs/sprints/S-1.md"), "utf8")).toContain(`# Sprint S-1: ${local} → ${addDays(local, 13)}`);
  hs("set", "X-1", "--state", "closed", "--reason", "lit", "--apply");
  expect(readFileSync(join(root, "r.md"), "utf8")).toContain(`closed (${local}): lit`);
  hs("note", "-m", "the door sticks");
  expect(hs("notes")).toContain(local);
  expect(hs("decide", "The door stays red", "--apply")).toContain(`docs/decisions/${local}-`);
  // The sprint that began on that day is the one running.
  expect(hs("sprint")).toContain("S-1");
});
