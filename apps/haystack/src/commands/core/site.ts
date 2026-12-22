// hs site (NS-461, NS-481): the docs site, built to a directory or served live and read-only.

import { relative } from "node:path";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function siteRun(call: Call): Promise<number | undefined> {
  const { o, root } = call;
  const site = await import("../../site.ts");
  if (o.flags.has("serve")) {
    const port = one(o, "port");
    if (port !== undefined && !/^\d+$/.test(port)) throw new Error("--port wants a number");
    const s = site.serveSite(root, call.commands, { port: port === undefined ? 4173 : Number(port) });
    const { basename } = await import("node:path");
    console.log(`hs site: serving ${basename(root)} at ${s.url} (read-only; Ctrl-C stops)${s.moved ? ` (port ${port ?? 4173} was taken)` : ""}`);
    await new Promise(() => {});
    return 0;
  }
  if (one(o, "port") !== undefined) throw new Error("--port goes with --serve");
  const out = one(o, "out") ?? `${root}/site`;
  const files = site.build(out, root, call.commands);
  console.log(`site: ${files.length} files in ${relative(process.cwd(), out) || "."}`);
  return 0;
}

export const command: Command = {
  name: "site",
  group: "core",
  family: "repo",
  order: 95,
  mode: "write",
  booleans: ["serve"],
  summary: "the docs site: built to a directory, or served live and read-only on this machine",
  undo: { "": "none: --serve stops with Ctrl-C and the built directory is plain files to delete" },
  usage: [
    "site [--out DIR]                      build the static site (the README, the docs, one page per command) into DIR (default site/)",
    "site --serve [--port N]               serve it, and the live pages (status, sprint, landing, lanes, register), on 127.0.0.1:4173 or the next free port",
    "                                      read-only: GET only, no actions; Ctrl-C stops",
  ],
  facts: ["trunk_commit"],
  acts: ["write files"],
  examples: ["site --serve", "site --serve --port 8080", "site --out public"],
  see: ["atlas", "doctor"],
  run: siteRun,
};
