// What a lookup of proofs last answered, kept by all that it was worked out from (NS-971). Judging is the dear part: each module that changed since a spec
// ran is taken apart, then and now. Until a file or a record moves, the same question has the same answer.

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "../../../packages/protocol/src/build.ts";

const FILE = "proof-answers.json";
const VERSION = 1;
/** Questions remembered: a few for each lane at work. */
const MOST = 12;

/** Which rules judged: another hs may judge otherwise. From source, the times of the files that hold them. */
const rules = (): string => (build ? `${build.version} ${build.revision}` : ["proofs.ts", "spec-shape.ts", "data-flow.ts"].map((f) => statSync(join(import.meta.dir, f)).mtimeMs).join(" "));

/** A name for a question and everything its answer hangs on. */
export function questionKey(parts: Iterable<string>): string {
  const sum = new Bun.CryptoHasher("sha256").update(rules());
  for (const p of parts) sum.update("\0").update(p);
  return sum.digest("hex").slice(0, 32);
}

const all = (dir: string): Record<string, unknown> => {
  try {
    const kept = JSON.parse(readFileSync(join(dir, FILE), "utf8")) as { version: number; answers: Record<string, unknown> };
    return kept.version === VERSION ? kept.answers : {};
  } catch {
    return {};
  }
};

export const answered = <T>(dir: string, key: string): T | undefined => {
  const kept = existsSync(join(dir, FILE)) ? all(dir) : {};
  return Object.hasOwn(kept, key) ? (kept[key] as T) : undefined;
};

/** Keeps an answer, the newest last, and drops the oldest. One that cannot be written is worked out again. */
export function keepAnswer(dir: string, key: string, answer: unknown): void {
  try {
    const { [key]: _, ...others } = all(dir);
    const answers = Object.fromEntries([...Object.entries(others).slice(1 - MOST), [key, answer]]);
    mkdirSync(dir, { recursive: true });
    const at = join(dir, `${FILE}.${process.pid}`);
    writeFileSync(at, JSON.stringify({ version: VERSION, answers }));
    renameSync(at, join(dir, FILE));
  } catch {}
}
