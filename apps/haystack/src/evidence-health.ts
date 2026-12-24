// Evidence health (NS-212): how much of what the atlas claims is actually held up, read from what exists (the atlas and
// its pins, the register, the kept verify evidence, the recorded readings). Nothing runs. A section of `hs stats`.
// Each count comes with the rows behind it, so no number stands alone.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { allCapabilities, placer } from "./atlas.ts";
import { effectiveOf } from "./effective.ts";
import { keptEvidence, readAtlas } from "./facts.ts";
import { read as readLedger } from "./ledger.ts";
import { readings } from "./measure.ts";
import { asksOf } from "./pin-syntax.ts";
import { checkAtlasPins, atlasPins, runName } from "./pins.ts";
import { ownerless, readRegister } from "./register.ts";

/** A test file, or one test, that three or more pins lean on. */
export const FRAGILE_AT = 3;

export interface EvidenceHealth {
  schema: 1;
  /** Test files and tests (`file › test`) that prove FRAGILE_AT or more pins: lose one and several claims go unproven. */
  fragile: { count: number; rows: { proof: string; kind: "file" | "test"; pins: string[] }[] };
  /** Pins whose test file or test name is gone (NS-458 detects the rename in lint; this lists the same pins). */
  gone: { count: number; rows: { pin: string; proof: string; why: string }[] };
  /** Open items whose capability has no pin at all: nothing executable could prove them. */
  unproven: { count: number; rows: { id: string; pri?: string; capability: string }[] };
  /** Capabilities whose pins all say only that something is there (NS-210): none says what must not happen, or what happens when it fails. */
  shallow: { count: number; rows: { capability: string; pins: number }[] };
  /** Open P0, P1 and P2 items with no owner. */
  unowned: { count: number; rows: { id: string; pri: string }[] };
  age: {
    /** When the last kept verify evidence was made, and at which revision; null when none was kept. */
    last_verify: { at: string; revision: string } | null;
    /** The newest receipt in the local ledger, any capability. */
    last_receipt: { at: string; capability: string } | null;
    pins: number;
    /** Of the pins, those a provider gives and judges. */
    provided: number;
    /** Pins none of whose proofs has a recorded result, and that no provider judged. */
    unrecorded: { count: number; rows: string[] };
  };
}

export async function evidenceHealth(root: string, config: HaystackConfig): Promise<EvidenceHealth> {
  const { items } = await readRegister(root, config.register);
  const { atlas } = await readAtlas(root, config, items);
  // A provider's pins are pins (NS-817): it judges them, so each has a result, and what proves one is as it said.
  const provided = [...allCapabilities(atlas).values()].flatMap(({ cap }) => (cap.provided ?? []).map((pin) => ({ capability: cap.id, pin, vouched: true })));
  const pins = [...atlasPins(atlas).map((p) => ({ ...p, vouched: false })), ...provided];

  const byProof = new Map<string, Set<string>>();
  const byFile = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, pin: string) => m.set(k, (m.get(k) ?? new Set()).add(pin));
  for (const { pin } of pins)
    for (const p of pin.proofs) {
      add(byProof, runName(p), pin.id);
      add(byFile, p.file, pin.id);
    }
  const fragileRows = [
    ...[...byFile].map(([proof, s]) => ({ proof, kind: "file" as const, pins: [...s].sort() })),
    ...[...byProof].map(([proof, s]) => ({ proof, kind: "test" as const, pins: [...s].sort() })),
  ]
    .filter((r) => r.pins.length >= FRAGILE_AT)
    .sort((a, b) => b.pins.length - a.pins.length || a.proof.localeCompare(b.proof));

  const goneRows: EvidenceHealth["gone"]["rows"] = [];
  for (const r of await checkAtlasPins(root, atlas, ""))
    for (const d of r.detail) {
      const m = /^(\S+) declares no test named "(.*)"$/s.exec(d) ?? /^(\S+) does not exist$/.exec(d);
      if (m) goneRows.push({ pin: r.name, proof: m[2] === undefined ? m[1]! : `${m[1]} › ${m[2]}`, why: m[2] === undefined ? "file gone" : "test gone or renamed" });
    }

  const eff = effectiveOf(items);
  const open = items.filter((i) => i.kind !== "initiative" && !["closed", "held"].includes(eff.get(i.id)?.state ?? i.state));
  const place = placer(atlas, config.atlas?.aliases ?? {});
  const pinned = new Set(pins.map((p) => p.capability));
  const caps = allCapabilities(atlas);
  const hasPin = (cap: string | undefined) => {
    const at = place(cap);
    if (at?.cap) return pinned.has(at.cap);
    if (at?.node) return [...caps.values()].some(({ cap: c, trail }) => pinned.has(c.id) && trail.some((n) => n.path === at.node));
    return true; // unplaced: lint's unmapped-capability says so; it is not an evidence gap
  };
  const unprovenRows = open.filter((i) => i.capability && !hasPin(i.capability)).map((i) => ({ id: i.id, ...(i.pri ? { pri: i.pri } : {}), capability: i.capability! }));
  const asked = Map.groupBy(pins, (p) => p.capability);
  const shallowRows = [...asked].filter(([, own]) => own.every(({ pin }) => asksOf(pin.claim) === "presence")).map(([capability, own]) => ({ capability, pins: own.length })).sort((a, b) => b.pins - a.pins || a.capability.localeCompare(b.capability));
  const unownedRows = open.filter((i) => /^P[012]$/i.test(i.pri ?? "") && ownerless(i)).map((i) => ({ id: i.id, pri: i.pri!.toUpperCase() }));

  const kept = keptEvidence(root, "verify");
  const receipts = readLedger(root);
  const newest = receipts.reduce<(typeof receipts)[number] | undefined>((a, e) => (!a || e.finished_at > a.finished_at ? e : a), undefined);
  const recorded = new Set(readings(root, { kind: "pin" }).filter((r) => typeof r.holds === "boolean").map((r) => r.name));
  const unrecorded = pins.filter(({ pin, vouched }) => !vouched && !pin.proofs.some((p) => recorded.has(runName(p)))).map(({ pin }) => pin.id);

  return {
    schema: 1,
    fragile: { count: fragileRows.length, rows: fragileRows },
    gone: { count: goneRows.length, rows: goneRows },
    unproven: { count: unprovenRows.length, rows: unprovenRows },
    shallow: { count: shallowRows.length, rows: shallowRows },
    unowned: { count: unownedRows.length, rows: unownedRows },
    age: {
      last_verify: kept ? { at: kept.created, revision: kept.revision } : null,
      last_receipt: newest ? { at: newest.finished_at, capability: newest.capability } : null,
      pins: pins.length,
      provided: provided.length,
      unrecorded: { count: unrecorded.length, rows: unrecorded },
    },
  };
}

/** The human view: a count and its first rows per part; `full` shows every row. */
export function renderEvidenceHealth(e: EvidenceHealth, opts: { full?: boolean; now?: Date } = {}): string {
  const now = opts.now ?? new Date();
  const a = e.age;
  const LIMIT = 5;
  const out = ["PROOF        what the claims lean on, read from the atlas, pins and receipts (nothing runs)"];
  const part = (label: string, count: number, rows: string[], none: string, of = "") => {
    out.push(`  ${label}  ${count}${count ? of : ` ${none}`}`);
    for (const r of opts.full ? rows : rows.slice(0, LIMIT)) out.push(`      ${r}`);
    if (!opts.full && rows.length > LIMIT) out.push(`      +${rows.length - LIMIT} more (--full)`);
  };
  part("fragile     ", e.fragile.count, e.fragile.rows.map((r) => `${r.kind} ${r.proof} proves ${r.pins.length}: ${r.pins.slice(0, 2).join(", ")}${r.pins.length > 2 ? ", …" : ""}`), `(no file or test proves ${FRAGILE_AT}+ pins)`);
  part("proof gone  ", e.gone.count, e.gone.rows.map((r) => `${r.pin}: ${r.proof} (${r.why})`), a.provided < a.pins || !a.pins ? "(every pin's test is there)" : "(a provider says what proves each pin)");
  part("no pin      ", e.unproven.count, e.unproven.rows.map((r) => `${r.id}${r.pri ? ` ${r.pri}` : ""} (${r.capability})`), "(every open item's capability has a pin)");
  part("no limit    ", e.shallow.count, e.shallow.rows.map((r) => `${r.capability}: ${r.pins === 1 ? "its one pin says" : `its ${r.pins} pins say`} only what is there, not what must not happen`), "(every pinned capability has a claim about a limit or a failure)");
  part("no owner    ", e.unowned.count, e.unowned.rows.map((r) => `${r.id} ${r.pri}`), "(every open P0-P2 has an owner)", ", of P0 to P2");
  const ago = (at: string) => `${Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 86_400_000))}d ago`;
  out.push(`  last verify  ${a.last_verify ? `${a.last_verify.at.slice(0, 10)} (${ago(a.last_verify.at)}) at ${a.last_verify.revision.slice(0, 7)}` : "no kept verify evidence: hs verify"}${a.last_receipt ? ` · newest receipt ${a.last_receipt.capability} ${ago(a.last_receipt.at)}` : ""}`);
  part("no result   ", a.unrecorded.count, a.unrecorded.rows, a.pins ? `(all ${a.pins} pins have a recorded result)` : "(there are no pins)", ` of ${a.pins} pins have no recorded result`);
  return out.join("\n");
}

/** One summary line in plain words, or nothing when there is nothing to say (NS-522). The unowned count is the work line's. */
export function proofLine(e: EvidenceHealth): string | undefined {
  const checked = e.age.pins - e.age.unrecorded.count;
  const bits = [
    e.age.pins && `${checked} of ${e.age.pins} claims checked here`,
    e.gone.count && `${e.gone.count} proof${e.gone.count === 1 ? "" : "s"} gone`,
    e.unproven.count && `${e.unproven.count} open without a pin`,
    e.fragile.count && `${e.fragile.count} test${e.fragile.count === 1 ? "" : "s"} or file${e.fragile.count === 1 ? "" : "s"} each hold${e.fragile.count === 1 ? "s" : ""} up ${FRAGILE_AT}+ claims`,
  ].filter(Boolean);
  return bits.length ? bits.join(" · ") : undefined;
}
