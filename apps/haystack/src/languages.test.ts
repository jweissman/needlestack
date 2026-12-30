// Pins beyond JavaScript (NS-288): what a pin may name in pytest, Go and RSpec files, read quasi-statically; pytest
// results read from its JUnit report; other languages say a provider can vouch for them.
import { expect, test } from "bun:test";
import { declaredTestsIn, pytestResults } from "./pins.ts";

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
