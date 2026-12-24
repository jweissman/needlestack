// What a run emits and leaves: its events and its receipt. (The coordinator's side of the protocol left with needle.)

export interface InputSpec {
  description: string;
  /** When present, any other value is refused. */
  values?: string[];
}

export type EventKind = "started" | "notice" | "output" | "finding" | "refused";

export interface RunEvent {
  type: "event";
  run: string;
  seq: number;
  kind: EventKind;
  at: string;
  message?: string;
  data?: unknown;
}

/** "unknown" (NS-393): the check could not judge (a misconfigured requirement, a runner that left no report); never written as "failed". */
export type RunStatus = "passed" | "failed" | "unknown" | "refused" | "cancelled" | "error";

/** One thing hs lint says of the register, the atlas or .haystack. */
export interface LintIssue {
  level: "error" | "warning";
  where: string;
  rule: string;
  message: string;
}

export interface Receipt {
  type: "receipt";
  run: string;
  status: RunStatus;
  /** NS-360: a support task's declared effects and the digest of the definition used (version is that digest); absent where none declared. */
  capability: { name: string; version: string; source: string; effects?: string[]; definition?: string };
  revision: string;
  runner: string;
  started_at: string;
  finished_at: string;
  exit_code?: number;
  outputs: Record<string, unknown>;
  /** The tool that wrote it: hs's version and the revision it was built from (NS-273), so a pinned gate can say which. */
  tool?: { name: string; version: string; revision: string };
  /** Present when the receipt was produced outside any coordinator request. */
  /** direct: someone ran hs; requested: a coordinator asked; observation: needle looked; mcp: an MCP client (run_capability) asked, with named inputs only (NS-517); agent: run inside an agent's copy, not project truth. */
  origin?: "direct" | "requested" | "observation" | "agent" | "mcp";
}

/** Splits a byte stream into parsed NDJSON records. Malformed lines are surfaced, not dropped. */
export async function* decodeLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of stream) {
    buffered += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (line) yield parseLine(line);
    }
  }
  const rest = (buffered + decoder.decode()).trim();
  if (rest) yield parseLine(rest);
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return { type: "malformed", line };
  }
}
