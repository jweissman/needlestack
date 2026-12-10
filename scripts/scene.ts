// Records a short terminal scene to mp4 (NS-481): hs meeting a repository that has never heard of it
// (examples/kestrel), as a person would type it. The commands really run; their output is what hs printed.
//   bun scripts/scene.ts [--out FILE.mp4]      default site/scene.mp4
// Needs rsvg-convert and ffmpeg: each screen is an SVG, rasterized by rsvg-convert, and ffmpeg joins the screens with
// their durations. It runs the same on a laptop and in CI (apt: librsvg2-bin ffmpeg), with no terminal recorder.

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "..");

/** The scene: what is typed, and how many lines of what it prints to keep on screen. */
export const SCENE: { type: string; keep: number; note?: string }[] = [
  { type: "hs stats", keep: 14 },
  { type: "hs init", keep: 16 },
  { type: "hs init --apply", keep: 8 },
  { type: "hs verify", keep: 10 },
];

const COLS = 100;
const ROWS = 30;
const PROMPT = "kestrel $ ";

/** A screen's lines: the last ROWS lines of everything so far, each cut to the terminal's width. */
export const screen = (lines: string[]) => lines.slice(-ROWS).map((l) => (l.length > COLS ? `${l.slice(0, COLS - 1)}…` : l));

/** What a command printed, plain: colours and cursor codes stripped, tabs expanded, at most `keep` lines. */
export function plain(out: string, keep: number): string[] {
  const lines = out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\t/g, "  ").replace(/\r/g, "").split("\n");
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  return lines.length > keep ? [...lines.slice(0, keep - 1), `  … (${lines.length - keep + 1} more lines)`] : lines;
}

/** The screens of the scene, each with how long it stays: typing a few characters at a time, then the output. */
export function frames(runs: { type: string; output: string[] }[]): { lines: string[]; seconds: number }[] {
  const out: { lines: string[]; seconds: number }[] = [];
  const shown: string[] = [];
  for (const r of runs) {
    for (let i = 0; i <= r.type.length; i += 2) out.push({ lines: screen([...shown, PROMPT + r.type.slice(0, i) + "▌"]), seconds: 0.07 });
    out.push({ lines: screen([...shown, PROMPT + r.type]), seconds: 0.5 });
    shown.push(PROMPT + r.type, ...r.output, "");
    out.push({ lines: screen(shown), seconds: Math.min(4.5, 1.6 + r.output.length * 0.12) });
  }
  out.push({ lines: screen([...shown, PROMPT + "▌"]), seconds: 2 });
  return out;
}

const W = 1280;
const H = 760;
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One screen as an SVG: a dark terminal, monospace lines; the prompt's command is brighter. */
export function svg(lines: string[]): string {
  const text = lines
    .map((l, i) => {
      const y = 40 + i * 23.5;
      if (l.startsWith(PROMPT)) return `<text x="28" y="${y}"><tspan fill="#e0a066">${esc(PROMPT)}</tspan><tspan fill="#ffffff">${esc(l.slice(PROMPT.length))}</tspan></text>`;
      return `<text x="28" y="${y}" fill="#d7d5cf">${esc(l)}</text>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#17181a"/><g font-family="Menlo, DejaVu Sans Mono, monospace" font-size="18" xml:space="preserve">${text}</g></svg>`;
}

function run(stage: string, cmd: string): string {
  const [name, ...args] = cmd.split(" ");
  const p = Bun.spawnSync([join(ROOT, "bin", name!), ...args], {
    cwd: stage,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, NO_COLOR: "1", COLUMNS: String(COLS), FORCE_COLOR: "0", HAYSTACK_RUNNER: "local:scene" },
  });
  return p.stdout.toString() + p.stderr.toString();
}

export async function record(outFile: string): Promise<void> {
  if (!Bun.which("rsvg-convert") || !Bun.which("ffmpeg")) throw new Error("the scene needs rsvg-convert and ffmpeg (apt: librsvg2-bin ffmpeg; brew: librsvg ffmpeg)");
  const work = mkdtempSync(join(tmpdir(), "hs-scene-"));
  const stage = join(work, "kestrel");
  try {
    cpSync(join(ROOT, "examples/kestrel"), stage, { recursive: true });
    const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=scene@hs", "-c", "user.name=scene", ...a], { cwd: stage });
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-qm", "kestrel");
    const runs = SCENE.map((s) => ({ type: s.type, output: plain(run(stage, s.type), s.keep) }));
    const shots = frames(runs);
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
      "-vf", "fps=24,format=yuv420p", "-c:v", "libx264", "-movflags", "+faststart", outFile]);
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
