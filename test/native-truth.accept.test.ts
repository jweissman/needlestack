// NS-620 acceptance (second agent): every command the front door answers natively (crates/hsr/native.json) prints
// what the TypeScript hs prints, with its exit code, or hands over, on shapes where they were seen to differ
// (2026-12-16, NS-619's agent): a minimal repository with no [atlas] source, and an [epic] or [stream] whose selector
// is invalid. Needs a built hsr at least as new as crates/ (as test/front-provider-scale.accept.test.ts).
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOME = join(import.meta.dir, "..");
const HSR = join(HOME, "target/release/hsr");
const HS = join(HOME, "bin/hs");
const MARK = "NS620_HANDED_OVER";
const NATIVE: string[][] = JSON.parse(readFileSync(join(HOME, "crates/hsr/native.json"), "utf8")).commands;

function newest(dir: string): number {
  if (!existsSync(dir)) return 0;
  return Math.max(0, ...readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? newest(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs)));
}
const built = existsSync(HSR) && statSync(HSR).mtimeMs >= newest(join(HOME, "crates"));

const env = { ...process.env, HAYSTACK_TELEMETRY: "off", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const REGISTER = "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | a defect | defect | open | P1 |\n| X-2 | a feature | feature | open | P2 |\n";

function repo(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-nativetruth-")));
  for (const [p, s] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), s);
  }
  for (const args of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "fixture"]]) Bun.spawnSync(["git", ...args], { cwd: root, env });
  return root;
}

function compare(root: string, args: string[]) {
  const stub = `${root}-fallback.sh`;
  writeFileSync(stub, `#!/bin/sh\necho ${MARK} >&2\nexec "${process.execPath}" "${HS}" "$@"\n`);
  chmodSync(stub, 0o755);
  const n = Bun.spawnSync([HSR, ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...env, HS_FALLBACK: stub } });
  const t = Bun.spawnSync([process.execPath, HS, ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env });
  return { handedOver: n.stderr.toString().includes(MARK), native: { code: n.exitCode, out: n.stdout.toString() }, ts: { code: t.exitCode, out: t.stdout.toString() } };
}

const SHAPES: Record<string, Record<string, string>> = {
  "a minimal repository with no [atlas] source": {
    ".haystack": '[register]\nsources = ["register.md"]\n',
    "register.md": REGISTER,
  },
  "an [epic] whose selector is invalid": {
    ".haystack": '[register]\nsources = ["register.md"]\n[epic.broken]\nwhere = "kind = = defect and ("\n',
    "register.md": REGISTER,
  },
  "a [stream] whose selector is invalid": {
    ".haystack": '[register]\nsources = ["register.md"]\n[stream.broken]\nwhere = "pri <=> P1 or"\n',
    "register.md": REGISTER,
  },
};

// Reproduced 2026-12-16 at f3bb211; the rest already match and must keep matching.
const DIFFERS_TODAY = new Set([
  "atlas --json|a minimal repository with no [atlas] source",
  "register|an [epic] whose selector is invalid", "register --json|an [epic] whose selector is invalid", "atlas --json|an [epic] whose selector is invalid",
  "register|a [stream] whose selector is invalid", "sprint|a [stream] whose selector is invalid",
  "register --json|a [stream] whose selector is invalid", "atlas --json|a [stream] whose selector is invalid",
]);

describe.skipIf(!built)("every native command is hs's answer or a hand-over (NS-620)", () => {
  for (const [shape, files] of Object.entries(SHAPES)) {
    for (const args of NATIVE) {
      const it = DIFFERS_TODAY.has(`${args.join(" ")}|${shape}`) ? test.failing : test;
      it(`hs ${args.join(" ")} on ${shape}`, () => {
        const r = compare(repo(files), args);
        if (r.handedOver) return;
        expect(r.native.out).toBe(r.ts.out);
        expect(r.native.code).toBe(r.ts.code);
      }, 30_000);
    }
  }
});
