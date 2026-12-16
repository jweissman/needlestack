import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Postbox } from "../../../../packages/postbox/src/postbox.ts";
import { readNominations } from "../../../haystack/src/nominations.ts";
import { intake, parseProposals } from "./intake.ts";
import { plan } from "../../../haystack/src/plan.ts";
import { readRegister } from "../../../haystack/src/register.ts";

let root: string;
let home: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-intake-"));
  home = mkdtempSync(join(tmpdir(), "hs-intake-box-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

test("the pals' closed vocabulary: READY, NOTE, LOOKALIKE (SUGGEST is a note); everything else stays words", () => {
  expect(
    parseProposals("I'd start with the rejection one.\n**READY: NS‑203 — the reason is missing, nothing blocks it**\nNOTE: steering feels jumpy\nLOOKALIKE: NS-17 NS-190 – both are about grooming\nSUGGEST: look at lanes\nREADY: soon, maybe\nrm -rf /"),
  ).toEqual([
    { kind: "ready", id: "NS-203", why: "the reason is missing, nothing blocks it" },
    { kind: "note", text: "steering feels jumpy" },
    { kind: "lookalike", a: "NS-17", b: "NS-190", why: "both are about grooming" },
    { kind: "note", text: "look at lanes" },
  ]);
});

test("hs intake takes nominations and notes within bounds, refuses the rest with reasons, tells each pal, and reads each post once", async () => {
  await Bun.write(join(root, "docs/register.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| K-1 | open thing | defect | open | P2 |\n| K-2 | done thing | defect | closed | P2 |\n| K-3 | parked | defect | held | P1 |\n| K-4 | other thing | defect | open | P2 |\n");
  const config = { register: { sources: ["docs/register.md"] } };
  const box = new Postbox({ home });
  const mouse = { name: "merry-mouse", emoji: "🐭", kind: "pal" as const };
  box.post({ from: mouse, board: "outbox", to: "haystack", body: "READY: K-1 — small and clear\nREADY: K-2 — x\nREADY: K-3 — y\nREADY: K-9 — z" });
  box.post({ from: mouse, board: "outbox", to: "haystack", body: "NOTE: the backlog has two kinds of grooming item" });
  box.post({ from: { name: "joe", kind: "person" }, board: "outbox", to: "haystack", body: "READY: K-4 — a person is not a pal" });

  const dry = await intake(root, config, { box });
  expect(dry.applied.map((a) => a.effect)).toEqual(["nominated K-1: lifted in the plan for a week", "a note for triage: the backlog has two kinds of grooming item"]);
  expect(dry.refused.map((r) => r.why)).toEqual(["K-2 is closed", "K-3 is held on purpose", "no item K-9 in the register"]);
  expect(readNominations(root).size).toBe(0); // a dry run changes nothing

  await intake(root, config, { box, apply: true });
  expect([...readNominations(root)].map(([id, ns]) => [id, ns.map((n) => n.by)])).toEqual([["K-1", ["merry-mouse"]]]);
  expect(await Bun.file(join(root, "docs/notes.md")).text()).toContain("merry-mouse (pal): the backlog has two kinds of grooming item");
  expect(box.posts({ board: "letters", to: "merry-mouse" })[0]!.body).toContain("✗ READY K-2: K-2 is closed");
  expect((await intake(root, config, { box, apply: true })).read).toBe(0); // each post once

  // A nomination lifts the item among its peers (one pal is a nudge, not a priority level) and says who and why;
  // it never changes the item's state.
  const { items } = await readRegister(root, config.register);
  const p = plan(items, undefined, readNominations(root));
  expect(p.next[0]!.item.id).toBe("K-1");
  expect(p.next[0]!.reasons).toContain("nominated by 🐭 merry-mouse: small and clear");
  expect(items.find((i) => i.id === "K-1")!.state).toBe("open");
  // A repository can take nothing from the pals.
  box.post({ from: mouse, board: "outbox", to: "haystack", body: "READY: K-4 — now" });
  expect((await intake(root, { ...config, pals: { intake: [] } }, { box })).refused[0]!.why).toBe("[pals] intake does not accept ready");
});
