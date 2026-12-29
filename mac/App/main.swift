// AI Command Center for the Mac.
import AppKit

let app = NSApplication.shared, delegate = Main()
app.delegate = delegate
app.setActivationPolicy(Snapshot.folder == nil ? .regular : .accessory)
app.run()
