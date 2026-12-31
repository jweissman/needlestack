// The words a text can be found by (NS-366): the `term` table is made of these, and a question's own words are cut the same way.

import { keptByText } from "./stays.ts";

const COMMON = new Set("the and for with that this from are not its into when than then which has have was one two each per only also but can all any them they what how who where why does will would should other more most same some such never every".split(" "));

/** The words of a text, once each, lower case, plurals cut to their singular; words that say nothing of what it is about are left out. */
export const termsOf = keptByText((text: string): string[] => [...new Set((text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !COMMON.has(w)).map((w) => w.replace(/ies$/, "y").replace(/([^s])s$/, "$1")))]);
