// Magpie's filing rules, as an hs register adapter: hs sends the change in HAYSTACK_REQUEST and reads back the files.
//   - a new item's id comes from its area: page-* → PG-, sound → SS-, the rest → MG-; it needs a capability;
//   - wanted behaviour is a scenario in spec/*.mag, not a buglist row: refused, with where to write it;
//   - closing an item moves its row to the record (doc/record/2024.md), as "fixed (date): evidence".
const req = JSON.parse(process.env.HAYSTACK_REQUEST ?? "{}");
const say = (o: object) => console.log(JSON.stringify({ schema: 1, ...o }));
const BUGS = "doc/buglist.md";
const RECORD = "doc/record/2024.md";
const bugs = await Bun.file(BUGS).text();
const today = new Date().toISOString().slice(0, 10);
const cells = (line: string) => line.split("|").slice(1, -1).map((c) => c.trim());

if (req.op === "add") {
  const item = req.item ?? {};
  if (item.kind === "requirement" || item.kind === "direction") say({ error: "wanted behaviour is a scenario in spec/*.mag, not a buglist row: write it there" });
  else if (!item.capability) say({ error: "say which capability: magpie files by area, and the area decides the id" });
  else {
    const prefix = /^page/.test(item.capability) ? "PG" : item.capability === "sound" ? "SS" : "MG";
    const used = [...bugs.matchAll(new RegExp(`\\| ${prefix}-(\\d+) \\|`, "g"))].map((m) => Number(m[1]));
    const id = `${prefix}-${Math.max(0, ...used) + 1}`;
    const row = `| ${id} | ${item.what} | open (${today}) | ${item.pri ?? "P2"} | ${item.capability} |`;
    say({ files: [{ path: BUGS, next: `${bugs.trimEnd()}\n${row}\n` }], ids: [id] });
  }
} else if (req.op === "set") {
  const lines = bugs.split("\n");
  const at = lines.findIndex((l) => cells(l)[0] === req.id);
  if (at < 0) say({ error: `${req.id} is not in the buglist` });
  else if (req.fields?.state && /^(closed|fixed|done)$/.test(req.fields.state)) {
    // Closing migrates the row to the record, keeping its evidence.
    const [id, what, status] = cells(lines[at]!);
    const evidence = status!.replace(/^[*_]*\w+[*_]*\s*(\(\d{4}-\d{2}-\d{2}\))?\s*[:·—–]?\s*/, "");
    const record = await Bun.file(RECORD).text();
    const moved = `| ${id} | ${what} | fixed (${today})${evidence ? `: ${evidence}` : ""} | ${cells(lines[at]!)[3]} |`;
    lines.splice(at, 1);
    say({ files: [{ path: BUGS, next: lines.join("\n") }, { path: RECORD, next: `${record.trimEnd()}\n${moved}\n` }], ids: [id] });
  } else say({ error: "magpie's adapter closes items; edit other fields in the buglist by hand" });
} else say({ error: `unknown op ${req.op}` });
