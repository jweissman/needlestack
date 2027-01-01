import { expect, test } from "bun:test";
import { closeSprint, type Steps } from "./close-sprint.ts";

/** What was done, in order, where the named steps fail. */
async function closed(...fails: string[]): Promise<{ ok: boolean; did: string[]; said: string[] }> {
  const [did, said] = [[] as string[], [] as string[]];
  const step = (name: string) => async () => (did.push(name), await Bun.sleep(name === "holds" ? 5 : 1), did.push(`${name}.`), !fails.includes(name));
  const s = Object.fromEntries(["documents", "release", "tagged", "published", "cold", "holds", "cycle"].map((n) => [n, step(n)])) as unknown as Steps;
  const ok = await closeSprint({ ...s, say: (l) => void said.push(l) });
  return { ok, did, said };
}

test("the suite runs while the release is built and tried, and the cycle comes after both (NS-1136)", async () => {
  const { ok, did } = await closed();
  expect(ok).toBe(true);
  expect(did.indexOf("holds")).toBeLessThan(did.indexOf("published."));
  expect(did.indexOf("holds")).toBeGreaterThan(did.indexOf("tagged."));
  expect(did.slice(-2)).toEqual(["cycle", "cycle."]);
  expect(Math.max(did.indexOf("holds."), did.indexOf("cold."))).toBeLessThan(did.indexOf("cycle"));
});

test("a sprint is not closed when any step before it fails, and the step is named", async () => {
  for (const [step, why] of Object.entries({ documents: "the retro", release: "did not start", tagged: "no tag", published: "not published", cold: "cold trial", holds: "hs verify" })) {
    const { ok, did, said } = await closed(step);
    expect([step, ok, did.includes("cycle"), said.join()]).toEqual([step, false, false, expect.stringContaining(why)]);
  }
});
