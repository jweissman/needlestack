import { collecting } from "../../observation.ts";
// Shared by more than one hs command; a file whose name starts with _ is not itself a command.

import { grepOf, one, check } from "../kit.ts";
import type { Call } from "../registry.ts";

export async function pinlikeRun(call: Call): Promise<number | undefined> {
  const { o, json, subject, action, name } = call;
  const ctx = collecting(await call.context());
  const kind = subject === "metric" ? "measure" : (subject as "pin" | "ratchet");
  if (action === "add" && name) return check(ctx, kind, name, o, "define");
  if (action === "remove" && name) return check(ctx, kind, name, o, "remove");
  if (action === "add" || action === "remove") {
    console.error(`hs ${subject} ${action} needs a name: hs ${subject} ${action} NAME${action === "add" ? " --command ..." : ""}`);
    return 2;
  }
  if (!action) {
    if (kind === "measure") return undefined;
    const B = await import("../_bare.ts");
    if (json) return console.log(JSON.stringify(await (kind === "pin" ? B.pinRows(ctx, grepOf(o)) : B.ratchetRows(ctx, grepOf(o))), null, 2)), 0;
    await (kind === "pin" ? B.pinOverview(ctx, grepOf(o)) : B.ratchetOverview(ctx, grepOf(o)));
    return 0;
  }
  const verb = one(o, "command") ? "define" : o.flags.has("update") || o.flags.has("adopt") ? "tighten" : o.flags.has("run") ? "run" : "show";
  return check(ctx, kind, action, o, verb);
}
