// Held numbers a repository already keeps (NS-209, the gists' ratchetSources): a JSON file of baselines, read as it
// is. Every number in it is a held value, named by its path. hs never rewrites it; the repository's own tools do.
//
//   [ratchet.perf]
//   source = "test/perf-baseline.json"        # { "p95_ms": 42, "alloc_mb": 12 }
//   command = "bun run perf --json"           # optional: today's numbers in the same shape
//   compare = "nonincreasing"                 # the default direction
//   directions = { throughput = "nondecreasing" }
//   slack = 0.05                              # a fraction a reading may drift the wrong way and still hold
//
// Without a command each value is observed: its number and how fresh it is (the file's last commit). With one,
// each value is judged in its own direction.

/** The shape of a ratchet result (execute.ts's RatchetResult), kept here so this module imports nothing of hs's. */
export interface HeldResult {
  name: string;
  status: "held" | "improved" | "regressed" | "unbaselined" | "error" | "observed";
  compare: string;
  reading?: number;
  baseline?: number;
  description?: string;
  detail?: string;
}

const judge = (compare: string, reading: number, baseline: number): HeldResult["status"] =>
  reading === baseline ? "held" : (compare.includes("nonincreasing") ? reading < baseline : reading > baseline) ? "improved" : "regressed";

export interface HeldSource {
  description?: string;
  source: string;
  command?: unknown;
  compare?: string;
  directions?: Record<string, string>;
  slack?: number;
}

/** Every number in a JSON value, with its dotted path; arrays by index. */
export function leaves(value: unknown, path = ""): { path: string; value: number }[] {
  if (typeof value === "number" && Number.isFinite(value)) return [{ path: path || "value", value }];
  if (Array.isArray(value)) return value.flatMap((v, k) => leaves(v, path ? `${path}.${k}` : String(k)));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  return [];
}

/** When the source last changed in git (a day), or undefined outside git. */
export function freshness(root: string, source: string): string | undefined {
  const r = Bun.spawnSync(["git", "log", "-1", "--format=%cs", "--", source], { cwd: root, stdout: "pipe", stderr: "ignore" });
  return r.exitCode === 0 ? r.stdout.toString().trim() || undefined : undefined;
}

/** Judges a reading with slack: within `slack` of the baseline the wrong way still holds. */
export function judgeWithSlack(compare: string, reading: number, baseline: number, slack = 0): HeldResult["status"] {
  const verdict = judge(compare, reading, baseline);
  if (verdict !== "regressed" || !slack) return verdict;
  return Math.abs(reading - baseline) <= Math.abs(baseline) * slack ? "held" : "regressed";
}

/** One result per held value; `today` is the command's JSON when there is one. */
export function heldResults(name: string, h: HeldSource, baselineText: string, today?: string, since?: string): HeldResult[] {
  let base: unknown;
  try {
    base = JSON.parse(baselineText);
  } catch {
    return [{ name, status: "error", compare: h.compare ?? "nonincreasing", detail: `${h.source} is not JSON` }];
  }
  let now: Map<string, number> | undefined;
  if (today !== undefined) {
    try {
      now = new Map(leaves(JSON.parse(today.slice(today.indexOf("{") >= 0 ? today.indexOf("{") : today.indexOf("[")))).map((l) => [l.path, l.value]));
    } catch {
      return [{ name, status: "error", compare: h.compare ?? "nonincreasing", detail: "the reading command printed no JSON in the source's shape" }];
    }
  }
  const held = leaves(base);
  if (!held.length) return [{ name, status: "error", compare: h.compare ?? "nonincreasing", detail: `${h.source} holds no numbers` }];
  return held.map(({ path, value }) => {
    const compare = h.directions?.[path] ?? h.compare ?? "nonincreasing";
    const r = { name: `${name}/${path}`, compare, baseline: value, description: h.description };
    if (!now) return { ...r, status: "observed" as const, detail: `held at ${value}${since ? ` since ${since}` : ""} by the repository's own tools` };
    const reading = now.get(path);
    if (reading === undefined) return { ...r, status: "error" as const, detail: `today's reading has no ${path}` };
    return { ...r, reading, status: judgeWithSlack(compare, reading, value, h.slack) };
  });
}
