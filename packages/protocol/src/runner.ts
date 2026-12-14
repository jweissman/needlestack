// The runner protocol (docs/runner-protocol.md): newline-delimited JSON between a
// coordinator and a Haystack runner. There is deliberately no shell method.

export const PROTOCOL_VERSION = 1;

export interface InputSpec {
  description: string;
  /** When present, any other value is refused. */
  values?: string[];
}

export interface CapabilityAd {
  name: string;
  description?: string;
  permissions: string[];
  intrinsic: boolean;
  inputs?: Record<string, InputSpec>;
}

export interface Hello {
  type: "hello";
  protocol: number;
  runner: string;
  project: string;
  revision: string;
  capabilities: CapabilityAd[];
  slots: number;
  agents?: { name: string; description?: string; permissions: string[] }[];
}

export interface RunRequest {
  type: "run";
  id: string;
  job?: string;
  run: string;
  capability: string;
  revision?: string;
  inputs?: Record<string, string>;
}

export interface CancelRequest {
  type: "cancel";
  run: string;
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

export type RunnerMessage = Hello | RunEvent | Receipt;
export type CoordinatorMessage = RunRequest | CancelRequest;

export function encode(message: RunnerMessage | CoordinatorMessage): string {
  return `${JSON.stringify(message)}\n`;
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
