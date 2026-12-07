// When a pal wakes, in words (NS-182): the page and the terminal say it the same way. Pure, so the page can bundle it.

/** "every hour from 9:00 to 17:00, on weekdays" for "0 9-17 * * 1-5"; the cron itself only when it has no words yet. */
export function schedule(cron?: string): string {
  if (!cron) return "when you talk to it";
  const [m, h, dom, mon, dow] = cron.split(/\s+/);
  const days = dow === "1-5" ? "on weekdays" : dow === "0,6" || dow === "6,0" ? "at weekends" : dow === "*" ? "every day" : `on days ${dow}`;
  if (m === "0" && h === "*" && dom === "*" && mon === "*") return `every hour, ${days}`;
  if (m === "0" && /^\d+-\d+$/.test(h!) && dom === "*" && mon === "*") {
    const [a, b] = h!.split("-");
    return `every hour from ${a}:00 to ${b}:00, ${days}`;
  }
  if (/^\d+$/.test(m!) && /^\d+$/.test(h!) && dom === "*" && mon === "*") return `at ${h}:${m!.padStart(2, "0")}, ${days}`;
  if (/^\*\/\d+$/.test(m!) && h === "*" && dom === "*" && mon === "*") return `every ${m!.slice(2)} minutes, ${days}`;
  return `on a schedule (${cron})`;
}
