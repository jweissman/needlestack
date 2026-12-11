import { expect, test } from "bun:test";
import { commandForm, commandWay } from "../../../packages/protocol/src/index.ts";
import { shell } from "./execute.ts";

test("commandForm (NS-299): arrays and plain strings are argv; shell syntax is shell", () => {
  expect(commandForm(["echo", "a b"])).toEqual({ form: "argv", argv: ["echo", "a b"], how: "array" });
  expect(commandForm("bun test --timeout 20000")).toEqual({ form: "argv", argv: ["bun", "test", "--timeout", "20000"], how: "plain string" });
  for (const c of ["a | b", "a > f", "a && b", "a; b", "echo $HOME", "echo `x`", "ls *.ts", 'echo "x"', "echo 'x'", "A=1 bun test", "a\nb"]) expect(commandForm(c).form).toBe("shell");
  expect(commandWay("a | b")).toBe("shell (undeclared; lint warns)");
  expect(commandWay("a | b", true)).toBe("shell (shell = true)");
  expect(commandWay(["a"])).toBe("argv, no shell");
});

test("shell (NS-299): an argv array is spawned with no shell, so metacharacters are plain words", async () => {
  const r = await shell(["echo", "a;", "b", "$HOME", "|", "cat"], process.cwd(), {});
  expect(r.stdout.trim()).toBe("a; b $HOME | cat");
  const s = await shell("echo hi | cat", process.cwd(), {});
  expect(s.stdout.trim()).toBe("hi");
  const plain = await shell("echo plain words", process.cwd(), {});
  expect(plain.stdout.trim()).toBe("plain words");
});

test("catalog (NS-299): a support task says how it runs, which hs explain prints", async () => {
  const { resolve } = await import("./capabilities.ts");
  const config = { support: { a: { command: ["bun", "test"] }, b: { command: "x | y", shell: true }, c: { command: "x | y" } } };
  expect(resolve(config, "repo:a")!.runs).toBe("argv, no shell");
  expect(resolve(config, "repo:b")!.runs).toBe("shell (shell = true)");
  expect(resolve(config, "repo:c")!.runs).toBe("shell (undeclared; lint warns)");
});

test("shell (NS-299): a missing program reports not found (127) instead of crashing; a builtin string still runs", async () => {
  expect((await shell(["no-such-program-ns299"], process.cwd(), {})).exitCode).toBe(127);
  expect((await shell("no-such-program-ns299 x", process.cwd(), {})).exitCode).toBe(127);
  expect((await shell("exit 3", process.cwd(), {})).exitCode).toBe(3);
});
