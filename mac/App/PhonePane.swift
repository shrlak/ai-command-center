// Letting an iPhone in: a code to scan, and the iPhones that may come in.
import AppKit
import CoreImage.CIFilterBuiltins
import SwiftUI

struct PhonePane: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed("phone")
    @State private var scanning = false
    @State private var question: Question?
    @State private var naming: JSON?
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            if let e = feed.error { Failed(error: e, retry: feed.load) } else if let d = feed.data { page(d) } else { Waiting(rows: 3) }
        }
        .task { await feed.follow("phone") }.asks($question)
        .sheet(isPresented: $scanning, onDismiss: { Task { _ = try? await API.call("phone/pair/stop", [:]); await feed.load() } }) { PairSheet(d: feed.data ?? .null, again: { pair() }) }
        .sheet(item: $naming) { PhoneName(phone: $0) { Task { await feed.load() } } }
    }
    @ViewBuilder private func page(_ d: JSON) -> some View {
        let on = d.on.isTrue, phones = d.phones.list
        Inset(foot: "At home, both have to be on the same Wi-Fi. Away from home it works with Tailscale, a free app, on your Mac and your iPhone. Your Mac has to be awake.") {
            Setting("Let your iPhone in", "Your iPhone can then see your chats and groups, answer questions and ask new ones. The connection is encrypted, and only iPhones you add get in") { Switch("Let your iPhone in", on) { v in Task { await store.attempt { try await API.call("phone", ["on": v]) }; await feed.load() } } }
            if on, d.error.has { ErrorText(d.error.str).padding(.horizontal, 16).padding(.vertical, 11).frame(maxWidth: .infinity, alignment: .leading) }
        }
        if on, !d.error.has {
            Inset("Your iPhones") {
                if phones.isEmpty { Text("No iPhone added yet.").quiet().padding(.horizontal, 16).frame(minHeight: 46) }
                ForEach(phones) { p in Setting(p.name.str, p.here.isTrue ? "Connected now" : p.seenAt.date.map { "Last seen \(Words.since($0))" } ?? "Not seen yet") {
                    Menu { Button("Rename…") { naming = p }; Button("Remove…") { remove(p) } } label: { Image(systemName: "ellipsis").font(.system(size: 14, weight: .medium)).foregroundStyle(Look.ink2).frame(width: 28, height: 28).contentShape(Circle()) }.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().accessibilityLabel("More for \(p.name.str)")
                } }
                HStack { Button(phones.isEmpty ? "Add your iPhone" : "Add another iPhone") { pair(); scanning = true }.buttonStyle(.pill); Spacer() }.padding(.horizontal, 16).padding(.vertical, 11)
            }
        }
        Inset("The app for your iPhone", foot: "The App Store needs a paid membership with Apple, so for now it goes onto your iPhone with Xcode, which is free.") {
            Setting("Put it on your iPhone", "Connect the iPhone with a cable and follow the four steps") { Button("Show the steps") { Out.open("https://github.com/shrlak/ai-command-center#on-your-iphone") }.buttonStyle(.pill) }
        }
    }
    private func pair() { Task { await store.attempt { try await API.call("phone/pair", [:]) }; await feed.load() } }
    private func remove(_ p: JSON) { question = Question(title: "Remove “\(p.name.str)”?", text: "It can’t reach your Mac any more until you add it again.", action: "Remove iPhone") { Task { await store.attempt { try await API.call("phone/remove", ["id": p["id"].any]) }; await feed.load() } } }
}
/// The code for one iPhone. It works once and runs out by itself.
private struct PairSheet: View {
    let d: JSON, again: () -> Void
    @Environment(\.dismiss) private var dismiss
    /// How many there were when the sheet opened. One more, and it's done.
    @State private var before: Set<String>?
    /// There was a code already. Without one that means it has run out, and not that the first one is still on its way.
    @State private var had = false
    var body: some View {
        let link = d.pairing.link.str, until = d.pairing.until.date, new = before.flatMap { b in d.phones.list.first { !b.contains($0.id) } }
        Paper(title: new == nil ? "Add your iPhone" : "Your iPhone is in") {
            if let new { HStack(spacing: 12) { Image(systemName: "checkmark.circle.fill").font(.system(size: 28)).foregroundStyle(Look.blue).accessibilityHidden(true); Text("“\(new.name.str)” is added. Your chats are on it now.").fixedSize(horizontal: false, vertical: true) }.padding(.vertical, 8) }
            else {
                Text("Scan this code with the AI Command Center app on your iPhone.").fixedSize(horizontal: false, vertical: true)
                TimelineView(.periodic(from: .now, by: 1)) { t in
                    let over = until.map { $0 <= t.date } ?? had
                    VStack(spacing: 14) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 22, style: .continuous).fill(.white)
                            if let i = PairSheet.code(link), !over { Image(nsImage: i).interpolation(.none).resizable().scaledToFit().padding(16).accessibilityLabel("Code to scan with your iPhone") }
                            else if over { VStack(spacing: 12) { Text("This code has run out.").foregroundStyle(.black.opacity(0.6)); Button("Make a new one", action: again).buttonStyle(.primary) } } else { ProgressView().colorScheme(.light) }
                        }.frame(width: 250, height: 250)
                        if let until, !over { Text("It works once, until \(Words.clock(until)). Don’t share it: whoever has it can add their phone.").font(.system(size: 12.5)).quiet().multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true) }
                    }.frame(maxWidth: .infinity)
                }
            }
        } foot: {
            if new == nil, !link.isEmpty { Button("Copy link") { Store.shared.copy(link, "Link copied. It works once.") }.buttonStyle(.pill).help("If the camera doesn’t work: open the link on your iPhone") }
            Button(new == nil ? "Cancel" : "Done") { dismiss() }.buttonStyle(.pill).keyboardShortcut(new == nil ? .cancelAction : .defaultAction)
        }
        .onAppear { before = Set(d.phones.list.map(\.id)) }.onChange(of: link.isEmpty, initial: true) { if !link.isEmpty { had = true } }
    }
    private static func code(_ link: String) -> NSImage? {
        guard !link.isEmpty else { return nil }
        let f = CIFilter.qrCodeGenerator(); f.message = Data(link.utf8); f.correctionLevel = "M"
        guard let o = f.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)), let c = CIContext().createCGImage(o, from: o.extent) else { return nil }
        return NSImage(cgImage: c, size: o.extent.size)
    }
}
private struct PhoneName: View {
    let phone: JSON, done: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    var body: some View {
        Paper(title: "Rename iPhone") { Named("Name") { TextField("", text: $name).field() } } foot: { Buttons(action: "Save", busy: name.trimmingCharacters(in: .whitespaces).isEmpty) { if await Store.shared.attempt({ try await API.call("phone/rename", ["id": phone["id"].any, "name": name]) }) { done(); dismiss() } } }
            .onAppear { name = phone.name.str }
    }
}
