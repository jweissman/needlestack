import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Postbox } from "../../../packages/postbox/src/postbox.ts";
import { asksSomething, consult, manual, sections } from "./library.ts";
import { createPals } from "./pals.ts";
import type { Wake } from "./voices.ts";

let home: string;
let project: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "pals-lib-"));
  project = mkdtempSync(join(tmpdir(), "pals-project-"));
  mkdirSync(join(project, "docs"));
  writeFileSync(join(project, "README.md"), "# Orchard\n\nA fruit stand.\n\n## Install\n\nRun `bun install`, then `bun run stand` to open the stand on port 3000.\n");
  writeFileSync(join(project, "docs", "prices.md"), "# Prices\n\nA dozen of one fruit is a tenth off. Prices are in cents.\n\n## Refunds\n\nRefunds go back to the card within three days.\n");
  writeFileSync(join(project, "docs", "register.md"), "| id | what |\n|---|---|\n| OR-1 | install fails |\n");
});
afterEach(() => (rmSync(home, { recursive: true, force: true }), rmSync(project, { recursive: true, force: true })));

test("the library is sections of the docs and the pals manual, one command or heading each", () => {
  expect(sections("# Orchard\n\nA stand.\n\n## Install\n\nRun it.\n", "README.md")).toEqual([
    { source: "README.md", heading: "Orchard", text: "A stand." },
    { source: "README.md", heading: "Orchard › Install", text: "Run it." },
  ]);
  const m = manual();
  expect(m.find((p) => p.heading === "pals view [--port 7428]")?.text).toContain("chat with your pals in a browser");
  expect(m.find((p) => p.heading === "/every CRON|hourly|off")?.source).toBe("the room's /help");
});

test("a question finds the passages that answer it; a question the docs do not answer finds nothing", () => {
  const ask = (q: string) => consult(home, [project], q).map((p) => `${p.source} › ${p.heading}`);
  expect(ask("how do I install the orchard?")[0]).toBe("README.md › Orchard › Install");
  expect(ask("how do refunds work?")[0]).toBe("docs/prices.md › Prices › Refunds");
  // Among the passages a pal is given (first in a real project, where "run" is a common word).
  expect(ask("How can I run pals web")).toContain("pals help › pals view [--port 7428]");
  expect(ask("what is the best pizza?")).toEqual([]);
  // The register is items, not explanations: it is not in the library.
  expect(consult(home, [project], "install fails OR-1").every((p) => p.source !== "docs/register.md")).toBe(true);
  expect(asksSomething("how can I run pals web")).toBe(true);
  expect(asksSomething("happy Friday")).toBe(false);
});

test("a pal asked a question is given the passages, from the projects its shelf comes from; a greeting gets none", async () => {
  const box = new Postbox({ home });
  box.publish({ publisher: "haystack", topic: "orchard/health", title: "orchard health", summary: "71", source: project, data: {} }, "71");
  const seen: Wake[] = [];
  const pals = createPals({ postbox: box, voices: { spy: (w) => (seen.push(w), { body: "ok" }) } });
  const frog = pals.adopt({ animal: "frog", voice: "spy", reads: [] });
  await pals.talk(frog.name, "how do refunds work?", { name: "joe" });
  expect(seen[0]!.library?.[0]).toMatchObject({ source: "docs/prices.md", heading: "Prices › Refunds" });
  await pals.talk(frog.name, "happy Friday", { name: "joe" });
  expect(seen[1]!.library).toBeUndefined();
  // Who lives here is in the library too.
  await pals.talk(frog.name, "what does the frog do?", { name: "joe" });
  expect(seen[2]!.library?.some((p) => p.source === "who lives here")).toBe(true);
});
