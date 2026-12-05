import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { addSceneLifecycle } = require('../plugins/withIosSceneLifecycle');

// Expo SDK 54's AppDelegate.swift as prebuild writes it, before plugins run.
const TEMPLATE = `import Expo
import React
import ReactAppDependencyProvider

@UIApplicationMain
public class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory
    bindReactNativeFactory(factory)

#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  // Linking API
  public override func application(
    _ app: UIApplication,
    open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    return super.application(app, open: url, options: options) || RCTLinkingManager.application(app, open: url, options: options)
  }

  // Universal Links
  public override func application(
    _ application: UIApplication,
    continue userActivity: NSUserActivity,
    restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
  ) -> Bool {
    let result = RCTLinkingManager.application(application, continue: userActivity, restorationHandler: restorationHandler)
    return super.application(application, continue: userActivity, restorationHandler: restorationHandler) || result
  }
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
  // Extension point for config-plugins

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    // needed to return the correct URL for expo-dev-client.
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    return RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
#else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
`;

// What the first version of the plugin appended (2026-09-24). ios/ folders
// generated before links were forwarded still end with it.
const LEGACY = `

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

const out: string = addSceneLifecycle(TEMPLATE);

/** The body of a Swift func, from its signature to the closing brace at the same indent. */
function swiftFunc(source: string, signature: RegExp): string {
  const start = source.search(signature);
  expect(start, `no func matching ${signature}`).toBeGreaterThanOrEqual(0);
  const indent = /^ */.exec(source.slice(source.lastIndexOf('\n', start) + 1))![0];
  const end = source.indexOf(`\n${indent}}\n`, start);
  return source.slice(start, end);
}

describe('withIosSceneLifecycle', () => {
  // Once an app has scenes, UIKit hands a running app's links to the scene
  // delegate and stops calling AppDelegate's linking methods, which is where
  // RCTLinkingManager and expo-linking hear about them (iPad, 2026-12-03:
  // echo:// and universal links opened the app and never navigated).
  it('forwards links that arrive while the app runs to AppDelegate', () => {
    const openURLs = swiftFunc(out, /func scene\(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>\)/);
    expect(openURLs).toContain('open(URLContexts)');
    const universal = swiftFunc(out, /func scene\(_ scene: UIScene, continue userActivity: NSUserActivity\)/);
    expect(universal).toContain('continueActivity(userActivity)');

    expect(swiftFunc(out, /private func open\(/)).toContain(
      'appDelegate.application(UIApplication.shared, open: context.url, options: options)',
    );
    expect(swiftFunc(out, /private func continueActivity\(/)).toContain(
      'appDelegate.application(UIApplication.shared, continue: activity)',
    );
  });

  // A launch link arrives in the scene's connection options, after
  // didFinishLaunching. RCTLinkingManager's getInitialURL only reads the launch
  // options React Native started with, so it answered null.
  it('starts React Native from the scene in release builds, with the launch link in its launch options', () => {
    const didFinish = swiftFunc(out, /public override func application\(\n\s+_ application: UIApplication,\n\s+didFinishLaunchingWithOptions/);
    expect(didFinish).toContain('EchoSceneLaunch.start(launchOptions) { [weak self] options in');
    expect(didFinish).toMatch(/withModuleName: "main",\s+in: self\?\.window,\s+launchOptions: options\)/);
    expect(didFinish, 'React Native must not also start directly').not.toMatch(/in: window,\s+launchOptions: launchOptions/);
    // Expo's subscribers still run inside didFinishLaunching.
    expect(didFinish).toContain('return super.application(application, didFinishLaunchingWithOptions: launchOptions)');

    const start = swiftFunc(out, /static func start\(/);
    expect(start).toMatch(/#if DEBUG\n[\s\S]*startReactNative\(launchOptions\)\n#else\n[\s\S]*pendingStart = startReactNative\n#endif/);

    const connect = swiftFunc(out, /static func sceneWillConnect\(/);
    expect(connect).toContain('guard let startReactNative = pendingStart else { return }');
    expect(connect).toContain('options[.url] = context.url');
    expect(connect).toContain('options[.userActivityDictionary] = userActivity');
    // The two keys RCTLinkingManager reads a universal link from.
    expect(connect).toContain('UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType');
    expect(connect).toContain('"UIApplicationLaunchOptionsUserActivityKey": activity');
  });

  // expo-router reads its first route from expo-linking on iOS, and
  // expo-share-intent reads the hand-off from it; both only learn a link through
  // AppDelegate.
  it('starts React Native before telling AppDelegate about the launch link', () => {
    const willConnect = swiftFunc(out, /func scene\(\n\s+_ scene: UIScene,\n\s+willConnectTo session/);
    const startAt = willConnect.indexOf('EchoSceneLaunch.sceneWillConnect(connectionOptions)');
    expect(startAt).toBeGreaterThan(willConnect.indexOf('appWindow.windowScene = windowScene'));
    expect(willConnect.indexOf('open(connectionOptions.urlContexts)')).toBeGreaterThan(startAt);
    expect(willConnect.indexOf('continueActivity(activity)')).toBeGreaterThan(startAt);
  });

  it('declares one scene delegate', () => {
    expect(out.match(/class SceneDelegate\b/g)).toHaveLength(1);
    expect(out.match(/enum EchoSceneLaunch\b/g)).toHaveLength(1);
  });

  it('is idempotent across prebuilds', () => {
    expect(addSceneLifecycle(out)).toBe(out);
  });

  // `expo prebuild` without --clean edits the existing file.
  it('replaces the block the first version of the plugin wrote', () => {
    expect(addSceneLifecycle(TEMPLATE + LEGACY)).toBe(out);
  });

  it('refuses a scene delegate it did not write', () => {
    expect(() => addSceneLifecycle(`${TEMPLATE}\nclass SceneDelegate: UIResponder, UIWindowSceneDelegate {}\n`)).toThrow(/SceneDelegate/);
  });

  it('fails loudly if the template stops starting React Native the way it did', () => {
    const changed = TEMPLATE.replace('in: window,', 'in: self.window,');
    expect(() => addSceneLifecycle(changed)).toThrow(/startReactNative/);
  });

  it('fails loudly if AppDelegate stops handing links to RCTLinkingManager', () => {
    const changed = TEMPLATE.replace(' || RCTLinkingManager.application(app, open: url, options: options)', '');
    expect(() => addSceneLifecycle(changed)).toThrow(/RCTLinkingManager/);
  });

  // The cost of starting React Native from the scene: a launch that connects no
  // scene (silent push, background fetch, location, BLE…) runs no JavaScript
  // until the app is opened. Today nothing launches Echo in the background.
  it('is not undermined by a background mode that launches the app without a scene', () => {
    const app = JSON.parse(readFileSync(resolve(__dirname, '../app.json'), 'utf8')).expo;
    const modes: string[] = app.ios.infoPlist.UIBackgroundModes ?? [];
    expect(
      modes.filter(mode => mode !== 'audio'),
      'A background launch would no longer start React Native: see plugins/withIosSceneLifecycle.js before adding this mode.',
    ).toEqual([]);

    const notifications = app.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-notifications');
    expect(notifications?.[1]?.enableBackgroundRemoteNotifications ?? false).toBe(false);
  });
});
