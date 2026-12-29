// Stand-ins until each of these is rebuilt.
import SwiftUI
final class Quick { static let shared = Quick(); func toggle() {} }
@Observable final class System { static let shared = System(); var openAtLogin = false; var quickRefused = false; func testNotice() async -> String? { nil }; func moveHome() {}; func tryQuick(_ keys: String) -> Bool { true } }
