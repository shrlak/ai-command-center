// Your Mac, and what your AIs have used there.
import Charts
import SwiftUI

struct MacPage: View {
    @Environment(Store.self) private var store
    @State private var removing = false

    var body: some View {
        @Bindable var go = store.go
        NavigationStack(path: $go.mac) {
            List {
                if let mac = store.mac { about(mac) }
                Section("Limits and usage") {
                    if store.ais.isEmpty { Text("Waiting for your Mac.").foregroundStyle(.secondary) }
                    ForEach(store.ais) { a in NavigationLink(value: Route.usage(a["id"].str)) { row(a) } }
                }
                Section { Button("Remove this Mac", role: .destructive) { removing = true } } footer: { Text("This iPhone then forgets your Mac. Nothing is deleted on your Mac.") }
            }
            .navigationTitle(store.mac?.name ?? "Mac")
            .reachable()
            .refreshable { await store.about.load("about") }
            .navigationDestination(for: Route.self) { Target(route: $0) }
            .confirmationDialog("Remove “\(store.mac?.name ?? "this Mac")”?", isPresented: $removing, titleVisibility: .visible) {
                Button("Remove", role: .destructive) { store.forget(nil) }
                Button("Cancel", role: .cancel) {}
            } message: { Text("To use the app again, scan a new code on your Mac.") }
        }
    }
    @ViewBuilder private func about(_ mac: Mac) -> some View {
        Section {
            LabeledContent("Status", value: ["Looking for your Mac", "Connected", "Can’t be reached"][store.reach == .on ? 1 : store.reach == .away ? 2 : 0])
            LabeledContent("Added", value: Words.onDay(mac.since))
            if let v = store.about.data?.version.string { LabeledContent("Version on your Mac", value: v) }
        } footer: {
            if store.unsaved { Text("Your iPhone couldn’t save the connection. After you close the app you have to scan a new code.") }
            else { Text("Everything stays between this iPhone and your Mac, and it’s encrypted.") }
        }
    }
    private func row(_ a: JSON) -> some View {
        let id = a["id"].str, now = a.limits.list.first { !$0.expired.isTrue && $0.left.double != nil }
        return HStack(spacing: 12) {
            Avatar(ai: id, size: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(Words.name(id))
                if !a.ready.isTrue { Text("Not set up on your Mac").font(.subheadline).foregroundStyle(.secondary) }
                else if let now { Text("\(now.left.int)% left").font(.subheadline).foregroundStyle(.secondary).monospacedDigit() }
            }
        }.accessibilityElement(children: .combine)
    }
}

/// One AI in detail: its limits, and what it read and wrote in the last 30 days.
struct UsagePage: View {
    let ai: String
    @Environment(Store.self) private var store
    @State private var feed = Feed()
    private struct Day: Identifiable { let id: Date, n: Double }
    private static let day: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f }()

    var body: some View {
        List {
            limits
            if let d = feed.data { used(d) } else if let e = feed.error { Section("Last 30 days") { Text(e).foregroundStyle(.secondary) } } else { Section("Last 30 days") { ProgressView().frame(maxWidth: .infinity) } }
        }
        .navigationTitle(Words.name(ai))
        .reachable()
        .refreshable { await store.about.load("about"); await feed.load("usage", ["days": "30"]) }
        .task { await feed.follow("usage", ["days": "30"], on: ["limits"], pause: 5) }
    }

    @ViewBuilder private var limits: some View {
        let list = store.ai(ai).limits.list
        Section {
            if list.isEmpty { Text("Your Mac doesn’t know any limits of \(Words.name(ai)) yet.").foregroundStyle(.secondary) }
            ForEach(list) { l in limit(l) }
        } header: { Text("What’s left") } footer: { if let t = list.compactMap(\.checkedAt.date).max() { Text("Checked \(Words.since(t)).") } }
    }
    @ViewBuilder private func limit(_ l: JSON) -> some View {
        let known = !l.expired.isTrue && l.left.double != nil, part: Double = min(100, max(0, l.left.double ?? 0))
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(Words.windowTitle(l.label.str)).font(.headline)
                Spacer(minLength: 8)
                Text(known ? "\(l.left.int)% left" : l.leftText.string ?? "Not checked since the reset").foregroundStyle(known ? Color.primary : Color.secondary).monospacedDigit()
            }
            if known { ProgressView(value: part, total: 100).tint(Look.ai(ai)).accessibilityHidden(true) }
            if known, let t = l.resetsAt.date, t > .now { Text("Resets \(Words.when(t))").font(.subheadline).foregroundStyle(.secondary) }
            if known, let pace = Words.pace(l) { Text(pace).font(.subheadline) }
        }
        .padding(.vertical, 4).accessibilityElement(children: .combine)
    }

    @ViewBuilder private func used(_ d: JSON) -> some View {
        let days: [Day] = d.days.list.compactMap { x in UsagePage.day.date(from: x.day.str).map { Day(id: $0, n: x[ai].double ?? 0) } }
        let sum = days.reduce(0) { $0 + $1.n }, models = d.models.list.filter { $0.provider.str == ai }
        Section {
            if sum == 0 && models.isEmpty { Text("Nothing was used in the last 30 days.").foregroundStyle(.secondary) }
            else {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) { Text(Words.short(sum)).font(.title2.weight(.semibold)).monospacedDigit(); Text("words and word parts read and written").font(.subheadline).foregroundStyle(.secondary) }
                    chart(days)
                }.padding(.vertical, 4)
                ForEach(Array(models.enumerated()), id: \.offset) { _, m in model(m) }
            }
        } header: { Text("Last 30 days") } footer: { Text("Counted on your Mac, from the coding tools and the chats in the app. Chats on the websites aren’t included.") }
    }
    private func chart(_ days: [Day]) -> some View {
        Chart(days) { d in
            BarMark(x: .value("Day", d.id, unit: .day), y: .value("Used", d.n)).foregroundStyle(Look.ai(ai)).cornerRadius(2)
        }
        .chartYAxis { AxisMarks(values: .automatic(desiredCount: 3)) { v in AxisGridLine(); AxisValueLabel { if let n = v.as(Double.self) { Text(Words.short(n)) } } } }
        .chartXAxis { AxisMarks(values: .stride(by: .day, count: 7)) { _ in AxisValueLabel(format: .dateTime.month(.abbreviated).day()) } }
        .frame(height: 150)
    }
    private func model(_ m: JSON) -> some View {
        let read = (m.input.double ?? 0) + (m.cached.double ?? 0)
        return VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline) { Text(Words.readable(m.model.str)); Spacer(minLength: 8); Text(Words.plural(m.replies.int, "reply", "replies")).foregroundStyle(.secondary).monospacedDigit() }
            Text("\(Words.sources[m.source.str] ?? "This app"), \(Words.short(read)) read, \(Words.short(m.output.double ?? 0)) written").font(.subheadline).foregroundStyle(.secondary)
        }.accessibilityElement(children: .combine)
    }
}
