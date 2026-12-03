// What a small local model actually sends, and what the harness makes of it (no network).

import { expect, test } from "bun:test";
import { leakedCall, stripChannelTokens } from "./pilots.ts";

// Verbatim shapes gpt-oss-20b produced through LM Studio on 2026-12-01.
const LEAKS = [
  `<|channel|>final <|constrain|>commentary to=functions.finish<|constrain|>json<|message|>{"summary":"All atlas pins hold in the current dirty revision.","outcome":"done"}`,
  `<|channel|>final <|constrain|>functions.finish<|channel|>commentary json<|message|>{"summary":"Open defects: NS-101","outcome":"done"}`,
];

test("a tool call gpt-oss leaked as harmony text is read back as the call", () => {
  expect(leakedCall(LEAKS[0]!)).toEqual({ function: { name: "finish", arguments: `{"summary":"All atlas pins hold in the current dirty revision.","outcome":"done"}` } });
  expect(leakedCall("NS-10 is next.")).toBeUndefined();
  expect(leakedCall(`to=functions.finish<|message|>{not json`)).toBeUndefined();
});

test("the shorter leak without to= is read back too; plain text loses only control tokens", () => {
  expect(leakedCall(LEAKS[1]!)?.function.name).toBe("finish");
  expect(stripChannelTokens("<|channel|>final<|message|>NS-10 is next.")).toBe("NS-10 is next.");
  expect(stripChannelTokens("plain answer")).toBe("plain answer");
});
