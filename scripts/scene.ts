// Records the terminal scene to mp4 (NS-485, docs/design/2026-12-11-output.md §3): the moment hs exists for. A small
// shop (examples/orchard) claims things, each claim names its test; a refactor renames one, a TODO slips in, hs
// catches both by name, and they are put right. Every command really runs; hs prints in colour (FORCE_COLOR).
//   bun scripts/scene.ts [--out FILE.mp4]      default site/scene.mp4
// Needs rsvg-convert and ffmpeg (apt: librsvg2-bin ffmpeg; brew: librsvg ffmpeg).

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "..");

/** A step: a caption (typed as a shell comment), or a command that runs, keeping at most `keep` lines of what it prints. */
export type Step = { say: string } | { run: string; keep?: number; quiet?: boolean; exit?: number };

export const SCENE: Step[] = [
  { say: "# Orchard pins its dozen-fruit discount to a named test." },
  { run: "hs verify", keep: 3 },
  { say: "# A refactor renames the test. The old pin now points at a missing name." },
  { run: "sed -i.bak 's/a dozen of one fruit/dozen fruit/' test/basket.test.ts", quiet: true },
  { say: "# An unrelated TODO also exceeds the saved budget." },
  { run: "sed -i.bak '1s/A basket/TODO: refunds. A basket/' src/core/basket.ts", quiet: true },
  { run: "hs verify", keep: 12, exit: 1 },
  { say: "# Undo the demo edits, then run the pricing proofs." },
  { run: "git restore -- . && rm test/basket.test.ts.bak src/core/basket.ts.bak", quiet: true },
  { run: "hs validate price", keep: 8 },
  { say: "# Verify can now cite a recorded run for those pins." },
  { run: "hs verify", keep: 4 },
];

const COLS = 104;
const ROWS = 28;
const PROMPT = "orchard $ ";
const W = 1280;
const H = 720;

/** Text with its colour: a run of characters and the SGR state it was printed in. */
export interface Span { text: string; fg?: string; bold?: boolean; dim?: boolean }
export type Line = Span[];

const FG: Record<string, string> = { "31": "#ff6b6b", "32": "#7bd88f", "33": "#f0c060", "34": "#7aa2f7", "35": "#c792ea", "36": "#66d9e8", "37": "#e7e5df", "90": "#8a8a85" };

/** A printed line as spans: SGR colour, bold and dim kept; other escapes dropped. */
export function spans(raw: string): Line {
  const out: Line = [];
  let state: Omit<Span, "text"> = {};
  const re = /\x1b\[([0-9;]*)m|\x1b\[[0-9;?]*[A-Za-z]/g;
  let last = 0;
  for (const m of raw.matchAll(re)) {
    if (m.index! > last) out.push({ text: raw.slice(last, m.index), ...state });
    last = m.index! + m[0].length;
    if (m[1] === undefined) continue;
    for (const code of (m[1] || "0").split(";")) {
      if (code === "0" || code === "") state = {};
      else if (code === "1") state = { ...state, bold: true };
      else if (code === "2") state = { ...state, dim: true };
      else if (code === "22") state = { ...state, bold: false, dim: false };
      else if (code === "39") state = { ...state, fg: undefined };
      else if (FG[code]) state = { ...state, fg: FG[code] };
    }
  }
  if (last < raw.length) out.push({ text: raw.slice(last), ...state });
  return out;
}

const width = (l: Line) => l.reduce((n, s) => n + [...s.text].length, 0);

/** A line cut to the terminal's width, keeping its colours. */
export function cut(l: Line, cols = COLS): Line {
  if (width(l) <= cols) return l;
  const out: Line = [];
  let left = cols - 1;
  for (const s of l) {
    const chars = [...s.text];
    if (chars.length <= left) { out.push(s); left -= chars.length; continue; }
    out.push({ ...s, text: chars.slice(0, left).join("") + "…" });
    break;
  }
  return out;
}

/** What a command printed: tabs expanded, trailing blanks dropped, at most `keep` lines. */
export function printed(out: string, keep: number): Line[] {
  const lines = out.replace(/\t/g, "  ").replace(/\r/g, "").split("\n");
  while (lines.length && !lines.at(-1)!.replace(/\x1b\[[0-9;]*m/g, "").trim()) lines.pop();
  const kept = lines.length > keep ? [...lines.slice(0, keep - 1), `\x1b[2m  … (${lines.length - keep + 1} more lines)\x1b[0m`] : lines;
  return kept.map(spans);
}

const prompt = (typed: string, cursor = false): Line => [{ text: PROMPT, fg: "#e0a066" }, { text: typed, fg: "#ffffff", bold: true }, ...(cursor ? [{ text: "▌", fg: "#e0a066" }] : [])];
const caption = (typed: string, cursor = false): Line => [{ text: typed, fg: "#8fbcbb" }, ...(cursor ? [{ text: "▌", fg: "#e0a066" }] : [])];

/** The screens, each with how long it stays. */
export function frames(steps: (Step & { output?: Line[] })[]): { lines: Line[]; seconds: number }[] {
  const out: { lines: Line[]; seconds: number }[] = [];
  const shown: Line[] = [];
  const view = (extra: Line[] = []) => [...shown, ...extra].slice(-ROWS).map((l) => cut(l));
  for (const s of steps) {
    const text = "say" in s ? s.say : s.run;
    const make = "say" in s ? caption : prompt;
    const step = "say" in s ? 3 : 2;
    for (let i = 0; i <= text.length; i += step) out.push({ lines: view([make(text.slice(0, i), true)]), seconds: "say" in s ? 0.035 : 0.06 });
    shown.push(make(text));
    if ("say" in s) { out.push({ lines: view(), seconds: 1.1 }); continue; }
    out.push({ lines: view(), seconds: 0.35 });
    shown.push(...(s.output ?? []));
    if (!s.quiet) shown.push([]);
    out.push({ lines: view(), seconds: s.quiet ? 0.4 : Math.min(5, 1.8 + (s.output?.length ?? 0) * 0.18) });
  }
  out.push({ lines: view([prompt("", true)]), seconds: 2.5 });
  return out;
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One screen as an SVG: a window, its title bar, and the lines in colour. */
export function svg(lines: Line[]): string {
  const rows = lines
    .map((l, i) => {
      const y = 82 + i * 22.5;
      const t = l.map((s) => `<tspan fill="${s.fg ?? (s.dim ? "#8a8a85" : "#d7d5cf")}"${s.bold ? ' font-weight="700"' : ""}${s.dim && s.fg ? ' fill-opacity="0.7"' : ""}>${esc(s.text)}</tspan>`).join("");
      return `<text x="40" y="${y}">${t}</text>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="100%" height="100%" fill="#0f1012"/>
<rect x="16" y="14" width="${W - 32}" height="${H - 28}" rx="12" fill="#17181a" stroke="#2c2e33"/>
<circle cx="42" cy="38" r="6" fill="#ff5f57"/><circle cx="62" cy="38" r="6" fill="#febc2e"/><circle cx="82" cy="38" r="6" fill="#28c840"/>
<text x="${W / 2}" y="43" text-anchor="middle" font-family="Menlo, DejaVu Sans Mono, monospace" font-size="13" fill="#77787c">hs · the evidence for what your repository claims</text>
<g font-family="Menlo, DejaVu Sans Mono, monospace" font-size="17" xml:space="preserve">${rows}</g></svg>`;
}

function run(stage: string, { run: cmd, exit = 0 }: Extract<Step, { run: string }>): string {
  const bin = join(ROOT, "bin");
  const p = Bun.spawnSync(["sh", "-c", cmd], {
    cwd: stage,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FORCE_COLOR: "1", NO_COLOR: "", COLUMNS: String(COLS), HAYSTACK_RUNNER: "local:scene" },
  });
  const output = p.stdout.toString() + p.stderr.toString();
  if (p.exitCode !== exit) throw new Error(`scene command ${cmd} exited ${p.exitCode}, expected ${exit}\n${output}`);
  return output;
}

export async function record(outFile: string): Promise<void> {
  if (!Bun.which("rsvg-convert") || !Bun.which("ffmpeg")) throw new Error("the scene needs rsvg-convert and ffmpeg (apt: librsvg2-bin ffmpeg; brew: librsvg ffmpeg)");
  const work = mkdtempSync(join(tmpdir(), "hs-scene-"));
  const stage = join(work, "orchard");
  try {
    cpSync(join(ROOT, "examples/orchard"), stage, { recursive: true });
    const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=scene@hs", "-c", "user.name=scene", ...a], { cwd: stage });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-qm", "orchard");
    const steps = SCENE.map((s) => ("say" in s ? s : { ...s, output: printed(run(stage, s), s.keep ?? 12) }));
    const shots = frames(steps);
    const dir = join(work, "frames");
    mkdirSync(dir);
    const list: string[] = [];
    for (const [i, f] of shots.entries()) {
      const vector = join(dir, `${i}.svg`);
      writeFileSync(vector, svg(f.lines));
      const png = join(dir, `${i}.png`);
      const p = Bun.spawnSync(["rsvg-convert", "-o", png, vector]);
      if (p.exitCode !== 0) throw new Error(`rsvg-convert failed on frame ${i}: ${p.stderr.toString()}`);
      list.push(`file '${png}'`, `duration ${f.seconds}`);
    }
    list.push(`file '${join(dir, `${shots.length - 1}.png`)}'`);
    writeFileSync(join(dir, "list.txt"), list.join("\n") + "\n");
    mkdirSync(dirname(outFile), { recursive: true });
    const v = Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", join(dir, "list.txt"),
      "-vf", "fps=24,format=yuv420p", "-c:v", "libx264", "-crf", "20", "-movflags", "+faststart", outFile]);
    if (v.exitCode !== 0) throw new Error(`ffmpeg failed joining the scene: ${v.stderr.toString()}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const i = process.argv.indexOf("--out");
  const out = i > 0 ? process.argv[i + 1]! : join(ROOT, "site", "scene.mp4");
  await record(out);
  console.log(`scene: ${out}`);
}
