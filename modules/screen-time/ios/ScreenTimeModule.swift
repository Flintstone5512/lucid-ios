import ExpoModulesCore
import FamilyControls
import ManagedSettings
import DeviceActivity
import SwiftUI

private let appGroupSuite = "group.com.yourapp.scrolltax"
private let selectionKey = "selectedAppsData"
private let unlockKey = "unlockUntil"

public class ScreenTimeModule: Module {

  private var sharedDefaults: UserDefaults? {
    UserDefaults(suiteName: appGroupSuite)
  }

  // Strong reference keeps the picker window alive until the user dismisses it.
  private var pickerWindow: UIWindow?

  public func definition() -> ModuleDefinition {
    Name("ScreenTimeModule")

    AsyncFunction("requestAuthorization") { () async -> [String: Any] in
      do {
        try await AuthorizationCenter.shared.requestAuthorization(for: .individual)
        return ["ok": true, "status": "approved"]
      } catch {
        return ["ok": false, "status": "denied", "error": error.localizedDescription]
      }
    }

    AsyncFunction("getAuthorizationStatus") { () -> [String: Any] in
      let status: String
      switch AuthorizationCenter.shared.authorizationStatus {
      case .notDetermined: status = "notDetermined"
      case .denied:        status = "denied"
      case .approved:      status = "approved"
      @unknown default:    status = "unknown"
      }
      return ["ok": true, "status": status]
    }

    AsyncFunction("presentAppPicker") { (promise: Promise) in
      guard #available(iOS 16, *) else {
        promise.resolve(["ok": false, "error": "Requires iOS 16+"])
        return
      }

      // Pre-populate the picker with the previously saved selection so
      // the user sees their existing choices already checked.
      let storedData = self.sharedDefaults?.data(forKey: selectionKey)
                    ?? UserDefaults.standard.data(forKey: selectionKey)
      let initialSelection = storedData.flatMap {
        try? PropertyListDecoder().decode(FamilyActivitySelection.self, from: $0)
      } ?? FamilyActivitySelection()

      DispatchQueue.main.async { [weak self] in
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene else {
          promise.resolve(["ok": false, "error": "No window scene"])
          return
        }

        func dismiss(_ window: UIWindow) {
          window.isHidden = true
          self?.pickerWindow = nil
        }

        let window = UIWindow(windowScene: scene)
        window.windowLevel = UIWindow.Level.alert

        let pickerHost = STPickerHost(
          initialSelection: initialSelection,
          onSave: { [weak self] selection in
            dismiss(window)
            let tokens = selection.applicationTokens
            let categoryTokens = selection.categoryTokens
            let store = ManagedSettingsStore()
            if !tokens.isEmpty {
              store.shield.applications = tokens
            }
            if !categoryTokens.isEmpty {
              store.shield.applicationCategories = .specific(categoryTokens)
            }
            UserDefaults.standard.set(true, forKey: "lucid_has_selection")
            if let data = try? PropertyListEncoder().encode(selection) {
              self?.sharedDefaults?.set(data, forKey: selectionKey)
              UserDefaults.standard.set(data, forKey: selectionKey)
            }
            UserDefaults.standard.synchronize()
            self?.sharedDefaults?.synchronize()
            let total = tokens.count + categoryTokens.count
            promise.resolve(["ok": true, "tokenCount": total])
          },
          onCancel: {
            dismiss(window)
            promise.resolve(["ok": false, "cancelled": true])
          }
        )

        window.rootViewController = UIHostingController(rootView: pickerHost)
        window.makeKeyAndVisible()
        self?.pickerWindow = window
      }
    }

    AsyncFunction("hasSelection") { () -> [String: Any] in
      let has = UserDefaults.standard.bool(forKey: "lucid_has_selection")
             || (self.sharedDefaults?.data(forKey: selectionKey) != nil)
             || (UserDefaults.standard.data(forKey: selectionKey) != nil)
      return ["ok": true, "hasSelection": has]
    }

    AsyncFunction("getShieldStatus") { () -> [String: Any] in
      if #available(iOS 16, *) {
        let store = ManagedSettingsStore()
        let appsShielded = (store.shield.applications).map { !$0.isEmpty } ?? false
        let catsShielded: Bool
        if let policy = store.shield.applicationCategories {
          if case .specific(let cats, _) = policy {
            catsShielded = !cats.isEmpty
          } else {
            catsShielded = true // .all — every category is blocked
          }
        } else {
          catsShielded = false
        }
        return ["ok": true, "isShielded": appsShielded || catsShielded]
      }
      return ["ok": false, "isShielded": false]
    }

    AsyncFunction("applyShield") { () -> [String: Any] in
      // Mark blocking as enabled so the DeviceActivity extension knows to re-apply
      // the shield on interval resets (midnight, reboot).
      self.sharedDefaults?.set(true, forKey: "blockingEnabled")
      self.sharedDefaults?.synchronize()

      // Skip re-shielding during an active unlock window so the user keeps access
      // to blocked apps after completing their flashcard session.
      let expiresAt = self.sharedDefaults?.double(forKey: unlockKey) ?? 0
      if Date().timeIntervalSince1970 * 1000 < expiresAt {
        return ["ok": true, "skipped": true]
      }

      if #available(iOS 16, *) {
        let store = ManagedSettingsStore()
        let data = self.sharedDefaults?.data(forKey: selectionKey)
               ?? UserDefaults.standard.data(forKey: selectionKey)
        if let data = data,
           let selection = try? PropertyListDecoder().decode(FamilyActivitySelection.self, from: data) {
          let tokens = selection.applicationTokens
          let categoryTokens = selection.categoryTokens
          // Only write when non-empty — an empty write clears the shield.
          if !tokens.isEmpty {
            store.shield.applications = tokens
          }
          if !categoryTokens.isEmpty {
            store.shield.applicationCategories = .specific(categoryTokens)
          }
        }
      }
      return ["ok": true]
    }

    // False only when the user has explicitly turned blocking off (clearShield).
    // Never set (fresh install / old data) counts as enabled.
    AsyncFunction("isBlockingEnabled") { () -> Bool in
      if let flag = self.sharedDefaults?.object(forKey: "blockingEnabled") as? Bool {
        return flag
      }
      return true
    }

    AsyncFunction("clearShield") { () -> [String: Any] in
      // Mark blocking as disabled so the DeviceActivity extension won't re-apply
      // the shield on interval resets (midnight, reboot) while blocking is off.
      self.sharedDefaults?.set(false, forKey: "blockingEnabled")
      self.sharedDefaults?.synchronize()
      let store = ManagedSettingsStore()
      store.shield.applications = nil
      store.shield.applicationCategories = nil
      return ["ok": true]
    }

    AsyncFunction("unlockForMinutes") { (minutes: Double) -> [String: Any] in
      let expiresAt = Date().timeIntervalSince1970 * 1000 + (minutes * 60 * 1000)
      self.sharedDefaults?.set(expiresAt, forKey: unlockKey)
      let store = ManagedSettingsStore()
      store.shield.applications = nil
      store.shield.applicationCategories = nil
      return ["ok": true, "expiresAt": expiresAt]
    }

    AsyncFunction("syncSettings") { (cardsRequired: Int, unlockMinutes: Int, focusMode: String) -> [String: Any] in
      self.sharedDefaults?.set(cardsRequired, forKey: "cardsRequired")
      self.sharedDefaults?.set(unlockMinutes, forKey: "unlockMinutes")
      self.sharedDefaults?.set(focusMode, forKey: "focusMode")
      self.sharedDefaults?.synchronize()
      return ["ok": true]
    }

    AsyncFunction("setDailyLimit") { (minutes: Int) -> [String: Any] in
      self.sharedDefaults?.set(minutes, forKey: "dailyLimitMinutes")
      self.sharedDefaults?.synchronize()
      return ["ok": true]
    }

    AsyncFunction("checkAndClearPendingSession") { () -> [String: Any] in
      let defaults = self.sharedDefaults ?? UserDefaults.standard
      let pending = defaults.bool(forKey: "pendingStudySession")
      if pending {
        defaults.set(false, forKey: "pendingStudySession")
        defaults.synchronize()
      }
      return ["ok": true, "pending": pending]
    }

    // Sets up a DeviceActivity schedule with a per-app usage threshold.
    // When the user has used any of their blocked apps for dailyLimitMinutes
    // within the interval, eventDidReachThreshold fires in the monitor extension
    // which shields the apps and sends the study-session notification.
    // The interval spans midnight-to-midnight so the counter resets each day.
    // overrideLimitMinutes: when > 0, uses this value instead of the stored block interval.
    // Pass the unlock duration here after a session so the next threshold fires when
    // the user has consumed that many minutes of their unlock credit, not the original
    // block interval. Pass 0 (or omit) to use the stored dailyLimitMinutes.
    AsyncFunction("startMonitoringBlockedApps") { (overrideLimitMinutes: Int) -> [String: Any] in
      if #available(iOS 16, *) {
        let center = DeviceActivityCenter()
        center.stopMonitoring([.daily])

        // Full-day interval so the usage counter resets at midnight.
        var intervalStart = DateComponents()
        intervalStart.hour = 0
        intervalStart.minute = 0

        var intervalEnd = DateComponents()
        intervalEnd.hour = 23
        intervalEnd.minute = 59

        let schedule = DeviceActivitySchedule(
          intervalStart: intervalStart,
          intervalEnd:   intervalEnd,
          repeats: true
        )

        // Load the saved app selection to build the threshold event.
        let data = self.sharedDefaults?.data(forKey: "selectedAppsData")
                ?? UserDefaults.standard.data(forKey: "selectedAppsData")

        let stored = self.sharedDefaults?.integer(forKey: "dailyLimitMinutes") ?? 0
        let limitMinutes = overrideLimitMinutes > 0 ? overrideLimitMinutes : (stored > 0 ? stored : 30)

        var events: [DeviceActivityEvent.Name: DeviceActivityEvent] = [:]

        if let data = data,
           let selection = try? PropertyListDecoder().decode(FamilyActivitySelection.self, from: data) {
          let appTokens = selection.applicationTokens
          let catTokens = selection.categoryTokens

          if !appTokens.isEmpty || !catTokens.isEmpty {
            let event = DeviceActivityEvent(
              applications: appTokens,
              categories: catTokens,
              threshold: DateComponents(minute: limitMinutes)
            )
            events[DeviceActivityEvent.Name("usage-limit")] = event
          }
        }

        do {
          try center.startMonitoring(.daily, during: schedule, events: events)
        } catch {
          // Not a hard failure — shield still applies via applyShield() calls
        }
      }
      return ["ok": true]
    }

    AsyncFunction("stopMonitoring") { () -> [String: Any] in
      if #available(iOS 16, *) {
        DeviceActivityCenter().stopMonitoring()
      }
      return ["ok": true]
    }
  }
}

extension DeviceActivityName {
  static let daily = Self("daily")
}

@available(iOS 16, *)
private struct STPickerHost: View {
  let onSave: (FamilyActivitySelection) -> Void
  let onCancel: () -> Void
  @State private var selection: FamilyActivitySelection

  init(initialSelection: FamilyActivitySelection,
       onSave: @escaping (FamilyActivitySelection) -> Void,
       onCancel: @escaping () -> Void) {
    self.onSave = onSave
    self.onCancel = onCancel
    _selection = State(initialValue: initialSelection)
  }

  var body: some View {
    NavigationView {
      FamilyActivityPicker(selection: $selection)
        .navigationTitle("Choose Apps to Block")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel") { onCancel() }
          }
          ToolbarItem(placement: .confirmationAction) {
            Button("Save") { onSave(selection) }
          }
        }
    }
    .navigationViewStyle(.stack)
  }
}
