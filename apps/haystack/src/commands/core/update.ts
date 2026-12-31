import { join } from "node:path";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function updateRun(call: Call): Promise<number | undefined> {
  const { o, json, action, commands } = call;
  if (o.words.length > 2) return undefined;
  if (action && !/^v?\d+\.\d+\.\d+/.test(action)) return undefined;
  const { compiled } = await import("../../self.ts");
  const { toolVersion } = await import("../../version.ts");
  const U = await import("../../update.ts");
  const from = toolVersion().version;
  const at = U.home(process.execPath, compiled, join(import.meta.dir, "../../../../.."));
  const tag = action ? `v${action.replace(/^v/, "")}` : await U.newest();
  const [to, order] = [tag.slice(1), Bun.semver.order(tag.slice(1), from)];
  const wanted = action ? order !== 0 : order > 0;
  const say = (line: string, more: object = {}) => console.log(json ? JSON.stringify({ from, to, dir: at.dir, how: at.how, wanted, ...more }, null, 2) : line);
  if (!wanted) return say(order < 0 ? `hs ${from} is newer than the newest release, ${tag}` : `hs ${from} is ${action ? "what is installed" : "the newest release"}`, { updated: false }), 0;
  if (at.how !== "binary") {
    say(`hs ${from} → ${to}: ${at.say(tag)}`, { updated: false, say: at.say(tag) });
    return o.flags.has("check") ? 0 : 1;
  }
  if (o.flags.has("check")) return say(`hs ${from} → ${to}: hs update installs it in ${at.dir}`, { updated: false }), 0;
  const wait = one(o, "wait");
  if (wait !== undefined && !/^\d+$/.test(wait)) throw new Error("--wait takes a number of seconds");
  // The process that stays is no command, and nothing is lost by ending it (NS-1095).
  const serves = (word: string) => word === "stay" || commands.find(word)?.mode === "serve";
  const done = await U.update(at.dir, from, tag, { waitMs: Number(wait ?? 120) * 1000, stop: o.flags.has("stop"), running: (files) => U.running(files, serves), say: (l) => console.error(l) });
  const ended = done.ended.map((p) => `hs ${p.words} (pid ${p.pid})`);
  say(`hs ${from} → ${to} in ${at.dir}${ended.length ? `\nended ${ended.join(", ")}: what started ${ended.length > 1 ? "them" : "it"} starts the new one` : ""}`, { updated: true, ended: done.ended });
  return 0;
}

export const command: Command = {
  name: "update",
  group: "core",
  family: "adoption",
  order: 235,
  mode: "write",
  context: false,
  summary: "replace the installed hs with the newest release, checked, both files or neither",
  usage: [
    "update [vX.Y.Z] [--check] [--wait SECONDS] [--stop] [--json]",
    "                                      find this hs on disk, download the newest release (or the one named) and replace it; hs --update is the same.",
    "                                      hs servers (hs mcp) are ended; a landing or other work under way is waited for (120 s), then named, and nothing changes.",
    "                                      --check says what it would do; --stop ends work under way too",
  ],
  acts: ["ask GitHub", "stop processes"],
  examples: ["update", "update --check", "update v0.3.12"],
  undo: { "": "none: hs update vX.Y.Z puts another release back" },
  booleans: ["check", "stop"],
  see: ["init", "release"],
  run: updateRun,
};
