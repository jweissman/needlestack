// One register, one feature map and one set of pins, kept twice: in files here, and given by a provider there. Every command that reads is asked of both,
// and where the two say different things the difference is written below, with why, or it is a defect (NS-819 to NS-822 were found so).

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { allCapabilities, parseAtlas } from "../apps/haystack/src/atlas.ts";
import { atlasPins } from "../apps/haystack/src/pins.ts";
import { READS } from "../scripts/adopter-times.ts";

const HS = join(import.meta.dir, "../bin/hs");
const top = mkdtempSync(join(tmpdir(), "hs-twins-"));
const files = join(top, "files/house");
const given = join(top, "given/house");
const DAY = 86_400_000;
const start = Date.now();

const run = async (cwd: string, argv: string[], env: Record<string, string> = {}) => {
  const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 30_000, env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1", ...env } });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
const hs = (cwd: string, ...words: string[]) => run(cwd, [process.execPath, HS, ...words]);

/** The register before its last commit, and after it. */
const rows = (later: boolean) => [
  ...Array.from({ length: 9 }, (_, k) => [`D-${k + 1}`, `the lamp flickers in way ${k + 1}`, "defect", later && k < 3 ? "closed" : "open", k === 5 ? "P0" : k % 3 ? "P2" : "P1", "lamp", k % 2 ? "ann" : ""]),
  ...Array.from({ length: 4 }, (_, k) => [`D-${k + 20}`, `wind the clock ${k + 1} times`, "requirement", later && k < 3 ? "closed" : "open", "P2", "clock", ""]),
  ["D-30", "a parked fault of the lamp", "defect", "held", "P2", "lamp", ""],
  ["D-31", "should the bell ring at night? decide", "direction", "open", "P2", "bell", "human"],
  ["D-32", "clean the attic", "debt", "open", "P3", "attic", ""],
];
const COLUMNS = ["id", "what", "kind", "state", "pri", "capability", "owner"];
const register = (later: boolean) => `# Register\n\n| ${COLUMNS.join(" | ")} |\n|${COLUMNS.map(() => "---").join("|")}|\n${rows(later).map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`;
const ATLAS = "# Atlas\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n  - pin: it lights → test/lamp.test.ts › lights\n  - pin: it dims → test/lamp.test.ts › dims\n  - pin: it never burns → test/lamp.test.ts › never burns\n- `bell` The bell\n\n### B. Stairs\n\n- `clock` The clock\n  - pin: it ticks → test/clock.test.ts › ticks\n- `attic` The attic\n";

/** The same, as a provider gives it. */
function manifest(later: boolean): string {
  const { atlas } = parseAtlas(ATLAS, "docs/atlas.md");
  const items = rows(later).map((r) => Object.fromEntries(COLUMNS.map((c, k) => [c, r[k]]).filter(([, v]) => v)));
  const capabilities = [...allCapabilities(atlas).values()].map(({ cap, trail }) => ({ id: cap.id, title: cap.title, path: trail.map((n) => n.title) }));
  return JSON.stringify({ schema: 1, items, capabilities, pins: atlasPins(atlas).map(({ capability, pin }) => ({ id: pin.id, capability, claim: pin.claim, holds: true, proofs: pin.proofs })) });
}

async function build(root: string, config: string) {
  const write = (p: string, t: string) => (mkdirSync(dirname(join(root, p)), { recursive: true }), writeFileSync(join(root, p), t));
  write(".haystack", `${config}\n[support.test]\ncommand = "bun test"\npermissions = ["repository:read"]\n\n[stream.hall]\nwhere = "capability = lamp"\n\n[epic.light]\nwhere = "capability = lamp"\n`);
  write("src/lamp.ts", "export const lamp = () => {};\n");
  write("test/lamp.test.ts", 'import { test } from "bun:test";\nimport { lamp } from "../src/lamp.ts";\ntest("lights", () => lamp());\ntest("dims", () => {});\ntest("never burns", () => {});\n');
  write("test/clock.test.ts", 'import { test } from "bun:test";\ntest("ticks", () => {});\n');
  write("docs/decisions/2026-12-01-brass.md", "# The lamp is brass\n\nDecided. D-1 follows.\n");
  write("docs/atlas.md", ATLAS);
  write("tools/provide.ts", 'const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();\nconsole.log(JSON.stringify({ ...(await Bun.file("tools/given.json").json()), revision }));\n');
  await run(root, ["git", "init", "-q", "-b", "main"]);
  for (const [later, days, subject] of [[false, 20, "begin the house"], [true, 3, "D-1: mend the lamp"]] as const) {
    write("docs/register.md", register(later));
    write("tools/given.json", manifest(later));
    const at = new Date(start - days * DAY).toISOString();
    await run(root, ["git", "add", "-A"]);
    await run(root, ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", subject], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
  }
}

beforeAll(async () => {
  await Promise.all([
    build(files, '[register]\nsources = ["docs/register.md"]\n\n[atlas]\nsource = "docs/atlas.md"\n'),
    build(given, '[register]\nsources = ["provider:native"]\n\n[atlas]\nsource = "provider:native"\n\n[provider.native]\ncommand = "bun tools/provide.ts"\ninputs = ["tools/given.json"]\n'),
  ]);
  await Promise.all([files, given].map((root) => hs(root, "verify")));
  await hs(given, "facts", "refresh", "register", "--commits", "5");
}, 60_000);
afterAll(() => rmSync(top, { recursive: true, force: true }));

/** Whose word it is, and where to open it, is what the two rightly say in their own way. Commands run side by side here, so which check left the newest receipt is a matter of timing,
 * and so is which of the two took over a second and said on stderr what it was doing (phase.ts). */
const same = (text: string) =>
  text.replace(/newest receipt \S+/g, "newest receipt CHECK")
    .replace(/^(\s*gates\s+)[✓✗?] .*$/gm, "$1CHECKS") // bare hs names the checks that ran lately: hs pins may have ended by then in one and not in the other
    .replace(/\b[0-9a-f]{7,40}(\+dirty)?\b/g, "SHA").replace(/\bhs \d+\.\d+\.\d+\S*/g, "hs VERSION").replace(/\b\d+(\.\d+)? ?(ms|s|m|min|h)\b( ago)?|\b\d+d ago/g, "TIME").replace(/\b\d+(\.\d+)? [KMG]?B\b/g, "SIZE")
    .replace(/docs\/register\.md(:\d+)?( \(Register\))?|provider[: ]native/g, "REGISTER").replace(/atlas (docs\/atlas\.md|REGISTER)/g, "atlas MAP")
    .split("\n").map((l) => l.trim().replace(/\s+/g, " ")).filter((l) => l && !/^hs: [^:]*(…|: TIME)$/.test(l) && !/^(· )?REGISTER: as accepted at SHA$|^\(provider: the repository's own program[^;]*\)$/.test(l));

/** What a command may say otherwise where a provider gives the facts, and why. */
const RIGHTLY: Record<string, [line: RegExp, why: string][]> = {
  pins: [[/^✓ pins hold: 4 (by reference|vouched)/, "hs looks for the named tests itself; a provider vouches for its own"]],
  lint: [[/^LINT|tables/, "a provider gives rows, not tables"]],
  "stats all": [],
  "stats proof": [],
  facts: [[/^(invocation|receipt|reading|item_event|file_change|pin_event|kept in)/, "each keeps its own past: the first version a provider gave is where that begins, and it does not say how pins came"]],
  decide: [[/^D-31/, "an item in files was filed on a day; one in the oldest version kept was there by then"]],
  news: [[/^landed/, "how many were closed is told only where the past reaches back far enough"]],
  "register show ITEM": [[/^(proof|pin|note)/, "a provider has judged its pins; ours are run by hs pins --run"], [/^source/, "a provider names no line"]],
  "register history ITEM": [[/^(added|docs\/register|REGISTER)/, "the oldest version a provider gave is a bound, not the day; its register is also a file here, which cites the item"]],
};
const PAST: [RegExp, string][] = [[/^(age|oldest|stale|pace|week|\?|20\d\d-\d\d-\d\d|provided|facts|no result|proof gone|lamp\/|clock\/)/, "the past a provider's versions reach is a bound, and it judges its own pins"]];

test("every reading command says the same of a register kept in files and of the same one given by a provider (NS-821)", async () => {
  const wrong: string[] = [];
  let equal = 0;
  const left = READS.filter((c) => !/^(state|upkeep|recon)\b/.test(c)); // these say how much hs itself keeps here, and in what order files changed most
  const one = async () => {
    for (let c = left.shift(); c !== undefined; c = left.shift()) {
      const words = c.split(" ").filter(Boolean).flatMap((w) => (w === "ITEM" ? ["D-5"] : w === "FILE" ? ["src/lamp.ts"] : w === "WORDS" ? ["lamp", "flickers"] : [w]));
      const [a, b] = await Promise.all([files, given].map((root) => hs(root, ...words)));
      const [x, y] = [same(a!.out + a!.err), same(b!.out + b!.err)];
      const may = [...(RIGHTLY[c] ?? []), ...(/^stats (all|register|proof)/.test(c) ? PAST : [])];
      const odd = [...x.filter((l) => !y.includes(l)).map((l) => `files: ${l}`), ...y.filter((l) => !x.includes(l)).map((l) => `given: ${l}`)].filter((l) => !may.some(([line]) => line.test(l.slice(7))));
      if (odd.length || a!.code !== b!.code) wrong.push(`hs ${words.join(" ")}  exit ${a!.code} and ${b!.code}`, ...odd.map((l) => `  ${l}`));
      else equal++;
    }
  };
  await Promise.all([one(), one(), one()]);
  expect(wrong).toEqual([]);
  expect(equal).toBeGreaterThan(50);
}, 120_000);

test("the kernel, and so MCP, gives a provider's pins as it gives those of the map, and says that the provider judged them (NS-819)", async () => {
  const ask = async (root: string) => {
    const p = Bun.spawn([process.execPath, HS, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, HAYSTACK_OFFLINE: "1" } });
    p.stdin.write('{"id":1,"op":"summary"}\n{"id":2,"op":"pins"}\n');
    p.stdin.end();
    const [summary, pins] = (await new Response(p.stdout).text()).trim().split("\n").map((l) => JSON.parse(l).result);
    await p.exited;
    return { summary, pins };
  };
  const [a, b] = await Promise.all([ask(files), ask(given)]);
  expect(b.summary).toEqual({ ...a.summary, providers: [{ name: "native", faults: 0 }] });
  expect(b.summary).toMatchObject({ pins: 4, by_state: { held: 1 } });
  expect(b.pins).toEqual({ ...a.pins, pins: a.pins.pins.map((p: object) => ({ ...p, provided: true, holds: true })) });
});

test("an item from a provider says where it came from, not a line that opens nothing, and its age is a bound where the kept past begins (NS-820, NS-822)", async () => {
  const [show, context, flow] = await Promise.all([hs(given, "register", "show", "D-5"), hs(given, "context", "D-5"), hs(given, "stats", "register")]);
  expect(show.out).toContain("source: provider native\nread: state open\n");
  expect(show.out).toContain("(under capability lamp): holds, as its provider says");
  expect(context.out).toContain("(provider native)");
  expect(flow.out).toContain("half the open items are at least 20d old (9 there when the history begins");
  expect(flow.out).not.toContain("unknown");
});
