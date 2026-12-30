// What the engine answers. Every screen reads it by name: chat.title.text, plan.limits.list, …
// A value that isn't there is .null and never stops the app, because the engine can be newer than a screen.
import Foundation

@dynamicMemberLookup
nonisolated enum JSON: Hashable, Sendable {
    case null, bool(Bool), number(Double), string(String), array([JSON]), object([String: JSON])

    init(_ any: Any?) {
        switch any {
        case let n as NSNumber: self = CFGetTypeID(n) == CFBooleanGetTypeID() ? .bool(n.boolValue) : .number(n.doubleValue)
        case let s as String: self = .string(s)
        case let a as [Any]: self = .array(a.map { JSON($0) })
        case let o as [String: Any]: self = .object(o.mapValues { JSON($0) })
        default: self = .null
        }
    }
    init?(data: Data) { guard let any = try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed) else { return nil }; self.init(any) }

    subscript(dynamicMember key: String) -> JSON { self[key] }
    subscript(key: String) -> JSON { if case .object(let o) = self { return o[key] ?? .null }; return .null }
    subscript(index: Int) -> JSON { if case .array(let a) = self, a.indices.contains(index) { return a[index] }; return .null }

    /// The text, or nil if there is none.
    var string: String? { if case .string(let s) = self { return s }; return nil }
    /// The text, or an empty one.
    var str: String { string ?? "" }
    var double: Double? { if case .number(let n) = self { return n }; return nil }
    var int: Int { Int(double ?? 0) }
    var isTrue: Bool { if case .bool(let b) = self { return b }; return false }
    var list: [JSON] { if case .array(let a) = self { return a }; return [] }
    var fields: [String: JSON] { if case .object(let o) = self { return o }; return [:] }
    var isNull: Bool { self == .null }
    /// Something is there: not null, not false and not an empty text.
    var has: Bool { switch self { case .null, .bool(false): return false; case .string(let s): return !s.isEmpty; default: return true } }
    /// Times come in milliseconds.
    var date: Date? { double.map { Date(timeIntervalSince1970: $0 / 1000) } }
    /// The same value for a request.
    var any: Any {
        switch self {
        case .null: return NSNull()
        case .bool(let b): return b
        case .number(let n): return n == n.rounded() && abs(n) < 1e15 ? Int(n) as Any : n
        case .string(let s): return s
        case .array(let a): return a.map(\.any)
        case .object(let o): return o.mapValues(\.any)
        }
    }
}

nonisolated extension JSON: Identifiable {
    var id: String { self["id"].string ?? self["key"].string ?? self["id"].double.map { String(Int($0)) } ?? String(hashValue) }
}
