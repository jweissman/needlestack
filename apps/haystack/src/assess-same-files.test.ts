// A provider that ran beside an edit it does not read said so of this commit too: it is due again only when what it reads has changed.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-same-files-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const write = (path: string, text: string) => (mkdirSync(join(root, path, ".."), { recursive: true }), writeFileSync(join(root, path), text));
const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
const hs = (...args: string[]) => Bun.spawnSync(["bun", join(import.meta.dir, "../../../bin/hs"), "--root", root, ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_CI_BASE: "" } });

test("a proof made beside an edit nobody proves by is still this commit's when the edit is undone, and is not when a file it reads is changed", () => {
  write("docs/atlas.md", "# Atlas\n\n## I. Light\n\n- `lamp` Lamp\n");
  write("docs/register.md", "| ID | Pri | What | State |\n| --- | --- | --- | --- |\n| A-1 | P2 | the lamp flickers | open |\n");
  write(".haystack", '[register]\nsources = ["docs/register.md"]\n\n[atlas]\nsource = "docs/atlas.md"\n\n[provider.native]\ncommand = "sh prove.sh"\ninputs = ["src/**", "prove.sh"]\n');
  write("prove.sh", `printf '{"schema":1,"revision":"%s","pins":[{"id":"lamp-lights","capability":"lamp","claim":"the lamp lights","holds":true,"proofs":[{"file":"src/lamp.test.ts","test":"lights"}]}]}' "$(git rev-parse HEAD)"\n`);
  write("src/lamp.ts", "export const lamp = 1;\n");
  write("src/lamp.test.ts", 'import { lamp } from "./lamp.ts";\n');
  write("notes.txt", "a\n");
  git("init", "-q", "-b", "main");
  git("add", "-A"), git("commit", "-qm", "one");
  write("src/lamp.ts", "export const lamp = 2;\n");
  git("commit", "-qam", "two");
  const about = () => {
    const r = hs("assess", "--base", "HEAD~1", "--json");
    const a = JSON.parse(r.stdout.toString()).affected.find((x: { claim: string }) => x.claim === "the lamp lights");
    return [a?.state, a?.says];
  };
  write("notes.txt", "b\n");
  hs("verify", "--foreground");
  expect(about()[0]).toBe("proved");
  git("checkout", "-q", "notes.txt");
  expect(about()).toEqual(["proved", "proved by native at this revision"]);
  write("src/lamp.ts", "export const lamp = 3;\n");
  expect(about()[0]).toBe("not run");
}, 60_000);
