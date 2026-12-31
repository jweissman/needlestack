import { memoUntilRun } from "../../gitmemo.ts";
import { collecting } from "../../observation.ts";
import { readRegister } from "../../register.ts";
import { one, patchFile } from "../kit.ts";
import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";

/** hs ci watch: exit 0 where the run ended green, 1 where a job failed or it ended otherwise, 2 where there is none to follow. */
async function ciWatch(call: Call): Promise<Report | number> {
  const { o, root, json } = call;
  const [every, all, which] = [Number(one(o, "every") ?? 20), o.flags.has("all"), o.words[2]];
  if (!(every >= 5)) return (console.error("hs ci watch: --every takes seconds, 5 or more"), 2);
  const [{ watch, failedLines, endLines }, { knownOf }, { refreshGithub }, { gitText }] = await Promise.all([import("../../ci-watch.ts"), import("../kit.ts"), import("../../mirror.ts"), import("../../git.ts")]);
  const ctx = await call.context();
  // The runs that have ended are recorded meanwhile, so that what failed before is known here, and to hs repo at-stake --within.
  const recorded = refreshGithub(root, { runs: 10, ...(which && !/^\d+$/.test(which) ? { workflow: which } : {}) }).catch(() => undefined);
  const page: string[] = [];
  const w = await watch(root, {
    which, every, all, sha: gitText(root, "rev-parse", "HEAD")?.trim() ?? "",
    say: async ({ failed, tests }, w) => {
      if (json) return;
      const lines = failedLines(failed, (await knownOf(ctx, tests.map((t) => ({ ...t, revision: w.run.sha, branch: w.run.branch })), w.run.created_at)).lines);
      if (all) console.error(lines.join("\n")); // as it goes: the page comes at the end
      else page.push(...lines);
    },
  });
  await recorded;
  if ("problem" in w) return (console.error(`hs ci watch: ${w.problem}`), 2);
  // Unknown where the run's commit is not here: then nothing is offered that could not be run.
  const { trunkTip } = await import("../../git-trunk.ts");
  const stack = w.tests.length ? Number(gitText(root, "rev-list", "--count", "--first-parent", w.run.sha, `^${trunkTip(root, ctx.config.land?.trunk)}`) ?? 0) : 0;
  return { data: w, page: [...page, ...endLines(w, stack)].join("\n"), exit: w.conclusion === "success" && !w.failed.length ? 0 : 1 };
}

async function ciRun(call: Call): Promise<Report | number | undefined> {
  const { o, root, json } = call;
  if (o.flags.has("pulls")) {
    const pulls = await import("../../pulls.ts");
    const done = o.flags.has("refresh") ? await pulls.refreshPulls(root) : undefined;
    if (done) console.log(done.message);
    console.log(pulls.renderPulls(root).join("\n"));
    return done && !done.ok ? 1 : 0;
  }
  if (o.words[1] === "watch") return ciWatch(call);
  const ctx = collecting(await call.context());
  ctx.still = !o.flags.has("run") && !process.env.CI; // as hs ratchets (NS-836)
  const ci = await import("../../ci.ts");
  if (o.flags.has("workflow")) {
    const hs = (await Bun.file(`${root}/bin/hs`).exists()) ? "bun bin/hs" : "bunx hs";
    const land = ctx.config.land?.gate ?? "land";
    const yml = ci.workflow(hs, (await import("../../version.ts")).pinnable(), undefined, ctx.config.gate?.[land] ? land : undefined, (await import("../../init-find.ts")).trunkName(root, ctx.config.land?.trunk));
    if (!o.flags.has("apply")) {
      console.log(`${yml}\n# dry run: re-run with --apply to write .github/workflows/haystack.yml`);
      return 0;
    }
    return patchFile(root,".github/workflows/haystack.yml", yml, "wrote .github/workflows/haystack.yml", o.flags.has("apply"));
  }
  const { readAtlas } = await import("../../facts.ts");
  const { checkAtlasPins } = await import("../../pins.ts");
  const { measureRatchets } = await import("../../ratchets.ts");
  const { asPins } = await import("../../providers.ts");
  await (await import("../../git-trunk.ts")).askOfChange(root, ci.baseRef(one(o, "base")));
  const base = ci.mergeBase(root, ci.baseRef(one(o, "base")));
  const changed = ci.changedFiles(root, base);
  const items = (await readRegister(root, ctx.config.register)).items;
  // Provided pins count too (NS-317, once NS-311): touched by the proof locations their manifests name.
  const read = await readAtlas(root, ctx.config, items);
  const atlas = read.atlas;
  const atlasChanged = !!ctx.config.atlas?.source && changed.includes(ctx.config.atlas.source);
  // What a provider gave at the base, where that is kept; else its items stand as they are, so that none is called new (NS-802).
  const { providedAt, registerProviders } = await import("../../item-history.ts");
  const past = await providedAt(root, ctx.config, base);
  // One that has given nothing to read here, or was at fault, says nothing of now either: no item is listed, and that is said.
  const { selectProviders } = await import("../../providers.ts");
  const silent = selectProviders(root, registerProviders(ctx.config.register)).find((s) => !s.result);
  const uncompared = silent ? `the provider ${silent.provider} gives no register here (${silent.fault}); \`hs verify\` runs it`
    : past.unread && `the register comes from the provider ${past.unread}, and what it gave there is not kept here; \`hs facts refresh register\` reads it`;
  const provided = past.unread ? items.filter((i) => i.source.startsWith("provider:")) : past.rows;
  const { gather, KNOWN } = await import("../../assess.ts");
  const change = await gather(ctx, { base });
  const again = change.affected.filter((x) => x.state !== "proved").length;
  const report = {
    base,
    changed,
    pins: ci.touchedPins(atlas, [...(await checkAtlasPins(root, atlas, ctx.revision)), ...asPins(read.providers)], changed, atlasChanged),
    ratchets: await measureRatchets(ctx),
    items: ci.registerChanges([...ci.registerAt(root, ctx.config.register ?? {}, base), ...provided], items, ci.commitMessages(root, base)),
    ...(uncompared ? { uncompared } : {}),
    ...(silent ? { unread: `the provider ${silent.provider}: ${silent.fault}` } : {}),
    ...(change.unread ? { mapUnread: change.unread } : {}),
    unclaimed: change.unread ? [] : change.unclaimed,
    reached: { promises: again, specs: change.must_run.length, says: KNOWN(change.known) },
  };
  const pulls = await import("../../pulls.ts");
  console.log(json ? JSON.stringify({ ...report, pulls: pulls.readPulls(root) ?? null }, null, 2) : ci.renderComment(report) + (pulls.readPulls(root) ? `\n${pulls.renderPulls(root).join("\n")}\n` : ""));
  return ci.failed(report) ? 1 : 0;
}

export const command: Command = {
  name: "ci",
  group: "core",
  family: "landing",
  order: 160,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["workflow", "pulls", "refresh", "run"],
  summary: "the pull request comment: touched pins, ratchet deltas, items since a base",
  usage: ["ci [--base REF] [--json]              PR comment: touched pins, ratchet deltas, register items since REF", "ci --run                              also runs the tasks whose output a ratchet is read from (a test suite); a CI run always does", "ci watch [RUN | WORKFLOW.yml] [--all] [--every SECONDS] [--json]   follow the run of this commit: the first failed job, as it fails, with its tests and what hs knows of them; --all: to its end (GITHUB_TOKEN or GH_TOKEN)", "ci --pulls [--refresh]                the open pull requests last recorded; --refresh asks GitHub (GITHUB_TOKEN or GH_TOKEN) and records them", "ci --workflow [--apply]               a GitHub Action that runs the land gate (verify where none is declared) and posts that comment"],
  reads: ["atlas", "items", "pins", "readings"],
  facts: ["changed"],
  examples: ["ci --base main", "ci watch", "ci --workflow"],
  see: ["verify", "assess", "pins"],
  acts: ["write files", "run what .haystack declares", "ask GitHub"],
  run: (call) => memoUntilRun(() => ciRun(call)),
};
