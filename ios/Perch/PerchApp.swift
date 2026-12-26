import BackgroundTasks
import SwiftUI

@main struct PerchApp: App {
    @UIApplicationDelegateAdaptor private var delegate: AppDelegate
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup { RootView() }
            .onChange(of: phase) { _, new in
                if new == .active { delegate.opened() }
                if new == .background { delegate.left() }
            }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ app: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        for id in [Backup.refresh, Backup.backup] {
            BGTaskScheduler.shared.register(forTaskWithIdentifier: id, using: .main) { task in
                MainActor.assumeIsolated { Backup.shared.woken(task) }
            }
        }
        Transfers.shared.connect()
        return true
    }
    func application(_ app: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
        Transfers.shared.woken(completionHandler)
    }

    private var hold = UIBackgroundTaskIdentifier.invalid
    private func letGo() {
        guard hold != .invalid else { return }
        UIApplication.shared.endBackgroundTask(hold)
        hold = .invalid
    }
    func opened() {
        letGo()
        Look.apply(animated: false)
        Library.shared.checkAccess()
        Task {
            await Session.shared.findHome()
            await Session.shared.refreshSite()
            if Session.shared.account != nil, !Backup.shared.on { try? await Library.shared.sync() }
            Backup.shared.start()
        }
    }
    func left() {
        Backup.shared.schedule()
        guard hold == .invalid else { return }
        hold = UIApplication.shared.beginBackgroundTask { [weak self] in self?.letGo() }
        Task {
            await Backup.shared.handOver(seconds: 20)
            letGo()
        }
    }
}
