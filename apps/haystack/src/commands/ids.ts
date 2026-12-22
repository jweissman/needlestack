// Commands compose (NS-663): --ids prints a listing's ids alone, one a line, and `-` where a command takes ids reads them
// from stdin, so `hs register --state open --ids | hs register show -` works. Both are done once, here, at dispatch: a
// listing declares only where its --json keeps the ids (Command.ids).

/** The strings at a dotted path of a JSON answer, through every list on the way; `**` is any depth. Undefined when the path is not in it. */
export function idsAt(answer: unknown, path: string): string[] | undefined {
  const [head, ...rest] = path.split(".");
  if (Array.isArray(answer)) return answer.flatMap((x) => idsAt(x, path) ?? []);
  if (!head) return typeof answer === "string" ? [answer] : undefined;
  if (typeof answer !== "object" || answer === null) return undefined;
  if (head === "**") {
    const here = idsAt(answer, rest.join("."));
    const below = Object.values(answer).flatMap((v) => (typeof v === "object" ? idsAt(v, path) ?? [] : []));
    return [...(here ?? []), ...below];
  }
  return head in answer ? idsAt((answer as Record<string, unknown>)[head], rest.join(".")) : undefined;
}

/** Runs `f` with what it prints to stdout kept instead: one line of `out` for each print. */
export async function captured<T>(f: () => Promise<T>): Promise<{ value: T; out: string }> {
  const lines: string[] = [];
  const [log, write] = [console.log, process.stdout.write];
  console.log = (...a: unknown[]) => void lines.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  process.stdout.write = ((s: string | Uint8Array) => (lines.push(typeof s === "string" ? s.replace(/\n$/, "") : new TextDecoder().decode(s)), true)) as typeof process.stdout.write;
  try {
    return { value: await f(), out: lines.join("\n") };
  } finally {
    console.log = log;
    process.stdout.write = write;
  }
}

/** The words with `-` replaced by the ids in `text`: the first word of each line, so a listing's own lines work as well as bare ids. */
export const withIds = (words: string[], text: string): string[] => {
  const ids = [...new Set(text.split("\n").map((l) => l.trim().split(/\s+/)[0]!).filter(Boolean))];
  return words.flatMap((w) => (w === "-" ? ids : [w]));
};
