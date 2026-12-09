// Magpie's `tighten` capability for hs ratchets --update: rewrites the `held:` lines of spec/limits.mag to the better
// values hs asks for (HAYSTACK_REQUEST), and answers with the whole file. It only ever writes the line it was asked for.
const request = JSON.parse(process.env.HAYSTACK_REQUEST ?? "{}") as { op?: string; ratchets?: { to: number; file: string; line: number }[] };
if (request.op !== "tighten") {
  console.log(JSON.stringify({ schema: 1, error: "only tighten is understood" }));
} else {
  const lines = (await Bun.file("spec/limits.mag").text()).split("\n");
  for (const r of request.ratchets ?? []) lines[r.line - 1] = lines[r.line - 1]!.replace(/held:\s*\S+/, `held: ${r.to}`);
  console.log(JSON.stringify({ schema: 1, files: [{ path: "spec/limits.mag", next: lines.join("\n") }] }));
}
