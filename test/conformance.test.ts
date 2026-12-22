// NS-384: what hs answers is written down. The parity gate and CI ask the same of hsr.
import { expect, test } from "bun:test";
import { differs, missing, readCases } from "../scripts/conformance.ts";
import { join } from "node:path";

const HS = [process.execPath, join(import.meta.dir, "../bin/hs")];

test("hs answers every case of the contract as it is written", async () => {
  expect(await differs(HS, readCases())).toEqual([]);
}, 30_000);

test("every native command, filter and kernel operation has a case, and one that has none is named", () => {
  const cases = readCases();
  expect(missing(cases)).toEqual([]);
  expect(missing(cases.filter((c) => !("request" in c && c.request.op === "mission")))).toEqual(["kernel mission"]);
  expect(missing([])).toContain("hs lint --json");
});

test("an answer that is not the written one fails, and says where", async () => {
  const cases = readCases().filter((c) => "argv" in c && c.argv.join(" ") === "register");
  const [c] = structuredClone(cases);
  if (!c || !("argv" in c)) throw new Error("no case");
  c.stdout[0] = `${c.stdout[0]} `;
  const bad = await differs(HS, [c]);
  expect(bad).toHaveLength(1);
  expect(bad[0]).toMatchObject({ name: "hs register" });
  expect(bad[0]!.at).toStartWith("$.stdout[0]:");
}, 30_000);
