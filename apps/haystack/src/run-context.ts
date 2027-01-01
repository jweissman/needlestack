// What a command hands to everything it runs: the repository, its configuration and what this run may do.

import type { HaystackConfig, Receipt } from "../../../packages/protocol/src/index.ts";
import type { Excuses, Flake } from "./flakes.ts";
import type { PassRecord } from "./measure.ts";
import type { Policy } from "./observation.ts";
import type { Item } from "./register.ts";

export interface RunContext {
  root: string;
  config: HaystackConfig;
  runner: string;
  revision: string;
  /** Ignore cached results and re-run every check. */
  fresh?: boolean;
  /** false: judge only. A requirement that needs a command is unknown, naming it, and the command is not run (NS-395). Default: run. */
  run?: boolean;
  /** true: a ratchet read from a support task starts no task (NS-836). One with no kept pass on these files is unknown, with its last reading and age. */
  still?: boolean | "where kept";
  /** Set by who will not wait: the long tasks that were not started, for them to run later (NS-932, putOff). */
  wanted?: Set<string>;
  /** The observation policy (observation.ts): a read observes, a command documented to collect says so. Default: collect. */
  policy?: Policy;
  /** The support tasks this gate run has already run, by name (NS-450): a task runs once however many requirements read it. Set by runGate. */
  tasks?: Map<string, Promise<TaskRun>>;
  /** Set by a landing: a test file that fails a suite may pass alone, and is then a flake (flakes.ts, NS-656). */
  excuses?: Excuses;
  /** Set by a landing: the machine's slot, kept for its whole gate. */
  slot?: import("./slots.ts").GateSlot;
  /** Set by hs check: a task that declares a report writes it, and what it says is kept here (NS-841). */
  reports?: import("./spec-report.ts").SuiteReport[];
  /** The work items of the mission whose targets are being judged, picked from the register (NS-756). */
  inScope?: (items: Item[]) => Promise<Item[]>;
  /** The .haystack text `config` came from, empty without one (NS-696): an acceptance names its digest. */
  configText?: string;
  /** NS-927: filled by measuring, for a gate run whose result carries no readings: what to say beside the verdict. */
  said?: Set<string>;
}

/** What one run of a support task left: its receipt (none when the cache answered) and its output, stdout and stderr together. */
export interface TaskRun {
  receipt?: Receipt;
  /** The whole output of a run; from the cache, the end of the passing run's. Undefined when a cached pass kept none. */
  output?: string;
  /** Answered from the cache, not run: the key's digest and the pass. */
  hit?: PassRecord;
  /** The cache key's globs, when the task declares cache_inputs. */
  globs?: string[];
  /** Read from this gate run's earlier run of the same task. */
  again?: boolean;
  /** The run failed, and every test that failed passed when its file ran alone (NS-656). */
  flakes?: Flake[];
}

/** Every entry of a .haystack table, or only the one named. */
export const named = <T>(entries: Record<string, T> | undefined, only?: string) =>
  Object.entries(entries ?? {}).filter(([name]) => !only || name === only);
