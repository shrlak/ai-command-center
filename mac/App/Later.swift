// Stand-ins until each of these pages is rebuilt.
import SwiftUI
struct UsagePage: View { var body: some View { Empty(icon: "hammer", title: "Usage") } }
struct ProjectsPage: View { var body: some View { Empty(icon: "hammer", title: "Projects") } }
struct SettingsPage: View { var body: some View { Empty(icon: "hammer", title: "Settings") } }
enum Projects { static func facts(_ p: JSON) -> String { p.path.str } }
struct ProjectIcon: View { let p: JSON; var body: some View { Image(systemName: "folder.fill").frame(width: 34) } }
final class Quick { static let shared = Quick(); func toggle() {} }
struct SetUp: View { let ai: String; var auto = false; var body: some View { Text("Set up \(Words.name(ai))") } }
enum Folders { static func choose(start: String?) async -> String? { nil } }
