// The repository's open and closed GitHub issues as register items, through the `gh` you are already signed in to.
// An issue is `GH-12`. Its labels say the rest: `bug` is a defect, `P0` to `P3` a priority, `area: lamps` a capability,
// `blocked` holds it. Anything a label does not say stays unsaid.

const LIMIT = 1000;
const run = (...argv: string[]) => {
  const r = Bun.spawnSync(argv, { stdout: "pipe", stderr: "pipe" });
  // A provider that cannot answer says so and exits non-zero: hs keeps what it last accepted, and never reads this as "no issues".
  if (r.exitCode !== 0) throw new Error(`${argv.slice(0, 3).join(" ")} failed: ${r.stderr.toString().trim().split("\n").at(-1)}`);
  return r.stdout.toString();
};

interface Issue { number: number; title: string; state: "OPEN" | "CLOSED"; stateReason?: string; createdAt: string; labels: { name: string }[] }
const issues = JSON.parse(run("gh", "issue", "list", "--state", "all", "--limit", String(LIMIT), "--json", "number,title,state,stateReason,createdAt,labels")) as Issue[];
if (issues.length >= LIMIT) throw new Error(`${LIMIT} issues came back, so there may be more: raise LIMIT rather than show part of them`);

const items = issues.sort((a, b) => a.number - b.number).map((i) => {
  const labels = i.labels.map((l) => l.name);
  const area = labels.find((l) => /^area:/i.test(l))?.replace(/^area:\s*/i, "");
  const pri = labels.find((l) => /^P[0-3]$/i.test(l))?.toUpperCase();
  const state = i.state === "CLOSED" ? (i.stateReason === "NOT_PLANNED" ? "wontfix" : "closed") : labels.includes("blocked") ? "held" : "open";
  return {
    id: `GH-${i.number}`,
    what: i.title,
    kind: labels.includes("bug") ? "defect" : "requirement",
    state,
    ...(pri ? { pri } : {}),
    ...(area ? { capability: area } : {}),
    date: i.createdAt.slice(0, 10),
  };
});
console.log(JSON.stringify({ schema: 1, revision: run("git", "rev-parse", "HEAD").trim(), items }));
