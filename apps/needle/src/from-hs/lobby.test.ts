import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPals } from "../../../pals/src/pals.ts";
import { describeLobby, enterLobby, lobby, STALE_MS } from "./lobby.ts";
import { Postbox } from "../../../../packages/postbox/src/postbox.ts";

let dir: string;
let box: Postbox;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lobby-"));
  box = new Postbox({ home: dir });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the lobby", () => {
  test("a process enters with who, what and why, and is gone when it leaves", () => {
    const e = enterLobby(box, { kind: "service", name: "needle serve", what: "needle serve", intent: "orchestrating demo", url: "http://127.0.0.1:7427/" });
    const [p] = lobby(box);
    expect(p).toMatchObject({ kind: "service", name: "needle serve", intent: "orchestrating demo", pid: process.pid, id: `service-${process.pid}` });
    e.update({ intent: "running job 4" });
    expect(lobby(box)[0]!.intent).toBe("running job 4");
    e.leave();
    expect(lobby(box)).toEqual([]);
    expect(readdirSync(join(dir, "lobby"))).toEqual([]);
  });

  test("a presence whose process died, or whose heartbeat stopped, is swept on read", () => {
    let now = new Date("2026-12-01T10:00:00Z");
    const clock = () => now;
    enterLobby(box, { kind: "agent", name: "earnest-butterfly", what: "agent:claude", intent: "NS-77", pid: 4242 }, { now: clock }).heartbeat();
    enterLobby(box, { kind: "worker", name: "hs listen", what: "hs listen", intent: "waiting", pid: 99 }, { now: clock });
    const alive = (pid: number) => pid === 99;
    expect(lobby(box, { now: clock, isAlive: alive }).map((p) => p.name)).toEqual(["hs listen"]);
    expect(existsSync(join(dir, "lobby", "agent-4242.json"))).toBe(false);
    now = new Date(now.getTime() + STALE_MS + 1);
    expect(lobby(box, { now: clock, isAlive: () => true })).toEqual([]);
  });

  test("presences on another host are judged by heartbeat alone", () => {
    const clock = () => new Date();
    enterLobby(box, { kind: "worker", name: "hs listen", what: "hs listen", intent: "on the build box", pid: 1 }, { now: clock, host: "build-box" });
    expect(lobby(box, { isAlive: () => false }).map((p) => p.host)).toEqual(["build-box"]);
  });

  test("ids are file-safe", () => {
    expect(() => enterLobby(box, { id: "../x", kind: "pal", name: "x", what: "x", intent: "x" })).toThrow("lobby id");
  });

  test("described for a person or a pal: grouped by kind, with intent, pal and url", () => {
    const at = "2026-12-01T10:00:00.000Z";
    const lines = describeLobby(
      [
        { id: "a", kind: "agent", name: "earnest-butterfly", emoji: "🦋", what: "agent:claude", intent: "NS-77: bin/bootstrap", pid: 7, host: "h", since: at, seen: at },
        { id: "s", kind: "service", name: "needle serve", emoji: "🪡", what: "needle serve", intent: "orchestrating demo", url: "http://127.0.0.1:7427/", pid: 5, host: "h", since: at, seen: at },
        { id: "p", kind: "puppet", name: "jolly-frog", emoji: "🐸", what: "pals stdio", intent: "ci voice", pal: "jolly-frog", pid: 9, host: "h", since: at, seen: at },
      ],
      new Date("2026-12-01T10:05:00Z"),
    );
    expect(lines[0]).toStartWith("🪡 needle serve [service]");
    expect(lines[0]).toContain("at http://127.0.0.1:7427/");
    expect(lines[1]).toContain("NS-77: bin/bootstrap");
    expect(lines[2]).toContain("(through pal jolly-frog)");
    expect(lines[2]).toContain("up 5m");
    expect(describeLobby([])[0]).toContain("Nobody");
  });
});

describe("pals know the machine (read-only)", () => {
  test("ask the frog who is up: it answers from the lobby and the bindings, never a token", async () => {
    const pals = createPals({ postbox: box });
    const frog = pals.adopt({ animal: "frog", voice: "jokes" });
    pals.adopt({ animal: "owl", voice: "jokes" });
    const token = pals.bind(frog.name, "ci");
    const agent = enterLobby(box, { kind: "agent", name: "earnest-butterfly", emoji: "🦋", what: "agent:claude", intent: "NS-77: bin/bootstrap" });
    enterLobby(box, { kind: "puppet", name: frog.name, emoji: "🐸", what: "pals stdio", intent: "speaking for the build", pal: frog.name, id: "puppet-test" });

    const { reply } = await pals.talk(frog.name, "who's up right now?", { name: "joe" });
    expect(reply!.body).toContain("Running here (2)");
    expect(reply!.body).toContain("NS-77: bin/bootstrap");
    expect(reply!.body).toContain("Pals living here (2)");
    expect(reply!.body).toContain("bound to ci");
    expect(reply!.body).not.toContain(token);

    agent.leave();
    const after = await pals.talk(frog.name, "how many are running?", { name: "joe" });
    expect(after.reply!.body).toContain("Running here (1)");
  });

  test("a model pal gets the machine as data, and is told it is the truth", async () => {
    let body: any;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (req) => {
        body = await req.json();
        return Response.json({ choices: [{ message: { content: "Two things are running." } }] });
      },
    });
    try {
      const pals = createPals({ postbox: box });
      const otter = pals.adopt({ animal: "otter", voice: "model", endpoint: `${server.url}v1`, model: "fake" });
      enterLobby(box, { kind: "service", name: "pals view", what: "pals view", intent: "chat with your pals", id: "svc-test" });
      await pals.talk(otter.name, "what's running?", { name: "joe" });
      const data = JSON.parse(body.messages.at(-1).content);
      expect(data.machine.join("\n")).toContain("pals view");
      expect(body.messages[0].content).toContain("never invent processes");
      expect(body.tools).toBeUndefined();
    } finally {
      server.stop(true);
    }
  });
});

test("only questions about what is running bring the machine into a pal's view", async () => {
  const { asksWho } = await import("../../../pals/src/voices.ts");
  for (const t of ["who's up right now?", "how many are running?", "what's running?", "is anyone working?", "who is around"]) expect(asksWho(t)).toBe(true);
  for (const t of ["what are you up to today?", "Hey guys", "how are you?", "what's up?"]) expect(asksWho(t)).toBe(false);
});
