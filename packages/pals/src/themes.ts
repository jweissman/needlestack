// Themes: how a space looks, in the terminal and on the page alike. A pal with the theme power may set one
// (THEME: dusk); a person may too (/theme dusk). A theme is a handful of colours, nothing more.

export type RGB = [number, number, number];

export interface Theme {
  name: string;
  /** One line on the mood, shown when it is chosen. */
  mood: string;
  /** The input box, the chevron, the header mark. */
  accent: RGB;
  /** Hairlines and the frame around the room. */
  frame: RGB;
  /** Quiet text: times, markers, hints. */
  quiet: RGB;
  /** The page's background, and the tint behind the header and tray in a terminal. */
  ground: RGB;
  /** A second colour the rules blend toward. */
  glow: RGB;
}

export const THEMES: Record<string, Theme> = {
  daylight: { name: "daylight", mood: "clear and bright", accent: [120, 150, 255], frame: [88, 96, 128], quiet: [128, 134, 150], ground: [22, 24, 32], glow: [150, 200, 255] },
  meadow: { name: "meadow", mood: "green and unhurried", accent: [110, 200, 120], frame: [80, 112, 86], quiet: [124, 144, 126], ground: [18, 26, 20], glow: [230, 210, 110] },
  dusk: { name: "dusk", mood: "violet, a lamp on", accent: [190, 140, 255], frame: [104, 86, 136], quiet: [140, 128, 160], ground: [26, 20, 34], glow: [255, 150, 170] },
  harbour: { name: "harbour", mood: "sea air and rope", accent: [70, 190, 200], frame: [64, 104, 120], quiet: [120, 142, 150], ground: [16, 24, 30], glow: [110, 140, 255] },
  ember: { name: "ember", mood: "a fire going", accent: [255, 140, 70], frame: [128, 84, 64], quiet: [156, 132, 120], ground: [30, 20, 16], glow: [255, 210, 110] },
  frost: { name: "frost", mood: "cold and very clean", accent: [170, 220, 255], frame: [104, 124, 140], quiet: [146, 158, 170], ground: [20, 24, 28], glow: [220, 230, 255] },
};

export const DEFAULT_THEME = "daylight";

export const themeOf = (name?: string): Theme => THEMES[name ?? ""] ?? THEMES[DEFAULT_THEME]!;
export const hexOf = (c: RGB) => `#${c.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
