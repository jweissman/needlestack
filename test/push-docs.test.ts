// NS-1064: documents are pushed first and judged twice at once; anything else is refused.
import { expect, test } from "bun:test";
import { pushDocs, refused, type Steps } from "../scripts/push-docs.ts";

function world(o: { files?: string[]; behind?: boolean; lint?: boolean; push?: boolean; green?: boolean; holds?: boolean } = {}) {
  const log: string[] = [];
  const later = async (name: string, ms: number, was: boolean) => (log.push(`${name}?`), await Bun.sleep(ms), log.push(name), was);
  const steps: Steps = {
    say: (l) => void log.push(l),
    changed: async () => o.files ?? ["docs/register.md", "ratchets/identities.json"],
    inStep: async () => !o.behind,
    lint: async () => o.lint ?? true,
    push: async () => (log.push("push"), o.push === false ? undefined : "0123456789ab"),
    green: () => later("ci", 5, o.green ?? true),
    holds: () => later("here", 1, o.holds ?? true),
  };
  return { log, steps };
}

test("it is pushed, then judged here and by CI at once, and done when both hold", async () => {
  const { log, steps } = world();
  expect(await pushDocs(steps)).toBe(true);
  expect(log).toEqual(["push", "ci?", "here?", "here", "ci"]);
  for (const [o, says] of [[{ green: false }, "CI is not green"], [{ holds: false }, "it does not hold here"], [{ green: false, holds: false }, "CI is not green, and it does not hold here"]] as const) {
    const w = world(o);
    expect(await pushDocs(w.steps)).toBe(false);
    expect(w.log.at(-1)).toBe(`stopped: 01234567 is on main, and ${says}: mend it first`);
  }
});

test("nothing is pushed that is not a document, that lint refuses, or from a main that is behind", async () => {
  expect(refused(["docs/a.md", "ratchets/printing.json", "apps/x.ts"])).toBe("not documents: ratchets/printing.json, apps/x.ts; a lane is for those");
  for (const o of [{ files: [] }, { files: ["docs/a.md", ".haystack"] }, { lint: false }, { behind: true }]) {
    const { log, steps } = world(o);
    expect(await pushDocs(steps)).toBe(false);
    expect(log).not.toContain("push");
  }
  const { log, steps } = world({ push: false });
  expect(await pushDocs(steps)).toBe(false);
  expect(log).not.toContain("ci?");
});
