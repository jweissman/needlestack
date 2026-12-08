import { expect, test } from "bun:test";
import { jokes, type Wake } from "./voices.ts";

const wake = (name: string, now: Date): Wake => ({ name, emoji: "", brief: "", news: [], mail: [], now, lastWoke: null, recent: [], history: [] });

test("two pals in one chat never tell the same canned joke in the same hour, so the room never drops one as an echo", () => {
  const start = Date.UTC(2026, 11, 1);
  for (let h = 0; h < 24 * 30; h++) {
    const now = new Date(start + h * 3_600_000);
    const said = ["fond-frog", "outgoing-owl", "calm-cat", "busy-bee"].map((n) => jokes(wake(n, now))!.body.replace(/^\S+ /, ""));
    expect(new Set(said).size).toBe(said.length);
  }
});
