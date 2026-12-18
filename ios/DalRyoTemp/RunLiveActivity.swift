import ActivityKit
import UIKit

@objc(RunLiveActivity)
final class RunLiveActivity: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc(update:updatedAtMs:distanceKm:cadenceSpm:paceSec:paused:)
  func update(
    _ sessionKey: String, updatedAtMs: Double, distanceKm: Double,
    cadenceSpm: Double, paceSec: Double, paused: Bool
  ) {
    guard #available(iOS 16.2, *) else { return }
    let timestamp = Date(timeIntervalSince1970: updatedAtMs / 1000)
    let state = RunActivityAttributes.ContentState(
      distanceKm: distanceKm,
      cadenceSpm: Int(cadenceSpm.rounded()),
      paceSec: Int(paceSec.rounded()),
      paused: paused
    )
    DispatchQueue.main.async {
      RunActivities.update(sessionKey, state: state, timestamp: timestamp)
    }
  }

  @objc func end(_ sessionKey: String) {
    guard #available(iOS 16.2, *) else { return }
    DispatchQueue.main.async { RunActivities.end(sessionKey) }
  }

  @MainActor
  static func clearAbandoned() {
    guard #available(iOS 16.2, *) else { return }
    for activity in Activity<RunActivityAttributes>.activities {
      RunActivities.end(activity.attributes.sessionKey)
    }
  }
}

@available(iOS 16.2, *)
@MainActor
private enum RunActivities {
  private static var activity: Activity<RunActivityAttributes>?
  private static var lastUpdate: Date?
  private static var lastPaused: Bool?
  private static var pending: Task<Void, Never>?

  static func update(_ key: String, state: RunActivityAttributes.ContentState, timestamp: Date) {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    let paused = state.paused
    let content = ActivityContent(state: state, staleDate: paused ? nil : Date().addingTimeInterval(120))
    if let current = activity, current.attributes.sessionKey == key {
      guard current.activityState != .ended, current.activityState != .dismissed else { return }
      if let previous = lastUpdate, timestamp < previous { return }
      if let previous = lastUpdate, lastPaused == paused, timestamp.timeIntervalSince(previous) < 5 { return }
      lastUpdate = timestamp
      lastPaused = paused
      let previous = pending
      pending = Task {
        await previous?.value
        await current.update(content)
      }
      return
    }

    guard UIApplication.shared.applicationState == .active else { return }
    if let previous = activity { end(previous.attributes.sessionKey) }
    do {
      activity = try Activity.request(attributes: RunActivityAttributes(sessionKey: key), content: content, pushType: nil)
      lastUpdate = timestamp
      lastPaused = paused
    } catch {
      // Live Activities are optional and must never interrupt GPS recording.
    }
  }

  static func end(_ key: String) {
    let existing = Activity<RunActivityAttributes>.activities.filter { $0.attributes.sessionKey == key }
    if activity?.attributes.sessionKey == key {
      activity = nil
      lastUpdate = nil
      lastPaused = nil
    }
    guard !existing.isEmpty else { return }
    let previous = pending
    pending = Task {
      await previous?.value
      for current in existing { await current.end(nil, dismissalPolicy: .immediate) }
    }
  }
}
