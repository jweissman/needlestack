// System notifications through Pals.app, a tiny notifier built from
// notifier/Pals.swift into the postbox on first use. Clicking a notification
// opens the pals page at the message it announced. No AppleScript: a script
// notification opens Script Editor when clicked.

import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = new URL("../notifier/Pals.swift", import.meta.url).pathname;

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>dev.needlestack.pals</string>
<key>CFBundleName</key><string>Pals</string>
<key>CFBundleDisplayName</key><string>Pals</string>
<key>CFBundleExecutable</key><string>Pals</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1</string>
<key>LSUIElement</key><true/>
</dict></plist>
`;

export const appPath = (home: string) => join(home, "Pals.app");

/** Builds Pals.app into the postbox if it is missing or older than its source. Returns its path, or why not. */
export function ensureNotifier(home: string): { app?: string; error?: string } {
  if (process.platform !== "darwin") return { error: "system notifications are macOS-only for now" };
  const app = appPath(home);
  const bin = join(app, "Contents", "MacOS", "Pals");
  if (existsSync(bin) && statSync(bin).mtimeMs >= statSync(SOURCE).mtimeMs) return { app };
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(app, "Contents", "Info.plist"), PLIST);
  const build = Bun.spawnSync(["swiftc", "-O", "-o", bin, SOURCE], { stderr: "pipe" });
  if (build.exitCode !== 0) return { error: `could not build Pals.app (swiftc): ${build.stderr.toString().trim().split("\n").at(-1)}` };
  Bun.spawnSync(["codesign", "-s", "-", "--force", app], { stderr: "pipe" });
  return { app };
}

export interface Notice {
  title: string;
  subtitle?: string;
  body: string;
  /** Opened when the notification is clicked. */
  url?: string;
}

/** Posts a notification. The first time, macOS asks the person to allow Pals. */
export function notify(home: string, n: Notice): { ok: boolean; note?: string } {
  const { app, error } = ensureNotifier(home);
  if (!app) return { ok: false, note: error };
  const args = ["--title", n.title, "--subtitle", n.subtitle ?? "", "--body", n.body.slice(0, 400), ...(n.url ? ["--url", n.url] : [])];
  const r = Bun.spawnSync([join(app, "Contents", "MacOS", "Pals"), ...args], { stderr: "pipe", timeout: 15_000 });
  if (r.exitCode === 0) return { ok: true };
  if (r.exitCode === 3) {
    // Not yet allowed: launching through LaunchServices lets macOS ask the person.
    Bun.spawnSync(["open", "-n", "-g", app, "--args", ...args]);
    return { ok: false, note: "allow notifications for Pals (macOS asks once; or System Settings › Notifications › Pals)" };
  }
  return { ok: false, note: r.stderr.toString().trim() || `Pals exited ${r.exitCode}` };
}

/** Where the pals page lives: PALS_URL, else pals view's default port. */
export const pageUrl = () => (process.env.PALS_URL ?? "http://127.0.0.1:7428").replace(/\/$/, "");
