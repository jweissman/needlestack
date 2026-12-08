use regex::{Regex, RegexSet};
use std::sync::LazyLock;

const VOCABULARY: &[(&str, &str)] = &[
    (r"\b(experience|ux|delight|feel)\b", "✨"),
    (r"\b(interface|ui|design|visual|theme|style)\b", "🎨"),
    (
        r"\b(viewport|view|views|display|screen|render|rendering|graphics)\b",
        "🖼️",
    ),
    (r"\b(navigation|nav|routing|route|routes|menu)\b", "🧭"),
    (r"\b(input|controls?|keyboard|gesture|interaction)\b", "🎛️"),
    (r"\b(accessibility|a11y)\b", "♿"),
    (r"\b(onboarding|welcome|tutorial|help)\b", "👋"),
    (r"\b(world|map|geography|place|places)\b", "🌍"),
    (r"\b(simulation|physics|engine)\b", "⚙️"),
    (r"\b(story|narrative|content|writing|text|copy)\b", "📖"),
    (
        r"\b(characters?|people|persons?|profiles?|users?|accounts?)\b",
        "👤",
    ),
    (r"\b(social|community|chat|messaging|messages|room)\b", "💬"),
    (r"\b(notifications?|alerts?)\b", "🔔"),
    (r"\b(search|discovery|find)\b", "🔍"),
    (r"\b(auth|authentication|login|identity|sessions?)\b", "🔑"),
    (
        r"\b(security|trust|privacy|safety|permissions?|authority)\b",
        "🛡️",
    ),
    (r"\b(payments?|billing|commerce|checkout|pricing)\b", "💳"),
    (
        r"\b(data|database|storage|store|persistence|models?)\b",
        "🗄️",
    ),
    (
        r"\b(api|integrations?|interop|protocol|connectors?)\b",
        "🔌",
    ),
    (r"\b(network|sync|realtime|transport)\b", "🌐"),
    (r"\b(performance|speed|latency|budget|budgets)\b", "⚡"),
    (
        r"\b(analytics|metrics|measures?|insight|insights|stats|reports?)\b",
        "📊",
    ),
    (
        r"\b(observation|observability|monitoring|telemetry|logging|recon)\b",
        "🔭",
    ),
    (
        r"\b(tests?|testing|proof|proofs|quality|checks?|verification|gates?)\b",
        "🧪",
    ),
    (r"\b(ci|build|builds|pipeline|tooling|tools)\b", "🛠️"),
    (
        r"\b(deploy|deployment|release|releases|landing|ship|shipping)\b",
        "🛬",
    ),
    (r"\b(runtime|runner|runners|execution)\b", "⚙️"),
    (
        r"\b(platform|infrastructure|infra|foundation|foundations|core)\b",
        "🧱",
    ),
    (r"\b(agents?|automation|bots?|ai|assistants?)\b", "🤖"),
    (
        r"\b(coordination|orchestration|planning|plan|roadmap|scheduling)\b",
        "🗂️",
    ),
    (r"\b(orientation|overview|dashboard)\b", "🧭"),
    (r"\b(register|issues?|backlog|tracker|tickets?)\b", "📋"),
    (r"\b(docs?|documentation|knowledge|guides?)\b", "📚"),
    (r"\b(mobile|ios|android)\b", "📱"),
    (r"\b(audio|sound|music|voice)\b", "🔊"),
    (r"\b(media|images?|video|photos?)\b", "🎞️"),
    (r"\b(files?|uploads?|assets?)\b", "📁"),
    (r"\b(settings|configuration|config|preferences)\b", "⚙️"),
    (r"\b(admin|administration|operations|ops|support)\b", "🧰"),
    (r"\b(game|games|play|gameplay)\b", "🎮"),
    (r"\b(economy|resources|inventory)\b", "🪙"),
    (r"\b(pals?|postbox|friends?|mascots?)\b", "🐾"),
    (r"\b(haystack|appliance)\b", "🧰"),
    (r"\b(needle|tower)\b", "🪡"),
];

pub fn suggest(title: &str) -> Option<&'static str> {
    static PATTERNS: LazyLock<RegexSet> =
        LazyLock::new(|| RegexSet::new(VOCABULARY.iter().map(|(pattern, _)| *pattern)).unwrap());
    let title = title.to_lowercase();
    PATTERNS
        .matches(&title)
        .iter()
        .next()
        .map(|index| VOCABULARY[index].1)
}

pub fn written(title: &str) -> (&str, Option<&str>) {
    static PICTOGRAPH: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s*|\s*(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)$").unwrap()
    });
    if let Some(parts) = PICTOGRAPH.captures(title) {
        let matched = parts.get(0).unwrap();
        let other = if matched.start() == 0 {
            &title[matched.end()..]
        } else {
            &title[..matched.start()]
        };
        let emoji = parts.get(1).or(parts.get(2)).map(|emoji| emoji.as_str());
        (other.trim(), emoji)
    } else {
        (title, None)
    }
}
