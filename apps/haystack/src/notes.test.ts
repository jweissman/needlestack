import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addNote, applyTriage, markNote, planTriage, readNotes } from "./notes.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-notes-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("triage marks the notes that say something as carried by an item, or by none with a reason; nothing is written", async () => {
  await addNote(root, {}, "hs work escalated NS-1: every rung was stuck", "haystack");
  await addNote(root, {}, "hs work escalated NS-2: every rung was stuck", "haystack");
  await addNote(root, {}, "the page is slow", "joe");
  const plan = await planTriage(root, {}, "every rung was stuck", "NS-9");
  expect(plan.marked).toHaveLength(2);
  expect(plan.next).toContain("every rung was stuck → NS-9");
  expect((await readNotes(root)).filter((n) => !n.triaged)).toHaveLength(3); // a plan, not a write
  await Bun.write(join(root, plan.path), plan.next);
  expect((await readNotes(root)).map((n) => n.triaged)).toEqual(["NS-9", "NS-9", undefined]);
  // none, with a reason, for a note that needs no item; the reason is one token in the marker.
  expect((await planTriage(root, {}, "slow", "none: duplicate of a closed item")).next).toContain("the page is slow → none:-duplicate-of-a-closed-item");
  await expect(planTriage(root, {}, "slow", "whatever")).rejects.toThrow("--to takes an item id");
});

test("the same note again, the same day and untriaged, is counted on the first, not added (NS-313)", async () => {
  const t = (hhmm: string, day = "07") => new Date(`2026-12-${day}T${hhmm}:00Z`);
  const words = "hs work stopped before NS-253: base is red";
  await addNote(root, {}, words, "haystack", t("15:02"));
  await addNote(root, {}, "something else", "joe", t("15:10"));
  for (const hhmm of ["15:17", "16:17", "20:17"]) await addNote(root, {}, `  ${words} `, "haystack", t(hhmm));
  const notes = await readNotes(root);
  expect(notes.map((n) => n.text)).toEqual([`${words} (×4, last at 20:17)`, "something else"]);
  // Another day is a new note; so is the same words once the first was triaged.
  await addNote(root, {}, words, "haystack", t("09:00", "08"));
  expect(await readNotes(root)).toHaveLength(3);
  await Bun.write(join(root, "docs/notes.md"), (await Bun.file(join(root, "docs/notes.md")).text()).replace("last at 20:17)", "last at 20:17) → NS-253"));
  await addNote(root, {}, words, "haystack", t("21:00"));
  expect((await readNotes(root)).filter((n) => n.text === words)).toHaveLength(2);
});

test("words that end in an arrow are words, not triage (NS-425)", async () => {
  const bodies = ["Tokenizer → EOF", "a -> b", "ratio: 3:1 → word", "see #12 → 12", "run `a → b` → code", "ends like a mark → NS-7", "ends like none → none", "x → none:why"];
  for (const b of bodies) await addNote(root, {}, b, "joe");
  const notes = await readNotes(root);
  expect(notes.every((n) => n.triaged === undefined)).toBe(true);
  expect(notes.map((n) => n.text)).toEqual(bodies.map((b) => b.replace(/ → ((?:NS-7)|none(?::\S*)?)$/, " -> $1")));
  // A repeated report of such a body is still counted on the first.
  await addNote(root, {}, "Tokenizer → EOF", "joe");
  expect((await readNotes(root))[0]!.text).toMatch(/^Tokenizer → EOF \(×2, last at \d\d:\d\d\)$/);
  // A real triage still lands, to an id and to none with a reason, and reads back.
  await applyTriage(root, {}, "Tokenizer", "NS-9");
  await applyTriage(root, {}, "a -> b", "none: not a defect");
  const after = await readNotes(root);
  expect(after[0]!.text).toStartWith("Tokenizer → EOF (×2"), expect(after[0]!.triaged).toBe("NS-9");
  expect(after[1]!.triaged).toBe("none:-not-a-defect");
  expect(after.filter((n) => n.triaged)).toHaveLength(2);
});

test("the real docs/notes.md reads as triaged exactly where the old parser read it (NS-425)", async () => {
  const OLD = /^- (\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?) ([^:]+): (.*?)(?: → (\S+))?$/;
  const lines = (await Bun.file(join(import.meta.dir, "../../../docs/notes.md")).text()).split("\n");
  const old = lines.map((l) => OLD.exec(l)).filter((m) => m);
  expect(old.length).toBeGreaterThan(50);
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs/notes.md"), lines.join("\n"));
  const now = await readNotes(root);
  expect(now.map((n) => [n.line, n.text, n.triaged])).toEqual(
    lines.flatMap((l, i) => { const m = OLD.exec(l); return m ? [[i + 1, m[3]!.trim(), m[4]]] : []; }),
  );
  expect(now.filter((n) => n.triaged).length).toBe(old.filter((m) => m![4]).length);
});

test("a lone word that asks for the notes is no note: it is refused with the command that lists them, and -m keeps it (NS-1010)", async () => {
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  writeFileSync(join(root, ".haystack"), "");
  const hs = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, ...a], { cwd: root }); return { code: p.exitCode, all: `${p.stdout}${p.stderr}` }; };
  const refused = hs("note", "list");
  expect(refused.code).not.toBe(0);
  expect(refused.all).toContain('"list" alone asks for the notes, which is hs notes.');
  expect(hs("note", "triage").all).toContain("which is hs notes triage.");
  expect(await readNotes(root)).toEqual([]);
  expect(hs("note", "-m", "list").code).toBe(0);
  expect(hs("note", "list", "is", "slow").code).toBe(0);
  expect(hs("note", "slow").code).toBe(0);
  expect((await readNotes(root)).map((n) => n.text)).toEqual(["list", "list is slow", "slow"]);
});

test("a note is written without asking a model; triage may ask, and makes one note one item, each naming the other (NS-431)", async () => {
  let calls = 0;
  const model = Bun.serve({ port: 0, fetch: async (r) => (calls++, Response.json({ data: ((await r.json()) as { input: string[] }).input.map(() => ({ embedding: [1, 0] })) })) });
  const repo = mkdtempSync(join(tmpdir(), "hs-note-item-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: repo });
    writeFileSync(join(repo, ".haystack"), '[register]\nsources = ["r.md"]\n');
    writeFileSync(join(repo, "r.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| A-1 | the kitchen lamp flickers at night | defect | open | P2 |\n");
    const hs = async (...a: string[]) => {
      const p = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "--root", repo, ...a], { cwd: repo, env: { ...process.env, HAYSTACK_EMBED_ENDPOINT: `http://127.0.0.1:${model.port}/v1` }, stdout: "pipe", stderr: "pipe" });
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
      return { code: await p.exited, all: out + err };
    };
    expect((await hs("note", "-m", "the lamp in the kitchen flickers when it rains")).all).toContain("reads like A-1 (open)");
    await hs("note", "-m", "the bell is late");
    expect(calls).toBe(0);
    const look = await hs("notes", "triage", "--grep", "lamp");
    expect(look.all).toContain("1.00 A-1");
    expect(look.all).toContain("--new");
    expect(calls).toBe(1);
    // A dry run shows the row and writes nothing.
    const dry = await hs("notes", "triage", "--grep", "bell", "--new", "--kind", "defect", "--pri", "P3");
    expect(dry.all).toMatch(/dry run: add A-2 .*the note marked → A-2/);
    expect(await Bun.file(join(repo, "r.md")).text()).not.toContain("A-2");
    const done = await hs("notes", "triage", "--grep", "bell", "--new", "--kind", "defect", "--pri", "P3", "--apply");
    expect(done).toMatchObject({ code: 0 });
    expect(await Bun.file(join(repo, "r.md")).text()).toMatch(/\| A-2 \| the bell is late \(note, \d{4}-\d\d-\d\d\) \| defect \| open \| P3 \|/);
    const notes = await readNotes(repo, {});
    expect(notes.map((n) => n.triaged)).toEqual([undefined, "A-2"]);
    // Two notes that match are not one item, and a note gone meanwhile is said.
    expect((await hs("notes", "triage", "--grep", "the", "--new", "--apply")).code).toBe(0); // only the lamp is left
    expect((await hs("notes", "triage", "--grep", "the", "--new")).all).toContain("no untriaged note says");
    await expect(markNote(repo, {}, notes[0]!, "A-9")).rejects.toThrow("no longer there untriaged");
  } finally {
    model.stop(true);
    rmSync(repo, { recursive: true, force: true });
  }
}, 30_000);

test("a note goes to one log for every lane, outside the checkout, unless the repository keeps a notes file", async () => {
  const git = (cwd: string, ...a: string[]) => {
    const p = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd, stdout: "pipe", stderr: "pipe" });
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout.toString().trim();
  };
  const [main, lane] = [join(root, "main"), join(root, "lane")];
  git(root, "init", "-q", main);
  git(main, "commit", "-q", "--allow-empty", "-m", "one");
  git(main, "worktree", "add", "-q", lane);
  expect(await readNotes(main)).toEqual([]);
  expect((await addNote(main, {}, "from the checkout", "ann")).path).toBe(".git/haystack/notes.md");
  const second = await addNote(lane, {}, "from a lane", "bob");
  expect(second.path).toBe(join(realpathSync(main), ".git/haystack/notes.md"));
  for (const at of [main, lane]) {
    expect((await readNotes(at)).map((n) => `${n.author}: ${n.text}`)).toEqual(["ann: from the checkout", "bob: from a lane"]);
    expect(git(at, "status", "--porcelain")).toBe("");
  }
  expect((await applyTriage(lane, {}, "from a lane", "A-1")).marked).toHaveLength(1);
  expect((await readNotes(main)).map((n) => n.triaged)).toEqual([undefined, "A-1"]);
  // A file the repository names, or docs/notes.md where there is one, is where its notes stay.
  expect((await addNote(main, { intake: "said.md" } as never, "named", "ann")).path).toBe("said.md");
  mkdirSync(join(main, "docs"));
  writeFileSync(join(main, "docs/notes.md"), "# Notes\n\n- 2026-12-01 ann: an old one\n");
  expect((await addNote(main, {}, "a new one", "ann")).path).toBe("docs/notes.md");
  expect((await readNotes(main)).map((n) => n.text)).toEqual(["an old one", "a new one"]);
});
