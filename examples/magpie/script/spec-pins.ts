// Magpie's spec runner as an hs pin provider: runs every scenario in spec/*.mag and prints a schema-1 manifest.
import { Glob } from "bun";
import { roads, sail } from "../src/route.ts";

const fns: Record<string, (...a: string[]) => unknown> = { roads: (a, b) => roads(a!, b!), sail: (p) => sail(p!) };
const show = (v: unknown) => (Array.isArray(v) ? `[${v.join(", ")}]` : String(v));
const pins: unknown[] = [];
// Scenarios that name an item are register items too (hs's items verb): met when they hold, wanted until written.
const items: unknown[] = [];
for (const file of [...new Glob("spec/*.mag").scanSync(".")].sort()) {
  const text = await Bun.file(file).text();
  for (const block of text.split(/^scenario /m).slice(1)) {
    const [id, ...lines] = block.split("\n");
    const field = (k: string) => lines.find((l) => l.trim().startsWith(`${k}:`))?.split(":").slice(1).join(":").trim() ?? "";
    const item = field("item");
    if (!field("expect")) {
      if (item) items.push({ id: item, what: field("wanted"), state: "wanted", kind: "requirement", capability: field("feature"), file, line: text.slice(0, text.indexOf(block)).split("\n").length });
      continue;
    }
    const [call, want] = field("expect").split(" = ");
    const [fn, ...args] = call!.trim().split(/\s+/);
    const got = show(fns[fn!]?.(...args));
    const holds = got === want?.trim();
    pins.push({ id: `${field("feature")}/${id!.trim()}`, capability: field("feature"), claim: field("claim"), proofs: [{ file, test: id!.trim() }], holds, detail: holds ? [] : [`expected ${want}, got ${got}`] });
    if (item) items.push({ id: item, what: field("claim"), state: holds ? "met" : "open", kind: "requirement", capability: field("feature"), file, line: text.slice(0, text.indexOf(block)).split("\n").length });
  }
}
// Held numbers (hs ratchets): `limit NAME` blocks in spec/limits.mag, each with the line its `held:` is written on.
const ratchets: unknown[] = [];
const limits = (await Bun.file("spec/limits.mag").text().catch(() => "")).split("\n");
for (const [k, l] of limits.entries()) {
  if (!l.startsWith("limit ")) continue;
  const end = limits.findIndex((x, j) => j > k && x.startsWith("limit "));
  const block = limits.slice(k + 1, end < 0 ? undefined : end);
  const field = (key: string) => block.find((b) => b.trim().startsWith(`${key}:`))?.split(":").slice(1).join(":").trim() ?? "";
  const [kind, file] = field("measure").split(/\s+/);
  const value = kind === "scenarios" ? pins.length : kind === "lines" ? (await Bun.file(file!).text()).split("\n").filter(Boolean).length : NaN;
  ratchets.push({ name: l.slice(6).trim(), value, held: Number(field("held")), direction: field("direction"), file: "spec/limits.mag", line: k + 2 + block.findIndex((b) => b.trim().startsWith("held:")) });
}
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
// What the manifest holds, so hs can tell a truncated or swapped list from a complete one: counts, and sha256 over
// the sorted IDs joined by newlines.
const ids = (list: unknown[]) => list.map((x) => (x as { id: string }).id);
const digest = (list: string[]) => `sha256:${new Bun.CryptoHasher("sha256").update([...new Set(list)].sort().join("\n")).digest("hex")}`;
const summary = { items: items.length, pins: pins.length, item_set: digest(ids(items)), pin_set: digest(ids(pins)) };
console.log(JSON.stringify({ schema: 1, revision, summary, pins, items, ratchets }, null, 2));
