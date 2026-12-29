// AI Command Center for the Mac.
import AppKit

// Before 3.0, Claude Code was given a command that runs this program as Node, for its status line. Until the app has written the new one, it goes on working instead of opening windows.
if getenv("ELECTRON_RUN_AS_NODE") != nil, let old = CommandLine.arguments.last, old.hasSuffix(".mjs") {
    let inside = Bundle.main.bundleURL.appending(path: "Contents"), node = inside.appending(path: "Helpers/node").path
    if old.hasSuffix("statusline.mjs") { let words = [node, "--no-warnings", inside.appending(path: "Resources/engine/bin/statusline.mjs").path].map { strdup($0) }; execv(node, words + [nil]) }
    exit(0)
}

let app = NSApplication.shared, delegate = Main()
app.delegate = delegate
app.setActivationPolicy(Snapshot.folder == nil && !Drive.on ? .regular : .accessory)
app.run()
