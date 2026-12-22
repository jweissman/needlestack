// NS-679. The releases are a server on this machine and its binaries are scripts; e2e/binary.e2e.test.ts updates a compiled hs.
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { home, newest, platform, swap, update, type Running } from "./update.ts";

const sha = (t: string) => new Bun.CryptoHasher("sha256").update(t).digest("hex");
const script = (version: string) => `#!/bin/sh\necho 'hs ${version} (abc1234)'\n`;
let files: Record<string, string> = {};
const server = Bun.serve({
  port: 0,
  fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/releases/latest") return new Response(null, { status: 302, headers: { location: `${new URL(req.url).origin}/releases/tag/v9.9.9` } });
    const body = files[path.replace("/releases/download/", "")];
    return body === undefined ? new Response("no", { status: 404 }) : new Response(body);
  },
});
const was = process.env.HS_RELEASES;
let dir = "";
beforeEach(() => {
  process.env.HS_RELEASES = `http://localhost:${server.port}/releases/download`;
  dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-update-")));
  for (const f of ["hs", "hs-ts"]) writeFileSync(join(dir, f), `old ${f}`);
  const [ts, native] = [script("9.9.9"), "#!/bin/sh\nexec \"$(dirname \"$0\")/hs-ts\" \"$@\"\n"];
  files = { [`v9.9.9/hs-${platform()}`]: ts, [`v9.9.9/hsr-${platform()}`]: native, "v9.9.9/SHA256SUMS": `${sha(ts)}  hs-${platform()}\n${sha(native)}  hsr-${platform()}\n` };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
afterAll(() => {
  server.stop(true);
  if (was === undefined) delete process.env.HS_RELEASES;
  else process.env.HS_RELEASES = was;
});
const none = { waitMs: 0, running: () => [] as Running[] };
const untouched = () => {
  expect(readdirSync(dir).sort()).toEqual(["hs", "hs-ts"]);
  for (const f of ["hs", "hs-ts"]) expect(readFileSync(join(dir, f), "utf8")).toBe(`old ${f}`);
};

test("hs update replaces hs and hs-ts with the newest release, and leaves nothing else behind (NS-679)", async () => {
  mkdirSync(join(dir, ".hs-update-999999999")); // an update that was cut off
  expect(await newest()).toBe("v9.9.9");
  expect(await update(dir, "0.3.12", "v9.9.9", none)).toEqual({ from: "0.3.12", to: "9.9.9", dir, ended: [] });
  expect(readdirSync(dir).sort()).toEqual(["hs", "hs-ts"]);
  expect(Bun.spawnSync([join(dir, "hs"), "--version"]).stdout.toString()).toBe("hs 9.9.9 (abc1234)\n");
});

test("a download that is not what the release says, or does not run as it, changes nothing", async () => {
  const good = { ...files };
  files[`v9.9.9/hsr-${platform()}`] = "tampered";
  await expect(update(dir, "0.3.12", "v9.9.9", none)).rejects.toThrow(`hsr-${platform()} does not match SHA256SUMS`);
  untouched();
  delete files[`v9.9.9/hs-${platform()}`];
  await expect(update(dir, "0.3.12", "v9.9.9", none)).rejects.toThrow("could not download");
  untouched();
  const other = script("9.9.8");
  files = { ...good, [`v9.9.9/hs-${platform()}`]: other, "v9.9.9/SHA256SUMS": good["v9.9.9/SHA256SUMS"]!.replace(/^\w+/, sha(other)) };
  await expect(update(dir, "0.3.12", "v9.9.9", none)).rejects.toThrow("does not run as v9.9.9 here: hs 9.9.8");
  untouched();
  await expect(update(dir, "0.3.12", "v1.0.0", none)).rejects.toThrow("there is no release v1.0.0");
  untouched();
});

test("work under way is waited for, then named, and nothing changes; servers are ended", async () => {
  const child = Bun.spawn(["sleep", "30"]);
  const at = (serves: boolean, words: string): Running => ({ pid: child.pid, words, serves });
  await expect(update(dir, "0.3.12", "v9.9.9", { waitMs: 50, running: () => [at(false, "land a")] })).rejects.toThrow(`still running: hs land a (pid ${child.pid}). Nothing was changed`);
  expect(child.exitCode).toBeNull();
  untouched();
  let looks = 0; // it ends while it is waited for
  expect((await update(dir, "0.3.12", "v9.9.9", { waitMs: 5000, running: () => (looks++ ? [] : [at(false, "land a")]) })).ended).toEqual([]);
  expect((await update(dir, "0.3.12", "v9.9.9", { waitMs: 0, running: () => [at(true, "mcp")] })).ended).toEqual([at(true, "mcp")]);
  await child.exited;
  expect(child.signalCode).toBe("SIGTERM");
});

test("when one of the two files will not go, the one that did is put back", () => {
  const stage = join(dir, ".hs-update-1");
  mkdirSync(stage);
  writeFileSync(join(stage, "hs-ts"), "new"); // and no hs
  expect(() => swap(stage, dir, ["hs-ts", "hs"])).toThrow("so it is as it was");
  rmSync(stage, { recursive: true });
  untouched();
});

test("an hs installed another way is told how to update instead", () => {
  const exec = join(dir, "hs-ts");
  chmodSync(exec, 0o755);
  expect(home(exec, true, "")).toEqual({ how: "binary", dir });
  writeFileSync(join(dir, "haystack"), "");
  const says = (h: ReturnType<typeof home>) => (h.how === "binary" ? "" : h.say("v9.9.9"));
  expect(says(home(join(dir, "haystack"), true, ""))).toContain(`HS_DIR=${dir}`);
  expect(says(home("/bin/bun", false, "/x/node_modules/needlestack"))).toContain("bun install --global github:jweissman/needlestack#v9.9.9");
  expect(says(home("/bin/bun", false, "/x/needlestack"))).toBe("it runs from a checkout: git -C /x/needlestack pull");
  expect(existsSync(exec)).toBe(true);
});
