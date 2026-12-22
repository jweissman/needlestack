// What `hs register add` and `set` ask of this repository. An hs change is files, shown first and written together or not at all.
// An issue is not a file, so this changes nothing: it refuses, and hands back the `gh` command that would do it, to read and run.

const ask = JSON.parse(process.env.HAYSTACK_REQUEST ?? "{}") as { op?: string; id?: string; item?: Record<string, string>; fields?: Record<string, string> };
const quoted = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const labels = (flag: string, x: Record<string, string | undefined>) => [x.kind === "defect" && "bug", x.pri, x.capability && `area: ${x.capability}`].filter(Boolean).map((l) => ` ${flag} ${quoted(String(l))}`).join("");

let command: string | undefined;
if (ask.op === "add" && ask.item) command = `gh issue create --title ${quoted(ask.item.what!)} --body ''${labels("--label", ask.item)}`;
const number = /^GH-(\d+)$/.exec(ask.id ?? "")?.[1];
if (ask.op === "set" && number && ask.fields) {
  const { state, reason, what } = ask.fields;
  const comment = reason ? ` --comment ${quoted(reason)}` : "";
  if (state && /^(open|reopened)$/.test(state)) command = `gh issue reopen ${number}${comment}`;
  else if (state === "held") command = `gh issue edit ${number} --add-label blocked`;
  else if (state) command = `gh issue close ${number} --reason ${state === "wontfix" ? "'not planned'" : "completed"}${comment}`;
  else command = `gh issue edit ${number}${what ? ` --title ${quoted(what)}` : ""}${labels("--add-label", ask.fields)}`;
}
console.log(JSON.stringify({ schema: 1, error: command ? `the issues are on GitHub; run: ${command}` : "say which issue, as GH-12" }));
