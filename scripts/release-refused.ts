// What release.yml says where it was announced when its preflight refuses a hand-pushed tag (NS-365, issue #6):
//   TAG=v0.3.2 PKG_VERSION=0.3.1 bun scripts/release-refused.ts title|body
// Nothing here touches the network; the workflow hands the text to `gh issue`.
const SEMVER = /^v(\d+\.\d+\.\d+)$/;

export const title = (tag: string): string => `release refused: ${tag}`;

/** The refusal in one line: the preflight's own words, given the version package.json names. */
export const reason = (tag: string, pkg: string): string => `the tag ${tag} was pushed by hand, but package.json says ${pkg || "no version"}, and a tag must name package.json's version`;

/** The command that releases instead; the version comes from the tag when it parses. */
export const command = (tag: string): string => `gh workflow run release.yml -f version=${SEMVER.exec(tag)?.[1] ?? "X.Y.Z"}`;

export function body(tag: string, pkg: string): string {
  const ok = SEMVER.test(tag);
  return [
    `The release workflow refused the tag \`${tag}\`: ${reason(tag, pkg)}.`,
    "",
    "Release with the workflow, which moves the pins, tags and publishes together:",
    "",
    "```",
    command(tag),
    "```",
    ...(ok ? [] : ["", "(The tag is not of the form vX.Y.Z; replace X.Y.Z with the version to release.)"]),
    "",
    "See docs/release.md.",
  ].join("\n");
}

if (import.meta.main) {
  const [what] = process.argv.slice(2);
  const [tag, pkg] = [process.env.TAG ?? "", process.env.PKG_VERSION ?? ""];
  if (what === "title") console.log(title(tag));
  else if (what === "body") console.log(body(tag, pkg));
  else { console.error("usage: TAG=vX.Y.Z PKG_VERSION=X.Y.Z bun scripts/release-refused.ts title|body"); process.exit(2); }
}
