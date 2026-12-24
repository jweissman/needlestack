// What this repository knows of itself, in the form hs reads (docs/haystack/providers.md).
const plan = await Bun.file("plan.json").json();
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
console.log(JSON.stringify({ schema: 1, revision, ...plan }));
