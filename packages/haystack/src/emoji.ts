// A small vocabulary of faces for the groupings software projects tend to
// have, so an atlas reads "EXPERIENCE ✨" at a glance. The first keyword found
// in a title wins; an emoji written in the heading always wins over this.

const VOCABULARY: [RegExp, string][] = [
  [/\b(experience|ux|delight|feel)\b/, "✨"],
  [/\b(interface|ui|design|visual|theme|style)\b/, "🎨"],
  [/\b(viewport|view|views|display|screen|render|rendering|graphics)\b/, "🖼️"],
  [/\b(navigation|nav|routing|route|routes|menu)\b/, "🧭"],
  [/\b(input|controls?|keyboard|gesture|interaction)\b/, "🎛️"],
  [/\b(accessibility|a11y)\b/, "♿"],
  [/\b(onboarding|welcome|tutorial|help)\b/, "👋"],
  [/\b(world|map|geography|place|places)\b/, "🌍"],
  [/\b(simulation|physics|engine)\b/, "⚙️"],
  [/\b(story|narrative|content|writing|text|copy)\b/, "📖"],
  [/\b(characters?|people|persons?|profiles?|users?|accounts?)\b/, "👤"],
  [/\b(social|community|chat|messaging|messages|room)\b/, "💬"],
  [/\b(notifications?|alerts?)\b/, "🔔"],
  [/\b(search|discovery|find)\b/, "🔍"],
  [/\b(auth|authentication|login|identity|sessions?)\b/, "🔑"],
  [/\b(security|trust|privacy|safety|permissions?|authority)\b/, "🛡️"],
  [/\b(payments?|billing|commerce|checkout|pricing)\b/, "💳"],
  [/\b(data|database|storage|store|persistence|models?)\b/, "🗄️"],
  [/\b(api|integrations?|interop|protocol|connectors?)\b/, "🔌"],
  [/\b(network|sync|realtime|transport)\b/, "🌐"],
  [/\b(performance|speed|latency|budget|budgets)\b/, "⚡"],
  [/\b(analytics|metrics|measures?|insight|insights|stats|reports?)\b/, "📊"],
  [/\b(observation|observability|monitoring|telemetry|logging|recon)\b/, "🔭"],
  [/\b(tests?|testing|proof|proofs|quality|checks?|verification|gates?)\b/, "🧪"],
  [/\b(ci|build|builds|pipeline|tooling|tools)\b/, "🛠️"],
  [/\b(deploy|deployment|release|releases|landing|ship|shipping)\b/, "🛬"],
  [/\b(runtime|runner|runners|execution)\b/, "⚙️"],
  [/\b(platform|infrastructure|infra|foundation|foundations|core)\b/, "🧱"],
  [/\b(agents?|automation|bots?|ai|assistants?)\b/, "🤖"],
  [/\b(coordination|orchestration|planning|plan|roadmap|scheduling)\b/, "🗂️"],
  [/\b(orientation|overview|dashboard)\b/, "🧭"],
  [/\b(register|issues?|backlog|tracker|tickets?)\b/, "📋"],
  [/\b(docs?|documentation|knowledge|guides?)\b/, "📚"],
  [/\b(mobile|ios|android)\b/, "📱"],
  [/\b(audio|sound|music|voice)\b/, "🔊"],
  [/\b(media|images?|video|photos?)\b/, "🎞️"],
  [/\b(files?|uploads?|assets?)\b/, "📁"],
  [/\b(settings|configuration|config|preferences)\b/, "⚙️"],
  [/\b(admin|administration|operations|ops|support)\b/, "🧰"],
  [/\b(game|games|play|gameplay)\b/, "🎮"],
  [/\b(economy|resources|inventory)\b/, "🪙"],
  [/\b(haystack|appliance)\b/, "🧰"],
  [/\b(needle|tower)\b/, "🪡"],
];

const PICTOGRAPH = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s*|\s*(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)$/u;

/** Splits an emoji the author wrote at either end of a title from the title. */
export function writtenEmoji(title: string): { title: string; emoji?: string } {
  const m = PICTOGRAPH.exec(title);
  if (!m) return { title };
  return { title: title.replace(m[0], "").trim(), emoji: m[1] ?? m[2] };
}

export function emojiFor(title: string): string | undefined {
  const t = title.toLowerCase();
  for (const [re, emoji] of VOCABULARY) if (re.test(t)) return emoji;
  return undefined;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const WIDE = /\p{Extended_Pictographic}|[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;

/** Terminal columns a string occupies: emoji and wide CJK take two. */
export function displayWidth(s: string): number {
  let w = 0;
  for (const { segment } of segmenter.segment(s)) w += WIDE.test(segment) ? 2 : 1;
  return w;
}

/** padEnd by display width. */
export function padTo(s: string, width: number): string {
  return s + " ".repeat(Math.max(0, width - displayWidth(s)));
}
