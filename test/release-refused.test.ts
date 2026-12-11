// release.yml says a refused hand-pushed tag where it was announced (NS-365). Tier 0: no network.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { body, command, title } from "../scripts/release-refused.ts";

const REPO = new URL("..", import.meta.url).pathname;

test("the refusal names the tag, why, and the command that releases instead", () => {
  expect(title("v0.3.2")).toBe("release refused: v0.3.2");
  const b = body("v0.3.2", "0.3.1");
  expect(b).toContain("`v0.3.2`");
  expect(b).toContain("package.json says 0.3.1");
  expect(b).toContain("gh workflow run release.yml -f version=0.3.2");
  expect(b).not.toContain("X.Y.Z");
});

test("a tag that does not parse still gets the command, with the placeholder", () => {
  expect(command("vjunk")).toBe("gh workflow run release.yml -f version=X.Y.Z");
  expect(body("vjunk", "0.3.1")).toContain("version=X.Y.Z");
});

test("release.yml's refusal step runs only on the preflight's failure, takes the tag through env, and asks for issues: write", () => {
  const wf = Bun.YAML.parse(readFileSync(join(REPO, ".github/workflows/release.yml"), "utf8")) as {
    jobs: { prepare: { permissions: Record<string, string>; steps: { id?: string; if?: string; env?: Record<string, string>; run?: string }[] } };
  };
  const { permissions, steps } = wf.jobs.prepare;
  expect(permissions).toEqual({ contents: "write", actions: "read", issues: "write" });
  const step = steps.find((s) => s.run?.includes("release-refused.ts"))!;
  expect(step.if).toContain("failure()");
  expect(step.if).toContain("steps.preflight.outcome == 'failure'");
  expect(steps.findIndex((s) => s === step)).toBeGreaterThan(steps.findIndex((s) => s.id === "preflight"));
  expect(step.env!.TAG).toBe("${{ github.ref_name }}");
  expect(step.run).not.toContain("${{");
});
