// Phases: say what hs is doing when it takes a while (NS-267). On a large repository, a silent minute looks like a
// hang; a quick command says nothing. A phase speaks on stderr only once it has run past `after`, and then says how
// long it took, so stdout (and --json) stay clean.

export interface PhaseOptions {
  /** Milliseconds before a phase announces itself (default 1000; HS_PHASES=all announces every phase). */
  after?: number;
  write?: (line: string) => void;
  /** Where a person watches, the line is kept to itself and counts the seconds (NS-943): given what to put there, with no end of line. */
  live?: (text: string) => void;
}

/** The waits that go on, the innermost last. One line shows the innermost that has spoken, whichever spoke first (NS-989). */
const waits: { spoken: boolean }[] = [];
const TICK = 250;

/** The terminal's own line, written over. One wider than the terminal would leave a line behind each time. */
const overwrite = process.stderr.isTTY && process.env.TERM !== "dumb" ? (text: string) => void process.stderr.write(`\r\x1b[K${text.slice(0, (process.stderr.columns || 80) - 1)}`) : undefined;

/** A phase for a person who waits. A script's stderr stays empty, however slow the machine is that day. */
export const waiting = <T>(label: string, work: () => Promise<T>): Promise<T> => (process.stderr.isTTY || process.env.HS_PHASES === "all" ? phase(label, work, process.env.HS_PHASES === "all" ? {} : { after: Math.max(400, 600 - performance.now()) }) : work()); // the second is counted from when hs started

export async function phase<T>(label: string, work: () => Promise<T> | T, o: PhaseOptions = {}): Promise<T> {
  const live = o.live ?? (o.write ? undefined : overwrite);
  const write = o.write ?? ((line: string) => process.stderr.write(`${line}\n`));
  const after = o.after ?? (process.env.HS_PHASES === "all" ? 0 : 1000);
  const started = performance.now();
  let said = false;
  let ticking: ReturnType<typeof setInterval> | undefined;
  const mine = { spoken: false };
  waits.push(mine);
  const show = () => void (waits.findLast((w) => w.spoken) === mine && live!(`hs: ${label}… ${Math.floor((performance.now() - started) / 1000)}s`));
  const say = () => {
    said = true;
    if (!live) return write(`hs: ${label}…`);
    mine.spoken = true;
    show();
    ticking = setInterval(show, TICK);
  };
  const timer = after <= 0 ? (say(), undefined) : setTimeout(say, after);
  try {
    return await work();
  } finally {
    clearTimeout(timer);
    clearInterval(ticking);
    waits.splice(waits.indexOf(mine), 1);
    if (mine.spoken) live!("");
    if (said) write(`hs: ${label}: ${((performance.now() - started) / 1000).toFixed(1)}s`);
  }
}

/** For a loop that opens thousands of files: `await pause()` lets whatever waits have its turn, every tenth of a second, so that a line which counts the seconds goes on (NS-943). */
export function pauses(every = 100): () => Promise<void> | undefined {
  let last = performance.now();
  return () => {
    if (performance.now() - last < every) return undefined;
    return Bun.sleep(0).then(() => void (last = performance.now()));
  };
}
