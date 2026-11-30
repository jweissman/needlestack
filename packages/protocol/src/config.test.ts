import { expect, test } from "bun:test";
import { normalizeHaystackConfig, readHaystackConfig, readNeedleConfig } from "./config.ts";

const root = new URL("../../../examples/widget-repo", import.meta.url).pathname;

test("reads repository capabilities", async () => {
  const config = await readHaystackConfig(root);
  expect(config.repository?.profile).toBe("bun-library");
  expect(config.support?.land?.command).toContain("script/land");
  expect(config.ratchet?.todos?.compare).toBe("nonincreasing");
  expect(config.register?.sources).toEqual(["docs/register.md"]);
});

test("[metric.NAME] is read as [measure.NAME]; a measure of the same name wins", () => {
  const config = normalizeHaystackConfig({ metric: { a: { command: "echo 1" }, b: { command: "old" } }, measure: { b: { command: "new" } } });
  expect(config.metric).toBeUndefined();
  expect(config.measure).toEqual({ a: { command: "echo 1" }, b: { command: "new" } });
});

test("reads Space Needle identity and runners", async () => {
  const config = await readNeedleConfig(root);
  expect(config.repository.id).toBe("example/widget-repo");
  expect(config.space_needle?.mode).toBe("local");
  expect(config.space_needle?.posture).toBe("recommend");
  expect(config.runner?.local?.kind).toBe("local");
  expect(config.pilot?.local?.kind).toBe("local-model");
  expect(config.pilot?.test?.kind).toBe("deterministic");
  expect(config.schedule?.["daily-support"]?.run).toBe("verify");
});
