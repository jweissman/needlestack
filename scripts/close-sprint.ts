// Closes a sprint after its retro: what is written goes to main, the release, a trial of it cold, and the next sprint's draft (docs/operating.md).
// The suite runs here while GitHub builds the release and the trial installs it, so that the cycle finds it passed on that commit (NS-1136): the release
// changes package.json, which the tests read, so the pass of the landing before it does not count, and the cycle used to run the suite again by itself.
//   bun scripts/close-sprint.ts S-NN VERSION [--size N]

import { $ } from "bun";

export interface Steps {
  /** Documents not yet on main, or nothing to push: pushed and green. */
  documents(): Promise<boolean>;
  release(): Promise<boolean>;
  /** Waits for the release's commit and tag, and has main here at it. */
  tagged(): Promise<boolean>;
  published(): Promise<boolean>;
  cold(): Promise<boolean>;
  holds(): Promise<boolean>;
  cycle(): Promise<boolean>;
  say(line: string): void;
}

/** The order of it, without the doing. It stops at the first step that does not pass, and the sprint is then still open. */
export async function closeSprint(s: Steps): Promise<boolean> {
  const stop = (why: string) => (s.say(`stopped: ${why}; the sprint is still open`), false);
  if (!(await s.documents())) return stop("the retro is not on main, or main is not green");
  if (!(await s.release())) return stop("the release did not start");
  if (!(await s.tagged())) return stop("the release has no tag");
  const [out, holds] = await Promise.all([s.published().then(async (ok) => (ok ? ((await s.cold()) ? undefined : "the cold trial failed") : "the release was not published")), s.holds()]);
  if (out) return stop(out);
  if (!holds) return stop("hs verify does not pass on the release's commit");
  return (await s.cycle()) || stop("the cycle was refused");
}

if (import.meta.main) {
  const [sprint, version, flag, size = "9", ...more] = process.argv.slice(2);
  if (!/^S-\d+$/.test(sprint ?? "") || !/^\d+\.\d+\.\d+$/.test(version ?? "") || (flag !== undefined && flag !== "--size") || !/^\d+$/.test(size) || more.length)
    console.error("bun scripts/close-sprint.ts S-NN VERSION [--size N]"), process.exit(2);
  const root = (await $`git rev-parse --show-toplevel`.text()).trim();
  const say = (line: string) => console.log(`${new Date().toTimeString().slice(0, 8)}  ${line}`);
  const step = async (what: string, run: ReturnType<typeof $>, lines = 12) => {
    const r = await run.cwd(root).quiet().nothrow();
    say(`${r.exitCode ? "✗" : "✓"} ${what}`);
    if (r.exitCode) console.log(`${r.stdout}${r.stderr}`.trimEnd().split("\n").slice(-lines).join("\n"));
    return r;
  };
  const passed = async (...a: Parameters<typeof step>) => (await step(...a)).exitCode === 0;
  const message = `${sprint}: the retro\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`;
  let began = "";
  const ok = await closeSprint({
    say,
    documents: async () => !(await $`git status --porcelain`.cwd(root).text()).trim() || (await passed("the retro is on main, green", $`bun scripts/push-docs.ts ${message}`)),
    release: async () => ((began = new Date(Date.now() - 5000).toISOString()), passed(`hs release ${version}`, $`bun bin/hs release --apply --version ${version}`)),
    tagged: async () => {
      for (const until = Date.now() + 30 * 60_000; Date.now() < until; await Bun.sleep(15_000)) {
        await $`git fetch -q --tags origin`.cwd(root).quiet().nothrow();
        if ((await $`git rev-parse -q --verify ${`refs/tags/v${version}`}`.cwd(root).quiet().nothrow()).exitCode === 0) return passed(`v${version} is tagged, and main is at it`, $`git pull -q --rebase`);
        const ended = (await runs()).find((r) => r.status === "completed" && r.conclusion !== "success");
        if (ended) return say(`✗ release.yml ${ended.conclusion}: gh run view ${ended.databaseId} --log-failed`), false;
      }
      return false;
    },
    published: async () => {
      const run = (await runs())[0];
      return !!run && (await passed("the release is published", $`gh run watch ${run.databaseId} --exit-status --interval 15`));
    },
    cold: async () => {
      const said = (await $`sh scripts/cold-trial.sh`.cwd(root).quiet().nothrow()).stdout.toString();
      const [good, bad] = [/^\[exit 0/gm, /^\[exit [1-9].*/gm].map((r) => said.match(r) ?? []);
      say(`${bad!.length || !good!.length ? "✗" : "✓"} cold trial: ${good!.length} passed, ${bad!.length} failed`);
      return !!good!.length && !bad!.length;
    },
    holds: () => passed("hs verify, on the release's commit", $`bun bin/hs verify`),
    cycle: async () => {
      const r = await step("the next sprint is drafted", $`bun bin/hs sprint cycle --size ${size} --apply`);
      if (!r.exitCode) console.log(r.stdout.toString().trimEnd());
      return r.exitCode === 0;
    },
  });
  /** This release's own run of the workflow, and none from before it began. */
  async function runs(): Promise<{ databaseId: number; status: string; conclusion: string; createdAt: string }[]> {
    const r = await $`gh run list --workflow release.yml -L 3 --json databaseId,status,conclusion,createdAt`.cwd(root).quiet().nothrow();
    return r.exitCode ? [] : (r.json() as Awaited<ReturnType<typeof runs>>).filter((x) => x.createdAt >= began);
  }
  process.exit(ok ? 0 : 1);
}
