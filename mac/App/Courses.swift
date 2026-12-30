// Classes and labs: a page for each, with its chats, dates, files and notes in one place.
import AppKit
import SwiftUI

enum Courses {
    static let kinds: [(id: String, name: String, icon: String)] = [("class", "Class", "graduationcap.fill"), ("lab", "Lab", "flask.fill"), ("other", "Something else", "square.stack.fill")]
    static func icon(_ kind: String) -> String { kinds.first { $0.id == kind }?.icon ?? "square.stack.fill" }
    /// In the address of a page: "course:3".
    static func route(_ id: JSON) -> Route { Route(.projects, "course:\(id.any)") }
    static func id(_ route: String?) -> String? { route.flatMap { $0.hasPrefix("course:") ? String($0.dropFirst(7)) : nil } }
    /// The engine counts them, so they go there as numbers.
    static func number(_ id: String) -> Any { Int(id) ?? id }
    static func due(_ t: Date) -> String { let d = Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: .now), to: Calendar.current.startOfDay(for: t)).day ?? 0; return d < 0 ? "Was \(d == -1 ? "yesterday, \(Words.clock(t))" : Words.stamp(t))" : d == 0 ? "Today at \(Words.clock(t))" : d == 1 ? "Tomorrow at \(Words.clock(t))" : d < 14 ? "In \(d) days, \(Words.stampDay(t))" : Words.stampDay(t) }
}
extension Courses {
    /// The same in the middle of a line. The name of a day keeps its capital.
    static func dueInside(_ t: Date) -> String { let d = due(t); return ["Was ", "In ", "Today ", "Tomorrow "].contains(where: d.hasPrefix) ? d.prefix(1).lowercased() + d.dropFirst() : d }
}
extension Words { static func stampDay(_ t: Date) -> String { t.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()) } }
struct CourseIcon: View {
    let c: JSON; var size: CGFloat = 42
    var body: some View { let t = Tint.of(c.color.str); Image(systemName: Courses.icon(c.kind.str)).font(.system(size: size * 0.42, weight: .medium)).foregroundStyle(.white).frame(width: size, height: size).background(LinearGradient(colors: [t.mix(with: .white, by: 0.18), t], startPoint: .top, endPoint: .bottom), in: RoundedRectangle(cornerRadius: size * 0.27, style: .continuous)).accessibilityHidden(true) }
}

// ---- In the list of projects ----
struct CourseRows: View {
    let id: String?
    @State private var feed = Feed("courses", "chats")
    @State private var old = false
    @State private var adding = false
    @Environment(Store.self) private var store
    var body: some View {
        let all = feed.data?.list ?? [], now = all.filter { !$0.archived.isTrue }, past = all.filter(\.archived.isTrue)
        VStack(alignment: .leading, spacing: 2) {
            HStack { Text("Classes and labs").fontWeight(.semibold).accessibilityAddTraits(.isHeader); Spacer(); Button { adding = true } label: { Image(systemName: "plus").font(.system(size: 12, weight: .semibold)) }.buttonStyle(Round(size: 24)).help("Add a class or a lab").accessibilityLabel("Add a class or a lab") }.font(.system(size: 14)).padding(.leading, 12).padding(.trailing, 6).padding(.top, 6).padding(.bottom, 4)
            if feed.data != nil, all.isEmpty { Text("Give each class or lab a page: its chats, deadlines, files and notes in one place.").quiet().fixedSize(horizontal: false, vertical: true).padding(.horizontal, 12).padding(.bottom, 6) }
            ForEach(old ? now + past : now) { c in row(c) }
            if !past.isEmpty { Button(old ? "Hide earlier ones" : "Show \(past.count) earlier") { withAnimation(.snappy) { old.toggle() } }.buttonStyle(.wordy).padding(.horizontal, 12).padding(.vertical, 6) }
        }.task { await feed.follow("courses") }.sheet(isPresented: $adding) { EditCourse(course: .null) { store.go(Courses.route($0)) } }
    }
    private func row(_ c: JSON) -> some View {
        let on = Courses.id(id) == "\(c["id"].any)", next = c.next
        let line = next.has ? "\(next.title.str), \(next.at.date.map(Courses.dueInside) ?? "")" : [c.code.str, Words.plural(c.counts.chats.int + c.counts.groups.int, "chat")].filter { !$0.isEmpty }.joined(separator: ", ")
        return Button { store.go(Courses.route(c["id"])) } label: {
            HStack(spacing: 11) { CourseIcon(c: c, size: 38); VStack(alignment: .leading, spacing: 2) { Text(c.name.str).fontWeight(.semibold).lineLimit(1); Text(line).font(.system(size: 12.5)).quiet().lineLimit(1) }; Spacer(minLength: 0); if c.counts.unread.int > 0 { Text("\(c.counts.unread.int)").font(.system(size: 11, weight: .semibold)).monospacedDigit().foregroundStyle(.white).padding(.horizontal, 6).frame(minWidth: 19, minHeight: 19).background(Look.blue, in: Capsule()).accessibilityLabel("\(c.counts.unread.int) new") } }
                .opacity(c.archived.isTrue ? 0.6 : 1).padding(.horizontal, 12).padding(.vertical, 7).frame(maxWidth: .infinity, alignment: .leading)
        }.buttonStyle(RowStyle(chosen: on)).accessibilityAddTraits(on ? .isSelected : [])
    }
}

// ---- One page ----
struct CourseView: View {
    let id: String, narrow: Bool
    @Environment(Store.self) private var store
    @State private var feed = Feed("courses", "chats", "rooms", "room")
    @State private var files = Feed("library", "courses")
    @State private var editing = false
    @State private var picking = false
    @State private var all = false
    @State private var events: [Agenda.Event] = []
    var body: some View {
        Group {
            if let d = feed.data { page(d) }
            else if let e = feed.error { Empty(icon: "exclamationmark.triangle", title: "This page can’t be shown", text: e) { Button("Try again") { Task { await feed.load() } }.buttonStyle(.pill) } }
            else { Waiting(rows: 4).padding(26).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) }
        }
        .task { await feed.follow(API.path("course", ["id": id, "limit": "1000"])) }.task { await files.follow(API.path("library", ["course": id, "limit": "6"])) }
        .task(id: [feed.data?.name ?? .null, feed.data?.code ?? .null, feed.data?.words ?? .null, feed.data?.calendars ?? .null]) { look() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in look() }
        .sheet(isPresented: $editing) { EditCourse(course: feed.data ?? .null) { _ in Task { await feed.load() } } }
        .sheet(isPresented: $picking) { PickChat(taken: (feed.data?.chats.list ?? []).map(\.id)) { c in chat(c["id"].str, "added") } }
    }
    private func look() { guard let d = feed.data else { return }; events = Agenda.shared.find(words: [d.code.str, d.name.str] + d.words.list.map(\.str), in: d.calendars.list.map(\.str)) }
    private func chat(_ c: String, _ how: Any) { store.call("courses/chat", ["id": Courses.number(id), "chat": c, "how": how]) }

    private func page(_ d: JSON) -> some View {
        ScrollView { VStack(alignment: .leading, spacing: 22) {
            head(d)
            CourseDates(id: id, dates: d.dates.list, events: events)
            chats(d)
            if !d.suggested.list.isEmpty { suggested(d.suggested.list) }
            if let f = files.data, f.total.int > 0 {
                Inset { ForEach(f.files.list, id: \.path.str) { FileRow(f: $0) }; if f.total.int > f.files.list.count { HStack { Button("Show all \(f.total.int)") { store.go(.projects, "files", ["course": id]) }.buttonStyle(.wordy); Spacer() }.padding(.horizontal, 16).frame(minHeight: 42) } } head: { HStack(spacing: 9) { Text("Files"); Text("\(f.total.int)").fontWeight(.regular).monospacedDigit().quiet() } }
            }
            Inset("Notes") { Saved("Room, office hours, what counts for the grade", d.note.str, lines: 4) { t in store.call("courses", ["id": Courses.number(id), "note": t]) }.padding(12) }
            linked(d)
        }.padding(.horizontal, 26).padding(.top, 24).padding(.bottom, 40).frame(maxWidth: 740).frame(maxWidth: .infinity) }.scrollContentBackground(.hidden)
    }
    private func head(_ d: JSON) -> some View {
        HStack(spacing: 13) {
            if narrow { Button { store.go(Route(.projects)) } label: { Image(systemName: "chevron.left") }.buttonStyle(.round).help("All projects").accessibilityLabel("All projects") }
            CourseIcon(c: d, size: 52)
            VStack(alignment: .leading, spacing: 3) { Text(d.name.str).font(.system(size: 26, weight: .semibold)).kerning(-0.5).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader); let t = [d.code.str, d.term.str].filter { !$0.isEmpty }; if !t.isEmpty { Text(t.joined(separator: ", ")).quiet() } }.frame(maxWidth: .infinity, alignment: .leading)
            Button("New chat") { store.go(.groups, "new", ["course": id]) }.buttonStyle(.primary)
            Menu {
                Button("Change…") { editing = true }; Button("Add a chat…") { picking = true }; Divider()
                Button(d.archived.isTrue ? "Bring back" : "It’s over") { store.call("courses/archive", ["id": Courses.number(id), "on": !d.archived.isTrue]) }
                Button("Delete page") { remove(d) }
            } label: { Image(systemName: "ellipsis").font(.system(size: 15, weight: .medium)).foregroundStyle(Look.ink2).frame(width: 32, height: 32).contentShape(Circle()) }.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().accessibilityLabel("More for this page")
        }
    }
    private func remove(_ d: JSON) { Task { await store.attempt { let r = try await API.call("courses/delete", ["id": Courses.number(id)]); store.go(Route(.projects)); store.toast("Page deleted. The chats stay.", action: "Undo") { store.call("courses/restore", r.any as? [String: Any] ?? [:]) } } } }
    private func chats(_ d: JSON) -> some View {
        let list = d.chats.list, rooms = d.groups.list, shown = all || list.count < 10 ? list : Array(list.prefix(8)), n = list.count + rooms.count
        return Inset {
            if n == 0 { HStack { Text("Chats whose title has the code or one of the words are suggested here. You can also add one yourself.").quiet().fixedSize(horizontal: false, vertical: true); Spacer(); Button("Add a chat") { picking = true }.buttonStyle(.pill) }.padding(.horizontal, 16).padding(.vertical, 11) }
            else {
                LazyVStack(spacing: 0) {
                    ForEach(rooms) { r in line(r.title.str, r.status.str == "running" ? "Working" : Words.ago(r.updatedAt.date), .group(r["id"].str), "room:\(r["id"].str)") { GroupAvatar(ais: Rooms.ais(r), size: 24) } }
                    ForEach(shown) { c in line(c.title.str, ["working": "Working", "waiting": "Your turn"][c.status.str] ?? Words.ago(c.updatedAt.date), .chat(c["id"].str), c["id"].str) { Avatar(ai: Words.face(c), size: 24) } }
                }
                if shown.count < list.count || all { HStack { Button(all ? "Show fewer" : "Show all \(list.count)") { all.toggle() }.buttonStyle(.wordy); Spacer() }.padding(.horizontal, 16).frame(minHeight: 42) }
            }
        } head: { HStack(spacing: 9) { Text("Chats"); if n > 0 { Text("\(n)").fontWeight(.regular).monospacedDigit().quiet() } } }
    }
    private func line<F: View>(_ title: String, _ note: String, _ to: Route, _ key: String, @ViewBuilder _ face: () -> F) -> some View {
        Button { store.go(to) } label: { HStack(spacing: 10) { face(); Text(title).lineLimit(1); Spacer(minLength: 6); Text(note).font(.system(size: 12.5)).quiet().fixedSize() }.padding(.horizontal, 12).frame(minHeight: 34) }.buttonStyle(RowStyle(radius: 13)).padding(.horizontal, 4).padding(.vertical, 3)
            .contextMenu { Button("Doesn’t belong here") { chat(key, "no") }; OpenApart(hash: to.hash) }
    }
    private func suggested(_ list: [JSON]) -> some View {
        Inset("Do these belong here?") { ForEach(list.prefix(6)) { c in
            let group = c.kind.str == "group", key = c["id"].str
            HStack(spacing: 10) {
                if group { GroupAvatar(ais: Rooms.ais(c), size: 24) } else { Avatar(ai: Words.face(c), size: 24) }
                VStack(alignment: .leading, spacing: 1) { Text(c.title.str).lineLimit(1); if c.why.has { Text("Its title has “\(c.why.str)” in it").font(.system(size: 12)).quiet().lineLimit(1) } }; Spacer(minLength: 6)
                Button("Add") { chat(key, "added") }.buttonStyle(.pill); Button { chat(key, "no") } label: { Image(systemName: "xmark") }.buttonStyle(Round(size: 28)).help("Doesn’t belong here").accessibilityLabel("Doesn’t belong here")
            }.padding(.horizontal, 16).frame(minHeight: 44)
        } }
    }
    private func linked(_ d: JSON) -> some View {
        let p = d.projects.list, places = d.places.list
        return Inset("Belongs to this page", foot: "New chats from here can open these, and chats in them stand on this page by themselves.") {
            if p.isEmpty, places.isEmpty { HStack { Text("No project, folder or repository yet.").quiet(); Spacer(); Button("Choose") { editing = true }.buttonStyle(.pill) }.padding(.horizontal, 16).frame(minHeight: 46) }
            else { Wrap(gap: 6) { ForEach(p) { x in Button { store.go(.projects, x["id"].str) } label: { Label(x.name.str, systemImage: "folder").labelStyle(Tight()) }.buttonStyle(.pill) }; ForEach(places, id: \.self) { x in HStack(spacing: 6) { PlaceIcon(x, size: 16); Text(x.name.str) }.font(.system(size: 13)).padding(.horizontal, 12).frame(height: 30).background(Look.fill, in: Capsule()).opacity(x.there == .bool(false) ? 0.5 : 1).help(x.there == .bool(false) ? "This folder isn’t there any more" : x.path.string ?? x.name.str) } }.padding(14) }
        }
    }
}

/// Deadlines and exams you write down yourself, and what your calendar has for this page.
private struct CourseDates: View {
    let id: String, dates: [JSON], events: [Agenda.Event]
    @Environment(Store.self) private var store
    @State private var title = ""
    @State private var at = Calendar.current.date(bySettingHour: 23, minute: 59, second: 0, of: .now.addingTimeInterval(7 * 86_400)) ?? .now
    @State private var adding = false
    @State private var past = false
    private struct Day: Identifiable { let id: String, title: String, at: Date; var own: JSON?; var end: Date? }
    var body: some View {
        let mine = dates.map { Day(id: "d\($0.id)", title: $0.title.str, at: $0.at.date ?? .now, own: $0) }, all = (mine + events.map { Day(id: "e\($0.id)", title: $0.name, at: $0.from, end: $0.to) }).sorted { $0.at < $1.at }
        let next = all.filter { $0.own.map { !$0.done.isTrue } ?? (($0.end ?? $0.at) > .now) }, done = all.filter { $0.own?.done.isTrue == true }
        Inset {
            if next.isEmpty { Text(done.isEmpty ? "No deadlines or exams yet." : "Nothing ahead.").quiet().padding(.horizontal, 16).frame(minHeight: 42) }
            // Your calendar could fill the page. Your own dates are always all there.
            ForEach(next.enumerated().filter { $0.offset < 12 || $0.element.own != nil }.map(\.element)) { d in row(d) }
            if past { ForEach(done) { d in row(d) } }
            HStack(spacing: 14) {
                if adding {
                    TextField("Problem set 4", text: $title, prompt: hint("Problem set 4")).field().onSubmit(add)
                    DatePicker("Day", selection: $at, displayedComponents: [.date, .hourAndMinute]).datePickerStyle(.compact).labelsHidden().fixedSize()
                    Button("Add", action: add).buttonStyle(.primary).disabled(title.trimmingCharacters(in: .whitespaces).isEmpty)
                } else { Button("Add a date") { withAnimation(.snappy) { adding = true } }.buttonStyle(.wordy); if !done.isEmpty { Button(past ? "Hide finished ones" : "Show \(done.count) finished") { withAnimation(.snappy) { past.toggle() } }.buttonStyle(.wordy) }; Spacer(); calendar }
            }.padding(.horizontal, 16).padding(.vertical, 8).frame(minHeight: 42)
        } head: { Text("Coming up") }
    }
    @ViewBuilder private var calendar: some View { if !Agenda.shared.can { Button("Show my calendar here") { Agenda.shared.ask() }.buttonStyle(.wordy).help("macOS asks whether the app may see your calendars. What’s in them stays on this Mac.") } }
    private func row(_ d: Day) -> some View {
        let off = d.own?.done.isTrue == true, late = d.own != nil && !off && d.at < .now, soon = d.at.timeIntervalSinceNow < 2 * 86_400
        return HStack(spacing: 11) {
            if let o = d.own { Button { store.call("courses/date", ["id": o["id"].any, "course": Courses.number(id), "title": o.title.str, "at": o.at.any, "done": !off]) } label: { Image(systemName: off ? "checkmark.circle.fill" : "circle").font(.system(size: 17)).foregroundStyle(off ? Look.blue : Look.ink3).contentShape(Circle()) }.buttonStyle(.plain).accessibilityLabel(off ? "Not finished" : "Finished") }
            else { Image(systemName: "calendar").font(.system(size: 14)).foregroundStyle(Look.ink2).frame(width: 18).accessibilityLabel("From your calendar") }
            Text(d.title).strikethrough(off).foregroundStyle(off ? Look.ink2 : Look.ink).lineLimit(2); Spacer(minLength: 8)
            Text(Courses.due(d.at)).font(.system(size: 12.5)).monospacedDigit().foregroundStyle(late ? Look.red : soon && !off ? Look.amber : Look.ink2)
            if let o = d.own { Button { remove(o) } label: { Image(systemName: "xmark").font(.system(size: 9.5, weight: .bold)) }.buttonStyle(Round(size: 22)).help("Remove").accessibilityLabel("Remove \(d.title)") }
        }.padding(.horizontal, 16).frame(minHeight: 40)
    }
    private func add() {
        let t = title.trimmingCharacters(in: .whitespaces); guard !t.isEmpty else { return }
        store.call("courses/date", ["course": Courses.number(id), "title": t, "at": Int(at.timeIntervalSince1970 * 1000)]); title = ""; withAnimation(.snappy) { adding = false }
    }
    private func remove(_ o: JSON) { Task { await store.attempt { try await API.call("courses/date/delete", ["id": o["id"].any]); store.toast("Date removed.", action: "Undo") { store.call("courses/date", ["course": Courses.number(id), "title": o.title.str, "at": o.at.any, "done": o.done.isTrue]) } } } }
}

/// A new page, or changes to one.
struct EditCourse: View {
    let course: JSON, done: (JSON) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(Store.self) private var store
    @State private var kind = "class"
    @State private var name = ""
    @State private var code = ""
    @State private var term = ""
    @State private var words = ""
    @State private var color = "blue"
    @State private var projects: [JSON] = []
    @State private var places: [JSON] = []
    @State private var calendars: Set<String> = []
    @State private var opening = false
    @State private var error: String?
    var body: some View {
        Paper(title: course.has ? "Change the page" : "New page", wide: true) {
            Segments("Kind", $kind, Courses.kinds.map { Choice($0.id, $0.name) })
            Named("Name") { TextField("", text: $name, prompt: hint(kind == "lab" ? "Heart valve study" : "Fluid Mechanics")).field().onChange(of: name) { error = nil } }
            HStack(alignment: .top, spacing: 14) { Named("Number") { TextField("", text: $code, prompt: hint("ME 231")).field() }; Named("Term") { TextField("", text: $term, prompt: hint("Spring")).field() } }
            Named("Words in chat titles") { TextField("", text: $words, prompt: hint("Reynolds, Bernoulli")).field() }
            Text("Chats and calendar events with the number or one of these words are found for this page. Put commas between them.").font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true)
            Named("Color") { HStack(spacing: 10) { ForEach(Tint.names, id: \.self) { c in Button { color = c } label: { Circle().fill(Tint.of(c)).frame(width: 24, height: 24).overlay { if c == color { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(.white) } }.contentShape(Circle()) }.buttonStyle(.plain).accessibilityLabel(c.capitalized).accessibilityAddTraits(c == color ? .isSelected : []) } } }
            Named("Projects, folders and repositories") { Wrap(gap: 6) {
                ForEach(store.s.projects.list.filter { projects.contains($0["id"]) }) { p in Token(name: p.name.str, remove: { projects.removeAll { $0 == p["id"] } }) { Image(systemName: "folder").font(.system(size: 11)) } }
                PlaceTokens(places: places, onChange: { places = $0 }, onMore: { opening = true })
                Menu("Add a project") { ForEach(store.s.projects.list.filter { !projects.contains($0["id"]) }.prefix(60)) { p in Button(p.name.str) { projects.append(p["id"]) } } }.menuStyle(.button).buttonStyle(.pill).menuIndicator(.hidden).fixedSize()
                Button("Choose a folder or repo") { opening = true }.buttonStyle(.pill)
            } }
            if Agenda.shared.can, !Agenda.shared.shown.isEmpty { Named("Calendars") { VStack(alignment: .leading, spacing: 6) { ForEach(Agenda.shared.shown) { c in Toggle(isOn: Binding { calendars.contains(c.id) } set: { _ in calendars.formSymmetricDifference([c.id]) }) { HStack(spacing: 7) { Circle().fill(c.color).frame(width: 10, height: 10); Text(c.name) } }.toggleStyle(.checkbox) }; Text("Every event of a calendar you tick belongs to this page.").font(.system(size: 12.5)).quiet() } } }
            if let error { ErrorText(error) }
        } foot: { Buttons(action: "Save") { await save() } }
        .sheet(isPresented: $opening) { PlacesSheet(places: places) { places = $0 } }
        .onAppear { guard course.has else { return }; kind = course.kind.str; name = course.name.str; code = course.code.str; term = course.term.str; words = course.words.list.map(\.str).joined(separator: ", "); color = course.color.string ?? "blue"; projects = course.projects.list.map { $0["id"] }; places = course.places.list; calendars = Set(course.calendars.list.map(\.str)) }
    }
    private func save() async {
        let n = name.trimmingCharacters(in: .whitespaces); guard !n.isEmpty else { error = "Give the page a name."; return }
        var b: [String: Any] = ["kind": kind, "name": n, "code": code.trimmingCharacters(in: .whitespaces), "term": term.trimmingCharacters(in: .whitespaces), "words": words, "color": color, "projects": projects.map(\.any), "places": places.map(\.any), "calendars": Array(calendars)]
        if course.has { b["id"] = course["id"].any }
        do { let r = try await API.call("courses", b); dismiss(); done(r["id"].has ? r["id"] : course["id"]) } catch { self.error = error.localizedDescription }
    }
}
