export type Entry = { account: string; amount: number };
export const balance = (entries: Entry[]) => entries.reduce((s, e) => s + e.amount, 0);
export const post = (from: string, to: string, amount: number): Entry[] => [
  { account: from, amount: -amount },
  { account: to, amount },
];
export const accounts = (entries: Entry[]) => [...new Set(entries.map((e) => e.account))].sort();
