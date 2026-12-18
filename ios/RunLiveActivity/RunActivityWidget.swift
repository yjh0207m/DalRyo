import ActivityKit
import Foundation
import SwiftUI
import WidgetKit

@main
struct RunActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RunActivityAttributes.self) { context in
      VStack(alignment: .leading, spacing: 12) {
        Label(
          context.isStale ? "달료 · 기록 확인 중" :
            context.state.paused ? "달료 · 일시정지" : "달료 · 달리기",
          systemImage: "figure.run"
        )
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)

        HStack(spacing: 12) {
          metric("거리", value: distance(context.state))
          metric("케이던스", value: cadence(context.state, stale: context.isStale))
          metric("현재 페이스", value: pace(context.state, stale: context.isStale))
        }
      }
      .padding(16)
      .activityBackgroundTint(Color(red: 0.90, green: 0.98, blue: 0.94))
      .foregroundStyle(Color(red: 0.02, green: 0.23, blue: 0.18))
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Label("달료", systemImage: "figure.run")
        }
        DynamicIslandExpandedRegion(.trailing) {
          Text(distance(context.state))
        }
        DynamicIslandExpandedRegion(.bottom) {
          HStack {
            Text(cadence(context.state, stale: context.isStale))
            Spacer()
            Text(pace(context.state, stale: context.isStale))
          }
          .font(.caption.monospacedDigit())
        }
      } compactLeading: {
        Image(systemName: "figure.run")
      } compactTrailing: {
        Text(distance(context.state)).font(.caption2.monospacedDigit())
          .lineLimit(1).minimumScaleFactor(0.7)
      } minimal: {
        Image(systemName: "figure.run")
      }
    }
  }

  private func metric(_ label: String, value: String) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(label).font(.caption2).foregroundStyle(.secondary)
      Text(value).font(.system(size: 20, weight: .bold, design: .rounded))
        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.55)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func distance(_ state: RunActivityAttributes.ContentState) -> String {
    String(format: "%.2f km", state.distanceKm)
  }

  private func cadence(_ state: RunActivityAttributes.ContentState, stale: Bool) -> String {
    stale || state.paused || state.cadenceSpm <= 0 ? "—" : "\(state.cadenceSpm) spm"
  }

  private func pace(_ state: RunActivityAttributes.ContentState, stale: Bool) -> String {
    guard !stale, !state.paused, state.paceSec > 0 else { return "—" }
    return String(format: "%d:%02d /km", state.paceSec / 60, state.paceSec % 60)
  }
}
