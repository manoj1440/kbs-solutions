# Android APK / AAB release (F-906)

## One-time setup
1. `cd apps/mobile && pnpm dlx eas-cli@latest init` — links the Expo project and writes `expo.extra.eas.projectId` into `app.json` (commit it). Push tokens (F-701) need this id.
2. Signing: let EAS manage the Android keystore (`eas credentials -p android` → *Generate new keystore*). For local builds export the same keystore once (`eas credentials` → *Download*) and keep it in the secret manager — never in git. Losing it means the app can no longer be updated on devices.
3. Replace the placeholder API URLs in `apps/mobile/eas.json` (`preview` = UAT, `production` = production). `release-check` refuses `*.invalid`, `localhost` and `10.0.2.2`.

## Versioning
- `expo.version` in `app.json` is the user-visible version (semver; bump for every release). `runtimeVersion.policy = appVersion`.
- Build numbers (`versionCode`) come from EAS (`cli.appVersionSource: remote`, `autoIncrement: true` on preview/production), so two builds never share a code. Local builds read the same remote counter.

## Build
```bash
cd apps/mobile
eas build --platform android --profile preview           # internal APK for UAT (QR / link install)
eas build --platform android --profile preview --local   # same, on this machine (Android SDK + JDK 17 required)
eas build --platform android --profile production        # AAB for Play Console
eas build --platform android --profile device            # F-818: internal APK against a developer Mac on the LAN
```

`eas` is not installed globally on the Mac — use `pnpm dlx eas-cli@latest …`. Project: `d52957fe-d8b8-497b-ac7c-52ca691f43be` (owner `manojskidoss-team`, slug `kbs`).

**`device` profile (F-818):** extends `preview`, points `EXPO_PUBLIC_API_URL` at the developer Mac (`http://192.168.31.215:4000/api/v1` — update when the Mac's Wi-Fi IP changes: `ipconfig getifaddr en0`) and sets `APP_VARIANT=device`. `app.config.js` turns on `usesCleartextTraffic` for that variant only, so preview/production stay https-only. To use it: run the API with `pnpm dev` (it listens on all interfaces, port 4000), keep the phone on the same Wi-Fi, allow incoming connections if macOS asks. Never ship this APK. **Files on the phone:** set `S3_ENDPOINT=http://<Mac IP>:9000` in `apps/api/.env` too — signed links to videos and PDFs use that host, and `localhost` on a phone is the phone itself (training videos stay at 00:00, PDF links fail).

## Local APK without an EAS login (emulator testing)
Toolchain (Homebrew, Apple Silicon): `brew install openjdk@17`, `brew install --cask android-commandlinetools`, then with
`JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home` and `ANDROID_HOME=/opt/homebrew/share/android-commandlinetools`:
`sdkmanager --licenses`, `sdkmanager platform-tools emulator "platforms;android-36" "build-tools;36.0.0" "system-images;android-34;google_apis;arm64-v8a"`,
`avdmanager create avd -n kbs_pixel -k "system-images;android-34;google_apis;arm64-v8a" -d pixel_7`. (The `android-platform-tools` cask download 404s; use `sdkmanager`.)
```bash
cd apps/mobile
export EXPO_NO_DOTENV=1 APP_VARIANT=device EXPO_PUBLIC_API_URL=http://10.0.2.2:4000/api/v1 NODE_ENV=production
pnpm exec expo prebuild --platform android --no-install        # android/ is git-ignored
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --no-daemon \
  -Dorg.gradle.jvmargs="-Xmx4g -XX:MaxMetaspaceSize=1536m" -x lintVitalAnalyzeRelease -x lintVitalReportRelease -x lintVitalRelease
adb install -r app/build/outputs/apk/release/app-release.apk   # com.kbs.dsa, debug-signed — never ship it
```
Without the larger metaspace the lint step fails with `Metaspace`. `10.0.2.2` is the emulator's name for the Mac; the API must run on :4000.
Protected screens (onboarding, leads…) screenshot as empty files over `adb` — that is FLAG_SECURE working.

## App updates (F-819)
| Change | What to do | What users see |
|---|---|---|
| JS / screens / styles only | `eas update --channel <device\|preview\|production> …` (command below) | Next time they open the app: "Updating KBS Solutions…", then the new version. Already open: a "Restart now" prompt within 15 min of returning to the app. |
| Native (new module, app.json plugin, SDK bump) | Bump `version` in `apps/mobile/app.json` (e.g. 0.1.0 → 0.2.0), build, then in **Admin → Configuration → Mobile app updates** set `app.android.downloadUrl` (and `app.ios.*` for iOS) | `latestVersion` = 0.2.0 → "New version available" prompt; `minVersion` = 0.2.0 → app blocked with "Update required" until they install it. |

**Give the APK a permanent link.** Expo deletes a build after 14 days. Download the APK from the build page, then put it in a GitHub release and use that link as `app.android.downloadUrl`:
```bash
gh release create app-v0.3.0 kbs-solutions-0.3.0.apk --target main --title "KBS Android app 0.3.0"
```
The link works for everyone only while the repository is public. If it becomes private, host the file elsewhere first.

OTA updates only reach installs with the same `version` (`runtimeVersion.policy: appVersion`), so publish JS fixes for each version still in the field. The login screen's last line shows what is running (`v0.1.0 · built-in` or `· update xxxxxxxx`).

**JS-only fixes without a new APK (EAS Update):** the `device` build listens on channel `device` (runtime `0.1.0`). `apps/mobile/.env` (git-ignored, `localhost`) would win over the shell, so turn dotenv off and pass the build's values:
```bash
cd apps/mobile && EXPO_NO_DOTENV=1 APP_VARIANT=device EXPO_PUBLIC_API_URL=http://192.168.31.215:4000/api/v1 \
  pnpm dlx eas-cli@latest update --channel device --platform android --environment preview --message "…"
```
The phone downloads it on launch and applies it on the next launch (close and reopen the app twice). For emulator QA screenshots add `EXPO_PUBLIC_QA_ALLOW_CAPTURE=1` to that command (protected screens otherwise capture as black); publish once more without it when done. Only ever on the `device` channel. Native changes (new modules, app.json plugins) still need a build.

**Monorepo build notes (F-818):** EAS runs `eas-build-post-install` (builds `@kbs/shared` / `@kbs/ui-tokens`, whose `dist/` is git-ignored); `babel-preset-expo` is a mobile devDependency; root `.npmrc` publicly hoists `@babel/*` because NativeWind's preset loads `@babel/plugin-transform-react-jsx` by name. Local proof before spending a cloud build: `cd apps/mobile && APP_VARIANT=device pnpm exec expo prebuild --platform android --no-install` (then delete `android/`) and `pnpm exec expo export --platform android`.

## Release checklist (REQ-28 §28.2 — all must pass)
1. `pnpm release:check -- --profile=production` with `API_URL`, `ADMIN_TOKEN` (Admin access token for the target environment) and `API_ENV_FILE` (the deployed API env) → exit 0. It checks the build profile, production API settings (NODE_ENV, OTP provider, no dev master code, ClamAV scanning, S3, real secrets, non-owner `kbs_app` DB role, default request budget) and **every launch gate** (payout designated approver, training thresholds/reactivation window, compliance confirmations incl. calling-list consent, recording disclosure and WhatsApp policy, retention values, declarations).
2. CI green on the release commit (verify, api-e2e, web-e2e).
3. Maestro flows pass against the release APK: `maestro test apps/mobile/.maestro/`.
4. SEC-02: on an Android 12+ device, screenshots of protected screens (calling queue/desk, lead detail, payouts) are black and TalkBack still reads them (F-302).
5. k6 thresholds approved by KBS recorded in `DOCS/perf/01-baseline-results.md` (F-905), including the MIS preview/apply background-job decision.
6. Database: migrations applied as owner, API on `kbs_app` (`DOCS/runbooks/03-production-database.md`).
7. Record the version, build number, commit SHA and checklist evidence in the release notes.
