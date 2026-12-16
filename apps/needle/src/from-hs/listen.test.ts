// NS-312: hs listen takes no job once its source changed since it started.

import { expect, test } from "bun:test";
import { listen } from "./listen.ts";

test("a listener whose source changed stops before claiming a job (NS-312)", async () => {
  const paths: string[] = [];
  const needle = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => (paths.push(new URL(req.url).pathname), new Response(null, { status: 204 })) });
  try {
    let reads = 0;
    const code = () => (reads++ === 0 ? "abc1234:one" : "def5678:two");
    const lines: string[] = [];
    const ctx = { root: "/nowhere", runner: "local:test", revision: "abc1234", config: {} } as never;
    const done = listen(ctx, { needle: needle.url.href, token: "t", project: "t/p", log: (l) => lines.push(l), source: code, pollMs: 10 });
    expect(await done).toBe(75);
    expect(paths).toEqual(["/api/runner/hello"]);
    expect(lines.at(-1)).toContain("hs's code changed since this listener started (abc1234:one → def5678:two)");
  } finally {
    needle.stop(true);
  }
});
