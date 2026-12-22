import { expect, test } from "bun:test";

test("a child a test starts gets the preload's environment, whether or not the test passes one: tier-0 reaches no model and no GitHub", async () => {
  const say = ["sh", "-c", 'printf "%s" "[${HAYSTACK_EMBED_ENDPOINT-unset}] [${HAYSTACK_OFFLINE-unset}] $TMPDIR"'];
  const want = `[] [1] ${process.env.TMPDIR}`;
  expect(Bun.spawnSync(say).stdout.toString()).toBe(want);
  expect(Bun.spawnSync(say, { cwd: "/" }).stdout.toString()).toBe(want);
  expect(Bun.spawnSync({ cmd: say }).stdout.toString()).toBe(want);
  expect(await new Response(Bun.spawn(say, { stdout: "pipe" }).stdout).text()).toBe(want);
  expect(Bun.spawnSync(say, { env: { ...process.env, HAYSTACK_OFFLINE: "0" } }).stdout.toString()).toContain("[] [0]"); // a test's own still wins
});
