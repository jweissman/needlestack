// Pals.app: posts one notification and, when it is clicked, opens its URL (the
// pals page, at that message). Launched with --body (and --title, --subtitle,
// --url) it posts and quits; launched by a click, it opens the URL and quits.
import Cocoa
import UserNotifications

final class Delegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
  func applicationWillFinishLaunching(_ n: Notification) {
    UNUserNotificationCenter.current().delegate = self
  }

  func applicationDidFinishLaunching(_ n: Notification) {
    let args = CommandLine.arguments
    func arg(_ key: String) -> String? {
      guard let i = args.firstIndex(of: key), i + 1 < args.count else { return nil }
      return args[i + 1]
    }
    guard let body = arg("--body") else {
      // Opened by a click (or by hand): the response arrives through the delegate; quit if it does not.
      DispatchQueue.main.asyncAfter(deadline: .now() + 10) { NSApp.terminate(nil) }
      return
    }
    let center = UNUserNotificationCenter.current()
    center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
      guard granted else {
        FileHandle.standardError.write("notifications are not allowed for Pals (System Settings › Notifications)\n".data(using: .utf8)!)
        exit(3)
      }
      let content = UNMutableNotificationContent()
      content.title = arg("--title") ?? "pals"
      if let s = arg("--subtitle"), !s.isEmpty { content.subtitle = s }
      content.body = body
      if let u = arg("--url") { content.userInfo = ["url": u] }
      center.add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)) { error in
        if let error = error {
          FileHandle.standardError.write("\(error.localizedDescription)\n".data(using: .utf8)!)
          exit(1)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { exit(0) }
      }
    }
  }

  func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    if let u = r.notification.request.content.userInfo["url"] as? String, let url = URL(string: u) {
      NSWorkspace.shared.open(url)
    }
    done()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { NSApp.terminate(nil) }
  }

  func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    done([.banner, .sound])
  }
}

let app = NSApplication.shared
let delegate = Delegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
