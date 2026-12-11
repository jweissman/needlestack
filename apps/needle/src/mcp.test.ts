// needle mcp: the note tool (NS-165) is behind its own grant and writes raw intake like `haystack note -m`.

import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NeedleConfig } from "../../../packages/protocol/src/index.ts";
import { mcpSession, type Grant } from "./mcp.ts";
import { Store } from "./store.ts";

const call = (id: number, name: string, args: Record<string, unknown>) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

test("note needs the note grant and writes to the notes file", async () => {
  const root = await mkdtemp(join(tmpdir(), "needle-mcp-"));
  try {
    await Bun.write(join(root, ".haystack"), `[register]\nsources = ["docs/register.md"]\n`);
    const c = { root, config: {} as NeedleConfig, store: new Store(":memory:") };
    const session = (grants: Grant[]) => mcpSession(c, { grants, author: "agent-1", version: "test" });
    const list = async (grants: Grant[]) => ((await session(grants).handle({ id: 1, method: "tools/list" })) as any).result.tools.map((t: any) => t.name);
    expect(await list(["read", "message", "register"])).not.toContain("note");
    expect(await list(["note"])).toEqual(["note"]);
    const out: any = await session(["note"]).handle(call(2, "note", { text: "needle is slow" }));
    const r = JSON.parse(out.result.content[0].text);
    expect(r.path).toBe("docs/notes.md");
    expect(await Bun.file(join(root, "docs/notes.md")).text()).toContain("agent-1: needle is slow");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
