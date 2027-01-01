// Pins beyond JavaScript (NS-288): what a pin may name in pytest, Go and RSpec files, read quasi-statically; pytest
// results read from its JUnit report; other languages say a provider can vouch for them.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declaredTestsIn, pytestResults } from "./pins.ts";
import { endOf } from "./test-ends.ts";
import { runUnittest } from "./unittest.ts";

const names = (file: string, src: string) => [...(declaredTestsIn(file, src) ?? new Map()).entries()].map(([n, t]) => `${n}${t.disabled ? " (off)" : ""}`);

test("pytest: test functions, Test classes' methods as Class > method, and skip marks", () => {
  const src = `import pytest
from heron import price

def test_a_dozen_is_a_tenth_off():
    assert price("eel", 12) == 5400

@pytest.mark.skip(reason="later")
def test_mackerel():
    pass

def helper():
    def test_inner():  # not collected: nested in a helper
        pass

class TestUnknownFish:
    def test_is_refused(self):
        pass

    def not_a_test(self):
        pass

@pytest.mark.skip
class TestLater:
    def test_one(self):
        pass

async def test_async_ok():
    pass
`;
  expect(names("tests/test_price.py", src)).toEqual(["test_a_dozen_is_a_tenth_off", "test_mackerel (off)", "TestUnknownFish > test_is_refused", "TestLater > test_one (off)", "test_async_ok"]);
});

test("Go: func TestX(t *testing.T); RSpec: describe, context and it, nested, with xit and xdescribe off", () => {
  expect(names("price_test.go", "package heron\n\nfunc TestDozen(t *testing.T) {\n\tt.Run(\"eel\", func(t *testing.T) {})\n}\nfunc helper(t *testing.T) {}\nfunc TestCod(tt *testing.T) {}\n")).toEqual(["TestDozen", "TestCod"]);
  const rb = `RSpec.describe Basket do
  describe "prices" do
    it "takes a tenth off a dozen" do
    end
    xit "prices mackerel" do
    end
    context 'when the fish is unknown' do
      it "refuses it" do
      end
    end
  end
  xdescribe "later" do
    it "is off" do
    end
  end
end
`;
  expect(names("spec/basket_spec.rb", rb)).toEqual([
    "Basket > prices > takes a tenth off a dozen",
    "Basket > prices > prices mackerel (off)",
    "Basket > prices > when the fish is unknown > refuses it",
    "Basket > later > is off (off)",
  ]);
  // A language hs cannot read is not "no such test": it is a job for a provider.
  expect(declaredTestsIn("Spec.hs", "main = pure ()")).toBeUndefined();
});

test("pytest's JUnit report: passed, failed, skipped, and a parametrized one that is as its worst case", () => {
  const xml = `<testsuites><testsuite name="pytest">
<testcase classname="tests.test_price" name="test_a_dozen_is_a_tenth_off" time="0.01"/>
<testcase classname="tests.test_price.TestUnknownFish" name="test_is_refused" time="0.01"><failure message="boom">x</failure></testcase>
<testcase classname="tests.test_price" name="test_mackerel" time="0"><skipped message="later"/></testcase>
<testcase classname="tests.test_price" name="test_each[cod]" time="0"/>
<testcase classname="tests.test_price" name="test_some[cod]" time="0"><failure message="boom">x</failure></testcase>
<testcase classname="tests.test_price" name="test_some[eel]" time="0"/>
</testsuite></testsuites>`;
  expect(pytestResults(xml)).toEqual({ test_a_dozen_is_a_tenth_off: "passed", "TestUnknownFish > test_is_refused": "failed", test_mackerel: "skipped", test_each: "passed", test_some: "failed" });
});

const TESTCASE = `import unittest
from litres import litres

class LitresTest(unittest.TestCase):
    def test_two_coats(self):
        self.assertEqual(litres(20, 2), 4)
    def test_no_wall(self):
        self.assertEqual(litres(0), 1)
    @unittest.skip("later")
    def test_later(self):
        pass
    def helper(self):
        pass

class Helper:
    def test_not_one(self):
        pass
`;

test("a unittest TestCase's methods are tests, whatever the class is called (NS-1114)", () => {
  expect([...declaredTestsIn("tests/test_litres.py", TESTCASE)!.keys()]).toEqual(["LitresTest > test_two_coats", "LitresTest > test_no_wall", "LitresTest > test_later"]);
  // Pytest names the module and the class: with the file known, a class is one whatever its name.
  const xml = `<testcase classname="tests.test_litres.LitresTest" name="test_two_coats"/><testcase classname="tests.test_litres" name="test_alone"/>`;
  expect(pytestResults(xml, "tests/test_litres.py")).toEqual({ "LitresTest > test_two_coats": "passed", test_alone: "passed" });
});

test("a test of a class is found by the name that unittest prints too, and a file's name is no such name (NS-1133)", () => {
  const ran = { "LitresTest > test_two_coats": "passed", "reads a.test.ts": "failed", test_alone: "passed" } as const;
  expect([endOf(ran, "LitresTest.test_two_coats"), endOf(ran, "LitresTest.test_three"), endOf(ran, "a.test_alone"), endOf(ran, "reads a test.ts")]).toEqual(["passed", undefined, undefined, undefined]);
});

test.skipIf(!Bun.which("python3"))("where there is no pytest a TestCase is run by unittest, and a file that cannot be loaded says why (NS-1114)", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-unittest-"));
  try {
    mkdirSync(join(root, "tests"));
    writeFileSync(join(root, "litres.py"), "def litres(m2, coats=1):\n    return -(-m2 * coats // 10)\n");
    writeFileSync(join(root, "tests/test_litres.py"), TESTCASE);
    expect(await runUnittest(root, "tests/test_litres.py")).toEqual({ tests: { "LitresTest > test_later": "skipped", "LitresTest > test_no_wall": "failed", "LitresTest > test_two_coats": "passed" }, whys: { "LitresTest > test_no_wall": "AssertionError: 0 != 1" } });
    expect(existsSync(join(root, "tests/__pycache__"))).toBe(false);
    writeFileSync(join(root, "tests/test_none.py"), "def test_alone():\n    assert True\n");
    expect((await runUnittest(root, "tests/test_none.py")).problem).toContain("unittest found no test in tests/test_none.py");
    writeFileSync(join(root, "tests/test_bad.py"), "import nowhere_at_all\n");
    expect((await runUnittest(root, "tests/test_bad.py")).problem).toContain("No module named 'nowhere_at_all'");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an option that switches a test off is read, as node's runner has it; one that is reckoned is the run's to say", () => {
  const names = declaredTestsIn("a.test.js", `test("a", { skip: true }, () => {});
test("b", { timeout: 5, todo: "later" }, () => {});
describe("c", { skip: 'no lamp' }, () => { it("in it", () => {}); });
test("on", { skip: false }, () => {});
test("when", { skip: !built }, () => {});
test("body", () => { const o = { skip: true }; });`)!;
  expect([...names].filter(([, t]) => t.disabled).map(([n]) => n)).toEqual(["a", "b", "c > in it"]);
  expect(names.size).toBe(6);
});
