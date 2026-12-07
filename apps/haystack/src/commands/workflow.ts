// hs commands, workflow: moving work: notes, triage, the plan, sprints, the board, lanes and landing (NS-295).
// Each is a plain object in the registry (./registry.ts); the bodies moved here from cli.ts unchanged.

import { join } from "node:path";
import { userInfo } from "node:os";
import { readRegister } from "../register.ts";
import { one, need, runCapability, warnNearby } from "./kit.ts";
import type { Call, Command } from "./registry.ts";

async function noteRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { addNote } = await import("../notes.ts");
  const text = one(o, "m") ?? o.words.slice(1).filter((w) => w !== "-m").join(" ");
  const { path, note } = await addNote(ctx.root, ctx.config.register ?? {}, text, one(o, "as") ?? userInfo().username);
  console.log(json ? JSON.stringify(note) : `noted in ${path}:${note.line} — triage will turn it into an item`);
  await warnNearby(text, (await readRegister(ctx.root, ctx.config.register)).items);
  return 0;
}

async function notesRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  const { readNotes, planTriage } = await import("../notes.ts");
  if (action === "triage") {
    const id = need(o, "to");
    if (/^[A-Za-z][\w-]*-\d+$/.test(id) && !(await readRegister(ctx.root, ctx.config.register)).items.some((i) => i.id === id)) throw new Error(`no item ${id}`);
    const plan = await planTriage(ctx.root, ctx.config.register ?? {}, need(o, "match"), id);
    for (const n of plan.marked) console.log(`${n.at.slice(0, 10)}  ${n.author.padEnd(12)} ${n.text.slice(0, 90)}  → ${id}`);
    if (!plan.marked.length) console.log("no untriaged note matches");
    else if (o.flags.has("apply")) (await Bun.write(`${ctx.root}/${plan.path}`, plan.next), console.log(`triaged ${plan.marked.length} note(s)`));
    else console.log(`dry run: ${plan.marked.length} note(s); re-run with --apply`);
    return 0;
  }
  const all = await readNotes(ctx.root, ctx.config.register ?? {});
  const shown = o.flags.has("all") ? all : all.filter((n) => !n.triaged);
  if (json) console.log(JSON.stringify(shown, null, 2));
  else if (!shown.length) console.log(all.length ? "every note is triaged" : "no notes yet — haystack note -m \"…\"");
  else for (const n of shown) console.log(`${n.at.slice(0, 10)}  ${n.author.padEnd(12)} ${n.text}${n.triaged ? `  → ${n.triaged}` : ""}`);
  return 0;
}

async function tidyRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const { tidy, renderTidy } = await import("../tidy.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const t = tidy(facts.items);
  console.log(json ? JSON.stringify(t, null, 2) : renderTidy(t, facts.items));
  return 0;
}

async function intakeRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // What the pals proposed (READY / NOTE / LOOKALIKE in the outbox), taken within Haystack's bounds.
  const { intake, renderIntake } = await import("../intake.ts");
  const r = await intake(ctx.root, ctx.config, { apply: o.flags.has("apply") });
  console.log(json ? JSON.stringify(r, null, 2) : renderIntake(r, o.flags.has("apply")));
  return 0;
}

async function nominationsRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const { readNominations } = await import("../intake.ts");
  const all = [...readNominations(ctx.root)];
  if (json) console.log(JSON.stringify(Object.fromEntries(all), null, 2));
  else if (!all.length) console.log("no nominations this week (pals nominate with READY: ID — why; hs intake --apply takes them)");
  else for (const [id, ns] of all) console.log(`${id.padEnd(8)} ${ns.map((n) => `${n.face ?? ""} ${n.by}`.trim()).join(", ")}${ns[0]!.why ? `: ${ns[0]!.why}` : ""}`);
  return 0;
}

async function punchlistRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { punchlist, renderPunchlist } = await import("../punchlist.ts");
  const { registerVersions, transitions } = await import("../history.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const history = transitions(await registerVersions(ctx.root, ctx.config.register)).items;
  const list = punchlist(facts.items, {
    kinds: one(o, "kind") ? [one(o, "kind")!] : ctx.config.punchlist?.kinds,
    atlas: (await (await import("../facts.ts")).readAtlas(ctx.root, ctx.config, facts.items)).atlas,
    firstSeen: new Map([...history].map(([id, h]) => [id, h.firstSeen])),
  });
  console.log(json ? JSON.stringify(list, null, 2) : renderPunchlist(list, { why: o.flags.has("why") }));
  return 0;
}

async function sprintRun(call: Call): Promise<number | undefined> {
  const { o, json, subject, action } = call;
  const ctx = await call.context();
  // Work streams and sprints (sprint.ts): the register by stream, a sprint by severity × prevalence.
  const S = await import("../sprint.ts");
  const { readNotes } = await import("../notes.ts");
  const { tidy } = await import("../tidy.ts");
  const { readNominations } = await import("../intake.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const streams = S.streamsOf(ctx.config);
  if (!streams.length) throw new Error('no streams: add [stream.NAME] where = "capability in (…)" to .haystack');
  const which = S.streamOf(streams, ctx.config.health);
  if (subject === "streams" || action === "streams") {
    const open = facts.items.filter((i) => i.state !== "closed" && i.kind !== "initiative");
    const out = streams.map((s) => ({ ...s, open: open.filter((i) => which(i) === s.name).length }));
    const unsorted = open.filter((i) => which(i) === S.UNSORTED);
    if (json) console.log(JSON.stringify({ streams: out, unsorted: unsorted.map((i) => i.id) }, null, 2));
    else {
      for (const s of out) console.log(`${s.name.padEnd(14)} ${String(s.open).padStart(3)} open  ${s.about ?? ""}\n${" ".repeat(19)}where ${s.where}`);
      if (unsorted.length) console.log(`${S.UNSORTED.padEnd(14)} ${String(unsorted.length).padStart(3)} open  ${unsorted.slice(0, 12).map((i) => i.id).join(" ")}${unsorted.length > 12 ? " …" : ""}`);
    }
    return 0;
  }
  if (action === "plan") {
    const lookalikes = new Map<string, number>();
    for (const l of tidy(facts.items).lookalikes) for (const id of [l.a, l.b]) lookalikes.set(id, (lookalikes.get(id) ?? 0) + 1);
    const notes = (await readNotes(ctx.root, ctx.config.register ?? {})).filter((n) => !n.triaged).map((n) => n.text);
    const picks = S.rank(facts.items, streams, { lookalikes, notes, nominations: readNominations(ctx.root) }, ctx.config.health);
    const only = one(o, "stream");
    const sprint = S.planSprint(only ? picks.filter((p) => p.stream === only) : picks, streams, Number(one(o, "size") ?? 6));
    if (json) return console.log(JSON.stringify(Object.fromEntries(sprint), null, 2)), 0;
    const text = S.renderSprintFile("S-?", new Date(), ctx.config, streams, sprint);
    if (o.flags.has("apply")) {
      const path = S.writeSprint(ctx.root, ctx.config, text);
      console.log(`wrote ${path}: ${[...sprint.values()].flat().length} items in ${sprint.size} streams. Edit it freely; hs reads the ids.`);
    } else console.log(`${text}\n(dry run: --apply writes it to ${S.sprintDir(ctx.config)}/)`);
    return 0;
  }
  if (action === "cycle") {
    // The ceremony: get to stable, close and freeze the running sprint with a review, tag it, plan the next
    // with what carries over first. A dry run unless --apply.
    const closing = S.currentSprint(ctx.root, ctx.config) ?? S.readSprints(ctx.root, ctx.config).filter((x) => !x.closed).at(-1);
    if (!closing) throw new Error("no sprint to cycle: hs sprint plan --apply starts one");
    const { verify } = await import("../execute.ts");
    const v = await verify(ctx);
    const stable = !v.failures.length;
    const lookalikes = new Map<string, number>();
    for (const l of tidy(facts.items).lookalikes) for (const id of [l.a, l.b]) lookalikes.set(id, (lookalikes.get(id) ?? 0) + 1);
    const notes = (await readNotes(ctx.root, ctx.config.register ?? {})).filter((n) => !n.triaged).map((n) => n.text);
    const picks = S.rank(facts.items, streams, { lookalikes, notes, nominations: readNominations(ctx.root) }, ctx.config.health);
    const c = S.cycle(closing, facts.items, picks, streams, ctx.config, { size: Number(one(o, "size") ?? 6) });
    if (json) return console.log(JSON.stringify({ stable, failures: v.failures, done: c.done, carried: c.carried, dropped: c.dropped, next: c.next.id }, null, 2)), 0;
    console.log(`CYCLE ${closing.id} → ${c.next.id}`);
    console.log(`  stable     ${stable ? "✓ verify passes" : `✗ verify fails (${v.failures.length}): ${v.failures[0]}`}`);
    console.log(`  done       ${c.done.length} of ${closing.streams.flatMap((x) => x.ids).length}: ${c.done.join(" ") || "nothing"}`);
    console.log(`  carried    ${c.carried.join(" ") || "nothing"}`);
    if (c.dropped.length) console.log(`  left       ${c.dropped.map((d) => `${d.id} (${d.why})`).join(", ")}`);
    console.log(`  next       ${c.next.id}: ${[...c.next.sprint.entries()].map(([k, v]) => `${k} ${v.length}`).join(" · ")}`);
    if (!o.flags.has("apply")) return console.log("\n(dry run: --apply freezes the sprint with its review, tags it, and writes the next)"), 0;
    if (!stable && !o.flags.has("force")) throw new Error("get to stable first: verify must pass before a sprint closes (--force closes it anyway)");
    const { appendFileSync } = await import("node:fs");
    appendFileSync(join(ctx.root, closing.path), c.review);
    const tag = Bun.spawnSync(["git", "tag", `sprint/${closing.id}`], { cwd: ctx.root });
    const path = S.writeSprint(ctx.root, ctx.config, c.next.text);
    console.log(`\nfroze ${closing.path} with its review${tag.exitCode === 0 ? `, tagged sprint/${closing.id}` : " (not tagged: " + tag.stderr.toString().trim() + ")"}, wrote ${path}`);
    return 0;
  }
  const sp = S.currentSprint(ctx.root, ctx.config);
  if (!sp) {
    console.log("no sprint running: hs sprint plan shows one, --apply starts it");
    return 0;
  }
  const prog = S.progress(sp, facts.items);
  if (json) console.log(JSON.stringify({ ...sp, progress: prog }, null, 2));
  else {
    const { meter } = await import("../health.ts");
    console.log(`SPRINT ${sp.id}  ${sp.start} → ${sp.end}  (${sp.path})`);
    for (const p of prog) console.log(`  ${p.stream.padEnd(14)} ${meter(p.total ? (100 * p.done) / p.total : 0)} ${p.done}/${p.total}  ${p.open.join(" ")}`);
  }
  return 0;
}

async function kanbanRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The register as a board (kanban.ts): columns by state, or --by owner|initiative|stream|kind; --sprint for the sprint's.
  const { board, renderBoard } = await import("../kanban.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const by = (one(o, "by") ?? "state") as import("../kanban.ts").By;
  if (!["state", "owner", "initiative", "stream", "kind"].includes(by)) throw new Error("--by is state, owner, initiative, stream or kind");
  const S = await import("../sprint.ts");
  const streams = S.streamsOf(ctx.config);
  const sp = o.flags.has("sprint") ? S.currentSprint(ctx.root, ctx.config) : undefined;
  if (o.flags.has("sprint") && !sp) throw new Error("no sprint running (hs sprint plan --apply)");
  const cols = board(facts.items, { by, streamOf: streams.length ? S.streamOf(streams, ctx.config.health) : undefined, sprint: sp ? new Set(sp.streams.flatMap((x) => x.ids)) : undefined });
  if (json) console.log(JSON.stringify(cols.map((c) => ({ title: c.title, cards: c.cards.map((i) => ({ id: i.id, what: i.what, state: i.state, pri: i.pri })) })), null, 2));
  else console.log(`${sp ? `SPRINT ${sp.id}\n\n` : ""}${renderBoard(cols, { width: Math.min(process.stdout.columns || 110, 140), by, color: !!process.stdout.isTTY && !process.env.NO_COLOR, limit: Number(one(o, "limit") ?? 12) })}`);
  return 0;
}

async function burnzoneRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // What an agent may work with nobody watching, and what keeps the rest out (warden.ts).
  const W = await import("../warden.ts");
  const z = await W.burnzone(ctx);
  const where = one(o, "where");
  if (where) {
    const { selector } = await import("../../../../packages/lang/src/select.ts");
    const { itemFields } = await import("../sprint.ts");
    const pick = selector(where);
    const { items } = await readRegister(ctx.root, ctx.config.register);
    const ok = new Set(items.filter((i) => pick(itemFields(i, ctx.config.health))).map((i) => i.id));
    z.in = z.in.filter((b) => ok.has(b.id));
    z.near = z.near.filter((n) => ok.has(n.id));
  }
  console.log(json ? JSON.stringify(z, null, 2) : W.renderBurnzone(z, o.flags.has("all")));
  return 0;
}

async function attentionRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  // NS-322: one feed, by rules; the steward, needle and the pals read the same answer.
  const { gatherAttention, renderAttention } = await import("../attention.ts");
  const a = await gatherAttention(ctx);
  console.log(json ? JSON.stringify(a, null, 2) : renderAttention(a));
  return 0;
}

async function laneRun(call: Call): Promise<number | undefined> {
  const { o, root, json, action, name } = call;
  const ctx = await call.context();
  const lanes = await import("../lanes.ts");
  const opts = { trunk: ctx.config.land?.trunk, cloneUnderMb: ctx.config.land?.clone_under_mb };
  const show = (l: { id: string; kind: string; branch: string; path: string }) =>
    console.log(json ? JSON.stringify(l, null, 2) : `${l.id}: ${l.kind} on ${l.branch}\n${l.path}`);
  if (!action || action === "list") {
    const all = await lanes.listLanes(root, opts);
    console.log(json ? JSON.stringify(all, null, 2) : lanes.renderLanes(all));
    return 0;
  }
  if (action === "new" && name) {
    show(await lanes.newLane(root, name, { ...opts, from: one(o, "from"), item: one(o, "item") ?? name, path: one(o, "path") }));
    return 0;
  }
  if (action === "adopt" && name) {
    show(await lanes.adoptLane(root, name, { ...opts, item: one(o, "item"), id: one(o, "id") }));
    return 0;
  }
  if (action === "rm" && name) {
    const l = await lanes.removeLane(root, name, { deleteBranch: o.flags.has("delete-branch"), force: o.flags.has("force") });
    console.log(`removed lane ${l.id}${l.kind === "adopted" ? " (released; the worktree stays)" : ""}${o.flags.has("delete-branch") && l.kind !== "adopted" ? ` and branch ${l.branch}` : ""}`);
    return 0;
  }
  return undefined;
}

async function landRun(call: Call): Promise<number | undefined> {
  const { o, root, json, action } = call;
  const ctx = await call.context();
  if (!action) throw new Error("usage: hs land LANE... | hs land CHANGE");
  const landing = await import("../land.ts");
  const names = o.words.slice(1);
  // Lanes and branches land here; anything else goes to the repository's own [land] support, if it has one.
  if (!ctx.config.land?.support || names.length > 1 || (await landing.findChange(root, action))) {
    const l = await landing.land(ctx, names, { into: one(o, "into"), strategy: one(o, "strategy"), dryRun: o.flags.has("dry-run") });
    console.log(json ? JSON.stringify(l, null, 2) : landing.renderLanding(l));
    return l.status === "landed" || l.status === "dry-run" ? 0 : 1;
  }
  o.values.set("input", [...(o.values.get("input") ?? []), `change=${action}`]);
  return runCapability(ctx, "land", o, [action!]);
}

async function wakeRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The haystack wakes itself: it takes what the pals asked for (when [pals] intake says it may), then puts its
  // sheets on the shelf, so the backlog they read next shows their nominations. (Due tasks join here: NS-166.)
  if (ctx.config.pals?.intake?.length) {
    const { intake, renderIntake } = await import("../intake.ts");
    const r = await intake(ctx.root, ctx.config, { apply: true });
    if (r.read && !json) console.log(renderIntake(r, true));
  }
  return runCapability(ctx, "publish", o);
}

async function publishRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = await call.context();
  if (one(o, "topics")) o.values.set("input", [`topics=${one(o, "topics")}`]);
  return runCapability(ctx, "publish", o);
}

export const WORKFLOW: Command[] = [
  {
    name: "note",
    group: "workflow",
    mode: "write",
    summary: "write down a raw complaint or observation for triage",
    usage: ["note -m TEXT [--as NAME]              write down a raw complaint or observation for triage"],
    beyond: ["notes"],
    run: noteRun,
  },
  {
    name: "notes",
    group: "workflow",
    mode: "plan",
    summary: "untriaged notes; notes triage marks the ones an item carries",
    usage: ["notes [--all] [--json]                untriaged notes (--all: every note)", "notes triage --match TEXT --to ID|none [--apply]", "                                      mark the notes that say TEXT as carried by an item (or none: REASON)"],
    beyond: ["notes"],
    run: notesRun,
  },
  {
    name: "tidy",
    group: "workflow",
    mode: "show",
    summary: "grooming: look-alike items, items with no owner or capability",
    usage: ["tidy [--json]                         grooming: look-alike items, items with no owner, items with no capability"],
    reads: ["items"],
    run: tidyRun,
  },
  {
    name: "intake",
    group: "workflow",
    mode: "plan",
    summary: "what the pals proposed in the outbox, taken within bounds",
    usage: ["intake [--apply] [--json]             what the pals proposed in the outbox (READY, NOTE, LOOKALIKE), taken within bounds"],
    reads: ["items"],
    beyond: ["outbox"],
    run: intakeRun,
  },
  {
    name: "nominations",
    group: "workflow",
    mode: "show",
    summary: "items the pals think are ready this week",
    usage: ["nominations [--json]                  items the pals think are ready this week (they lift the plan; never change state)"],
    beyond: ["outbox"],
    run: nominationsRun,
  },
  {
    name: "punchlist",
    group: "workflow",
    mode: "show",
    summary: "open defects and friction in work order",
    usage: ["punchlist [--kind K] [--why] [--json] open defects and friction in work order: P0s, then severity × impact"],
    reads: ["items", "atlas"],
    beyond: ["history"],
    run: punchlistRun,
  },
  {
    name: "streams",
    group: "workflow",
    mode: "show",
    summary: "the work streams and how many items each holds",
    usage: ["streams [--json]"],
    reads: ["items"],
    beyond: ["config"],
    run: sprintRun,
  },
  {
    name: "sprint",
    aliases: ["sprints"],
    group: "workflow",
    mode: "plan",
    summary: "the running sprint; sprint plan and sprint cycle start and close one",
    usage: ["sprint [--json]", "sprint plan [--stream S] [--size N] [--apply]", "sprint cycle [--size N] [--apply] [--force]"],
    reads: ["items"],
    beyond: ["sprint", "notes", "outbox"],
    run: sprintRun,
  },
  {
    name: "kanban",
    aliases: ["board"],
    group: "workflow",
    mode: "show",
    summary: "the register as a board, by state, owner, initiative, stream or kind",
    usage: ["kanban [--by state|owner|initiative|stream|kind] [--sprint] [--json]", "                                      the register as a board, cards with state and priority icons"],
    reads: ["items"],
    beyond: ["sprint"],
    run: kanbanRun,
  },
  {
    name: "burnzone",
    group: "workflow",
    mode: "show",
    summary: "the work an agent may take with nobody watching, and what keeps the rest out",
    usage: ["burnzone [--where S] [--all] [--json] the tranche an agent may work with nobody watching (agent-owned, ready,", "                                      not P0, not protected, checkable), and near items with what keeps each out"],
    reads: ["items"],
    beyond: ["sprint", "lanes"],
    run: burnzoneRun,
  },
  {
    name: "attention",
    group: "workflow",
    mode: "show",
    summary: "what needs you now, what is being watched, and that the rest is quiet",
    usage: ["attention [--json]                    what needs you now, what is being watched, and that the rest is quiet"],
    reads: ["items", "verify"],
    beyond: ["receipts", "lanes"],
    run: attentionRun,
  },
  {
    name: "lane",
    group: "workflow",
    mode: "write",
    summary: "working copies for work in flight: list, new, adopt, rm",
    usage: ["lane list [--json]                    every lane: recorded lanes plus worktrees git knows, ahead/behind trunk", "lane new ID [--from REF] [--item I] [--path P]", "                                      branch lane/ID + a working copy: a clone under [land] clone_under_mb, else a worktree", "lane adopt PATH [--item I] [--id ID]  claim an existing worktree as a lane", "lane rm ID [--delete-branch] [--force]", "                                      remove the working copy (an adopted one is only released); keeps the branch"],
    beyond: ["git worktrees"],
    run: laneRun,
  },
  {
    name: "land",
    group: "workflow",
    mode: "land",
    summary: "stack lanes on trunk, gate the batch once, fast-forward, receipt",
    usage: ["land LANE... [--into T] [--strategy rebase-ff|squash|merge] [--dry-run] [--json]", "                                      stack lanes (or branches) on trunk, gate the batch once, fast-forward, receipt", "land CHANGE                           else, with [land] support, the repository's own landing procedure"],
    beyond: ["git"],
    run: landRun,
  },
  {
    name: "wake",
    group: "workflow",
    mode: "publish",
    summary: "take what the pals asked for, then put the sheets on the shelf",
    usage: ["wake                                  wake up: put this repository's sheets on the shelf (more to come: due tasks)"],
    beyond: ["outbox"],
    run: wakeRun,
  },
  {
    name: "publish",
    group: "workflow",
    mode: "publish",
    summary: "put Haystack's reports on the postbox shelf",
    usage: ["publish [--topics stats,punchlist,verify,atlas]", "                                      put Haystack's reports on the postbox shelf (~/.postbox)"],
    reads: ["summary", "atlas", "verify"],
    run: publishRun,
  },
];
