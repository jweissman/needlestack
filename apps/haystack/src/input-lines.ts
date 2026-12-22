/** The trimmed, non-empty lines of a stream as they arrive, the last one even without its newline: a request per line (hs mcp, hs kernel). */
export async function* inputLines(input: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of input) {
    const lines = (buffered + decoder.decode(chunk, { stream: true })).split("\n");
    buffered = lines.pop()!;
    for (const l of lines) if (l.trim()) yield l.trim();
  }
  if (buffered.trim()) yield buffered.trim();
}
