// hs works on local files and git. What it asks of the network it asks in these files and no other, and only when a word says so (--refresh, refresh,
// release, update, retro), so no command a person waits for all day can wait on somebody else's server. The list may only get shorter: agents and
// what they need of a network belong to needle (docs/design/2026-12-24-five-verbs.md).

import { expect, test } from "bun:test";
import { join } from "node:path";
import { Glob } from "bun";

const SRC = import.meta.dir;
const ASKS: Record<string, string> = {
  "issues.ts": "hs register issues --refresh, hs register add --from-issue",
  "mirror.ts": "hs facts refresh github",
  "pulls.ts": "hs ci --pulls --refresh",
  "release.ts": "hs release: whether CI passed at the commit",
  "sprint-retro.ts": "hs sprint retro and cycle: how the release's run ended",
  "update.ts": "hs update",
};

/** A call of fetch (or of one handed in, with the real one as its default), a socket, or a program that is there to use the network. */
const NETWORK = /(?<![\w.])fetch\(|\?\? \(?fetch\b|new WebSocket\(|Bun\.connect\(|\bnode:(?:https?|net|tls)"|"(?:gh|curl|wget|ssh)"/;
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
const asks = async (dir: string) => {
  const found: string[] = [];
  for (const f of new Glob("**/*.ts").scanSync(dir)) if (!/\.test\.ts$/.test(f) && NETWORK.test(code(await Bun.file(join(dir, f)).text()))) found.push(f);
  return found.sort();
};

/** These two speak to each other over a socket file in a folder that only this user can open (NS-1076): nothing of it leaves the machine. */
const HERE = ["stay-answer.ts", "stay-ask.ts"];

test("hs asks the network in six files and no other", async () => {
  expect(await asks(SRC)).toEqual([...Object.keys(ASKS), ...HERE].sort());
  for (const f of HERE) expect(code(await Bun.file(join(SRC, f)).text())).not.toMatch(/\b(?:host|port)\b/);
});

test("a call in any of the usual forms is seen, and a word in a comment or git's own fetch is not", () => {
  for (const line of ["await fetch(url)", "(o.fetch ?? fetch)(url)", 'Bun.spawnSync(["gh", "run"])', 'import { request } from "node:https"', "new WebSocket(url)"]) expect([line, NETWORK.test(code(line))]).toEqual([line, true]);
  for (const line of ["// fetch(url)", '["git", "fetch", "-q"]', "opts.fetch(url)", "refetch(url)"]) expect([line, NETWORK.test(code(line))]).toEqual([line, false]);
});
