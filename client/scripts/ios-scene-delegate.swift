// MARK: - Scene life cycle
// Apps built with the current iOS SDK must use scenes. Info.plist (UIApplicationSceneManifest)
// points here and loads Main.storyboard, which creates the Capacitor web view, into the window.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        // The window and the Capacitor view controller come from Main.storyboard; nothing else to set up.
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        // Forward URL opens to Capacitor (what AppDelegate's open-url method did before scenes)
        for context in URLContexts {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: [:])
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        // Forward Universal Links / Handoff to Capacitor
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }
}
