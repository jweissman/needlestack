// NS-581 acceptance (second agent): `hs shadow report --gate-readiness` reports readiness by responsibility, not one
// verdict. Kyrie at v0.3.3 needed: reads trial-ready, passive provider shadow trial-ready, active provider gate blocked
// (parity 9/12, window incomplete), landing view suitable, active landing blocked by named gaps.
//
// Tests marked test.failing pass while the feature is missing; the implementer flips each to `test`.
//
// THE CONTRACT (where the issue left it open, chosen here). The existing fields (blockers, disposition, cases,
// completeness, ...) and the existing exit code (1 while any gate blocker remains) are unchanged. New:
//   --json adds   responsibilities: [ { id, name, status, reasons } ]   exactly six, in this order:
//     id                          name (as the text output prints it)
//     "read-side-queries"         "read-side queries"
//     "provider-integrity"        "provider and census integrity"
//     "quasi-static-gate"         "required quasi-static gate"
//     "support-task-execution"    "support-task execution"
//     "landing-queue-observation" "landing-queue observation"
//     "active-landing"            "active landing orchestration"
//   status is "ready" | "trial-ready" | "blocked"; reasons is a non-empty array of plain sentences for every
//   status (a ready one says what holds). Text output prints one line per responsibility: its name, its status word,
//   and its first reason, then the reasons that follow indented; the existing text report stays below or above it.
//   Rules pinned here:
//     - quasi-static-gate is "blocked" while parity is incomplete (reason names "9/12" and the cases not run) or the
//       observation window is incomplete (reason says "N of 5 revisions observed"); it is "ready" only when
//       the existing `blockers` list is empty. It is never "ready" while any blocker remains.
//     - read-side-queries and provider-integrity do not depend on parity or the window: with a provider that holds,
//       they are "trial-ready" or "ready", not "blocked".
//     - active-landing is never "ready" for a repository with no [landing.external] and no landing queue; it is
//       "blocked" there, and a reason names what is missing.
import { describe, expect, test } from "bun:test";
import { COMMAND_MUTATIONS, copyOf, hs, json, kyrie, sh } from "../../../test/kyrie-fixture.ts";

const IDS = ["read-side-queries", "provider-integrity", "quasi-static-gate", "support-task-execution", "landing-queue-observation", "active-landing"];
const NAMES = ["read-side queries", "provider and census integrity", "required quasi-static gate", "support-task execution", "landing-queue observation", "active landing orchestration"];
const STATUSES = ["ready", "trial-ready", "blocked"];
const by = (report: any, id: string) => report.responsibilities.find((r: any) => r.id === id);
const readiness = (root: string, ...more: string[]) => hs(root, "shadow", "report", "--gate-readiness", "--json", ...more);

/** One observation at HEAD and one parity run: Kyrie's position at v0.3.3 (9 of 12, one revision of five). */
const observed = (config = "", commits = 0) => copyOf(`observed ${commits} ${config}`, () => {
  const root = kyrie(config);
  for (let i = 0; i < commits; i++) {
    hs(root, "shadow", "--adoption");
    sh(root, "commit", "--allow-empty", "-qm", `rev ${i}`);
  }
  expect(hs(root, "shadow", "--adoption").code).toBe(0);
  hs(root, "adopt", "parity", "--json");
  return root;
});

describe("NS-581 acceptance: the fixture and today's readiness (these pass today)", () => {
  const root = observed();

  test("today's readiness blocks on parity incomplete and the window, and names the three cases", () => {
    const r = readiness(root);
    expect(r.code).toBe(1);
    const report = json(r.out);
    expect(report.blockers).toContain("parity incomplete: missing item, missing pin, missing capability not run");
    expect(report.blockers).toContain("1 of 5 revisions observed");
    expect(report.completeness).toEqual({ required: 12, run: 9, not_run: ["missing item", "missing pin", "missing capability"] });
  }, 120_000);

  test("with command-form mutations and five observed revisions, today's readiness has no blocker (so a ready gate is reachable)", () => {
    const ok = observed(COMMAND_MUTATIONS, 4);
    const r = readiness(ok);
    const report = json(r.out);
    expect(report.blockers, r.all).toEqual([]);
    expect(report.observed.length).toBe(5);
    expect(r.code).toBe(0);
  }, 240_000);
});

describe("NS-581 acceptance: readiness by responsibility", () => {
  const root = observed();
  const r = readiness(root);

  test("7. six responsibilities, in order, each with a status in {ready, trial-ready, blocked} and reasons", () => {
    expect(r.code).toBe(1); // the gate still has blockers; the exit code keeps its meaning
    const report = json(r.out);
    expect(report.responsibilities.map((x: any) => x.id)).toEqual(IDS);
    expect(report.responsibilities.map((x: any) => x.name)).toEqual(NAMES);
    for (const x of report.responsibilities) {
      expect(STATUSES).toContain(x.status);
      expect(Array.isArray(x.reasons) && x.reasons.length > 0, `${x.id} has reasons`).toBe(true);
      for (const reason of x.reasons) expect(typeof reason).toBe("string");
    }
  });

  test("7. with parity incomplete the active provider gate is blocked and says 9/12 and the window; read-side queries and provider integrity are not blocked", () => {
    const report = json(r.out);
    const gate = by(report, "quasi-static-gate");
    expect(gate.status).toBe("blocked");
    const why = gate.reasons.join("\n");
    expect(why).toContain("9/12");
    expect(why).toContain("missing item");
    expect(why).toContain("missing pin");
    expect(why).toContain("missing capability");
    expect(why).toContain("1 of 5 revisions observed");
    expect(by(report, "read-side-queries").status).not.toBe("blocked");
    expect(by(report, "provider-integrity").status).not.toBe("blocked");
    // the blockers of the gate stay as they were
    expect(report.blockers.length).toBeGreaterThan(0);
  });

  test("7. active landing is blocked for a repository with no landing configuration, and says what is missing; the queue view is its own verdict", () => {
    const report = json(r.out);
    const active = by(report, "active-landing");
    expect(active.status).toBe("blocked");
    expect(active.reasons.join(" ")).toMatch(/landing/i);
    expect(by(report, "landing-queue-observation")).not.toBe(active);
    expect(STATUSES).toContain(by(report, "landing-queue-observation").status);
    expect(STATUSES).toContain(by(report, "support-task-execution").status);
  });

  test("text output prints each responsibility by name with its status word, and the gate's blockers", () => {
    const text = hs(root, "shadow", "report", "--gate-readiness");
    expect(text.code).toBe(1);
    for (const name of NAMES) expect(text.out).toContain(name);
    expect(text.out).toMatch(/required quasi-static gate\s+blocked/);
    expect(text.out).toMatch(/read-side queries\s+(trial-ready|ready)/);
    expect(text.out).toContain("9/12");
    expect(text.out).toContain("GATE READINESS"); // today's report is kept
  });
});

describe("NS-581 acceptance: the active gate is never ready while the observation window is incomplete", () => {
  test("parity complete (12/12) but one revision of five observed: the gate is blocked on the window alone, and the others do not borrow its verdict", () => {
    const root = observed(COMMAND_MUTATIONS);
    const r = readiness(root);
    const report = json(r.out);
    expect(report.completeness).toEqual({ required: 12, run: 12, not_run: [] });
    expect(report.blockers).toEqual(["1 of 5 revisions observed"]);
    const gate = by(report, "quasi-static-gate");
    expect(gate.status).toBe("blocked");
    expect(gate.reasons.join("\n")).toContain("1 of 5 revisions observed");
    expect(gate.reasons.join("\n")).not.toContain("9/12");
    expect(by(report, "provider-integrity").status).not.toBe("blocked");
    expect(r.code).toBe(1);
  }, 240_000);

  test("invariant: whenever blockers remain, no status of the quasi-static gate is ready; with none, it is ready", () => {
    const blocked = json(readiness(observed()).out);
    expect(blocked.blockers.length).toBeGreaterThan(0);
    expect(by(blocked, "quasi-static-gate").status).not.toBe("ready");
    const ok = json(readiness(observed(COMMAND_MUTATIONS, 4)).out);
    expect(ok.blockers).toEqual([]);
    expect(by(ok, "quasi-static-gate").status).toBe("ready");
    // a ready gate does not make active landing ready: it is a separate responsibility
    expect(by(ok, "active-landing").status).not.toBe("ready");
  }, 300_000);
});

test("a census that lacks what the provider gives is not ready, says how much, and promotion asks for the update (NS-718)", async () => {
  const root = observed(COMMAND_MUTATIONS, 4);
  const integrity = () => by(json(readiness(root).out), "provider-integrity");
  expect(integrity().status).toBe("ready");
  expect(integrity().reasons.join("\n")).not.toContain("the census does not hold");
  expect(by(json(readiness(root).out), "quasi-static-gate").reasons[0]).toContain("5 revisions observed (5 needed)"); // NS-721: never "131 of 5"

  // The provider's identities grew after the census was written: the same as a census that lacks one it gives.
  const path = `${root}/${(await Bun.file(`${root}/.haystack`).text()).match(/^census = "([^"]+)"/m)![1]}`;
  const census = await Bun.file(path).json();
  const kept = census.items.slice(1);
  await Bun.write(path, JSON.stringify({ ...census, items: kept }));
  sh(root, "commit", "-qam", "an item the census does not hold");
  expect(hs(root, "shadow", "--adoption").code).toBe(0);

  const r = readiness(root);
  expect(json(r.out).blockers).toEqual([]); // it is said, and it does not block the gate
  expect(r.code).toBe(0);
  expect(integrity().status).toBe("trial-ready");
  expect(integrity().reasons[0]).toContain("the census does not hold 1 item: losing one of them passes hs verify");
  expect(hs(root, "adopt", "promote").all).toContain("run hs ratchets --update and commit the census with this change: it does not hold 1 item");

  hs(root, "ratchets", "--update");
  sh(root, "commit", "-qam", "the census holds it");
  hs(root, "shadow", "--adoption");
  expect(integrity().status).toBe("ready");
}, 240_000);
