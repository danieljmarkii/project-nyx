import ExpoModulesCore
import UIKit

// CUL-3215 (PM ruling 2026-12-19, option (a)): an Undo toast stays up 30 s under assistive
// tech, and React Native cannot see iOS Switch Control when VoiceOver is off. This is the one
// read it needs: the flag and its change notice, nothing else. UIKit state, so both are read on
// the main queue.
public class SwitchControlModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("SwitchControl")

    Events("onChange")

    AsyncFunction("isRunning") { () -> Bool in
      return UIAccessibility.isSwitchControlRunning
    }.runOnQueue(.main)

    // Observe only while JS listens: the root Snackbar subscribes once for the app's life.
    OnStartObserving {
      guard self.observer == nil else { return }
      self.observer = NotificationCenter.default.addObserver(
        forName: UIAccessibility.switchControlStatusDidChangeNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onChange", ["running": UIAccessibility.isSwitchControlRunning])
      }
    }

    OnStopObserving {
      self.stopObserving()
    }

    OnDestroy {
      self.stopObserving()
    }
  }

  private func stopObserving() {
    if let observer = observer {
      NotificationCenter.default.removeObserver(observer)
      self.observer = nil
    }
  }
}
