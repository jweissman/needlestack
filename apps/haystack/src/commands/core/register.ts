import { READS_SCHEMA } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function registerRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  if (call.action === "merge") {
    // The git merge driver (NS-95): plumbing, no repository needed, and it writes its answer to OURS.
    const [, , base, ours, theirs] = o.words;
    if (!base || !ours || !theirs) throw new Error("hs register merge BASE OURS THEIRS (git passes %O %A %B)");
    const m = await import("../../register-merge.ts");
    return ["json", "ratchet", "bar"].some((f) => o.flags.has(f) || o.values.has(f)) ? m.jsonMerge(base, ours, theirs, o.values.get("ratchet")?.[0], o.values.get("bar")?.[0]) : m.registerMerge(base, ours, theirs);
  }
  const ctx = await call.context();
  return (await import("./_register.ts")).register(ctx, o);
}

export const command: Command = {
  name: "register",
  group: "core",
  family: "register",
  order: 30,
  ids: { "": "items.id", similar: "id", add: "id" },
  mode: "plan",
  summary: "the register: list, show one, add or set (dry run unless --apply)",
  undo: { add: "none: items are closed with a reason, never deleted (hs register set ID --state done)" },
  flags: ["source", "ratchet", "found"],
  booleans: ["why"],
  usage: ["register [--state S] [--kind K] [--pri P] [--capability C] [--where S] [--grep PATTERN] [--fields F] [--json]", "register --by F[,F]                  count the selected items by field (state, pri, kind, capability, facet, tag, owner, ...)", "register show ID [ID ...] [--why] [--json]   the row as written, the item as read, and where it lands in each view (--why: all of it)", "register history ID [--json]         where an item came from, what changed it, what closed it, who cites it", "register similar TEXT [--json]       the five items most like TEXT (add warns when a new item reads like an open one)", "register add [--id ID] --what TEXT [--kind K] [--found HOW] [--pri P] [--capability C] [--section S]", "             (no --id: the next free ID)  [--initiative I] [--needs \"A B\"] [--owner agent|human] [--apply]", "             [--from-issue N]          its words and kind from a GitHub issue, and the link kept (issue #N); --what and --kind win", "register issues [--refresh] [--json]   the open GitHub issues no item answers, then those items came from (--refresh asks GitHub, and keeps what it said)", "register set ID [ID ...] [--where SELECTOR] [--state S] [--duplicate-of ID] [--pri P] [--capability C] [--owner O] [--what TEXT | --append TEXT] [--reason WHY] [--shown WORDS --left none|IDS] [--apply]   (--reason says why, with any change; several ids, or a selector: one patch)", "register kanban|punchlist|streams|epics|tidy|burnzone|paths   views of the register: each the command it was, with its flags", "register merge [--json] [--ratchet lower|higher [--bar FILE|REV:PATH]] BASE OURS THEIRS   git merge driver: merge a register by row id (--json: a JSON file by key or id; --ratchet: stricter number wins, a weakened one is refused, unless it is no weaker than the trunk's, --bar) into OURS; exit 1 on a conflict (docs/haystack/register.md)"],
  plumbing: { schema: READS_SCHEMA, json: "object", exits: { 0: "it was read, planned or written", 1: "no such item, or a merge conflict", 2: "not a use of the command, or hs failed (a message on stderr)" } },
  reads: ["items", "item"],
  acts: ["write files", "ask GitHub"],
  examples: ["register --state open --pri P1", "register show NS-326", "register --by capability"],
  see: ["atlas", "lint", "sprint", "note"],
  run: registerRun,
};
