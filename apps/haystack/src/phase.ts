// Phases: say what hs is doing when it takes a while (NS-267). On a large repository, a silent minute looks like a
// hang; a quick command says nothing. A phase speaks on stderr only once it has run past `after`, and then says how
// long it took, so stdout (and --json) stay clean.

export interface PhaseOptions {
  /** Milliseconds before a phase announces itself (default 1000; HS_PHASES=all announces every phase). */
  after?: number;
  write?: (line: string) => void;
}

export async function phase<T>(label: string, work: () => Promise<T> | T, o: PhaseOptions = {}): Promise<T> {
  const write = o.write ?? ((line: string) => process.stderr.write(`${line}\n`));
  const after = o.after ?? (process.env.HS_PHASES === "all" ? 0 : 1000);
  const started = performance.now();
  let said = false;
  const say = () => {
    said = true;
    write(`hs: ${label}…`);
  };
  const timer = after <= 0 ? (say(), undefined) : setTimeout(say, after);
  try {
    return await work();
  } finally {
    clearTimeout(timer);
    if (said) write(`hs: ${label}: ${((performance.now() - started) / 1000).toFixed(1)}s`);
  }
}
