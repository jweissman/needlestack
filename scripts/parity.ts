// Kernel parity (NS-339): send the same requests to two kernels over stdio and name every difference by its JSON path.
//   bun scripts/parity.ts --b "hsr kernel"                      hs's kernel against hsr's, on a synthetic 1k register
//   bun scripts/parity.ts --a "hs kernel" --b "hsr kernel" --root PATH [--requests FILE.ndjson] [--json]
// A kernel command is run with `--root PATH` after its own words. Only the snapshot stamp and hello's tool may differ.
// Exit 0 when every answer matches, 1 when any differs.

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { synthetic } from "./scale.ts";

/** Requests covering every op, paging, bounds, errors and depths. */
export const REQUESTS: { op: string; args?: Record<string, unknown> }[] = [
  { op: "hello" },
  { op: "summary" },
  { op: "items", args: { limit: 25 } },
  { op: "items", args: { state: "open", limit: 25, offset: 25 } },
  { op: "items", args: { kind: "defect", pri: "P1", limit: 500 } },
  { op: "items", args: { ids: ["S-7", "S-28", "I-1", "missing"] } },
  { op: "item", args: { id: "S-28" } },
  { op: "item", args: { id: "S-99999" } },
  { op: "item", args: {} },
  { op: "atlas", args: { depth: 0 } },
  { op: "atlas", args: { depth: 2 } },
  { op: "atlas", args: { path: "I.A", depth: 1 } },
  { op: "atlas", args: { path: "IX.Z" } },
  { op: "pins", args: { limit: 50 } },
  { op: "pins", args: { capability: "c3" } },
  { op: "providers" },
  { op: "verify" },
  { op: "config" },
  { op: "config", args: { section: "register" } },
  { op: "config", args: { section: "nope" } },
  { op: "sprint" },
  { op: "notes", args: { all: true, limit: 10 } },
  { op: "readings", args: { kind: "gauge" } },
  { op: "nominations" },
  { op: "nope" },
];

async function run(command: string, root: string, requests: typeof REQUESTS): Promise<unknown[]> {
  const argv = [...command.split(/\s+/).filter(Boolean)];
  // "hs" means this repository's hs, so the harness needs nothing installed.
  if (argv[0] === "hs") argv.splice(0, 1, process.execPath, join(import.meta.dir, "../apps/haystack/src/cli.ts"));
  const [bin, ...rest] = argv;
  const kernelAt = rest.indexOf("kernel");
  const args = kernelAt >= 0 ? [...rest.slice(0, kernelAt), "--root", root, ...rest.slice(kernelAt)] : [...rest, "--root", root];
  const p = Bun.spawn([bin!, ...args], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
  p.stdin.write(requests.map((r, k) => JSON.stringify({ id: k + 1, ...r })).join("\n") + "\n");
  p.stdin.end();
  const out = await new Response(p.stdout).text();
  await p.exited;
  return out.trim().split("\n").filter(Boolean).map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return { unparsable: l.slice(0, 200) };
    }
  });
}

/** Every path where two values differ. */
export function differences(a: unknown, b: unknown, path = "$"): string[] {
  if (Object.is(a, b)) return [];
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return [`${path}: ${JSON.stringify(a)?.slice(0, 80)} ≠ ${JSON.stringify(b)?.slice(0, 80)}`];
  if (Array.isArray(a) !== Array.isArray(b)) return [`${path}: array ≠ object`];
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    const out = a.length !== bb.length ? [`${path}: ${a.length} entries ≠ ${bb.length}`] : [];
    for (let k = 0; k < Math.min(a.length, bb.length); k++) out.push(...differences(a[k], bb[k], `${path}[${k}]`));
    return out;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  return [...new Set([...Object.keys(ao), ...Object.keys(bo)])].sort().flatMap((k) => differences(ao[k], bo[k], `${path}.${k}`));
}

/** The parts allowed to differ between implementations. */
const comparable = (r: unknown) => {
  const x = structuredClone(r) as { snapshot?: string; result?: { tool?: unknown } };
  if (x && typeof x === "object") {
    if (x.snapshot) x.snapshot = x.snapshot.split(":")[0]; // the revision must agree; the stamp is each kernel's own
    if (x.result && typeof x.result === "object" && "tool" in x.result) delete x.result.tool;
  }
  return x;
};

export async function parity(a: string, b: string, root: string, requests = REQUESTS) {
  const [ra, rb] = await Promise.all([run(a, root, requests), run(b, root, requests)]);
  return requests.map((req, k) => ({ req, diffs: differences(comparable(ra[k]), comparable(rb[k])) }));
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const opt = (name: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : undefined);
  const a = opt("a") ?? "hs kernel";
  const b = opt("b");
  if (!b) throw new Error('usage: bun scripts/parity.ts --b "hsr kernel" [--a "hs kernel"] [--root PATH] [--requests FILE.ndjson]');
  const requests = opt("requests") ? readFileSync(opt("requests")!, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : REQUESTS;
  const made = opt("root") ? undefined : synthetic(1000, 10);
  const root = opt("root") ?? made!;
  try {
    const results = await parity(a, b, root, requests);
    const bad = results.filter((r) => r.diffs.length);
    if (argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
    else {
      for (const r of results) console.log(`${r.diffs.length ? "✗" : "✓"} ${r.req.op} ${r.req.args ? JSON.stringify(r.req.args) : ""}${r.diffs.length ? `\n    ${r.diffs.slice(0, 8).join("\n    ")}${r.diffs.length > 8 ? `\n    … ${r.diffs.length - 8} more` : ""}` : ""}`);
      console.log(`\n${results.length - bad.length} of ${results.length} answers match`);
    }
    process.exitCode = bad.length ? 1 : 0;
  } finally {
    if (made) rmSync(made, { recursive: true, force: true });
  }
}
