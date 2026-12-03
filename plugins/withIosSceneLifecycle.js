const { withAppDelegate, withInfoPlist } = require('@expo/config-plugins');

/**
 * Adopt the UIScene lifecycle on iOS, so the app starts on iOS 26+, and keep
 * links reaching React Native once it has.
 *
 * Built against the iOS 27 SDK, UIKit no longer merely warns about apps that
 * only implement the app-delegate lifecycle — it traps. The app reaches
 * `UIApplicationMain`, the first scene is created, and UIKit hits `brk 0` in
 * `_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`:
 *
 *     Exception Type: EXC_BREAKPOINT (SIGTRAP)
 *     0  UIKitCore  ___UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption_block_invoke
 *     3  UIKitCore  -[UIApplication workspace:didCreateScene:withTransitionContext:completion:]
 *
 * It dies before a line of JavaScript runs, so it looks exactly like a Metro
 * or bundle failure — the app bounces straight back to the home screen and the
 * only evidence is a crash report. It is neither.
 *
 * Neither Expo SDK 54 nor React Native 0.81 ships a scene delegate (grep the
 * pods: zero hits for UIWindowSceneDelegate), so the app has to supply one.
 *
 * Two parts, and both are required — declaring the manifest on its own does
 * NOT satisfy the check. Verified: with `UIApplicationSceneManifest` present
 * but no `UISceneDelegateClassName`, UIKit traps in exactly the same frame.
 *
 *   1. Info.plist declares a scene configuration naming the delegate class.
 *   2. AppDelegate.swift gains that class.
 *
 * Adopting scenes also moves where UIKit delivers links, which the first
 * version of this plugin (2026-09-24) did not follow: echo:// links and
 * universal links opened the app and never navigated (owner's iPad,
 * 2026-12-03).
 *
 *   - While the app runs, UIKit calls the scene delegate's
 *     `scene(_:openURLContexts:)` and `scene(_:continue:)` and stops calling
 *     AppDelegate's `application(_:open:options:)` and
 *     `application(_:continue:restorationHandler:)`. Those two are where the
 *     template hands links to RCTLinkingManager (the `url` event expo-router and
 *     Linking listeners get) and to Expo's subscribers (expo-linking, which
 *     expo-share-intent reads). The scene delegate forwards both to them.
 *
 *   - A link that launches the app arrives in the scene's connection options,
 *     after `application(_:didFinishLaunchingWithOptions:)` has returned, and
 *     never in its launch options. React Native 0.81's `getInitialURL` reads
 *     only the launch options React Native was started with
 *     (RCTLinkingManager.mm reads `bridge.launchOptions`, which RCTHost copied
 *     when it was created), so it answered null. In a release build React
 *     Native therefore starts from the scene delegate, with the link added to
 *     its launch options — what React Native's own docs now do, passing the
 *     connection options to `startReactNative`. The link is then forwarded to
 *     AppDelegate too, so expo-linking records it (expo-router's first route
 *     comes from there on iOS). React Native has no listener at that point, so
 *     the `url` event that forward raises goes nowhere: one delivery, not two.
 *
 * Debug builds still start React Native inside didFinishLaunching:
 * expo-dev-launcher throws unless React Native is set up before
 * `super.application(_:didFinishLaunchingWithOptions:)` (EXDevLauncherController
 * `autoSetupStart`). It carries a custom-scheme launch link into the app
 * itself: the forwarded link becomes its pending deep link, which it passes as
 * the URL launch option. A universal link that launches a debug build still
 * reaches expo-router, through expo-linking, but not `getInitialURL`.
 *
 * Cost of deferring: a launch that connects no scene — a background launch for
 * a silent push, background fetch or a location event — no longer starts React
 * Native until someone opens the app. Echo runs no JavaScript in the background
 * (UIBackgroundModes is `audio` only, which never launches the app);
 * test/iosSceneLifecyclePlugin.test.ts fails if a mode that does is added.
 *
 * Remove this plugin once Expo ships scene support upstream — at that point two
 * delegates would be declared and the Expo one should win.
 */

const BLOCK_BEGIN = '// @generated begin withIosSceneLifecycle (plugins/withIosSceneLifecycle.js)';
const BLOCK_END = '// @generated end withIosSceneLifecycle';

// What the first version of this plugin appended. Prebuild without --clean
// edits the existing AppDelegate.swift, so an ios/ folder generated before
// links were forwarded still carries it; it is replaced, not duplicated.
const LEGACY_BLOCK = `

// MARK: - UIScene lifecycle (added by plugins/withIosSceneLifecycle.js)
//
// iOS 26+ traps apps that only implement the app-delegate lifecycle. See the
// plugin for the full crash signature and why the Info.plist entry alone is not
// enough. AppDelegate still creates the window and starts React Native; this
// only adopts that window into the scene.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else { return }

    if let appWindow = (UIApplication.shared.delegate as? AppDelegate)?.window {
      appWindow.windowScene = windowScene
      window = appWindow
      appWindow.makeKeyAndVisible()
    }
  }
}
`;

const SCENE_DELEGATE_CLASS = 'class SceneDelegate: UIResponder, UIWindowSceneDelegate';

// The template's own start call in application(_:didFinishLaunchingWithOptions:).
const START_CALL =
  /factory\.startReactNative\(\s*withModuleName:\s*("[^"\n]*"),\s*in:\s*window,\s*launchOptions:\s*launchOptions\s*\)/;
const DEFERRED_START_MARKER = 'EchoSceneLaunch.start(launchOptions)';

// The template calls RCTLinkingManager from these. If a template stops doing
// so, forwarding links to AppDelegate would no longer reach React Native.
const LINKING_CALLS = [
  'RCTLinkingManager.application(app, open: url, options: options)',
  'RCTLinkingManager.application(application, continue: userActivity, restorationHandler: restorationHandler)',
];

const deferredStart = (moduleName) => `// A launch link reaches a scene app in the scene's connection options,
    // after this method returns, so SceneDelegate starts React Native
    // (plugins/withIosSceneLifecycle.js).
    ${DEFERRED_START_MARKER} { [weak self] options in
      factory.startReactNative(
        withModuleName: ${moduleName},
        in: self?.window,
        launchOptions: options)
    }`;

const SCENE_DELEGATE = `
${BLOCK_BEGIN}
//
// UIScene lifecycle. iOS 26+ traps apps that only implement the app-delegate
// lifecycle, and adopting scenes changes where UIKit delivers links; the plugin
// explains both. AppDelegate still creates the window; this adopts it into the
// scene, starts React Native in release builds, and passes links on to
// AppDelegate, where React Native and Expo listen for them.

/// Holds React Native's start until the scene connects, so a link that launched
/// the app can travel in the launch options — the only place RCTLinkingManager's
/// getInitialURL looks. UIKit calls both functions on the main thread.
enum EchoSceneLaunch {
  typealias LaunchOptions = [UIApplication.LaunchOptionsKey: Any]

  private static var pendingStart: ((LaunchOptions?) -> Void)?
  private static var pendingOptions: LaunchOptions?

  static func start(_ launchOptions: LaunchOptions?, _ startReactNative: @escaping (LaunchOptions?) -> Void) {
#if DEBUG
    // expo-dev-launcher throws unless React Native is set up before
    // super.application(_:didFinishLaunchingWithOptions:). It passes a launch
    // link to the app itself, as its pending deep link.
    startReactNative(launchOptions)
#else
    pendingOptions = launchOptions
    pendingStart = startReactNative
#endif
  }

  /// Starts React Native if it is still waiting, with the link that launched
  /// the app in its launch options. Once it has started this does nothing, so a
  /// scene that reconnects to a running app leaves it alone.
  static func sceneWillConnect(_ connectionOptions: UIScene.ConnectionOptions) {
    guard let startReactNative = pendingStart else { return }
    pendingStart = nil
    var options = pendingOptions ?? [:]
    pendingOptions = nil

    if let context = connectionOptions.urlContexts.first {
      options[.url] = context.url
      if let source = context.options.sourceApplication { options[.sourceApplication] = source }
      if let annotation = context.options.annotation { options[.annotation] = annotation }
    }
    let activities = connectionOptions.userActivities
    if let activity = activities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb }) ?? activities.first {
      // The shape UIKit used before scenes. RCTLinkingManager reads these two keys.
      let userActivity: [String: Any] = [
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ]
      options[.userActivityDictionary] = userActivity
    }
    startReactNative(options)
  }
}

${SCENE_DELEGATE_CLASS} {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    if let windowScene = scene as? UIWindowScene,
       let appWindow = (UIApplication.shared.delegate as? AppDelegate)?.window {
      appWindow.windowScene = windowScene
      window = appWindow
    }

    EchoSceneLaunch.sceneWillConnect(connectionOptions)
    window?.makeKeyAndVisible()

    // Tell AppDelegate about the launch link, as UIKit did before scenes, so
    // expo-linking records it. On a cold start React Native has no listener
    // yet, so RCTLinkingManager's url event goes nowhere and getInitialURL is
    // the one delivery. A scene reconnecting to a running app gets the event.
    open(connectionOptions.urlContexts)
    for activity in connectionOptions.userActivities {
      continueActivity(activity)
    }
  }

  // Links while the app runs. UIKit no longer calls AppDelegate's
  // application(_:open:options:) or application(_:continue:restorationHandler:)
  // once the app has scenes; without these the link is dropped.
  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    open(URLContexts)
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    continueActivity(userActivity)
  }

  private func open(_ contexts: Set<UIOpenURLContext>) {
    guard let appDelegate = UIApplication.shared.delegate as? AppDelegate else { return }
    for context in contexts {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
      if let source = context.options.sourceApplication { options[.sourceApplication] = source }
      if let annotation = context.options.annotation { options[.annotation] = annotation }
      _ = appDelegate.application(UIApplication.shared, open: context.url, options: options)
    }
  }

  private func continueActivity(_ activity: NSUserActivity) {
    guard let appDelegate = UIApplication.shared.delegate as? AppDelegate else { return }
    _ = appDelegate.application(UIApplication.shared, continue: activity) { restorables in
      restorables?.forEach { $0.restoreUserActivityState(activity) }
    }
  }
}
${BLOCK_END}
`;

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const GENERATED_BLOCK = new RegExp(`\\n${escapeRegExp(BLOCK_BEGIN)}[\\s\\S]*?${escapeRegExp(BLOCK_END)}\\n`);

/**
 * AppDelegate.swift → the same file with React Native's start deferred to the
 * scene and the scene delegate appended. Running it on its own output, or on
 * what the first version of the plugin wrote, gives the same file.
 */
function addSceneLifecycle(contents) {
  let out = contents.replace(LEGACY_BLOCK, '').replace(GENERATED_BLOCK, '');

  if (out.includes(SCENE_DELEGATE_CLASS)) {
    throw new Error(
      'withIosSceneLifecycle: AppDelegate.swift already declares a SceneDelegate this plugin did not write ' +
        '(an edited copy of an older block?). Regenerate it with `npx expo prebuild --platform ios --clean`.',
    );
  }

  const missing = LINKING_CALLS.filter((call) => !out.includes(call));
  if (missing.length > 0) {
    throw new Error(
      'withIosSceneLifecycle: the AppDelegate template no longer calls ' +
        missing.join(' / ') +
        '. The scene delegate forwards links to those AppDelegate methods; check where the new template ' +
        'hands links to React Native before changing the forwarding.',
    );
  }

  if (!out.includes(DEFERRED_START_MARKER)) {
    const match = out.match(START_CALL);
    if (!match) {
      throw new Error(
        'withIosSceneLifecycle: could not find `factory.startReactNative(withModuleName:in: window, ' +
          'launchOptions: launchOptions)` in AppDelegate.swift. The Expo template changed; without the deferred ' +
          'start, a link that launches the app never reaches Linking.getInitialURL().',
      );
    }
    out = out.replace(START_CALL, deferredStart(match[1]));
  }

  return out + SCENE_DELEGATE;
}

const withSceneDelegateClass = (config) =>
  withAppDelegate(config, (cfg) => {
    if (cfg.modResults.language !== 'swift') {
      throw new Error(
        `withIosSceneLifecycle expected a Swift AppDelegate, got "${cfg.modResults.language}". ` +
          'Without the scene delegate the app traps on launch on iOS 26+.',
      );
    }

    cfg.modResults.contents = addSceneLifecycle(cfg.modResults.contents);
    return cfg;
  });

const withSceneManifest = (config) =>
  withInfoPlist(config, (cfg) => {
    // $(PRODUCT_MODULE_NAME) is substituted by Xcode when it processes the
    // Info.plist, which keeps this correct if the target is ever renamed.
    cfg.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
          },
        ],
      },
    };

    return cfg;
  });

module.exports = (config) => withSceneManifest(withSceneDelegateClass(config));
module.exports.addSceneLifecycle = addSceneLifecycle;
