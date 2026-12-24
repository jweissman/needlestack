// NS-846: a command returns what it has to say and does not print it. Here it is drawn, or written as JSON, and gives its exit code.
// --ids reads that same JSON (cli.ts).

import { type Frame, show, type Worded } from "./frame.ts";

export interface Report {
  /** What --json prints. A report without it prints its page, --json or not. */
  data?: unknown;
  /** What the screen gets: a frame, or lines already laid out. It is made only when it is printed. */
  page: () => Frame | string | Promise<Frame | string>;
  /** For a frame: the command and its words, so that those the frame leaves out are offered. */
  of?: Worded;
  /** For a frame: the one aspect to open alone. */
  word?: string;
  /** 0 when not given. */
  exit?: number;
}

/** The exit code of what a command's `run` gave. A number has printed for itself, as commands not yet moved do. */
export async function answer(r: Report | number | undefined, call: { json: boolean }): Promise<number | undefined> {
  if (typeof r !== "object") return r;
  if (call.json && r.data !== undefined) console.log(JSON.stringify(r.data, null, 2));
  else {
    const page = await r.page();
    if (typeof page === "string") console.log(page);
    // A word that is none of the frame's is no use of the command.
    else if (show(page, r.of, r.word) === undefined) return undefined;
  }
  return r.exit ?? 0;
}
