// What a named report says of itself, and what an answer says of its reach (NS-770). Types alone: the reports are written against them, and plans.ts
// and asking.ts read them.

import type { ReportConfig } from "../../../packages/protocol/src/config.ts";

export type Value = string | number;

/** What a column holds: text or a number, with "?" where it can be empty; or one of these words. */
export type Cell = "text" | "number" | "text?" | "number?" | readonly string[];
/** A named report that says what it returns, so that another can take it. */
export interface Gold extends Readonly<ReportConfig> { readonly returns: Readonly<Record<string, Cell>> }

type Of<C> = C extends readonly (infer W)[] ? W : C extends "text" ? string : C extends "number" ? number : C extends "text?" ? string | null : number | null;
export type RowOf<G extends Gold> = { -readonly [K in keyof G["returns"]]: Of<G["returns"][K]> };

/** One thing said of an answer's reach. history: the same from any worktree; checkout: of these files, as they are now. missing: something it should rest on is not there. */
export interface Coverage { scope: "history" | "checkout"; of: string; missing: boolean; says: string }
