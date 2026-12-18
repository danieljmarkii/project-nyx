// Share to Culprit (Links PR-11, CUL-3195; spec docs/nyx-links-requirements.md §3.3,
// criterion 16). The share extension's whole job: take ONE web address from Drive's,
// Dropbox's or Safari's share sheet, hand it to Culprit through the App Group, open Culprit.
// The app raises its *Add to which log?* sheet, and nothing is saved until the owner confirms
// there.
//
// WHAT IT NEVER DOES. It never reads anything but the shared address, never fetches it, never
// logs it (no NSLog/print of the address anywhere in this file), and never puts it in the URL
// that opens the app: an address can be the key to a private clip (§6). No React Native runs
// here: an extension has a tight memory limit, and a one-file hand-off needs none.
//
// BOUND TO THE SHARING ACCOUNT. The app keeps a random binding token in the App Group while an
// account is signed in (lib/sharedLink.ts `ensureShareBinding`) and deletes it at sign-out.
// The extension copies that token into the record; the app accepts the record only when the
// token is still this account's. No token means no one is signed in (or Culprit has not been
// opened since this build): the extension saves nothing and says so. An empty token is no
// token: the sign-out wipe blanks it before deleting the folder (CUL-3254). The extension never
// recreates the folder and reads the token again after writing, so a wipe landing mid-share
// leaves no record behind (CUL-3253).
//
// THE RECORD (lib/sharedLink.ts reads it, and its tests pin the same shape):
//   <App Group>/share/link.json  {"v":1,"token":"…","address":"https://…","at":<epoch ms>}
// One file; a second share replaces it. Written atomically, so the app never reads half.

import UIKit
import UniformTypeIdentifiers

@objc(ShareViewController)
class ShareViewController: UIViewController {
  // Filled in by plugins/withShareExtension.js from app.json, so the two never drift.
  let appGroupId = "<APP_GROUP_ID>"
  let openUrl = "<OPEN_URL>"

  // The folder and files, mirrored in lib/sharedLink.ts.
  let shareDir = "share"
  let bindingFile = "binding.json"
  let linkFile = "link.json"

  private var handled = false

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    view.isOpaque = false
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    if handled { return }
    handled = true
    Task { await self.handle() }
  }

  // MARK: - The one path

  private func handle() async {
    guard let container = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: appGroupId)
    else {
      say(Words.failedTitle, Words.failedBody)
      return
    }
    let dir = container.appendingPathComponent(shareDir, isDirectory: true)

    guard let token = readBindingToken(dir) else {
      say(Words.signInTitle, Words.signInBody)
      return
    }
    guard let address = await firstWebAddress() else {
      say(Words.notALinkTitle, Words.notALinkBody)
      return
    }
    guard writeRecord(dir, token: token, address: address) else {
      // The folder is never recreated here, so a write into a folder a sign-out just wiped
      // fails: with the token gone, that is the signed-out refusal, not a failed share.
      if readBindingToken(dir) == nil {
        say(Words.signInTitle, Words.signInBody)
      } else {
        say(Words.failedTitle, Words.failedBody)
      }
      return
    }
    // CUL-3253: a sign-out can wipe between the token read above and the write. Read the token
    // again: gone or changed, the record can never be taken, so it goes now rather than wait
    // for the next session-less start (lib/sharedLink.ts `clearSharedLinkWithoutSession`).
    guard readBindingToken(dir) == token else {
      try? FileManager.default.removeItem(at: dir.appendingPathComponent(linkFile))
      say(Words.signInTitle, Words.signInBody)
      return
    }
    // A nonce per share, so a second share while the sheet is up reaches the route as a new
    // share (it re-takes) rather than focusing the open sheet on the first clip. No address.
    guard let url = URL(string: "\(openUrl)&n=\(UUID().uuidString)") else {
      notOpened(dir)
      return
    }
    // The request completes only once iOS has answered the open: a refused open removes the
    // record and says so, never a silent dismiss with an address left waiting.
    openContainingApp(url) { opened in
      Task { @MainActor in
        if opened { self.finish() } else { self.notOpened(dir) }
      }
    }
  }

  /// Culprit did not open, so nothing will take the record: remove it rather than leave an
  /// address waiting in the App Group, and say so.
  private func notOpened(_ dir: URL) {
    try? FileManager.default.removeItem(at: dir.appendingPathComponent(linkFile))
    say(Words.notOpenedTitle, Words.notOpenedBody)
  }

  // MARK: - Reading the share

  /// The first http(s) address among the shared items. The activation rule admits one web URL
  /// only (plugins/withShareExtension.js), so plain text never reaches here; a file URL (a video
  /// from Photos, a document) is never one.
  private func firstWebAddress() async -> String? {
    let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
    let providers = items.flatMap { $0.attachments ?? [] }
    for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      if let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL,
         let address = webAddress(url.absoluteString) {
        return address
      }
    }
    return nil
  }

  /// A web address, or nil. The app checks it again with its one address rule
  /// (lib/linkAddress.ts); this only keeps a file path or a page of text out of the hand-off.
  private func webAddress(_ text: String) -> String? {
    if text.isEmpty || text.count > 2048 || text.contains(where: { $0.isWhitespace }) { return nil }
    guard let comps = URLComponents(string: text),
          let scheme = comps.scheme?.lowercased(),
          scheme == "https" || scheme == "http",
          let host = comps.host, !host.isEmpty
    else { return nil }
    return text
  }

  // MARK: - The App Group

  private func readBindingToken(_ dir: URL) -> String? {
    guard let data = try? Data(contentsOf: dir.appendingPathComponent(bindingFile)),
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let token = json["token"] as? String, !token.isEmpty
    else { return nil }
    return token
  }

  private func writeRecord(_ dir: URL, token: String, address: String) -> Bool {
    let record: [String: Any] = [
      "v": 1,
      "token": token,
      "address": address,
      "at": Int64(Date().timeIntervalSince1970 * 1000),
    ]
    // No createDirectory: the folder holds the token just read, so a missing folder means a
    // sign-out wiped it, and recreating it would let the record outlive the wipe (CUL-3253).
    do {
      let data = try JSONSerialization.data(withJSONObject: record)
      try data.write(to: dir.appendingPathComponent(linkFile), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return true
    } catch {
      return false
    }
  }

  // MARK: - Opening Culprit

  /// An extension has no `UIApplication.shared`; the host application is reached up the
  /// responder chain, the way share extensions that open their app do.
  private func openContainingApp(_ url: URL, done: @escaping (Bool) -> Void) {
    var responder: UIResponder? = self
    while let current = responder {
      if let application = current as? UIApplication {
        application.open(url, options: [:]) { opened in done(opened) }
        return
      }
      responder = current.next
    }
    done(false)
  }

  // MARK: - Saying so

  private func say(_ title: String, _ body: String) {
    Task { @MainActor in
      let alert = UIAlertController(title: title, message: body, preferredStyle: .alert)
      alert.addAction(UIAlertAction(title: Words.ok, style: .default) { _ in self.finish() })
      self.present(alert, animated: true)
    }
  }

  private func finish() {
    extensionContext?.completeRequest(returningItems: [], completionHandler: nil)
  }
}

// The extension's words (nyx-voice: plain, no exclamation marks, every refusal says nothing
// was saved). Mirrored in lib/sharedLink.ts `SHARE_EXTENSION_WORDS`, where the copy guard and
// the plugin test read them.
enum Words {
  static let ok = "OK"
  static let signInTitle = "Open Culprit first"
  static let signInBody = "Open Culprit, sign in if it asks, then share the link again. Nothing was saved."
  static let notALinkTitle = "Culprit takes one web link"
  static let notALinkBody = "Share the link to the video from Drive, Dropbox or Safari. Nothing was saved."
  static let failedTitle = "That link didn’t reach Culprit"
  static let failedBody = "Share it again. Nothing was saved."
  static let notOpenedTitle = "Culprit didn’t open"
  static let notOpenedBody = "Open Culprit and share the link again. Nothing was saved."
}
