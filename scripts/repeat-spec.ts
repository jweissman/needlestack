// Runs test files again and again, four at a time, and shows the first few failures of each whole (NS-1062). On Linux, from any branch:
//   gh workflow run haystack.yml --ref BRANCH -f spec="apps/haystack/src/edited.test.ts" -f times=100
//   bun scripts/repeat-spec.ts TIMES FILE [FILE ...]

const SHOWN = 3;

/** Without GITHUB_ACTIONS, under which bun says each error twice. How often FILE failed of TIMES runs, and what the first few printed. */
export async function repeat(file: string, times: number, atOnce = 4): Promise<{ failed: number; said: string[] }> {
  let left = times;
  let failed = 0;
  const said: string[] = [];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (left-- > 0) {
      const p = Bun.spawn([process.execPath, "test", "--timeout", "20000", `./${file}`], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GITHUB_ACTIONS: undefined } });
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      if (code && failed++ < SHOWN) said.push(`${out}${err}`.split("\n").filter((l) => !/^\((pass|skip)\)/.test(l)).join("\n"));
    }
  }));
  return { failed, said };
}

if (import.meta.main) {
  const [n, ...files] = process.argv.slice(2);
  const times = Number(n);
  if (!Number.isInteger(times) || times < 1 || !files.length || files.some((f) => !/^[\w][\w./-]*\.test\.ts$/.test(f))) console.error("bun scripts/repeat-spec.ts TIMES FILE.test.ts [FILE.test.ts ...]"), process.exit(2);
  let red = 0;
  for (const file of files) {
    const { failed, said } = await repeat(file, times);
    for (const s of said) console.log(`${s}\n`);
    console.log(`${file}: failed ${failed} of ${times}`);
    red += failed;
  }
  process.exit(red ? 1 : 0);
}
