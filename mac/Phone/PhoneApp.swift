// AI Command Center on the iPhone: what your Mac is working on, and your answers to it. The Mac does everything. This is a window to it.
import SwiftUI

@main struct PhoneApp: App {
    var body: some Scene {
        WindowGroup { Root().environment(Store.shared).tint(Look.blue) }
    }
}

struct Root: View {
    @Environment(Store.self) private var store
    @Environment(\.scenePhase) private var phase
    /// The line is open while the app is. A new round starts over, for example on another network.
    private struct Line: Equatable { let on: Bool, round: Int }

    var body: some View {
        @Bindable var store = store
        // Not a Group: that hands what's below to the page inside, and all of it would start over when Welcome makes way for Home.
        ZStack {
            if store.mac == nil { Welcome() } else { Home() }
        }
        .task(id: Line(on: store.mac != nil && phase != .background, round: store.round)) {
            if store.mac != nil, phase != .background { await store.stayConnected() }
        }
        .task { await store.begin() }
        .onOpenURL { url in store.open(url.absoluteString) }
        .overlay(alignment: .top) {
            if let name = store.joining { HStack(spacing: 10) { ProgressView(); Text("Connecting to “\(name)”") }.font(.subheadline).padding(.horizontal, 18).padding(.vertical, 12).background(.regularMaterial, in: Capsule()).padding(.top, 8) }
        }
        .alert("That didn’t work", isPresented: $store.hasProblem) { Button("OK") {} } message: { Text(store.problem ?? "") }
        .confirmationDialog("Connect to “\(store.offered?.name ?? "")” instead?", isPresented: $store.hasOffer, titleVisibility: .visible, presenting: store.offered) { link in
            Button("Connect") { store.takeOffer(link) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text("This iPhone is connected to “\(store.mac?.name ?? "")”. It can be connected to one Mac at a time.") }
    }
}

struct Home: View {
    @Environment(Store.self) private var store
    var body: some View {
        @Bindable var go = store.go
        TabView(selection: $go.tab) {
            Tab("Now", systemImage: "waveform.path", value: Page.now) { NowPage() }.badge(store.live.data?.waiting.int ?? 0)
            Tab("Chats", systemImage: "bubble.left", value: Page.chats) { ChatsPage() }
            Tab("Groups", systemImage: "person.2", value: Page.groups) { GroupsPage() }
            Tab("Mac", systemImage: "laptopcomputer", value: Page.mac) { MacPage() }
        }
        .sheet(isPresented: $go.asking) { NewQuestion() }
        // What several pages need stays fresh here.
        .task { await store.about.follow("about", on: ["limits"]) }
        .task { await store.live.follow("live", on: ["chats", "rooms", "room", "limits", "chat-delta", "room-delta"], pause: 1.2) }
        .task { await store.queue.follow("queue", on: ["queue", "rooms", "room", "limits"]) }
        .onChange(of: store.about.data) { store.noteAbout() }
    }
}
