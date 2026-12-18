import ActivityKit
import Foundation

@available(iOS 16.2, *)
struct RunActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    let distanceKm: Double
    let cadenceSpm: Int
    let paceSec: Int
    let paused: Bool
  }

  let sessionKey: String
}
