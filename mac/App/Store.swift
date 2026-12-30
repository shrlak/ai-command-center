// What every screen shares: where you are, the newest state, and short messages at the bottom.
import AppKit
import Observation
import SwiftUI

enum Section: String, CaseIterable, Identifiable {
    case home, groups, chats, usage, projects, settings
    var id: String { rawValue }
    var title: String { rawValue.capitalized }
    var symbol: String { switch self { case .home: "house"; case .groups: "bubble.left.and.bubble.right"; case .chats: "bubble.left"; case .usage: "chart.bar"; case .projects: "folder"; case .settings: "slider.horizontal.3" } }
}
struct Route: Equatable {
    var section = Section.home, id: String?, query: [String: String] = [:]
    init(_ section: Section = .home, _ id: String? = nil, _ query: [String: String] = [:]) { self.section = section; self.id = id; self.query = query }
    /// "#/chats/claude-code%3A1?beside=…", as the engine writes it in notices.
    init?(_ hash: String) {
        guard let c = URLComponents(string: String(hash.drop { $0 == "#" || $0 == "/" })) else { return nil }
        let parts = c.percentEncodedPath.split(separator: "/", maxSplits: 1).map { String($0).removingPercentEncoding ?? String($0) }
        guard let s = parts.first.flatMap(Section.init) else { return nil }
        self.init(s, parts.count > 1 ? parts[1] : nil, Dictionary((c.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { $1 }))
    }
    var hash: String { "#/\(section.rawValue)" + (id.map { "/" + ($0.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-._~"))) ?? $0) } ?? "") }
    /// These stand where the id of a chat or a group does, but are pages of their own.
    static let pages: Set<String> = ["new", "queue", "scheduled", "saved", "starred", "cards"]
    static func chat(_ id: String) -> Route { Route(.chats, id) }
    static func group(_ id: String) -> Route { Route(.groups, id) }
}

struct Toast: Identifiable, Equatable { let id = UUID(); let text: String; var action: String?; var run: () -> Void = {}; static func == (a: Toast, b: Toast) -> Bool { a.id == b.id } }
struct Picture: Identifiable { let id: String }

@Observable final class Store {
    static let shared = Store()
    static let order = ["claude", "chatgpt", "gemini", "grok"]

    /// The window for jumping anywhere is open.
    var jumping = false
    var route = Route() {
        didSet {
            guard route != oldValue else { return }
            places[route.section] = Store.stays(route) ? route : Route(route.section)
            if !returning, route.section != oldValue.section || route.id != oldValue.id || route.query["beside"] != oldValue.query["beside"] { past.append(oldValue); if past.count > 50 { past.removeFirst() } }
        }
    }
    private var past: [Route] = []
    @ObservationIgnored private var returning = false
    private var places: [Section: Route] = [:]
    private static func stays(_ r: Route) -> Bool { !(r.section == .groups && r.id == "new") }

    let state = Feed("settings", "limits", "projects", "chats", "rooms"), live = Feed("live", "chats", "limits", "rooms", "room", "room-message", "settings"), updates = Feed("updates", "settings")
    /// The last minutes of this Mac's memory and network, and the newest reading.
    private(set) var readings: [JSON] = []
    private(set) var now = JSON.null { didSet {
        let m = now.memory, f = Full(percent: m.used.double.map { Int(($0 / max(1, m.total.double ?? 1) * 100).rounded()) }, level: m.level.str)
        if f != full { full = f }
    } }
    /// The memory as a whole percentage. What shows only this isn't drawn again for every reading.
    struct Full: Equatable { var percent: Int?; var level = "" }
    private(set) var full = Full()
    private(set) var macName = "This Mac"
    var toasts: [Toast] = []
    var picture: Picture?
    var problem: String?
    var ready = false
    var offline = false

    var s: JSON { state.data ?? .null }
    var l: JSON { live.data ?? .null }
    var settings: JSON { s.settings }
    /// The AIs that are in use here, in the order they always have.
    var ais: [String] { let here = Store.order.filter { ai($0).here.isTrue }; return here.isEmpty ? Store.order : here }
    /// Whose limits are shown: the first three, and Grok once its limit is known.
    var plans: [String] { Store.order.filter { l.limits[$0].has } }
    func ai(_ id: String) -> JSON { s.providers[id].has ? s.providers[id] : s.guests[id] }
    func isReady(_ id: String) -> Bool { ai(id).status.state.str == "ready" }
    var busy: Set<String> { Set(l.sessions.list.flatMap { $0.providers.list.map(\.str) }) }

    func go(_ r: Route) { withAnimation(.snappy(duration: 0.28)) { route = r } }
    func go(_ s: Section, _ id: String? = nil, _ q: [String: String] = [:]) { go(Route(s, id, q)) }
    /// A click on a section takes you back to where you were in it. A second click shows its start.
    func tab(_ s: Section) { go(s == route.section ? Route(s) : places[s] ?? Route(s)) }
    func back() { if let r = past.popLast() { replace(r) } }
    /// Goes there without a step you could go back to.
    func replace(_ r: Route) { returning = true; go(r); returning = false }
    var canGoBack: Bool { !past.isEmpty }

    func toast(_ text: String, action: String? = nil, _ run: @escaping () -> Void = {}) {
        let t = Toast(text: text, action: action, run: run)
        withAnimation(.spring(duration: 0.4)) { toasts = [t] }
        speak(text)
        Task { try? await Task.sleep(for: .seconds(action == nil ? 5 : 10)); withAnimation { toasts.removeAll { $0.id == t.id } } }
    }
    /// For a screen reader.
    func speak(_ text: String) { NSAccessibility.post(element: NSApp.mainWindow ?? NSApp!, notification: .announcementRequested, userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.medium.rawValue]) }
    /// Does something and says so if it didn't work.
    @discardableResult func attempt(_ work: () async throws -> Void) async -> Bool { do { try await work(); return true } catch { toast(error.localizedDescription); return false } }
    func call(_ path: String, _ body: [String: Any] = [:]) { Task { await attempt { try await API.call(path, body) } } }
    func copy(_ text: String, _ say: String? = nil) { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string); if let say { toast(say) } }
    func set(_ patch: [String: Any]) { call("settings", patch) }

    func begin() {
        Bus.shared.connect(); Shelf.shared.begin()
        Task { await state.follow("state") }; Task { await live.follow("live") }; Task { await updates.follow("updates") }
        Task { await machine() }
        _ = Bus.shared.listen { [self] e in
            if e.type.str == "refresh" { Task { await machine() } }
            guard e.type.str == "system", e.now.has else { return }
            now = e.now
            if let m = e.now.memory.pressure.double, let at = e.now.at.double {
                readings.append(.object(["at": .number(at), "pressure": .number(m), "used": e.now.memory.used, "down": e.now.network.down, "up": e.now.network.up]))
                if readings.count > 200 { readings.removeFirst(readings.count - 200) }
            }
        }
        Task { // Only a longer break is worth a word.
            while true { try? await Task.sleep(for: .seconds(2.5)); var off = !Bus.shared.online; if off { try? await Task.sleep(for: .seconds(2)); off = !Bus.shared.online }; if off != offline { offline = off } }
        }
        ready = true
    }
    private func machine() async { if let d = try? await API.call("system") { readings = d.history.list; now = d.now; macName = d.name.string ?? macName } }
    func series(_ key: String) -> [(at: Double, v: Double)] { readings.map { ($0.at.double ?? 0, $0[key].double ?? 0) } }
}

/// What you chose and wrote, kept on this Mac, so it's there again next time.
@propertyWrapper struct Kept<V>: DynamicProperty {
    @AppStorage private var value: V
    init(wrappedValue: V, _ key: String) where V == String { _value = AppStorage(wrappedValue: wrappedValue, key) }
    init(wrappedValue: V, _ key: String) where V == Double { _value = AppStorage(wrappedValue: wrappedValue, key) }
    init(wrappedValue: V, _ key: String) where V == Bool { _value = AppStorage(wrappedValue: wrappedValue, key) }
    var wrappedValue: V { get { value } nonmutating set { value = newValue } }
    var projectedValue: Binding<V> { $value }
}
