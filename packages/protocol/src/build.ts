// A compiled hs (NS-292) carries what it was built from, because a single binary has no package.json or checkout
// beside it to read. `bun build --compile --define HS_BUILD='"0.1.0 8dc1b1a"'` sets it; from source it is undefined.

declare const HS_BUILD: string | undefined;

export interface Build {
  version: string;
  revision: string;
}

/** What this binary was built from, or undefined when running from source. */
export const build: Build | undefined = (() => {
  const b = typeof HS_BUILD === "string" ? HS_BUILD : undefined;
  if (!b) return undefined;
  const [version = "unknown", revision = "unknown"] = b.split(" ");
  return { version, revision };
})();

/** The command that runs this hs again: the binary itself, or bun with the cli it was started from. */
export const self = (cli: string): string[] => (build ? [process.execPath] : [process.execPath, cli]);
