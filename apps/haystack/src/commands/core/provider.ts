import { counted, one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function providerRun(call: Call): Promise<number | undefined> {
  const { o, json, action, root } = call;
  if (!action) {
    const ctx = await call.context();
    if (json) console.log(JSON.stringify(Object.entries(ctx.config.provider ?? {}).map(([name, p]) => ({ name, command: p.command })), null, 2));
    else (await import("../_bare.ts")).providerOverview(ctx);
    return 0;
  }
  if (action !== "check") return undefined;
  // NS-351: a provider is checked by its command, or by its name in .haystack.
  let command = one(o, "command");
  const name = one(o, "name");
  let runs = one(o, "runner");
  if (!command && name) {
    const ctx = await call.context();
    command = ctx.config.provider?.[name]?.command;
    runs ??= ctx.config.provider?.[name]?.run;
    if (!command) return console.error(`hs: no [provider.${name}] with a command in .haystack`), 2;
  }
  if (!command) return undefined;
  const { checkProvider, renderCheck } = await import("../../providercheck.ts");
  // NS-476: the worktree run is prepared as [adopt] link and setup say (a checkout without .haystack has neither).
  const config = (await call.context().catch(() => undefined))?.config;
  const adopt = o.flags.has("no-worktree") ? undefined : config?.adopt;
  const done = (await import("../../announce.ts")).announce(root, "provider check", `provider check runs the provider's command several times${o.flags.has("no-worktree") ? "" : " and in a throwaway git worktree"}`);
  const r = await checkProvider(root, command, { run: runs, adopt: adopt && { link: adopt.link, setup: adopt.setup }, timeout: counted(o, "timeout"), worktree: !o.flags.has("no-worktree"), name, register: config?.register, inputs: name ? config?.provider?.[name]?.inputs : undefined }).finally(done);
  console.log(json ? JSON.stringify(r, null, 2) : renderCheck(r));
  return r.outcome === "holds" ? 0 : 1;
}

export const command: Command = {
  name: "provider",
  group: "core",
  family: "adoption",
  order: 210,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["no-worktree"],
  summary: "check a provider before adopting it: its manifest, its process, two runs alike, a linked worktree; keeps nothing",
  usage: [
    "provider check --command CMD [--runner CMD] | --name NAME [--timeout S] [--no-worktree] [--json]",
    "                                      run a provider as hs will and say everything wrong with it; accepts nothing, writes no census",
    "    --runner CMD                      what runs the tests of one file that it lists, and prints JUnit: tried on one of them",
  ],
  acts: ["run what .haystack declares", "make worktrees"],
  examples: ["provider check --command \"bun test\"", "provider check --name tests --json"],
  see: ["adopt", "gate"],
  run: providerRun,
};
