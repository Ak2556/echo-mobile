# Android on the PC, iOS on the Mac

[← Documentation](README.md)

Android Studio, the emulator and Gradle run on a separate PC. The MacBook keeps Xcode, the iOS simulator and iOS builds.

**The PC's operating system was not known when this was written.** Commands are bash (Linux, macOS, WSL, Git Bash). Where Windows differs, a PowerShell form follows. Three things matter most on Windows:

- **`eas build --local` does not run on native Windows.** Expo supports it on macOS and Linux only (WSL works, unofficially). The CLI refuses it (eas-cli 27.11.0: "Unsupported platform, macOS or Linux is required to build apps for Android"); under WSL `process.platform` is `linux`, so it passes the check. On Windows, build with Gradle directly (section 5) or use the GitHub Actions APK.
- Windows has no `bash`, `unzip` or `sed`. The Android flow needs two small checks that used them, so they are Node scripts: [`scripts/verify-apk.mjs`](../scripts/verify-apk.mjs) and [`scripts/android-version-code.mjs`](../scripts/android-version-code.mjs).
- **Nothing here was run on a Windows machine.** The commands were run on macOS and the Windows parts come from reading the scripts and Expo's docs. Mark anything that fails on the PC and fix this page.

## 1. Who does what

| Work | Mac | PC |
|---|---|---|
| Android Studio, emulator, `adb`, Gradle, Android release builds | stop | **yes** |
| Android OTA publish and its on-device check | fallback | **yes**, once its fingerprint matches (section 7) |
| Xcode, simulator, iOS builds, TestFlight, iOS OTA, anything under `ios/` | **yes** | no |
| JS/TS edits, `lint`, `typecheck`, `test`, git, PRs | either | either |
| Release keystore | has it | **has a copy too** (section 4) |

Claude's memory notes (`~/.claude/projects/…/memory`) live on the Mac only. A Claude session on the PC does not see them, so everything the PC needs is on this page and in `CLAUDE.md`.

## 1a. Checkouts on the Mac: one native folder per checkout

`ios/` and `android/` are generated and gitignored (CNG) and must sit at the repo root, so they cannot be split inside one tree. They are split by checkout instead. A rebuild, a `prebuild --clean` or a Gradle or Xcode cache for one platform then cannot touch the other, and both can run at the same time.

| Checkout | Branch | Native folder it may hold | For |
|---|---|---|---|
| `echo-ios` | a feature branch | `ios/` only | iOS: Xcode, the simulator, iOS builds and bundle checks |
| `echo-android` | `main`, or a `fix/…` branch cut from it | `android/` only | Android on the Mac: Gradle, the emulator, Android builds. The PC's single clone plays this role there |
| `echo-ios-release` | `build/echox-test` | `ios/` only | iOS store builds, TestFlight, and the checkout iOS release fixes are committed in |
| `echo-android-release` | detached at `build/echox-test` | `android/` only | Android store builds (AAB, website APK) |
| scratch worktrees | detached | none | OTA publishing and fingerprint checks (section 7) |

- Never run `expo prebuild` without `--platform`: `npx expo prebuild --platform ios` in `echo-ios`, `--platform android` in `echo-android`. For the same reason, never `expo run:android` in `echo-ios` or `expo run:ios` in `echo-android`: it generates the other platform's folder there.
- Git allows a branch in one worktree only, so `echo-android` owns `main`, `echo-ios-release` owns `build/echox-test`, and `echo-android-release` is detached at it: after a release fix lands there, run `git switch --detach build/echox-test` in `echo-android-release`. `echo-ios` works on feature branches. Update `echo-android` with `git pull --ff-only`.
- Give Metro its own port so both can run: iOS keeps 8081, Android uses `npx expo start --port 8082`.
- A new checkout needs the gitignored `.env` (`cp ../echo-ios/.env .env`) and a real `node_modules`: an APFS clone (`cp -Rc ../echo-ios/node_modules node_modules`) or `npm ci`, never a symlink.
- OTA fingerprints and publishes still come from a clean detached worktree (section 7), not from either of these.

## 2. What in the repo assumed the Mac

Audited 2026-12-02. Only the first three rows need action on the PC.

| Where | Assumption | On the PC |
|---|---|---|
| `scripts/verify-apk-signer.sh` | bash; SDK defaults to `~/Library/Android/sdk`; looks for a file named `apksigner`, but Windows has `apksigner.bat` | CI keeps using it on Ubuntu. On the PC use `node scripts/verify-apk.mjs` (same debug-key refusal, plus signer and runtime checks) |
| `.envrc` (direnv) | Homebrew and `/usr/libexec/java_home` JDK lookup, macOS SDK path | Set `JAVA_HOME` and `ANDROID_HOME` yourself (section 3). direnv is not needed |
| `docs/deployment/android-build.md` | `eas build --local`, `shasum -a 256`, `direnv allow` | Fine on Linux/WSL. Not on native Windows: use section 5 |
| Mac-only recipes from earlier sessions (not in the repo) | `sed -i ''` (BSD), `cp -Rc` (APFS clone), `zip`/`unzip`, `osx-bin/hermesc`, `~/.echo-signing`, `ls` aliased to `eza` | Replaced below: `android-version-code.mjs`, a real `npm ci`, the JDK's `jar`, per-OS `hermesc`, section 4 |
| `scripts/probe-flows.mjs`, `~/.echo-local` | Local Supabase stack lives on the Mac | Not needed for Android. Point `.env` at the hosted project |
| `.mcp.json` | Per-machine and gitignored; the `claude.ai Supabase` connector resolves to the wrong project | Do not recreate it. Use the Supabase CLI (`CLAUDE.md`) |
| `package.json` `mac:*`, `loadtest:all` | Electron shell, bash | Irrelevant to Android |
| `.github/workflows/*`, `fastlane_android/` | `ubuntu-latest`, Ruby | No Mac assumption. `fastlane` is CI-only; skip it on the PC |
| `app.json`, `app.config.js`, `plugins/*`, `eas.json`, `fingerprint.config.js` | none found (paths use `path.join`) | none |

## 3. PC setup

| Tool | Version | Source of the number |
|---|---|---|
| Node | 22 LTS (minimum 20.19.4) | React Native 0.81 `engines`; the OTA workflow needs 22 for `eas-cli` |
| JDK | **17** (Temurin or Zulu) | CI uses Zulu 17. Android Studio's bundled JBR 21 also built the app on the Mac. **24 fails** the CMake step with only a "restricted method" warning |
| SDK platform | `android-36` | `compileSdk` / `targetSdk` 36, `minSdk` 24 (`react-native/gradle/libs.versions.toml`) |
| Build-tools | `36.0.0` | `buildTools` in the same file. Holds `apksigner`, `zipalign` (with `-P 16`) and `aapt2` |
| NDK | `27.1.12297006` | RN 0.81 `ndkVersion` |
| CMake | `3.22.1` | AGP's default; installed on the Mac |
| Platform-tools, Emulator, Command-line Tools | latest | `adb`, `emulator`, `sdkmanager` |
| Gradle / AGP / Kotlin | 8.14.3 / 8.11.0 / 2.1.20 | Generated project; the wrapper downloads Gradle |
| Memory, disk | 16 GB RAM, 40 GB free (a guideline, not measured) | CI runners have 16 GB; a cold release build died at Gradle's default 2 GB heap there |

Install the SDK pieces in Android Studio's SDK Manager (tick *Show Package Details*), or with `sdkmanager` after installing Command-line Tools.

**Windows, once, before cloning:**

```powershell
git config --global core.autocrlf input    # CRLF breaks the .sh files AND changes the OTA fingerprint
git config --global core.longpaths true
git clone https://github.com/Ak2556/echo-mobile.git C:\echo    # short path: RN's CMake step hits 260-char limits
```

**Every machine:**

```bash
npm ci
```

Environment (direnv is not used on the PC):

| | bash | PowerShell |
|---|---|---|
| JDK | `export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64` | `$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-17…"` |
| SDK | `export ANDROID_HOME=$HOME/Android/Sdk` | `$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"` |
| PATH | add `$ANDROID_HOME/platform-tools`, `/emulator`, `/build-tools/36.0.0` | the same with `\`; or set them permanently in System Properties |
| One var for one command | `NAME=x cmd` | `$env:NAME = "x"; cmd` (it stays set in that window) |
| Home folder | `~`, `$HOME` | `$env:USERPROFILE` (PowerShell does not expand `~` for native programs) |
| Gradle | `./gradlew` | `.\gradlew.bat` |

Make them permanent so a backgrounded build, an editor task or a fresh terminal sees them: a build that does not says only `SDK location not found`.

Three files outside git:

- **`.env`** in the repo root, with `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` (public by design; list in `.env.example`). Copy it from the Mac, or `npx eas-cli env:pull --environment production --path .env`. **Without it the release bundle silently talks to `https://placeholder.supabase.co`** (`lib/supabase.ts`) and every request fails.
- **`~/.gradle/gradle.properties`** (Windows: `%USERPROFILE%\.gradle\gradle.properties`) with `org.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g`. The generated `android/gradle.properties` says 2 GB, which ran out of heap in zipflinger on CI; the user-level file wins and survives `prebuild --clean`.
- The release key, copied from the Mac once (section 4).

**Emulator.** Android Studio, Device Manager, create a device with a **Google APIs** x86_64 image, API 34 to 36 (the voice features use Google's speech service; CI's AOSP image is only for a launch test). Use 4 GB RAM. Hardware acceleration is required: Windows Hypervisor Platform (enable it in "Turn Windows features on or off"), or KVM on Linux (`/dev/kvm`, your user in the `kvm` group). The store APK contains x86_64 libraries (`reactNativeArchitectures` lists four ABIs), so no ARM image is needed.

## 4. The signing key

One key signs everything Android that ships: the website APK, the Play AAB and every in-place upgrade on a device. It is the **EAS keystore**; its certificate SHA-256 starts **`64:63:5D:45`** (full: `64:63:5D:45:86:07:C3:20:93:F3:86:E3:B8:6B:71:62:0F:F3:38:07:F9:EB:0A:53:C1:9C:89:9B:9B:06:54:C1`, the one in `assetlinks.json`, so not secret). An APK signed with any other key cannot be installed over an existing install, so users would lose their data. **Never generate a replacement.**

On the Mac it is four files in `~/.echo-signing/`: `echo-release.jks`, `echo-release.store-password`, `echo-release.key-password`, `echo-release.alias`. EAS also holds the master copy (`npx eas-cli credentials -p android`, interactive).

**Decision (owner, 2026-12-02): the key is kept on both the Mac and the PC.** The PC needs it for a signed local Gradle build and for re-signing a patched APK so `adb install -r` keeps an installed app's data. EAS holds the master copy as well, so the key lives in three places. That is the intended state: keep it at three, and make no further copies (no cloud-synced folder, no repository, no chat, no screenshot).

**Copying it to the PC, once.** Four rules: it travels encrypted, the passwords travel through a different channel from the file, nothing goes through a cloud-synced folder, and nobody pastes a password into chat or into a Claude session.

1. On the Mac, put the four files in one encrypted archive: attach them to a password-manager item (best), or `7z a -p -mhe=on key.7z ~/.echo-signing/*` (AES-256). A USB stick is fine; email, chat, Drive, iCloud and OneDrive are not.
2. Send the archive password separately.
3. On the PC, extract to `~/.echo-signing/` (Windows: `%USERPROFILE%\.echo-signing\`), delete the archive and the USB copy, and restrict access: `chmod 700 ~/.echo-signing && chmod 600 ~/.echo-signing/*`, or on Windows (PowerShell) `icacls "$env:USERPROFILE\.echo-signing" /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F"`. Turn on BitLocker or full-disk encryption.
4. Check it, without printing a password:

```bash
keytool -list -v -keystore ~/.echo-signing/echo-release.jks -storepass:file ~/.echo-signing/echo-release.store-password | grep SHA256
```

(PowerShell: pipe to `Select-String SHA256`.) It must print a line starting `64:63:5D:45`. Never `cat` the password files and never put them on a command line; the commands below read them from files or from the environment.

Until the copy is made, or on a machine that must not hold it, the key-free routes are: GitHub Actions *Android Beta Build* (`workflow_dispatch`; signs with the repository secrets, pins the runtime, refuses a debug-signed APK, **but also pushes the build to Firebase testers and is not the hardened build**); on Linux or WSL `eas build --local --profile production` for an AAB (EAS supplies the key for that build); and any APK on a **fresh** emulator, which needs no particular key.

## 5. Build a signed release APK or AAB on the PC

Store and website builds come from **`build/echox-test`**, not `main`: `main` is still the app named `echo`, with a different runtime. Check out that branch (or a clean worktree of it) first.

| | `main` | `build/echox-test` |
|---|---|---|
| App name, `versionCode` in `app.json` | `echo`, 2 | `EchoX`, 19 |
| Android runtime (`fingerprint:generate`) | `4cc812e71ab9…` | **`317ad4358395d88489dd571ed51238a9378e0b00`** |
| iOS runtime | `efd9e9353931…` | `862b4efc137c…` |

(Measured 2026-12-02 from clean worktrees of `main` @ `da6f5129` and `build/echox-test` @ `8c610e29`. A change to native config, a plugin or a native dependency moves them; JS-only changes do not.)

**The runtime decides whether OTA updates reach a build.** An OTA reaches only an APK whose embedded `assets/fingerprint` equals the runtime `eas update` computes. The hardened build changes the config the runtime is computed from, so **compute the runtime first, from the clean tree with the hardening flag unset and before `android/` exists, and pin it**, exactly as `android-beta.yml` does:

```bash
git status --short                      # must print nothing, and android/ must not exist yet
export EXPO_UPDATES_FINGERPRINT_OVERRIDE=$(npx expo-updates fingerprint:generate --platform android | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).hash")
echo $EXPO_UPDATES_FINGERPRINT_OVERRIDE # must start 317ad435 on build/echox-test

export ECHO_HARDENED_BUILD=1            # R8 + resource shrinking + console.log stripped (the v21 website APK was built with it)
export SENTRY_DISABLE_AUTO_UPLOAD=true  # else the Sentry Gradle plugin fails without a token
CI=1 npx expo prebuild --platform android --clean --no-install
node scripts/android-version-code.mjs 22     # see below
```

PowerShell: `$env:EXPO_UPDATES_FINGERPRINT_OVERRIDE = (npx expo-updates fingerprint:generate --platform android | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).hash")`, then `$env:ECHO_HARDENED_BUILD = "1"` and so on.

**`versionCode`.** `app.json` holds the committed number and prebuild copies it into `android/app/build.gradle`; never edit `app.json` for a one-off build. `adb install -r` refuses a lower code than the installed one, and Play refuses a code it has already seen. As of 2026-11-24 the EAS counter was Android 21 (`npx eas-cli build:version:get -p android` shows the live value), so the next build that will really ship is 22 or higher. If you ship from the PC with Gradle, EAS's remote counter does not move: set it afterwards (`eas build:version:set -p android`, interactive) so a later EAS build does not reuse the number.

**Build.** Clear the incremental outputs that go stale (Gradle does not track `app.json` for them; this is how a local build once embedded an old runtime), then sign with the key through the environment, never `gradle.properties`:

```bash
node -e "for (const d of ['app/build/generated/assets/createReleaseUpdatesResources','app/build/intermediates/assets/release/mergeReleaseAssets','app/build/outputs']) require('fs').rmSync('android/'+d,{recursive:true,force:true})"

export ORG_GRADLE_PROJECT_ECHO_UPLOAD_STORE_FILE=$HOME/.echo-signing/echo-release.jks   # forward slashes, even on Windows
export ORG_GRADLE_PROJECT_ECHO_UPLOAD_STORE_PASSWORD=$(cat ~/.echo-signing/echo-release.store-password)
export ORG_GRADLE_PROJECT_ECHO_UPLOAD_KEY_PASSWORD=$(cat ~/.echo-signing/echo-release.key-password)
export ORG_GRADLE_PROJECT_ECHO_UPLOAD_KEY_ALIAS=$(cat ~/.echo-signing/echo-release.alias)
cd android && ./gradlew assembleRelease     # APK -> app/build/outputs/apk/release/app-release.apk
              ./gradlew bundleRelease       # AAB -> app/build/outputs/bundle/release/app-release.aab
```

PowerShell: `$env:ORG_GRADLE_PROJECT_ECHO_UPLOAD_STORE_FILE = "C:/Users/you/.echo-signing/echo-release.jks"` and `$env:ORG_GRADLE_PROJECT_ECHO_UPLOAD_STORE_PASSWORD = (Get-Content -Raw "$env:USERPROFILE\.echo-signing\echo-release.store-password").Trim()` (same for key password and alias), then `cd android; .\gradlew.bat assembleRelease`. Do not echo these variables.

If `plugins/withAndroidReleaseSigning.js` finds no `ECHO_UPLOAD_STORE_FILE`, Gradle quietly signs with Expo's shared debug key. That is why the next step is not optional. Expect about 6 minutes warm and 15 to 40 cold (Mac and CI figures; the PC is untimed). If the lint step crashes ("Can't initialize detector"), add `-x lintVitalAnalyzeRelease -x lintVitalReportRelease -x lintVitalRelease`, as the Maestro workflow does.

**Verify before the file leaves the PC** (Node and a JDK are enough; no `unzip`):

```bash
node scripts/verify-apk.mjs android/app/build/outputs/apk/release/app-release.apk --signer 64:63:5d:45 --runtime "$EXPO_UPDATES_FINGERPRINT_OVERRIDE"
zipalign -c -P 16 4 android/app/build/outputs/apk/release/app-release.apk && echo aligned
```

(PowerShell: `--runtime $env:EXPO_UPDATES_FINGERPRINT_OVERRIDE`.) The script refuses a debug-signed APK, prints the signer and the embedded runtime, and exits non-zero on a mismatch. The runtime check only proves Gradle honoured the pin; you still read the pinned value yourself and confirm it starts `317ad435` on `build/echox-test`. An AAB is not an APK: check its signer with `keytool -printcert -jarfile android/app/build/outputs/bundle/release/app-release.aab` (it must print a `SHA256:` starting `64:63:5D:45`; this is how the v21 AAB checks out), and read the runtime from an APK of the same tree.

**Linux or WSL alternative.** EAS supplies the credentials and the `versionCode` (remote counter, `autoIncrement`), and a local build spends no cloud quota: `npx eas-cli build --local --platform android --profile production --non-interactive --output ./EchoX.aab` (`--profile preview` makes an APK). It needs the same JDK, SDK and NDK. Do not run it without `--local`: that spends EAS build quota. The store AAB v21 was cut this way; the hardening flag is not in `eas.json`, so check what the build embeds with the section 5 checks.

Publishing a file (R2, Play) is unchanged: [`deployment/android-build.md`](deployment/android-build.md). The owner uploads AABs to Play by hand.

## 6. Test on the emulator

| I want | Do |
|---|---|
| Edit JS and see it at once | Dev build: `npx expo run:android` once (debug variant, debug-signed, so it **cannot be installed over a release-signed EchoX**: uninstall first and log in again), then `npx expo start --dev-client` |
| Try uncommitted JS against the exact release build with its login and data | Swap the bundle into the installed APK (below). Works only while native config and dependencies are unchanged since that APK |
| A native change (plugin, dependency, `app.json` native keys) | Full build (section 5), then `adb install -r app-release.apk` |

**Bundle swap.** A release APK has the JS embedded, so source edits never show. This replaces the embedded Hermes bundle and re-signs. It uses the JDK's `jar` instead of `zip`, so it runs the same on every OS. (Verified on the Mac 2026-12-02 on the v21 APK up to `apksigner verify`: same 1755 entries, 16 KB aligned, v2 and v3 signatures valid. The launch on a device was last confirmed on 2026-11-30 with the `zip` version of this recipe.)

```bash
# 1. Build the JS (unminified, so not byte-identical to a release build; images and fonts are NOT swapped)
node -e "for (const d of ['out','stage/assets']) require('fs').mkdirSync(d,{recursive:true})"
NODE_ENV=production npx expo export:embed --platform android --entry-file node_modules/expo-router/entry.js \
  --bundle-output out/index.android.bundle --assets-dest out/res --dev false --minify false
node_modules/react-native/sdks/hermesc/osx-bin/hermesc -emit-binary -O -out stage/assets/index.android.bundle out/index.android.bundle
#   hermesc folder per OS: osx-bin | linux64-bin | win64-bin (hermesc.exe). The repo's own Hermes, so the bytecode matches the app.

# 2. Take the installed APK and the manifest it embeds
adb shell pm path com.downloadecho.echo          # -> package:/data/app/.../base.apk
adb pull /data/app/.../base.apk base.apk
( cd stage && jar xf ../base.apk assets/app.manifest )

# 3. expo-updates trap: a previously downloaded OTA beats the embedded bundle, so the old UI keeps showing.
#    Give the embedded manifest a new id and a commitTime far in the future.
node -e "const fs=require('fs'),f='stage/assets/app.manifest',m=JSON.parse(fs.readFileSync(f,'utf8'));m.id=require('crypto').randomUUID();m.commitTime=1797000000000;fs.writeFileSync(f,JSON.stringify(m))"

# 4. Replace the two entries (no recompress, no new MANIFEST.MF), align, sign
cp base.apk work.apk
jar --update --file work.apk --no-manifest --no-compress -C stage assets/index.android.bundle -C stage assets/app.manifest
zipalign -f -P 16 4 work.apk aligned.apk
apksigner sign --ks ~/.echo-signing/echo-release.jks --ks-pass file:$HOME/.echo-signing/echo-release.store-password \
  --key-pass file:$HOME/.echo-signing/echo-release.key-password --ks-key-alias "$(cat ~/.echo-signing/echo-release.alias)" \
  --out patched.apk aligned.apk
node scripts/verify-apk.mjs patched.apk --signer 64:63:5d:45
adb install -r patched.apk
```

- Same key as the installed build keeps login and data. Until the key is on the PC, uninstall first and sign with a throwaway key (`keytool -genkeypair …`); the app starts logged out.
- Do **not** delete `META-INF/*` from an APK by hand: it holds `META-INF/services`, and without it the app crashes at launch with "Module with the Main dispatcher is missing". The v21 APK has no v1 signature files (min SDK 24, so v2 and v3 only), so there was nothing to delete; if a future build lists `META-INF/*.SF`, `*.RSA` or `MANIFEST.MF`, remove only those, with a zip tool, before step 4.
- When finished, reinstall the original `base.apk`. Accounts on the emulator are the owner's and sync (last write wins): label test data "QA test …" and delete it.
- Emulator quirks: right after boot give it about five minutes before judging performance (a first run under 98% host CPU gave an ANR and a Java OOM that did not recur). If it loses all network after the host sleeps, relaunch with `emulator -avd <name> -dns-server 8.8.8.8,1.1.1.1`.

## 7. OTA updates

JS-only fixes ship with `eas update`; a build is needed only for native changes. The production channel is wired into the APK (`app.json` `updates.requestHeaders`), so one publish reaches the website APK and the Play build when they share a runtime (v21 both carry `317ad435…`).

Rules, all learned the expensive way:

1. Publish from a **clean detached worktree of `origin/build/echox-test`** with the fixes on it, never from a working tree with uncommitted files.
2. **`node_modules` must be a real install**, not a symlink or a junction: a link changes the fingerprint. On the Mac the worktree gets an APFS clone (`cp -Rc`); on the PC run `npm ci` in the worktree. Step 3 is what proves it came out the same.
3. The runtime the publish will use must equal the one the installed builds carry. Check it in that worktree, with `ECHO_HARDENED_BUILD` **unset**:

   ```bash
   git fetch origin build/echox-test
   git worktree add --detach ../echo-ota origin/build/echox-test      # Windows: a short path, e.g. C:\ota
   cd ../echo-ota && npm ci
   npx expo-updates fingerprint:generate --platform android | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).hash"
   ```

   It must print `317ad4358395…` for the current EchoX builds (and not `main`'s `4cc812e7…`). If the PC prints something else, **do not publish from the PC**: likely causes are CRLF line endings (`core.autocrlf`), a symlinked `node_modules`, or a leftover `android/` in that worktree. Publish from the Mac instead; an update published for the wrong runtime reaches nobody.
4. Publish Android from the PC and iOS from the Mac, as separate publishes:

   ```bash
   npx eas-cli login        # or set EXPO_TOKEN (treat it like a password)
   npx eas-cli update --branch production --environment production --platform android --non-interactive --message "what changed"
   ```

   `--environment production` is what injects `EXPO_PUBLIC_*`; without it the update boots and every request fails against the placeholder URL. The Mac does the same with `--platform ios` (runtime `862b4efc137c…`).
5. Verify on a device: launch 1 downloads the update, launch 2 reports no update. `npx eas-cli update:insights <group> --days 30` shows unique users per group. Phones that still run an older website APK (`df84f9ad…`, `be6debbc…`) get nothing from these groups until they install v21 or later.
6. Do not publish without the owner saying so. Keep an OTA-only change JS-only: `eas.json`, plugins, native dependencies and the native keys of `app.json` feed the fingerprint and would strand installed builds. Exempt (`fingerprint.config.js`): `.gitignore`, the `package.json` scripts and, on `build/echox-test`, the app version and build numbers, so a `versionCode` bump does not move the runtime.

## 8. Handing work between the machines

- **Git is the only channel.** No file copies of source between machines. Native folders are never committed: `android/` and `ios/` are gitignored prebuild output (CNG). Configure native behaviour in `app.json`, `app.config.js` and `plugins/`.
- One branch per change, cut from `main` (`fix/…`, `feat/…`). One machine owns a branch at a time: finish, push, then the other pulls. Nobody commits to a branch the other machine has unpushed work on.
- Android-only work is done and pushed from the PC; iOS-only work from the Mac. A change touching both platforms is pushed by whoever finished it, then pulled and checked on the other machine.
- **Pushes, PRs, merges and OTAs happen only when the owner says so.** The owner merges. Fixes that must reach the store builds are cherry-picked onto `build/echox-test`, which is also pushed on the owner's say-so.
- Commits carry no AI attribution (`Co-Authored-By` and `Claude-Session` trailers stripped; body text stays).
- Before declaring work done, on whichever machine: `npm run lint && npm run typecheck && npm test`. CI runs the same on every push and PR to `main`.
- After pulling on either machine, a changed `package-lock.json` means `npm ci`. A change in native config, a plugin or a native dependency means a new `prebuild --clean` and a full build, not a bundle swap, and it moves the runtime: tell the owner before it merges, because installed builds stop receiving OTAs.
- EAS build quota is limited: do not start `eas build` without `--local`; batch small changes onto the next planned build.
