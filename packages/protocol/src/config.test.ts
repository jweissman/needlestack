import { expect, test } from "bun:test";
import { normalizeHaystackConfig, readHaystackConfig } from "./config.ts";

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
