import AppIntents
import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                .ignoresSafeArea()
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}

struct OpenMeeting: AppIntent {
    static let title: LocalizedStringResource = "Open meeting pub"
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @available(iOS, deprecated: 26.0)
    static let openAppWhenRun = true

    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @MainActor
    func perform() async throws -> some IntentResult {
        // Let the signed-in web view resolve the meeting after unlock.
        if let link = URL(string: "pubmaxx://plan?meeting=1") {
            SceneDelegateProxy.shared.handle(openURL: link)
        }
        return .result()
    }
}

struct PubmaxShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenMeeting(),
            phrases: ["Open my meeting pub in \(.applicationName)"],
            shortTitle: "Meeting pub",
            systemImageName: "mappin.and.ellipse"
        )
    }
}
