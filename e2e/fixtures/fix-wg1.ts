// A deterministic stand-in for a coding agent: fixes widget-repo's WG-1
// (slugify drops unicode letters) the way a careful agent would — the change,
// a regression test, and the TODO it retires. Reads its brief on stdin.
const brief = await Bun.stdin.text();
if (!brief.includes("WG-1")) {
  console.log("brief is not about WG-1; doing nothing");
  process.exit(0);
}
const src = await Bun.file("src/widget.ts").text();
await Bun.write(
  "src/widget.ts",
  src.replace("  // TODO: keep unicode letters (WG-1)\n", "").replace("/[^a-z0-9]+/g", "/[^\\p{L}\\p{N}]+/gu"),
);
const tests = await Bun.file("src/widget.test.ts").text();
await Bun.write(
  "src/widget.test.ts",
  `${tests}\ntest("slugify keeps unicode letters (WG-1)", () => {\n  expect(slugify("Crème Brûlée à la carte")).toBe("crème-brûlée-à-la-carte");\n});\n`,
);
console.log("Fixed WG-1: slugify splits on anything that is not a letter or number in any script, with a regression test.");
