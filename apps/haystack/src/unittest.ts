// Python's own test runner, for a repository that has no pytest (NS-1114): it writes no report of its own, so a few lines of Python run one file and say how each test ended.
import type { TestEnd } from "./test-ends.ts";

/** Runs the file named, as `python3 -m unittest FILE` does from the repository's root, and prints one JSON object last: Class > method, how it ended, and the last line of what a failed one said. */
const RUN = `
import json, sys, traceback, unittest
module = sys.argv[1][:-3].replace("/", ".")
loader = unittest.TestLoader()
suite = loader.loadTestsFromName(module)
name = lambda t: type(t).__name__ + " > " + t._testMethodName
def each(s):
    for t in s:
        if isinstance(t, unittest.TestSuite): yield from each(t)
        else: yield t
class Ends(unittest.TestResult):
    ends, whys = {}, {}
    def why(self, t, e):
        if hasattr(t, "_testMethodName"): self.whys.setdefault(name(t), "".join(traceback.format_exception_only(e[0], e[1])).strip().splitlines()[0])
    def end(self, t, how):
        # A class or a module that could not be set up is no test: those of its tests that never ran are failures below.
        if hasattr(t, "_testMethodName") and self.ends.get(name(t)) != "failed": self.ends[name(t)] = how
    def addSuccess(self, t): self.end(t, "passed")
    def addError(self, t, e): super().addError(t, e); self.why(t, e); self.end(t, "failed")
    def addFailure(self, t, e): super().addFailure(t, e); self.why(t, e); self.end(t, "failed")
    def addSkip(self, t, why): super().addSkip(t, why); self.end(t, "skipped")
    def addExpectedFailure(self, t, e): self.end(t, "passed")
    def addUnexpectedSuccess(self, t): self.end(t, "failed")
    def addSubTest(self, t, sub, e):
        super().addSubTest(t, sub, e)
        if e is not None: self.why(t, e); self.end(t, "failed")
if loader.errors:
    ends = {"problem": loader.errors[0].strip().splitlines()[-1]}
else:
    tests, result = list(each(suite)), Ends()
    names = [name(t) for t in tests]
    suite.run(result)
    ends = {"tests": {n: result.ends.get(n, "failed") for n in names}, "whys": result.whys}
print()
print(json.dumps(ends))
`;

/** How the tests of a file ended, with what each failed one said where that is known; or why nothing can be said of them. */
export type ProofRun = { tests: Record<string, TestEnd>; whys?: Record<string, string>; problem?: undefined } | { tests?: undefined; whys?: undefined; problem: string };

/** A run that leaves nothing in the tree: Python's own cache beside the files would read as a change made meanwhile. */
export const pythonEnv = () => ({ ...process.env, PYTHONDONTWRITEBYTECODE: "1" });

export async function runUnittest(root: string, file: string): Promise<ProofRun> {
  const p = Bun.spawn(["python3", "-c", RUN, file], { cwd: root, env: pythonEnv(), stdout: "pipe", stderr: "ignore" });
  const said = (await new Response(p.stdout).text()).trimEnd().split("\n").at(-1) ?? "";
  let ends: { tests?: Record<string, TestEnd>; whys?: Record<string, string>; problem?: string } = {};
  try {
    ends = JSON.parse(said) as typeof ends;
  } catch {
    // It ended before it could say: that is the problem told below.
  }
  if (ends.tests && Object.keys(ends.tests).length) return { tests: ends.tests, whys: ends.whys };
  return { problem: ends.problem ? `${file} could not be loaded by unittest: ${ends.problem}` : `there is no pytest here, and unittest found no test in ${file}: the tests did not run` };
}
