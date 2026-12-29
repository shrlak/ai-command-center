// Stand-ins until each of these pages is rebuilt.
import SwiftUI
struct GroupsPage: View { var body: some View { Empty(icon: "hammer", title: "Groups") } }
struct ChatsPage: View { var body: some View { Empty(icon: "hammer", title: "Chats") } }
struct UsagePage: View { var body: some View { Empty(icon: "hammer", title: "Usage") } }
struct ProjectsPage: View { var body: some View { Empty(icon: "hammer", title: "Projects") } }
struct SettingsPage: View { var body: some View { Empty(icon: "hammer", title: "Settings") } }
enum Rooms { static func line(_ r: JSON) -> String { r.last.has ? "\(r.last.author.str == "you" ? "You" : Words.name(r.last.author.str)): \(Mark.plain(r.last.text.str))" : r.stage.str } }
enum Projects { static func facts(_ p: JSON) -> String { p.path.str } }
struct ProjectIcon: View { let p: JSON; var body: some View { Image(systemName: "folder.fill").frame(width: 34) } }
final class Quick { static let shared = Quick(); func toggle() {} }
