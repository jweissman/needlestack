import { expect, test } from "bun:test";
import { join } from "node:path";

const script = join(import.meta.dir, "test-frozen.ts");

test("test:frozen fails, naming the paths, when it selects no test files", async () => {
  const proc = Bun.spawn(["bun", script, "./no/such/dir", "./no-such.test.ts"], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  expect(code).not.toBe(0);
  expect(err).toContain("test:frozen selected no test files: ./no/such/dir ./no-such.test.ts");
});
