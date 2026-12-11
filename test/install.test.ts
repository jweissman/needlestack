// install.sh (NS-346, NS-347): it installs the native front door and the TypeScript hs beside it, checked against
// SHA256SUMS. Run against a release kept in a directory (file://), so the test never uses the network.
import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "../install.sh");
const os = process.platform === "darwin" ? "darwin" : "linux";
const arch = process.arch === "arm64" ? "arm64" : "x64";
const platform = `${os}-${arch}`;
const sha = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

/** A release directory: a TypeScript hs that prints a version, and optionally a native one. */
function release(native: boolean, tamper = false): string {
  const releases = mkdtempSync(join(tmpdir(), "hs-release-"));
  const dir = join(releases, "v9.9.9");
  Bun.spawnSync(["mkdir", "-p", dir]);
  const files: Record<string, string> = { [`hs-${platform}`]: "#!/bin/sh\necho 'hs 9.9.9 (abc1234)'\n" };
  if (native) files[`hsr-${platform}`] = '#!/bin/sh\nexec "$(dirname "$0")/hs-ts" "$@"\n';
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, "SHA256SUMS"), Object.entries(files).map(([n, t]) => `${sha(t)}  ${n}\n`).join(""));
  if (tamper) writeFileSync(join(dir, `hs-${platform}`), "#!/bin/sh\necho evil\n");
  return releases;
}

const install = (releases: string) => {
  const dir = mkdtempSync(join(tmpdir(), "hs-bin-"));
  const r = Bun.spawnSync(["sh", SCRIPT], { env: { ...process.env, HS_VERSION: "v9.9.9", HS_DIR: dir, HS_RELEASES: `file://${releases}` }, stdout: "pipe", stderr: "pipe" });
  return { dir, code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

test("install.sh puts the native front door first and the TypeScript hs beside it, both checked (NS-347)", () => {
  const { dir, code, out } = install(release(true));
  expect(code).toBe(0);
  expect(out).toContain("installed hs 9.9.9 (abc1234)");
  expect(out).toContain("native");
  expect(readFileSync(join(dir, "hs"), "utf8")).toContain("hs-ts");
  expect(existsSync(join(dir, "hs-ts"))).toBe(true);
});

test("a release with no native hs installs the TypeScript hs as hs; a file that misses its checksum installs nothing (NS-347)", () => {
  const plain = install(release(false));
  expect(plain.code).toBe(0);
  expect(existsSync(join(plain.dir, "hs-ts"))).toBe(false);
  expect(plain.out).not.toContain("native");

  const bad = install(release(true, true));
  expect(bad.code).toBe(1);
  expect(bad.out).toContain("does not match SHA256SUMS");
  expect(existsSync(join(bad.dir, "hs"))).toBe(false);
});

test("install.sh installs the version package.json carries by default (NS-347)", () => {
  const { version } = require("../package.json") as { version: string };
  expect(readFileSync(SCRIPT, "utf8")).toContain(`HS_VERSION:-v${version}}`);
});

test("every release carries install.sh, so releases/latest/download/install.sh installs the newest release in one line", () => {
  const workflow = readFileSync(join(import.meta.dir, "../.github/workflows/release.yml"), "utf8");
  expect(workflow).toMatch(/gh release upload "\$TAG" dist\/\* install\.sh --clobber/);
  expect(readFileSync(join(import.meta.dir, "../README.md"), "utf8")).toContain("releases/latest/download/install.sh | sh");
});
