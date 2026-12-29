// Tokens per day, one bar for each day, stacked by AI, the way Screen Time shows a week.
import Charts
import SwiftUI

struct DayChart: View {
    let days: [JSON]; var height: CGFloat = 200, only: String?
    @State private var at: Date?
    private struct Part: Identifiable { let id: String, day: Date, ai: String, n: Double }
    private func said(_ d: JSON, _ ais: [String]) -> String { let all = ais.filter { d[$0].int > 0 }; return all.isEmpty ? "Nothing counted" : Words.list(all.map { "\(Words.name($0)) \(Words.short(d[$0].double ?? 0))" }) }
    static func date(_ s: String) -> Date { let p = s.split(separator: "-").compactMap { Int($0) }; return p.count == 3 ? Calendar.current.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12)) ?? .now : .now }
    var body: some View {
        let ais = only.map { [$0] } ?? Store.shared.ais, parts = days.flatMap { d in ais.compactMap { a in d[a].double.flatMap { $0 > 0 ? Part(id: d.day.str + a, day: DayChart.date(d.day.str), ai: a, n: $0) : nil } } }
        if parts.isEmpty { Text("No tokens counted in this period yet. The coding tools and group chats are counted as you use them.").quiet().frame(maxWidth: .infinity, alignment: .leading) }
        else {
            VStack(alignment: .leading, spacing: 12) {
                Chart {
                    ForEach(parts) { p in BarMark(x: .value("Day", p.day, unit: .day), y: .value("Tokens", p.n), width: .ratio(0.62)).foregroundStyle(Look.ai(p.ai)).cornerRadius(3).accessibilityLabel("\(Words.dayTitle(p.day)), \(Words.name(p.ai))").accessibilityValue(Words.short(p.n)) }
                    if let at, let d = days.first(where: { Calendar.current.isDate(DayChart.date($0.day.str), inSameDayAs: at) }) {
                        RuleMark(x: .value("Day", DayChart.date(d.day.str), unit: .day)).foregroundStyle(Look.line).zIndex(-1)
                            .annotation(position: .top, spacing: 0, overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))) {
                                VStack(alignment: .leading, spacing: 4) { Text(Words.dayTitle(DayChart.date(d.day.str))).fontWeight(.semibold); ForEach(ais, id: \.self) { a in HStack(spacing: 7) { Circle().fill(Look.ai(a)).frame(width: 8, height: 8); Text(Words.name(a)); Spacer(minLength: 16); Text(Words.short(d[a].double ?? 0)).monospacedDigit() } } }.font(.system(size: 12)).padding(11).fixedSize().slab(12)
                            }
                    }
                }
                .chartXScale(domain: DayChart.date(days.first!.day.str).addingTimeInterval(-43200)...DayChart.date(days.last!.day.str).addingTimeInterval(43200))
                .chartXAxis { AxisMarks(values: .stride(by: .day, count: days.count <= 14 ? 1 : 7)) { AxisValueLabel(format: days.count <= 14 ? .dateTime.weekday(.narrow) : .dateTime.month(.abbreviated).day(), centered: days.count <= 14) } }
                .chartYAxis { AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { v in AxisGridLine().foregroundStyle(Look.line); AxisValueLabel { if let n = v.as(Double.self) { Text(Words.short(n)).monospacedDigit() } } } }
                .chartXSelection(value: $at).chartOverlay { p in GeometryReader { g in Color.clear.contentShape(Rectangle()).onContinuousHover { h in if case .active(let q) = h, let f = p.plotFrame { at = p.value(atX: q.x - g[f].minX) } else { at = nil } } } }
                .frame(height: height)
                // A screen reader gets one element for each day, with every AI's part.
                .accessibilityElement(children: .ignore).accessibilityLabel("Tokens per day").accessibilityChildren { HStack { ForEach(days, id: \.day.str) { d in Rectangle().accessibilityLabel(Words.dayTitle(DayChart.date(d.day.str))).accessibilityValue(said(d, ais)) } } }
                if ais.count > 1 { HStack(spacing: 16) { ForEach(ais, id: \.self) { a in HStack(spacing: 6) { Circle().fill(Look.ai(a)).frame(width: 8, height: 8); Text(Words.name(a)) } } }.font(.system(size: 12)).quiet() }
            }
        }
    }
}
struct DayTable: View {
    let days: [JSON]; var only: String?
    var body: some View {
        let ais = only.map { [$0] } ?? Store.shared.ais
        Grid(alignment: .trailing, horizontalSpacing: 26, verticalSpacing: 7) {
            GridRow { Text("Day").gridColumnAlignment(.leading); ForEach(ais, id: \.self) { Text(Words.name($0)) }; if ais.count > 1 { Text("Total") } }.fontWeight(.semibold).quiet()
            ForEach(days.reversed(), id: \.day.str) { d in Divider().gridCellUnsizedAxes(.horizontal); GridRow { Text(DayChart.date(d.day.str), format: .dateTime.month(.abbreviated).day()); ForEach(ais, id: \.self) { Text(d[$0].int, format: .number) }; if ais.count > 1 { Text(ais.reduce(0) { $0 + d[$1].int }, format: .number) } }.monospacedDigit() }
        }.font(.system(size: 13)).frame(maxWidth: .infinity, alignment: .leading)
    }
}
