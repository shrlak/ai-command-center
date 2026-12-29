// AI Command Center for the Mac.
import AppKit

// Before 3.0, Claude Code was given a command that runs this program as Node, for its status line. Until the app has written the new one, it goes on working instead of opening windows.
if getenv("ELECTRON_RUN_AS_NODE") != nil, let old = CommandLine.arguments.last, old.hasSuffix(".mjs") {
    let inside = Bundle.main.bundlePath + "/Contents", node = inside + "/Helpers/node"
    if old.hasSuffix("statusline.mjs") {
        var words: [UnsafeMutablePointer<CChar>?] = [strdup(node), strdup("--no-warnings"), strdup(inside + "/Resources/engine/bin/statusline.mjs")]
        words.append(nil); execv(node, words)
    }
    exit(0)
}

let app = NSApplication.shared, delegate = Main()
app.delegate = delegate
app.setActivationPolicy(Snapshot.folder == nil && !Drive.on ? .regular : .accessory)
app.run()
