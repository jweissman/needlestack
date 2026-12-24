import { expect, spyOn, test } from "bun:test";
import { answer } from "./report.ts";

async function printed(f: () => Promise<unknown>) {
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    return { value: await f(), lines: log.mock.calls.map((c) => c.join(" ")) };
  } finally {
    log.mockRestore();
  }
}

test("a report is JSON under --json and its page otherwise, with one exit code", async () => {
  let made = 0;
  const r = { data: [{ id: "a" }], page: () => (made++, "one line"), exit: 1 };
  expect(await printed(() => answer(r, { json: true }))).toEqual({ value: 1, lines: [JSON.stringify(r.data, null, 2)] });
  expect(made).toBe(0);
  expect(await printed(() => answer(r, { json: false }))).toEqual({ value: 1, lines: ["one line"] });
});

test("a frame is drawn, and a word that is none of it is no use of the command", async () => {
  const page = () => ({ name: "THINGS", about: "here", aspects: [{ name: "one", value: "1 thing" }] });
  const drawn = await printed(() => answer({ page }, { json: false }));
  expect(drawn.value).toBe(0);
  expect(drawn.lines.join("\n")).toContain("1 thing");
  expect(await printed(() => answer({ page, word: "two" }, { json: false }))).toEqual({ value: undefined, lines: [] });
});
