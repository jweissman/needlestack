// bun run test:slot (NS-633): runs the whole suite through hs (repo:test, which takes the machine's one heavy slot),
// prints its output as it comes, then repeats each failing test's file, name and error excerpt at the end, so a lane
// agent finds the failure without rerunning the suite. The counts hs and bun print are left as they are.
// `bun scripts/test-slot.ts CMD...` runs CMD instead (the test seam).

const EXCERPT = 6; // lines of error text kept per failing test
const MAX_FAILS = 30; // failing tests listed before the rest are only counted

/** The failing tests in bun test's output (hs's "  │ " prefix allowed): file, name, and the first lines of the error. */
export function summarize(output: string): string[] {
  const fails: { file: string; name: string; error: string[] }[] = [];
  let file = "";
  let block: string[] = [];
  for (const raw of output.split("\n")) {
    // Under GitHub Actions bun wraps each file in ::group::/::endgroup:: and adds ::error annotations: read past them.
    const line = raw.replace(/^\s*│ ?/, "").replace(/^::group::/, "");
    if (line.startsWith("::")) continue;
    const heading = /^(\S.*\.(?:test|spec)\.[cm]?[jt]sx?):\s*$/.exec(line);
    const failed = /^\(fail\) (.*?)(?: \[[\d.]+m?s\])?\s*$/.exec(line);
    if (heading) [file, block] = [heading[1]!, []];
    else if (failed) {
      // The summary bun prints at the end repeats each (fail) line without its block: keep the first, fuller one.
      if (block.length || !fails.some((f) => f.name === failed[1])) fails.push({ file, name: failed[1]!, error: block });
      block = [];
    } else block.push(line);
  }
  const seen = new Set<string>();
  const unique = fails.filter((f) => !seen.has(`${f.file}\0${f.name}`) && seen.add(`${f.file}\0${f.name}`));
  if (!unique.length) return [];
  const out = [`${unique.length} failing test${unique.length === 1 ? "" : "s"}:`];
  for (const f of unique.slice(0, MAX_FAILS)) {
    out.push(`  (fail) ${f.name}${f.file ? `  [${f.file}]` : ""}`);
    const at = f.error.findIndex((l) => /^\s*(error|\w*Error)\b/.test(l));
    for (const l of f.error.slice(Math.max(at, 0)).filter((l) => l.trim()).slice(0, EXCERPT)) out.push(`      ${l}`);
  }
  if (unique.length > MAX_FAILS) out.push(`  … and ${unique.length - MAX_FAILS} more (fail) lines above`);
  return out;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const proc = Bun.spawn(argv.length ? argv : ["bun", "bin/hs", "run", "repo:test"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  // Stopped, it stops the run and waits for it to end: hs then ends everything the suite started (NS-671).
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => proc.kill(sig));
  let all = "";
  const pump = async (s: ReadableStream<Uint8Array>, to: NodeJS.WriteStream) => {
    const dec = new TextDecoder();
    for await (const chunk of s) {
      const text = dec.decode(chunk, { stream: true });
      all += text;
      to.write(text);
    }
  };
  await Promise.all([pump(proc.stdout, process.stdout), pump(proc.stderr, process.stderr)]);
  const code = await proc.exited;
  const lines = summarize(all);
  if (lines.length) console.log(`\n${lines.join("\n")}`);
  process.exit(code);
}
