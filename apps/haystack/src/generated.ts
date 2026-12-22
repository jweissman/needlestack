// Which files a command writes (NS-371): the `make: COMMAND` rules of [land.merge], one declaration for the landing that makes
// them again (NS-681) and the assessment that says a change to one is not a source fix.

import { madeBy } from "../../../packages/protocol/src/index.ts";

/** Each making command with the patterns of the files it writes, in the order declared. */
export function makers(merge: Record<string, string> | undefined): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const [pattern, rule] of Object.entries(merge ?? {})) {
    const command = madeBy(rule);
    if (command) by.set(command, [...(by.get(command) ?? []), pattern]);
  }
  return by;
}

/** As .gitattributes reads a pattern: one with no slash is a name anywhere, else a path from the root. */
export const matching = (patterns: string[]): ((file: string) => boolean) => {
  const globs = patterns.map((p) => new Bun.Glob(p.includes("/") ? p.replace(/^\//, "") : `**/${p}`));
  return (file) => globs.some((g) => g.match(file));
};

/** The command that writes a file, or undefined for one a person writes. */
export function generatedBy(merge: Record<string, string> | undefined): (file: string) => string | undefined {
  const by = [...makers(merge)].map(([command, patterns]) => ({ command, own: matching(patterns) }));
  return (file) => by.find((m) => m.own(file))?.command;
}
