import { describe, expect, test } from "bun:test";
import { displayWidth, emojiFor, padTo, writtenEmoji } from "../../../packages/haystack/src/emoji.ts";
import { matches, mintName, roleOf, who } from "./agents.ts";
import { Store } from "./store.ts";

describe("named agents", () => {
  test("names are adjective-animal with a matching face, deterministic, and never reused while taken", () => {
    const a = mintName("agent:claude", new Set());
    expect(a.name).toMatch(/^[a-z]+-[a-z]+$/);
    expect(mintName("agent:claude", new Set())).toEqual(a);
    const b = mintName("agent:claude", new Set([a.name]));
    expect(b.name).not.toBe(a.name);
  });

  test("every job gets an agent; an idle agent of the same profile is reused, a busy one is not", () => {
    const s = new Store(":memory:");
    const one = s.createJob({ goal: "a", kind: "agent", origin: "t", status: "queued", agentProfile: "agent:claude" });
    const two = s.createJob({ goal: "b", kind: "agent", origin: "t", status: "queued", agentProfile: "agent:claude" });
    expect(one.agent_id).not.toBe(two.agent_id); // the first is still working
    s.updateJob(one.id, { status: "done" });
    expect(s.agent(one.agent_id)!.status).toBe("idle");
    const three = s.createJob({ goal: "c", kind: "agent", origin: "t", status: "queued", agentProfile: "agent:claude" });
    expect(three.agent_id).toBe(one.agent_id); // the name builds a record
    const other = s.createJob({ goal: "d", kind: "run", origin: "t", agentProfile: "runner:local" });
    expect(s.agent(other.agent_id)!.profile).toBe("runner:local");
    expect(s.agent(other.agent_id)!.role).toBe("worker");
    expect(s.agent(one.agent_id)!.role).toBe("agent");
    expect(s.jobsOf(one.agent_id!).map((j) => j.goal)).toEqual(["c", "a"]);
  });

  test("only model sessions are agents; runner and pilot identities are workers", () => {
    expect(roleOf("agent:claude")).toBe("agent");
    expect(["runner:local", "pilot:test", "pilot:local(qwen)"].map(roleOf)).toEqual(["worker", "worker", "worker"]);
    const s = new Store(":memory:");
    s.createJob({ goal: "a", kind: "agent", origin: "t", status: "queued", agentProfile: "agent:claude" });
    s.createJob({ goal: "b", kind: "ask", origin: "t", agentProfile: "pilot:test" });
    expect(s.agents().map((a) => [a.profile, a.role]).sort()).toEqual([["agent:claude", "agent"], ["pilot:test", "worker"]]);
  });

  test("an agent answers to its full name, either half, or its face", () => {
    const a = { name: "brisk-fox", emoji: "🦊" };
    expect(["brisk-fox", "fox", "brisk", "🦊", "bri"].every((q) => matches(a, q))).toBe(true);
    expect(matches(a, "otter")).toBe(false);
    expect(who(a)).toBe("🦊 brisk-fox");
  });
});

describe("faces for groupings", () => {
  test("keywords choose an emoji; a written one wins", () => {
    expect(emojiFor("Experience")).toBe("✨");
    expect(emojiFor("Viewport")).toBe("🖼️");
    expect(emojiFor("Security and trust")).toBe("🛡️");
    expect(emojiFor("Zebra crossings")).toBeUndefined();
    expect(writtenEmoji("🐉 Dragons")).toEqual({ title: "Dragons", emoji: "🐉" });
    expect(writtenEmoji("Dragons 🐉")).toEqual({ title: "Dragons", emoji: "🐉" });
    expect(writtenEmoji("Dragons")).toEqual({ title: "Dragons" });
  });

  test("columns line up when names carry emoji", () => {
    expect(displayWidth("🦊 fox")).toBe(6);
    expect(displayWidth("abc")).toBe(3);
    expect(padTo("🦊 x", 6)).toBe("🦊 x  ");
  });
});

test("an older store's agents get alliterative names once, keeping their animal and face", async () => {
  const { Store } = await import("./store.ts");
  const { Database } = await import("bun:sqlite");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "alliterate-"));
  try {
    const path = join(dir, "needle.db");
    new Store(path).close();
    const db = new Database(path);
    db.query("insert into agents (name, emoji, profile, status, created_at, last_seen) values ('earnest-butterfly', '🦋', 'agent:claude', 'idle', '2026-11-30', '2026-11-30')").run();
    db.close();
    const store = new Store(path);
    const row = new Database(path, { readonly: true }).query("select name, emoji from agents where profile = 'agent:claude'").get() as { name: string; emoji: string };
    expect(row.name).toMatch(/^b[a-z]+-butterfly$/);
    expect(row.emoji).toBe("🦋");
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
